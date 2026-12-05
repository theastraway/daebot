// The check canvas-check.mjs makes, kept pure so it is tested (test/web/canvas-check.test.ts).

/** Whether the canvas frame's page is laid out at the frame's own size. box: the iframe's box in the app (CSS px);
 *  inner: innerWidth/innerHeight/scrollHeight measured inside the frame. A page at a fraction of its frame (the Dec 5 2026 "small
 *  box at the top-left" of a Workspace canvas) is the failure this catches. */
export function frameFits(box, inner) {
  if (!box) return { ok: false, why: "no canvas frame on screen" };
  if (!inner) return { ok: false, why: "the canvas frame has no page" };
  const dw = Math.abs(box.width - inner.width), dh = Math.abs(box.height - inner.height);
  if (dw > 2 || dh > 2) return { ok: false, why: `the page is laid out at ${inner.width}x${inner.height} inside a ${Math.round(box.width)}x${Math.round(box.height)} frame` };
  return { ok: true, why: `${inner.width}x${inner.height}, page ${inner.scrollHeight}px tall${inner.scrollHeight > inner.height ? " (scrolls)" : ""}` };
}
