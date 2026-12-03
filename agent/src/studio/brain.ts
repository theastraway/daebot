// The Brain: the real knowledge graph behind the Studio's centre tile. GET /studio/brain reads MIND's /developer/v1/graph/nodes
// for the owner's main MIND or for one bot's own MIND (the same key, addressed with X-MIND-Bot), and this module turns MIND's
// engine shape ({ nodes: [{ id, labels, properties }], edges: [{ source, target, properties }] }) into a small, ranked graph the
// web app can draw and walk: the best-connected nodes first, edges only between nodes that survived the cap.

export interface BrainNode { id: string; type: string; desc: string; degree: number }
export interface BrainEdge { a: string; b: string; label: string; weight: number }
export interface BrainGraph { mind: string; focus: string; nodes: BrainNode[]; edges: BrainEdge[]; truncated: boolean; total: number }

/** At most this many nodes reach the browser (the explorer stays readable on a phone). */
export const BRAIN_MAX_NODES = 120;

const str = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");
/** MIND joins merged descriptions with <SEP>; the explorer shows the first one, trimmed. */
const firstDesc = (v: unknown): string => str(v).split("<SEP>")[0]!.trim().slice(0, 400);

/** Shapes MIND's graph payload. focus: the node the graph was anchored on ("*" for the whole graph), always kept when present. */
export function shapeBrain(raw: unknown, o: { mind: string; focus?: string; max?: number }): BrainGraph {
  const max = Math.max(5, Math.min(BRAIN_MAX_NODES, Math.floor(o.max ?? 60)));
  const focus = o.focus && o.focus !== "*" ? o.focus : "*";
  const r = (raw && typeof raw === "object" ? raw : {}) as { nodes?: unknown; edges?: unknown; is_truncated?: unknown };
  const rawNodes = Array.isArray(r.nodes) ? r.nodes : [];
  const rawEdges = Array.isArray(r.edges) ? r.edges : [];
  const nodes = new Map<string, BrainNode>();
  for (const n of rawNodes) {
    if (!n || typeof n !== "object") continue;
    const x = n as { id?: unknown; labels?: unknown; properties?: Record<string, unknown> };
    const id = str(x.id).trim();
    if (!id || nodes.has(id)) continue;
    const p = x.properties ?? {};
    const type = str(p.entity_type).trim().toLowerCase() || (Array.isArray(x.labels) ? str(x.labels.find((l) => str(l) && str(l) !== id)) : "") || "thing";
    nodes.set(id, { id: id.slice(0, 160), type: type.slice(0, 40), desc: firstDesc(p.description), degree: 0 });
  }
  const edges: BrainEdge[] = [];
  const seen = new Set<string>();
  for (const e of rawEdges) {
    if (!e || typeof e !== "object") continue;
    const x = e as { source?: unknown; target?: unknown; properties?: Record<string, unknown> };
    const a = str(x.source).trim(), b = str(x.target).trim();
    if (!a || !b || a === b || !nodes.has(a) || !nodes.has(b)) continue;
    const key = a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const p = x.properties ?? {};
    const w = Number(p.weight);
    edges.push({ a, b, label: (str(p.keywords) || firstDesc(p.description)).slice(0, 120), weight: Number.isFinite(w) && w > 0 ? w : 1 });
    nodes.get(a)!.degree++; nodes.get(b)!.degree++;
  }
  const ranked = [...nodes.values()].sort((p, q) => q.degree - p.degree || p.id.localeCompare(q.id));
  const keep = ranked.slice(0, max);
  if (focus !== "*" && nodes.has(focus) && !keep.some((n) => n.id === focus)) keep[keep.length - 1] = nodes.get(focus)!;
  const ids = new Set(keep.map((n) => n.id));
  const kept = edges.filter((e) => ids.has(e.a) && ids.has(e.b));
  return { mind: o.mind, focus, nodes: keep, edges: kept, truncated: !!r.is_truncated || ranked.length > keep.length, total: nodes.size };
}

/** The query MIND's graph route takes: the whole graph from its hubs, or one node's neighbourhood. */
export function brainQuery(focus: string | undefined, max: number): Record<string, string> {
  const f = (focus ?? "").trim();
  return f && f !== "*"
    ? { label: f.slice(0, 160), max_depth: "2", max_nodes: String(Math.min(BRAIN_MAX_NODES * 2, Math.max(40, max * 2))) }
    : { label: "*", max_depth: "3", max_nodes: String(Math.min(BRAIN_MAX_NODES * 3, Math.max(80, max * 3))) };
}
