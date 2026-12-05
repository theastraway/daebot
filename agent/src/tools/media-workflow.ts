// media_workflow: design, run, save and re-run multi-step media pipelines (a node graph: inputs -> image / video / upscale / pick nodes).
//
// Running reuses the real image_generate and video_generate tools (their submission, polling, white-label text, chat delivery and stop
// handling): each node becomes one call to one of them with the upstream outputs wired in as chat photo ids (images) or clip job ids
// (videos). Nothing here talks to the media API except through those tools and the catalog read.
//
// Cost: the summed catalog estimate of the whole graph is shown before anything runs; a graph over CONFIRM_OVER_USD runs only with
// confirmed: true (after the user said yes). The per-node price gate of video_generate is passed with confirmed: true because the whole
// graph was confirmed (or was under the line). A pick node with mode "user" pauses the run and asks; resume carries on from there.
import type { Tool, ToolContext, ToolResult } from "../types.ts";
import { fail, ok } from "./util.ts";
import { CONFIRM_OVER_USD, cleanText, usd, type MediaClient } from "./media.ts";
import { parseRef, parseWorkflow, planMermaid, planText, planWorkflow, NAME_RE, type Plan, type PlannedNode, type Workflow } from "./media-workflow-graph.ts";
import { TEMPLATES, templateNamed } from "./media-workflow-templates.ts";
import type { RunItem, RunState, WorkflowStore } from "./media-workflow-store.ts";
import { randomBytes } from "node:crypto";

export interface MediaWorkflowOptions {
  media: MediaClient;
  store: WorkflowStore;
  /** The session's image_generate tool (absent where there is no photo store: image nodes then cannot run). */
  image?: Tool;
  video: Tool;
}

const ACTIONS = ["plan", "run", "resume", "save", "list", "delete"] as const;
type Action = (typeof ACTIONS)[number];
const MD_LINE = /!\[[^\]\n]*\]\(\/sessions\/[^)\s]+\)/g;
const TEXT_MAX = 2000;

export function createMediaWorkflowTool(o: MediaWorkflowOptions): Tool {
  return {
    class: "read", // like video_generate: spends the user's own MIND credits on their ask, behind the tool's own price gate; writes only this owner's workflow file
    receipt: "surface",
    spec: {
      name: "media_workflow",
      description:
        "Design, run, save and re-run multi-step media workflows: a graph of nodes where each node's outputs feed the next (packshot -> scene -> pick the best -> animate -> upscale). " +
        "Use it when the user wants a production pipeline (product ad, social short, brand kit, talking avatar, thumbnail set, UGC ad, turntable), wants several consistent images or clips, or says \"run my <name> workflow\". " +
        "Actions: plan (validate a workflow or a saved/built-in one and show its steps, a mermaid graph and the per-node and total estimate; spends nothing), run, resume (after a pick pause or a failure: run_id + picks), save (name + workflow), list (saved + built-in), delete. " +
        `Built-in templates: ${TEMPLATES.map((t) => t.name).join(", ")}. ` +
        "Node: {id, kind: image|video|upscale|pick, model, prompt (may use {{text_input}}), start, end, references[], source_video, audio, from (pick/upscale), n (variations 1-4), mode (pick: user|first), params {aspect_ratio, resolution, duration, seed, negative_prompt, quality, audio, upscale_factor}}. " +
        "A reference is a node id, $input_name, a chat photo id (p1), a clip job id (mj_...) or an https link. " +
        "plan is also how you price media without making it (\"show me the plan and cost first\", a lookbook, a shot list): plan an ad hoc graph, one node per shot, and quote its per-step and total figures; they come from Daebot's own media catalog, so never web-search or fetch model prices. " +
        `Always plan first and show the user the steps and the estimate. A run estimated over $${CONFIRM_OVER_USD} total is refused until the user agrees and you call again with confirmed: true. ` +
        "After a run, put the lines it returns in your reply so the user sees every result. Name models by model name only.",
      parameters: {
        type: "object",
        properties: {
          action: { type: "string", enum: [...ACTIONS], description: "plan | run | resume | save | list | delete" },
          name: { type: "string", description: "A saved workflow or built-in template name (run, plan, delete), or the name to save under (save). lower-case-with-dashes." },
          workflow: {
            type: "object",
            description: "The graph: { title?, description?, inputs?: [{name, type: image|video|audio|text, description?, required?, default?}], nodes: [...] }. With run/plan it overrides name.",
            properties: {
              title: { type: "string" }, description: { type: "string" },
              inputs: { type: "array", items: { type: "object" } },
              nodes: { type: "array", items: { type: "object" } },
            },
          },
          inputs: { type: "object", description: "Values for the workflow's inputs: {product_photo: \"p2\", product: \"ceramic pour-over coffee set\"}. Media: chat photo id, clip job id or https link; text: plain words.", additionalProperties: { type: "string" } },
          run_id: { type: "string", description: "resume: the run id a paused or failed run returned (default: this chat's latest open run)." },
          picks: { type: "object", description: "resume: the user's choice per pick node, 1-based: {hero: 2}.", additionalProperties: { type: "number" } },
          confirmed: { type: "boolean", description: "Set true only after the user agreed to the stated total estimate." },
        },
        required: ["action"],
        additionalProperties: false,
      },
    },
    async run(args, ctx) {
      const action = (typeof args.action === "string" ? args.action.trim().toLowerCase() : "") as Action;
      if (!(ACTIONS as readonly string[]).includes(action)) return fail(`media_workflow: action must be one of ${ACTIONS.join(", ")}`);
      try {
        if (action === "list") return list(o);
        if (action === "delete") return del(o, args);
        if (action === "save") return save(o, args, ctx);
        if (action === "resume") return resume(o, args, ctx);
        return start(o, action, args, ctx);
      } catch (e) {
        if (ctx.signal?.aborted) return fail("media_workflow: stopped");
        return fail(`media_workflow: ${cleanText((e as Error)?.message ?? e, 200)}`);
      }
    },
  };
}

// ---------------------------------------------------------------- list / save / delete

function list(o: MediaWorkflowOptions): ToolResult {
  const saved = o.store.list();
  const ins = (w: Workflow) => (w.inputs?.length ? ` (inputs: ${w.inputs.map((i) => `${i.name}${i.required === false || i.default !== undefined ? "?" : ""}`).join(", ")})` : "");
  const lines = [
    saved.length ? "Saved workflows:" : "No saved workflows yet.",
    ...saved.map((s) => `- ${s.name}: ${s.workflow.title ?? s.workflow.description ?? `${s.workflow.nodes.length} steps`}${ins(s.workflow)}`),
    "Built-in templates:",
    ...TEMPLATES.map((t) => `- ${t.name}: ${t.description}${ins(t)}`),
  ];
  return ok(lines.join("\n"), { saved: saved.map((s) => s.name), templates: TEMPLATES.map((t) => t.name) });
}

async function del(o: MediaWorkflowOptions, args: Record<string, unknown>): Promise<ToolResult> {
  const name = typeof args.name === "string" ? args.name.trim().toLowerCase() : "";
  if (!name) return fail("media_workflow: delete needs the name of a saved workflow");
  if (await o.store.remove(name)) return ok(`Deleted the saved workflow ${name}.`);
  if (templateNamed(name)) return fail(`media_workflow: ${name} is a built-in template and cannot be deleted`);
  return fail(`media_workflow: there is no saved workflow named ${cleanText(name, 48)}`);
}

async function save(o: MediaWorkflowOptions, args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
  const name = typeof args.name === "string" ? args.name.trim().toLowerCase() : "";
  if (!NAME_RE.test(name)) return fail("media_workflow: save needs a name in lower-case-with-dashes (e.g. product-ad-9x16)");
  const raw = args.workflow ?? o.store.get(name)?.workflow ?? templateNamed(name);
  if (!raw) return fail("media_workflow: save needs the workflow to save");
  const parsed = parseWorkflow(raw);
  if (!parsed.ok) return fail(`media_workflow: the workflow is not valid:\n- ${parsed.errors.join("\n- ")}`, { retry: "safe", next: "fix the workflow and save again" });
  const planned = planWorkflow(parsed.workflow, await o.media.models(ctx.sessionId));
  if (!planned.ok) return fail(`media_workflow: the workflow is not valid:\n- ${planned.errors.join("\n- ")}`, { retry: "safe", next: "fix the workflow and save again" });
  const r = await o.store.save(name, parsed.workflow);
  if (!r.ok) return fail(`media_workflow: ${r.error}`);
  return ok(`${r.replaced ? "Updated" : "Saved"} the workflow ${name}${templateNamed(name) ? " (it now takes the place of the built-in one with that name for you)" : ""}. Run it any time with media_workflow {action: "run", name: "${name}", inputs: {...}}.\n${planText(planned.plan)}`, { name, estimateUsd: planned.plan.totalUsd });
}

// ---------------------------------------------------------------- plan / run

function resolveWorkflow(o: MediaWorkflowOptions, args: Record<string, unknown>): { ok: true; workflow: Workflow } | { ok: false; error: string } {
  if (args.workflow !== undefined) {
    const p = parseWorkflow(args.workflow);
    return p.ok ? { ok: true, workflow: p.workflow } : { ok: false, error: `the workflow is not valid:\n- ${p.errors.join("\n- ")}` };
  }
  const name = typeof args.name === "string" ? args.name.trim().toLowerCase() : "";
  if (!name) return { ok: false, error: "give a workflow, or the name of a saved workflow or built-in template" };
  const w = o.store.get(name)?.workflow ?? templateNamed(name);
  if (!w) return { ok: false, error: `there is no saved workflow or template named ${cleanText(name, 48)} (saved: ${o.store.list().map((s) => s.name).join(", ") || "none"}; templates: ${TEMPLATES.map((t) => t.name).join(", ")})` };
  const p = parseWorkflow(w); // stored data is checked again, like anything read back
  return p.ok ? { ok: true, workflow: p.workflow } : { ok: false, error: `the saved workflow ${name} is no longer valid:\n- ${p.errors.join("\n- ")}` };
}

/** The values for the workflow's inputs: given ones checked by type, defaults filled in. Unbound optional media inputs are left out. */
function bindInputs(wf: Workflow, given: unknown): { ok: true; values: Record<string, string>; missing: string[] } | { ok: false; error: string } {
  const g = given && typeof given === "object" && !Array.isArray(given) ? (given as Record<string, unknown>) : {};
  const values: Record<string, string> = {};
  const missing: string[] = [];
  const declared = new Set((wf.inputs ?? []).map((i) => i.name));
  for (const k of Object.keys(g)) if (!declared.has(k.replace(/^\$/, ""))) return { ok: false, error: `${cleanText(k, 40)} is not an input of this workflow (inputs: ${[...declared].join(", ") || "none"})` };
  for (const i of wf.inputs ?? []) {
    const raw = g[i.name] ?? g[`$${i.name}`];
    const v = typeof raw === "string" ? raw.trim() : typeof raw === "number" ? String(raw) : "";
    if (!v) {
      if (i.default !== undefined) values[i.name] = i.default;
      else if (i.required !== false) missing.push(`$${i.name} (${i.type}${i.description ? `: ${i.description}` : ""})`);
      continue;
    }
    if (i.type === "text") { values[i.name] = v.replace(/\s+/g, " ").slice(0, TEXT_MAX); continue; }
    const r = parseRef(v, new Set());
    const fits = r && (r.t === "url" || (i.type === "image" && r.t === "photo") || (i.type === "video" && r.t === "job"));
    if (!fits) return { ok: false, error: `$${i.name} needs ${i.type === "image" ? "a chat photo id (p1) or an https image link" : i.type === "video" ? "a clip job id (mj_...) or an https video link" : "an https audio link"}` };
    values[i.name] = v;
  }
  return { ok: true, values, missing };
}

async function start(o: MediaWorkflowOptions, action: "plan" | "run", args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
  const w = resolveWorkflow(o, args);
  if (!w.ok) return fail(`media_workflow: ${w.error}`, { retry: "safe", next: "fix the workflow as the message says" });
  const wf = w.workflow;
  const bound = bindInputs(wf, args.inputs);
  if (!bound.ok) return fail(`media_workflow: ${bound.error}`, { retry: "safe" });
  if (action === "run" && bound.missing.length) return fail(`media_workflow: not started. Missing inputs: ${bound.missing.join(", ")}. Ask the user for them.`, { retry: "safe", next: "ask the user for the missing inputs, then run again with inputs" });
  const models = await o.media.models(ctx.sessionId);
  // A plan counts every input as given; a run checks the ones actually bound (an unbound optional reference is dropped).
  const planned = planWorkflow(wf, models, action === "run" ? { bound: new Set(Object.keys(bound.values)) } : {});
  if (!planned.ok) return fail(`media_workflow: the workflow is not valid:\n- ${planned.errors.join("\n- ")}`, { retry: "safe", next: "fix the nodes as listed and call again" });
  const plan = planned.plan;
  const text = planText(plan);
  const mermaid = planMermaid(plan);
  const meta = { estimateUsd: plan.totalUsd, generations: plan.generations, steps: plan.order.map((p) => ({ id: p.node.id, kind: p.node.kind, model: p.model?.id, count: p.count, estimateUsd: p.estimateUsd, ...(p.count > 0 ? { eachUsd: p.estimateUsd / p.count } : {}) })), mermaid };
  if (action === "plan") {
    const need = bound.missing.length ? `\nTo run it, the user must give: ${bound.missing.join(", ")}.` : "";
    const gate = plan.totalUsd > CONFIRM_OVER_USD ? `\nOver $${CONFIRM_OVER_USD}: ask the user to OK about ${usd(plan.totalUsd)} before running (then run with confirmed: true).` : "";
    return ok(`${text}${need}${gate}\nShow the user these steps and the estimate (and this graph where mermaid renders):\n\`\`\`mermaid\n${mermaid}\n\`\`\``, meta);
  }
  if (!o.media.ep(ctx.sessionId)) return fail("media_workflow: sign in with MIND to run media workflows (they are billed to your MIND credits)");
  if (plan.order.some((p) => p.model?.kind === "image") && !o.image) return fail("media_workflow: image steps cannot run in this session (no chat photo store)");
  if (plan.totalUsd > CONFIRM_OVER_USD && args.confirmed !== true) {
    return {
      ok: false,
      output: `media_workflow: not started. The whole workflow is estimated at about ${usd(plan.totalUsd)} or more, over the $${CONFIRM_OVER_USD} line.\n${text}\nShow the user the steps and the total and ask whether to spend it (offer a cheaper model on the costly step, fewer variations, or shorter clips). Run again with confirmed: true only if they agree.`,
      meta: { ...meta, contract: { status: "needs_confirmation" } },
    };
  }
  const run: RunState = {
    id: `wf_${randomBytes(5).toString("hex")}`, sessionId: ctx.sessionId, workflow: wf, inputs: bound.values, outputs: {}, picks: {}, done: [],
    spentUsd: 0, confirmed: args.confirmed === true || plan.totalUsd <= CONFIRM_OVER_USD, status: "running", createdAt: Date.now(), updatedAt: Date.now(),
  };
  return execute(o, run, plan, ctx);
}

async function resume(o: MediaWorkflowOptions, args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
  const id = typeof args.run_id === "string" ? args.run_id.trim() : "";
  const run = id ? o.store.run(id) : o.store.latestOpen(ctx.sessionId);
  if (!run || run.sessionId !== ctx.sessionId) return fail(`media_workflow: ${id ? `there is no run ${cleanText(id, 40)} in this chat` : "this chat has no paused or failed workflow run"}`);
  if (run.status === "done") return fail(`media_workflow: run ${run.id} already finished`);
  const picks = args.picks && typeof args.picks === "object" && !Array.isArray(args.picks) ? (args.picks as Record<string, unknown>) : {};
  for (const [k, v] of Object.entries(picks)) {
    const node = run.workflow.nodes.find((n) => n.id === k && n.kind === "pick");
    if (!node) return fail(`media_workflow: ${cleanText(k, 40)} is not a pick step of this workflow`);
    const n = typeof v === "number" ? v : typeof v === "string" ? Number(v.replace(/^#/, "")) : NaN;
    const options = run.outputs[node.from!.trim()] ?? [];
    // A pick may name the photo or clip itself (p7) instead of its number.
    const byRef = typeof v === "string" ? options.findIndex((x) => x.ref === v.trim()) + 1 : 0;
    const choice = byRef || n;
    if (!Number.isInteger(choice) || choice < 1 || (options.length && choice > options.length)) return fail(`media_workflow: the pick for ${k} must be a number from 1 to ${options.length || "the number of options"}`);
    run.picks[k] = choice;
  }
  const models = await o.media.models(ctx.sessionId);
  const planned = planWorkflow(run.workflow, models, { bound: new Set(Object.keys(run.inputs)) });
  if (!planned.ok) return fail(`media_workflow: this run can no longer go on:\n- ${planned.errors.join("\n- ")}`);
  if (!o.media.ep(ctx.sessionId)) return fail("media_workflow: sign in with MIND to run media workflows (they are billed to your MIND credits)");
  // The remaining spend was confirmed with the whole graph at the start; a run that was never confirmed (it was under the line then) is
  // checked again on what is left, in case the catalog prices changed.
  const left = planned.plan.order.filter((p) => !run.done.includes(p.node.id)).reduce((a, p) => a + p.estimateUsd, 0);
  if (!run.confirmed && left > CONFIRM_OVER_USD && args.confirmed !== true) return { ok: false, output: `media_workflow: not resumed. The rest of the workflow is estimated at about ${usd(left)}, over the $${CONFIRM_OVER_USD} line. Ask the user, then resume with confirmed: true.`, meta: { contract: { status: "needs_confirmation" }, estimateUsd: left } };
  if (args.confirmed === true) run.confirmed = true;
  run.status = "running";
  delete run.at;
  return execute(o, run, planned.plan, ctx);
}

// ---------------------------------------------------------------- execution

const refsOf = (items: RunItem[]): string[] => items.map((x) => x.ref);
const isPhoto = (s: string) => /^p\d+$/.test(s);
const isJob = (s: string) => /^mj_/.test(s);

/** The outputs a reference stands for right now (a node's outputs, a bound input, or the literal). */
function itemsOf(run: RunState, ref: string, ids: ReadonlySet<string>): RunItem[] {
  const r = parseRef(ref, ids);
  if (!r) return [];
  if (r.t === "node") return run.outputs[r.id] ?? [];
  if (r.t === "input") return run.inputs[r.name] !== undefined ? [{ ref: run.inputs[r.name] }] : [];
  return [{ ref: r.t === "url" ? r.url : r.id }];
}

const fill = (prompt: string | undefined, values: Record<string, string>): string | undefined =>
  prompt?.replace(/\{\{\s*([a-z][a-z0-9_]{0,31})\s*\}\}/g, (_, k: string) => values[k] ?? "").replace(/[ \t]+/g, " ").trim();

/** One call's arguments for image_generate / video_generate: the node's settings plus the wired-in media of fan index i. */
function callArgs(p: PlannedNode, run: RunState, ids: ReadonlySet<string>, fanIdx: number, variation: number): Record<string, unknown> {
  const n = p.node;
  const m = p.model!;
  const a: Record<string, unknown> = { model: m.id };
  const prompt = fill(n.prompt, run.inputs);
  if (prompt) a.prompt = prompt;
  const one = (ref: string | undefined): string | undefined => {
    if (!ref) return undefined;
    const items = itemsOf(run, ref, ids);
    return items.length ? items[Math.min(fanIdx, items.length - 1)].ref : undefined;
  };
  const add = (photoKey: string, urlKey: string, v: string | undefined) => {
    if (!v) return;
    if (/^https:/i.test(v)) a[urlKey] = v; else a[photoKey] = v;
  };
  const addList = (photoKey: string, urlKey: string, vs: string[]) => {
    const photos = vs.filter((v) => !/^https:/i.test(v)), urls = vs.filter((v) => /^https:/i.test(v));
    if (photos.length) a[photoKey] = photos;
    if (urls.length) a[urlKey] = urls;
  };
  if (n.kind === "upscale") {
    const src = one(n.from);
    if (m.kind === "image") addList("reference_photos", "reference_image_urls", src ? [src] : []);
    else addList("source_videos", "video_urls", src ? [src] : []);
  } else {
    if (m.kind === "video") { add("start_photo", "start_image_url", one(n.start)); add("end_photo", "end_image_url", one(n.end)); }
    addList("reference_photos", "reference_image_urls", (n.references ?? []).flatMap((r) => refsOf(itemsOf(run, r, ids))));
    if (m.kind === "video") {
      const sv = one(n.source_video);
      if (sv) addList("source_videos", "video_urls", [sv]);
      const au = one(n.audio);
      if (au) a.audio_urls = [au];
    }
  }
  const pr = n.params ?? {};
  for (const k of ["aspect_ratio", "resolution", "quality", "negative_prompt", "upscale_factor"] as const) if (pr[k] !== undefined) a[k] = pr[k];
  if (pr.audio !== undefined) a.audio = pr.audio;
  if (m.kind === "video" && pr.duration !== undefined) a.duration = pr.duration;
  // Upscaling a clip: the source's length sizes the estimate (the output follows the input).
  if (m.kind === "video" && n.kind === "upscale" && pr.duration === undefined && n.from) {
    const src = run.workflow.nodes.find((x) => x.id === n.from);
    if (src?.params?.duration) a.duration = src.params.duration;
  }
  // Variations of a seeded node get neighbouring seeds, so each is different yet repeatable.
  if (pr.seed !== undefined) a.seed = pr.seed + variation;
  if (m.kind === "video") a.confirmed = true; // the whole graph's total was confirmed (or under the line) before the run started
  return a;
}

function summary(run: RunState, plan: Plan): string[] {
  const lines: string[] = [];
  for (const p of plan.order) {
    const out = run.outputs[p.node.id];
    if (!run.done.includes(p.node.id) || !out) continue;
    const what = p.node.kind === "pick" ? `picked ${out.map((x) => x.ref).join(", ")}` : `${p.model!.name} -> ${out.map((x) => x.ref).join(", ")}`;
    lines.push(`- ${p.node.id}: ${what}`);
  }
  return lines;
}

async function execute(o: MediaWorkflowOptions, run: RunState, plan: Plan, ctx: ToolContext): Promise<ToolResult> {
  const ids = new Set(run.workflow.nodes.map((n) => n.id));
  const title = run.workflow.title ?? run.workflow.name ?? "workflow";
  const total = plan.order.length;
  const shown: string[] = [];
  let spentNow = 0;
  const say = (text: string) => { try { ctx.notice?.(text); } catch { /* a listener never breaks the run */ } };
  const finish = async (status: RunState["status"], at?: string) => {
    run.status = status;
    if (at) run.at = at; else delete run.at;
    await o.store.putRun(run);
  };
  const metaOf = (extra: Record<string, unknown> = {}) => ({ runId: run.id, costUsd: spentNow, spentUsd: run.spentUsd, done: [...run.done], status: run.status, ...extra });
  const showBlock = () => (shown.length ? `\nTo show the results, put exactly these lines in your reply:\n${shown.join("\n")}` : "");

  for (const [idx, p] of plan.order.entries()) {
    const n = p.node;
    if (run.done.includes(n.id)) continue;
    if (ctx.signal?.aborted) {
      await finish("stopped", n.id);
      return { ok: false, output: `media_workflow: stopped before ${n.id} (run ${run.id}). Finished:\n${summary(run, plan).join("\n") || "- nothing"}\nSpent so far: about ${usd(run.spentUsd)}.${showBlock()}`, meta: metaOf() };
    }
    if (n.kind === "pick") {
      const options = itemsOf(run, n.from!, ids);
      if (!options.length) { await finish("failed", n.id); return { ok: false, output: `media_workflow: ${n.id} has nothing to pick from.`, meta: metaOf() }; }
      let choice = run.picks[n.id];
      if (!choice && (options.length === 1 || n.mode === "first")) choice = 1;
      if (!choice) {
        await finish("paused", n.id);
        say(`${title}: waiting for your pick at ${n.id}`);
        const opts = options.map((x, i) => `${i + 1}. ${x.ref}${x.line ? `  ${x.line}` : ""}`);
        return {
          ok: true,
          output: `media_workflow: paused at ${n.id}${n.label ? ` (${n.label})` : ""} for the user's choice (run ${run.id}). Options:\n${opts.join("\n")}\nShow the options with the lines below, ask which one to use, then call media_workflow {action: "resume", run_id: "${run.id}", picks: {"${n.id}": <number>}}. Spent so far: about ${usd(run.spentUsd)}.${showBlock() || `\nTo show the options, put exactly these lines in your reply:\n${options.map((x) => x.line).filter(Boolean).join("\n")}`}`,
          meta: metaOf({ paused: n.id, options: options.map((x) => x.ref) }),
        };
      }
      if (choice > options.length) { await finish("failed", n.id); return fail(`media_workflow: the pick for ${n.id} must be from 1 to ${options.length}`); }
      run.outputs[n.id] = [options[choice - 1]];
      run.done.push(n.id);
      continue;
    }

    const tool = p.model!.kind === "image" ? o.image : o.video;
    if (!tool) { await finish("failed", n.id); return fail(`media_workflow: ${n.id} needs image generation, which this session does not have`); }
    // Outputs this node already made in an earlier, failed attempt are kept and not paid for again.
    const prior = run.outputs[n.id] ?? [];
    const items: RunItem[] = [];
    say(`${title}: step ${idx + 1}/${total} ${n.id}${n.label ? ` (${n.label})` : ""} on ${p.model!.name}${p.count > 1 ? `, ${p.count} outputs` : ""}${p.model!.kind === "video" ? ", rendering (1-10 min)" : ""}`);
    for (let f = 0; f < p.fan; f++) {
      for (let v = 0; v < (n.n ?? 1); v++) {
        if (ctx.signal?.aborted) break;
        const k = f * (n.n ?? 1) + v;
        if (k < prior.length) { items.push(prior[k]); if (prior[k].line) shown.push(prior[k].line!); continue; }
        const r = await tool.run(callArgs(p, run, ids, f, v), ctx);
        const meta = (r.meta ?? {}) as Record<string, unknown>;
        const cost = typeof meta.costUsd === "number" ? meta.costUsd : r.ok && typeof meta.estimateUsd === "number" ? meta.estimateUsd : 0;
        run.spentUsd += cost; spentNow += cost;
        const lines = r.output.match(MD_LINE) ?? [];
        const ref = p.model!.kind === "image" ? (typeof meta.photo === "string" ? meta.photo : undefined) : (typeof meta.job === "string" ? meta.job : undefined);
        if (!r.ok || !ref || !(isPhoto(ref) || isJob(ref))) {
          // Keep what this node already made, so a resume does not pay for it twice; the node is done only when all its outputs are.
          if (items.length) run.outputs[n.id] = items;
          const stopped = ctx.signal?.aborted;
          await finish(stopped ? "stopped" : "failed", n.id);
          const why = cleanText(r.output.replace(/^(?:image_generate|video_generate): /, ""), 400);
          say(`${title}: ${stopped ? "stopped" : "failed"} at ${n.id}`);
          return {
            ok: false,
            output: `media_workflow: ${stopped ? "stopped" : "failed"} at ${n.id} (${p.model!.name}) in run ${run.id}: ${why}\nFinished before it:\n${summary(run, plan).join("\n") || "- nothing"}\nSpent so far: about ${usd(run.spentUsd)}. ${stopped ? "" : "Tell the user what failed; to retry from this step (it costs again), call media_workflow {action: \"resume\", run_id: \"" + run.id + "\"} after they agree, or change the step's model or prompt and run a new workflow."}${showBlock()}`,
            meta: metaOf({ failed: n.id }),
          };
        }
        items.push({ ref, ...(lines[0] ? { line: lines[0] } : {}) });
        shown.push(...lines);
      }
      if (ctx.signal?.aborted) break;
    }
    if (ctx.signal?.aborted) {
      if (items.length) run.outputs[n.id] = items;
      await finish("stopped", n.id);
      return { ok: false, output: `media_workflow: stopped at ${n.id} (run ${run.id}). Finished:\n${summary(run, plan).join("\n") || "- nothing"}\nSpent so far: about ${usd(run.spentUsd)}.${showBlock()}`, meta: metaOf() };
    }
    run.outputs[n.id] = items;
    run.done.push(n.id);
    await o.store.putRun(run);
  }

  await finish("done");
  const last = plan.order[plan.order.length - 1].node.id;
  say(`${title}: done`);
  return ok(
    `media_workflow: ${title} finished (run ${run.id}). Steps:\n${summary(run, plan).join("\n")}\nFinal: ${last} -> ${(run.outputs[last] ?? []).map((x) => x.ref).join(", ")}. Cost: about ${usd(run.spentUsd)} in total.${showBlock()}\nOffer to save it (action save) if the user built this workflow for this job and may want it again.`,
    metaOf(),
  );
}
