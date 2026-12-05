// The last page the browser tool read. classFor and the permission card use it so a click's domain and its
// danger class come from the page Daebot actually has open, not from a URL the model writes into the click.

export interface LiveElement {
  ref: string;
  tag: string;
  type: string;
  role: string;
  name: string;
  id: string;
  autocomplete: string;
  aria: string;
  placeholder: string;
  text: string;
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
  secret: boolean;
  value?: string;
}

export interface LivePage {
  url?: string;
  tabId?: string;
  elements: LiveElement[];
}

/** One browser's last read. The desktop gateway has one; a hosted gateway has one per user (src/browser/remote.ts). */
export interface LiveStore {
  get(): LivePage;
  set(next: Partial<LivePage> & { elements?: LiveElement[] }): void;
  reset(): void;
}

export function createLiveStore(): LiveStore {
  let page: LivePage = { elements: [] };
  return {
    get: () => page,
    set(next) {
      page = {
        url: "url" in next ? next.url : page.url,
        tabId: "tabId" in next ? next.tabId : page.tabId,
        elements: next.elements ?? page.elements,
      };
    },
    reset() { page = { elements: [] }; },
  };
}

/** The desktop browser pane's store (one per process). */
export const desktopLive: LiveStore = createLiveStore();

export function browserLive(): LivePage {
  return desktopLive.get();
}

export function setBrowserLive(next: Partial<LivePage> & { elements?: LiveElement[] }): void {
  desktopLive.set(next);
}

export function resetBrowserLive(): void {
  desktopLive.reset();
}

/** The element a click or type names. An x,y click hits the smallest box that contains the point. */
export function elementForCall(args: Record<string, unknown>, elements: readonly LiveElement[] = desktopLive.get().elements): LiveElement | undefined {
  if (typeof args.ref === "string" && args.ref) return elements.find((e) => e.ref === args.ref);
  const x = typeof args.x === "number" ? args.x : Number(args.x);
  const y = typeof args.y === "number" ? args.y : Number(args.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return undefined;
  const hits = elements.filter((e) => e.w > 0 && e.h > 0 && x >= e.x && y >= e.y && x <= e.x + e.w && y <= e.y + e.h);
  hits.sort((a, b) => a.w * a.h - b.w * b.h);
  return hits[0];
}
