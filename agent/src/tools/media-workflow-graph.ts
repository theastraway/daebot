// Media workflows as graphs (the node-canvas way of building creative pipelines): typed inputs, generation nodes (image, video, upscale),
// pick nodes, and edges from one node's outputs into the next node's start frame, end frame, references, source clip or voice track.
//
// This file is pure: parse, validate against the model catalog, order (topological, stable), count outputs (variations and fan-out),
// estimate cost, and render the plan (a numbered node list and a mermaid flowchart). Running a graph is tools/media-workflow.ts.
//
// A reference (the value of start, end, references[], source_video, audio, from) is one of:
//   "<node id>"     the outputs of an earlier node
//   "$<input name>" a workflow input bound at run time (a chat photo id, an https link, an earlier clip's job id, or text)
//   "p3"            a photo of this chat, "mj_..." an earlier clip of this chat, "https://..." an outside file
import { defaultDuration, estimateUsd, inputsOf, usd, type MediaKind, type MediaModel } from "./media.ts";

export const NODE_KINDS = ["image", "video", "upscale", "pick"] as const;
export type NodeKind = (typeof NODE_KINDS)[number];
export const INPUT_TYPES = ["image", "video", "audio", "text"] as const;
export type InputType = (typeof INPUT_TYPES)[number];
export type MediaType = "image" | "video" | "audio";

export const MAX_NODES = 16;
export const MAX_VARIATIONS = 4;
/** Outputs of one node (variations x fan-out). */
export const MAX_NODE_OUTPUTS = 8;
/** Paid generations in one run. */
export const MAX_GENERATIONS = 24;
export const MAX_INPUTS = 10;
const MAX_PROMPT = 20_000;

export interface WorkflowInput { name: string; type: InputType; description?: string; required?: boolean; default?: string }
export interface NodeParams {
  aspect_ratio?: string; resolution?: string; duration?: number; seed?: number; negative_prompt?: string; quality?: string; audio?: boolean; upscale_factor?: string;
}
export interface WorkflowNode {
  id: string;
  kind: NodeKind;
  label?: string;
  model?: string;
  prompt?: string;
  start?: string;
  end?: string;
  references?: string[];
  source_video?: string;
  audio?: string;
  /** pick and upscale: the node (or input) whose outputs it takes. */
  from?: string;
  /** pick: "user" pauses the run and asks; "first" keeps the first output. */
  mode?: "user" | "first";
  /** Variations: the node runs n times per input (1-4). */
  n?: number;
  params?: NodeParams;
}
export interface Workflow { name?: string; title?: string; description?: string; inputs?: WorkflowInput[]; nodes: WorkflowNode[] }

/** A node after validation: its model, its output type, how many outputs it makes, and its estimate. */
export interface PlannedNode {
  node: WorkflowNode;
  model?: MediaModel;
  out: MediaType;
  /** Outputs this node yields (after variations and fan-out; 1 for a pick). */
  count: number;
  /** How many times the node runs per variation (one per output of a multi-output single-slot source). */
  fan: number;
  /** Paid generations (0 for a pick). */
  generations: number;
  estimateUsd: number;
  unpriced: boolean;
  deps: string[];
}
export interface Plan { workflow: Workflow; order: PlannedNode[]; totalUsd: number; generations: number; unpriced: string[] }

const ID_RE = /^[a-z][a-z0-9_-]{0,31}$/;
const INPUT_RE = /^[a-z][a-z0-9_]{0,31}$/;
export const NAME_RE = /^[a-z0-9][a-z0-9-]{0,47}$/;
const PHOTO_RE = /^p\d{1,6}$/;
const JOB_RE = /^mj_[A-Za-z0-9_.:-]{1,124}$/;
const URL_RE = /^https:\/\/\S+$/i;
const PLACEHOLDER = /\{\{\s*([a-z][a-z0-9_]{0,31})\s*\}\}/g;

// eslint-disable-next-line no-control-regex
const line = (v: unknown, max: number): string => String(v ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() && Number.isFinite(Number(v)) ? Number(v) : undefined);

export type Ref = { t: "node"; id: string } | { t: "input"; name: string } | { t: "photo"; id: string } | { t: "job"; id: string } | { t: "url"; url: string };

export function parseRef(s: string, nodeIds: ReadonlySet<string>): Ref | undefined {
  const v = s.trim();
  if (v.startsWith("$")) return INPUT_RE.test(v.slice(1)) ? { t: "input", name: v.slice(1) } : undefined;
  if (nodeIds.has(v)) return { t: "node", id: v };
  if (PHOTO_RE.test(v)) return { t: "photo", id: v };
  if (JOB_RE.test(v)) return { t: "job", id: v };
  if (URL_RE.test(v)) return { t: "url", url: v };
  return undefined;
}

// ---------------------------------------------------------------- parsing (shape only)

/** A workflow from the model's JSON (or a stored one), cleaned to the known fields. Errors are about shape, not about the catalog. */
export function parseWorkflow(raw: unknown): { ok: true; workflow: Workflow } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const r = raw as Record<string, any>;
  if (!r || typeof r !== "object" || Array.isArray(r)) return { ok: false, errors: ["workflow must be an object with a nodes list"] };
  if (!Array.isArray(r.nodes) || !r.nodes.length) return { ok: false, errors: ["workflow.nodes must be a non-empty list"] };
  if (r.nodes.length > MAX_NODES) errors.push(`a workflow has at most ${MAX_NODES} nodes`);
  const inputs: WorkflowInput[] = [];
  for (const [i, x] of (Array.isArray(r.inputs) ? r.inputs : []).entries()) {
    const name = str(x?.name)?.replace(/^\$/, "") ?? "";
    if (!INPUT_RE.test(name)) { errors.push(`input ${i + 1}: name must be lower_snake_case (got "${line(x?.name, 40)}")`); continue; }
    if (!(INPUT_TYPES as readonly string[]).includes(x?.type)) { errors.push(`input ${name}: type must be one of ${INPUT_TYPES.join(", ")}`); continue; }
    if (inputs.some((y) => y.name === name)) { errors.push(`input ${name} is declared twice`); continue; }
    inputs.push({ name, type: x.type, ...(str(x.description) ? { description: line(x.description, 200) } : {}), ...(x.required === false ? { required: false } : {}), ...(typeof x.default === "string" ? { default: x.default.slice(0, 2000) } : {}) });
  }
  if (inputs.length > MAX_INPUTS) errors.push(`a workflow has at most ${MAX_INPUTS} inputs`);
  const nodes: WorkflowNode[] = [];
  for (const [i, x] of r.nodes.entries()) {
    const id = str(x?.id) ?? "";
    const where = `node ${id || i + 1}`;
    if (!ID_RE.test(id)) { errors.push(`${where}: id must start with a letter and use a-z, 0-9, _ or - (max 32)`); continue; }
    if (PHOTO_RE.test(id) || JOB_RE.test(id)) { errors.push(`${where}: id looks like a photo or clip id; pick another`); continue; }
    if (nodes.some((n) => n.id === id)) { errors.push(`${where}: duplicate node id`); continue; }
    if (!(NODE_KINDS as readonly string[]).includes(x?.kind)) { errors.push(`${where}: kind must be one of ${NODE_KINDS.join(", ")}`); continue; }
    const p = (x.params && typeof x.params === "object" ? x.params : {}) as Record<string, unknown>;
    const params: NodeParams = {};
    for (const k of ["aspect_ratio", "resolution", "negative_prompt", "quality"] as const) if (str(p[k])) params[k] = line(p[k], k === "negative_prompt" ? 2000 : 20);
    if (num(p.duration) !== undefined) params.duration = Math.round(num(p.duration)!);
    if (num(p.seed) !== undefined) params.seed = Math.trunc(num(p.seed)!);
    if (typeof p.audio === "boolean") params.audio = p.audio;
    if (p.upscale_factor !== undefined) params.upscale_factor = String(p.upscale_factor);
    const n = x.n === undefined ? 1 : num(x.n);
    if (n === undefined || !Number.isInteger(n) || n < 1 || n > MAX_VARIATIONS) errors.push(`${where}: n (variations) must be a whole number from 1 to ${MAX_VARIATIONS}`);
    const prompt = typeof x.prompt === "string" ? x.prompt.replace(/[ \t]+/g, " ").trim() : undefined;
    if (prompt && prompt.length > MAX_PROMPT) errors.push(`${where}: prompt is over ${MAX_PROMPT} characters`);
    const refs = Array.isArray(x.references) ? x.references.filter((s: unknown) => typeof s === "string" && s.trim()).map((s: string) => s.trim()) : typeof x.references === "string" && x.references.trim() ? [x.references.trim()] : [];
    nodes.push({
      id, kind: x.kind,
      ...(str(x.label) ? { label: line(x.label, 60) } : {}),
      ...(str(x.model) ? { model: str(x.model)!.toLowerCase() } : {}),
      ...(prompt ? { prompt } : {}),
      ...(str(x.start) ? { start: str(x.start) } : {}),
      ...(str(x.end) ? { end: str(x.end) } : {}),
      ...(refs.length ? { references: refs } : {}),
      ...(str(x.source_video) ? { source_video: str(x.source_video) } : {}),
      ...(str(x.audio) ? { audio: str(x.audio) } : {}),
      ...(str(x.from) ? { from: str(x.from) } : {}),
      ...(x.mode === "first" || x.mode === "user" ? { mode: x.mode } : {}),
      ...(n !== undefined && n !== 1 ? { n } : {}),
      ...(Object.keys(params).length ? { params } : {}),
    });
  }
  if (errors.length) return { ok: false, errors };
  return { ok: true, workflow: { ...(str(r.name) ? { name: str(r.name)!.toLowerCase() } : {}), ...(str(r.title) ? { title: line(r.title, 80) } : {}), ...(str(r.description) ? { description: line(r.description, 400) } : {}), ...(inputs.length ? { inputs } : {}), nodes } };
}

// ---------------------------------------------------------------- validation against the catalog

const normId = (s: string): string => s.toLowerCase().trim().replace(/\s+/g, "-").replace(/[()]/g, "");
export function findModel(models: readonly MediaModel[], id: string, kind?: MediaKind): MediaModel | undefined {
  const want = normId(id);
  return models.find((m) => (!kind || m.kind === kind) && (m.id === want || normId(m.name) === want));
}

type Slot = "start" | "end" | "references" | "source_video" | "audio" | "from";
const SLOT_TYPE: Record<Exclude<Slot, "from">, MediaType> = { start: "image", end: "image", references: "image", source_video: "video", audio: "audio" };
/** Single-value slots fan out over a multi-output source; references take every output. */
const SINGLE: Slot[] = ["start", "end", "source_video", "audio", "from"];

function slotsOf(n: WorkflowNode): { slot: Slot; ref: string }[] {
  const out: { slot: Slot; ref: string }[] = [];
  for (const s of ["start", "end", "source_video", "audio", "from"] as const) if (n[s]) out.push({ slot: s, ref: n[s]! });
  for (const r of n.references ?? []) out.push({ slot: "references", ref: r });
  return out;
}

/**
 * Check a workflow against the catalog and order it. `bound` = the input names that will have a value at run time (undefined: plan only,
 * every input counts as bound). Errors name the node and say what to change.
 */
export function planWorkflow(wf: Workflow, models: readonly MediaModel[], o: { bound?: ReadonlySet<string> } = {}): { ok: true; plan: Plan } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const ids = new Set(wf.nodes.map((n) => n.id));
  const inputs = new Map((wf.inputs ?? []).map((i) => [i.name, i]));
  const byId = new Map(wf.nodes.map((n) => [n.id, n]));
  const deps = new Map<string, string[]>();
  const modelOf = new Map<string, MediaModel>();

  for (const n of wf.nodes) {
    const d: string[] = [];
    for (const { slot, ref } of slotsOf(n)) {
      const r = parseRef(ref, ids);
      if (!r) { errors.push(`node ${n.id}: ${slot} "${line(ref, 60)}" is not a node of this workflow, a $input, a chat photo (p1), a clip (mj_...) or an https link`); continue; }
      if (r.t === "node") { if (r.id === n.id) errors.push(`node ${n.id}: takes its own output`); else if (!d.includes(r.id)) d.push(r.id); }
      if (r.t === "input" && !inputs.has(r.name)) errors.push(`node ${n.id}: ${slot} uses $${r.name}, which is not a declared input`);
    }
    deps.set(n.id, d);
    for (const m of (n.prompt ?? "").matchAll(PLACEHOLDER)) {
      const inp = inputs.get(m[1]);
      if (!inp) errors.push(`node ${n.id}: the prompt uses {{${m[1]}}}, which is not a declared input`);
      else if (inp.type !== "text") errors.push(`node ${n.id}: {{${m[1]}}} is a ${inp.type} input; only text inputs go into prompts (wire media through start, references, source_video or audio)`);
    }
    if (n.kind === "pick") {
      if (!n.from) errors.push(`node ${n.id}: a pick needs from (the node whose outputs to choose between)`);
      if (n.model || n.prompt) errors.push(`node ${n.id}: a pick makes nothing, so it takes no model or prompt`);
      continue;
    }
    if (!n.model) { errors.push(`node ${n.id}: model is required for a ${n.kind} node`); continue; }
    let m: MediaModel | undefined;
    if (n.kind === "upscale") m = findModel(models, n.model);
    else m = findModel(models, n.model, n.kind);
    if (!m) {
      const want = n.kind === "upscale" ? models.filter((x) => x.modes.includes("upscale")) : models.filter((x) => x.kind === n.kind);
      errors.push(`node ${n.id}: ${line(n.model, 60)} is not a${n.kind === "image" ? "n image" : n.kind === "video" ? " video" : "n upscale"} model in the catalog (choose one of: ${want.map((x) => x.id).join(", ")})`);
      continue;
    }
    if (n.kind === "upscale" && !m.modes.includes("upscale")) { errors.push(`node ${n.id}: ${m.name} is not an upscale model`); continue; }
    if (n.kind !== "upscale" && m.modes.length === 1 && m.modes[0] === "upscale") { errors.push(`node ${n.id}: ${m.name} is an upscaler; use kind "upscale" with from`); continue; }
    modelOf.set(n.id, m);
  }
  if (errors.length) return { ok: false, errors };

  // Order: Kahn's algorithm, ties broken by declaration order, so the same graph always runs the same way.
  const indeg = new Map(wf.nodes.map((n) => [n.id, deps.get(n.id)!.length]));
  const order: WorkflowNode[] = [];
  const ready = wf.nodes.filter((n) => indeg.get(n.id) === 0);
  while (ready.length) {
    const n = ready.shift()!;
    order.push(n);
    for (const x of wf.nodes) {
      if (!deps.get(x.id)!.includes(n.id)) continue;
      indeg.set(x.id, indeg.get(x.id)! - 1);
      if (indeg.get(x.id) === 0) { ready.push(x); ready.sort((a, b) => wf.nodes.indexOf(a) - wf.nodes.indexOf(b)); }
    }
  }
  if (order.length !== wf.nodes.length) {
    const stuck = wf.nodes.filter((n) => !order.includes(n)).map((n) => n.id);
    return { ok: false, errors: [`the graph has a cycle through ${stuck.join(" -> ")}; every edge must point forward`] };
  }

  // Types, counts and estimates, in order.
  const planned = new Map<string, PlannedNode>();
  const srcInfo = (ref: string): { type: MediaType | "text" | "any"; count: number; dropped?: boolean } => {
    const r = parseRef(ref, ids)!;
    if (r.t === "node") { const p = planned.get(r.id); return p ? { type: p.out, count: p.count } : { type: "any", count: 1 }; }
    if (r.t === "input") {
      const i = inputs.get(r.name)!;
      const isBound = !o.bound || o.bound.has(r.name) || i.default !== undefined;
      return { type: i.type, count: isBound ? 1 : 0, ...(isBound ? {} : { dropped: true }) };
    }
    if (r.t === "photo") return { type: "image", count: 1 };
    if (r.t === "job") return { type: "video", count: 1 };
    return { type: "any", count: 1 };
  };
  for (const n of order) {
    const m = modelOf.get(n.id);
    const where = `node ${n.id}`;
    // Slot types and counts.
    const single: { slot: Slot; count: number }[] = [];
    let refCount = 0;
    let srcType: MediaType | undefined;
    for (const { slot, ref } of slotsOf(n)) {
      const s = srcInfo(ref);
      if (s.dropped) {
        const i = inputs.get(ref.slice(1))!;
        if (i.required !== false) errors.push(`${where}: needs input $${i.name} (${i.type})`);
        continue;
      }
      if (s.type === "text") { errors.push(`${where}: ${slot} takes media, but $${ref.slice(1)} is text (use {{${ref.slice(1)}}} in the prompt)`); continue; }
      const want: MediaType | undefined = slot === "from" ? undefined : SLOT_TYPE[slot];
      if (want && s.type !== "any" && s.type !== want) errors.push(`${where}: ${slot} needs ${want === "audio" ? "an audio track" : `an ${want}`}, but ${line(ref, 40)} is ${s.type === "audio" ? "audio" : `an ${s.type}`}`);
      if (slot === "from") srcType = s.type === "any" ? (m?.kind ?? "image") : (s.type as MediaType);
      if (slot === "references") refCount += s.count;
      else single.push({ slot, count: s.count });
    }
    const multi = single.filter((s) => s.count > 1);
    const fan = multi.length ? multi[0].count : 1;
    if (multi.some((s) => s.count !== fan)) errors.push(`${where}: its inputs fan out over different numbers of outputs (${multi.map((s) => `${s.slot} ${s.count}`).join(", ")}); add a pick node so they match`);

    if (n.kind === "pick") {
      if (!srcType) { errors.push(`${where}: a pick needs a source to choose from`); continue; }
      planned.set(n.id, { node: n, out: srcType === "audio" ? "audio" : srcType, count: 1, fan: 1, generations: 0, estimateUsd: 0, unpriced: false, deps: deps.get(n.id)! });
      continue;
    }
    if (!m) continue;
    const inp = inputsOf(m);
    const has = (slot: Slot) => single.some((s) => s.slot === slot) || (slot === "references" && refCount > 0);
    // What the model takes.
    if (n.kind === "upscale") {
      if (!n.from) { errors.push(`${where}: an upscale needs from (the image or clip to enlarge)`); continue; }
      if (srcType && srcType !== m.kind) errors.push(`${where}: ${m.name} upscales ${m.kind}s, but its source is ${srcType === "audio" ? "audio" : `an ${srcType}`}`);
      if (n.start || n.end || n.references || n.source_video || n.audio) errors.push(`${where}: an upscale takes only from`);
    } else {
      if (n.from) errors.push(`${where}: from is for pick and upscale nodes; use start, references or source_video`);
      if (n.kind === "image" && (has("start") || has("end") || has("source_video") || has("audio"))) errors.push(`${where}: an image node takes references only (an edit or a composite is references + prompt)`);
      const frames = (has("start") ? 1 : 0) + (has("end") ? 1 : 0);
      if (has("end") && !has("start")) errors.push(`${where}: an end frame needs a start frame`);
      if (frames && refCount) errors.push(`${where}: use start/end frames or references in one node, not both`);
      const imgs = frames || refCount;
      if (imgs && !inp.images) errors.push(`${where}: ${m.name} does not take images${n.kind === "image" ? " (choose a model with edit or reference)" : ""}`);
      if (inp.images && imgs > inp.images.max) errors.push(`${where}: ${m.name} takes at most ${inp.images.max} image${inp.images.max === 1 ? "" : "s"} (this node gives it ${imgs})`);
      if (inp.images && imgs < inp.images.min) errors.push(`${where}: ${m.name} needs ${inp.images.min} image${inp.images.min === 1 ? "" : "s"} (start or references)`);
      if (frames && inp.imageModes.length && !inp.imageModes.includes("frames")) errors.push(`${where}: ${m.name} takes images only as references (use references, not start/end)`);
      if (refCount && inp.imageModes.length && !inp.imageModes.includes("reference")) errors.push(`${where}: ${m.name} takes images only as first/last frames (use start/end, not references)`);
      if (has("source_video") && !inp.videos) errors.push(`${where}: ${m.name} does not take a source clip`);
      if (inp.videos && inp.videos.min > 0 && !has("source_video")) errors.push(`${where}: ${m.name} needs a source clip (source_video)`);
      if (has("audio") && !inp.audios) errors.push(`${where}: ${m.name} does not take an audio track`);
      if (inp.audios && inp.audios.min > 0 && !has("audio")) errors.push(`${where}: ${m.name} needs a voice or audio track (audio)`);
      if (!n.prompt && inp.promptRequired) errors.push(`${where}: ${m.name} needs a prompt`);
      if (n.prompt && inp.promptMax && n.prompt.length > inp.promptMax) errors.push(`${where}: ${m.name} takes a prompt of at most ${inp.promptMax} characters`);
    }
    const variations = n.n ?? 1;
    const count = fan * variations;
    if (count > MAX_NODE_OUTPUTS) errors.push(`${where}: makes ${count} outputs (fan-out ${fan} x ${variations} variations); at most ${MAX_NODE_OUTPUTS}. Add a pick before it or lower n`);
    // Estimate: per second for video (the node's duration, else the source clip's, else the model's default), per image otherwise.
    let dur = n.params?.duration;
    if (dur === undefined && m.kind === "video" && n.kind === "upscale" && n.from) {
      const r = parseRef(n.from, ids);
      const src = r?.t === "node" ? planned.get(r.id) : undefined;
      if (src?.model?.kind === "video") dur = src.node.params?.duration ?? defaultDuration(src.model);
    }
    const each = estimateUsd(m, dur);
    planned.set(n.id, { node: n, model: m, out: m.kind, count, fan, generations: count, estimateUsd: (each ?? 0) * count, unpriced: each === undefined, deps: deps.get(n.id)! });
  }
  if (errors.length) return { ok: false, errors };
  const list = order.map((n) => planned.get(n.id)!).filter(Boolean);
  const generations = list.reduce((a, p) => a + p.generations, 0);
  if (generations > MAX_GENERATIONS) return { ok: false, errors: [`the workflow makes ${generations} paid generations; at most ${MAX_GENERATIONS} per run. Lower n or add pick nodes`] };
  if (!generations) return { ok: false, errors: ["the workflow makes nothing: add an image, video or upscale node"] };
  return { ok: true, plan: { workflow: wf, order: list, totalUsd: list.reduce((a, p) => a + p.estimateUsd, 0), generations, unpriced: list.filter((p) => p.unpriced).map((p) => p.node.id) } };
}

// ---------------------------------------------------------------- rendering

const KIND_WORD: Record<NodeKind, string> = { image: "image", video: "video", upscale: "upscale", pick: "pick" };

function refWord(ref: string): string {
  if (ref.startsWith("$")) return ref;
  if (URL_RE.test(ref)) return "a link";
  return ref;
}

/** The plan as a numbered node list with the estimate per node and in total. */
export function planText(p: Plan): string {
  const wf = p.workflow;
  const head = `Workflow ${wf.title ? `"${wf.title}"` : wf.name ? `"${wf.name}"` : ""} - ${p.order.length} steps, ${p.generations} generation${p.generations === 1 ? "" : "s"}`.replace("Workflow  -", "Workflow -");
  const lines = [head];
  if (wf.inputs?.length) lines.push(`Inputs: ${wf.inputs.map((i) => `$${i.name} (${i.type}${i.required === false || i.default !== undefined ? ", optional" : ""})`).join(", ")}`);
  p.order.forEach((x, i) => {
    const n = x.node;
    const from: string[] = [];
    if (n.start) from.push(`start ${refWord(n.start)}`);
    if (n.end) from.push(`end ${refWord(n.end)}`);
    if (n.references?.length) from.push(`refs ${n.references.map(refWord).join(", ")}`);
    if (n.source_video) from.push(`clip ${refWord(n.source_video)}`);
    if (n.audio) from.push(`audio ${refWord(n.audio)}`);
    if (n.from) from.push(`from ${refWord(n.from)}`);
    const what = n.kind === "pick"
      ? `pick ${n.mode === "first" ? "(first)" : "(you choose)"}`
      : `${KIND_WORD[n.kind]} ${x.model!.name}${x.count > 1 ? ` x${x.count}` : ""}${n.params?.duration ? ` ${n.params.duration}s` : ""}${n.params?.aspect_ratio ? ` ${n.params.aspect_ratio}` : ""}`;
    const cost = n.kind === "pick" ? "" : x.unpriced ? " - price not listed" : ` - about ${usd(x.estimateUsd)}${x.count > 1 ? ` (${usd(x.estimateUsd / x.count)} each)` : ""}`;
    lines.push(`${i + 1}. ${n.id}${n.label ? ` (${n.label})` : ""}: ${what}${from.length ? ` <- ${from.join("; ")}` : ""}${cost}`);
  });
  lines.push(`Total: about ${usd(p.totalUsd)} or more (catalog "from" prices; higher resolution and longer clips cost more).${p.unpriced.length ? ` No listed price for: ${p.unpriced.join(", ")}.` : ""}`);
  return lines.join("\n");
}

const mm = (s: string): string => line(s, 60).replace(/["<>{}[\]()|#;`]/g, " ").replace(/\s+/g, " ").trim();

/** The plan as a mermaid flowchart (left to right): inputs as stadiums, generations as boxes, picks as diamonds. */
export function planMermaid(p: Plan): string {
  const ids = new Set(p.workflow.nodes.map((n) => n.id));
  const out = ["flowchart LR"];
  const seen = new Set<string>();
  const srcNode = (ref: string): string => {
    const r = parseRef(ref, ids);
    if (!r) return "x";
    if (r.t === "node") return r.id;
    const key = r.t === "input" ? `in_${r.name}` : r.t === "url" ? `ext_${seen.size}` : `lit_${r.t === "photo" || r.t === "job" ? r.id.replace(/[^A-Za-z0-9_]/g, "_") : "x"}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(`  ${key}(["${mm(r.t === "input" ? `$${r.name}` : r.t === "url" ? "link" : r.id)}"])`);
    }
    return key;
  };
  for (const x of p.order) {
    const n = x.node;
    const label = n.kind === "pick" ? `${n.id}: pick` : `${n.id}: ${x.model!.name}${x.count > 1 ? ` x${x.count}` : ""}`;
    out.push(n.kind === "pick" ? `  ${n.id}{"${mm(label)}"}` : `  ${n.id}["${mm(label)}"]`);
  }
  for (const x of p.order) {
    const n = x.node;
    for (const { slot, ref } of slotsOf(n)) out.push(`  ${srcNode(ref)} -->|${slot === "references" ? "ref" : slot === "source_video" ? "clip" : slot}| ${n.id}`);
  }
  return out.join("\n");
}

