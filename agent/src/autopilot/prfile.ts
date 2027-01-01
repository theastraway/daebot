// Company autopilot v7.4: the file a draft PR commits, kept apart from the worker's summary and checked before anything is committed.
//
// Dec 7 2026 (operator, 19:15 ET): the execution lane opened draft PRs whose file was the worker's one-line prose summary, not the file:
// - theastraway/earthmind #33 committed api/_lib/auth.js as "Step 1 of 8 from the adopted Auth System Direction ... SURFACE✓ #c22 ..."
// - theastraway/hook-and-half #13 replaced docs/gtm/LAUNCH_SOCIAL_PACK.md (11 KB) with a one-line change summary.
// Two causes: the worker had to squeeze the whole file into the `body:` line of the fenced ```autopilot trailer (no code fences, 12 KB cap),
// so it wrote a summary there; and the lane branched from a hard-coded main/master (hook-and-half's default branch is another one) and
// never read the file it was replacing. Now the file travels in its own FILE block (parseFiles), the lane reads the base file from the
// repo's default branch, and validatePrFile refuses anything that is not plausibly the real file. A refused file never becomes a PR: the
// board to-do goes back for revision with the reason.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Largest file a FILE block may carry (MIND's gateway and the GitHub MCP tool both handle this comfortably). */
export const PR_FILE_MAX = 60_000;

const FILE_OPEN = /^[ \t]*<<<\s*FILE\s*:?\s*(.+?)\s*>>>[ \t]*$/;
const FILE_CLOSE = /^[ \t]*<<<\s*END\s*FILE\s*>>>[ \t]*$/;

export const normPath = (p: string): string => p.trim().replace(/^[`'"]+|[`'"]+$/g, "").replace(/^\.?\//, "").trim();

/**
 * Every FILE block of a reply: `<<<FILE path>>>` on its own line, the whole file, then `<<<END FILE>>>` on its own line. Sentinel lines,
 * not code fences, so a file that itself has fences (a Markdown doc, a README) survives intact. A block that is never closed is dropped:
 * a cut-off file must not be committed. EDIT blocks (`<<<EDIT path>>>` ... `<<<END EDIT>>>`, see parseHunks) are lifted out the same way.
 */
export function parseFiles(text: string): { files: Map<string, string>; edits: Map<string, string>; rest: string } {
  const files = new Map<string, string>();
  const edits = new Map<string, string>();
  const rest: string[] = [];
  const lines = (text ?? "").replace(/\r/g, "").split("\n");
  for (let n = 0; n < lines.length; n++) {
    const m = FILE_OPEN.exec(lines[n]);
    const e = m ? null : EDIT_OPEN.exec(lines[n]);
    if (!m && !e) { rest.push(lines[n]); continue; }
    const close = m ? FILE_CLOSE : EDIT_CLOSE;
    let end = -1;
    for (let k = n + 1; k < lines.length; k++) if (close.test(lines[k])) { end = k; break; }
    if (end < 0) { rest.push(...lines.slice(n)); break; }
    const body = lines.slice(n + 1, end).join("\n");
    if (m && body.length <= PR_FILE_MAX) files.set(normPath(m[1]), body.endsWith("\n") || !body ? body : `${body}\n`);
    if (e && body.length <= PR_FILE_MAX) { const k = normPath(e[1]); edits.set(k, edits.has(k) ? `${edits.get(k)}\n${body}` : body); }
    n = end;
  }
  return { files, edits, rest: rest.join("\n") };
}

// ------------------------------------------------------------------------------------------------ targeted edits (Jan 1 2027)
// theastraway/wick-and-edge #18 (Jan 1 2027): to add one article the worker rewrote the whole 46 KB src/content/articles.ts, and the
// copy it rewrote from was cut: MIND's MCP gateway returns at most 20,000 characters of a tool result, so get_file_contents showed the
// bot (and the lane) less than half the file. The PR dropped Lesson 4, dozens of paragraphs and the exported articleBySlug /
// articleWordCount, and the Vercel build failed. The size check passed because the file grew overall. Now an existing file is changed
// by SEARCH/REPLACE hunks the lane applies to the WHOLE base file (read with max_text past the 20k cap), and guardPrChange refuses a
// change that deletes more than 20% of the file's lines or removes an export.

const EDIT_OPEN = /^[ \t]*<<<\s*EDIT\s*:?\s*(.+?)\s*>>>[ \t]*$/;
const EDIT_CLOSE = /^[ \t]*<<<\s*END\s*EDIT\s*>>>[ \t]*$/;
const H_SEARCH = /^[ \t]*<{5,}\s*SEARCH\s*$/;
const H_SPLIT = /^[ \t]*={5,}\s*$/;
const H_REPLACE = /^[ \t]*>{5,}\s*REPLACE\s*$/;

/** An existing file larger than this is never rewritten whole: the worker sends EDIT hunks (a model's whole-file copy drifts and cuts). */
export const WHOLE_FILE_MAX = 12_000;
/** The most of an existing file's lines one change may delete, unless the task says the file is being cut down on purpose. */
export const DELETE_MAX_RATIO = 0.2;

export interface Hunk { search: string; replace: string }

/** The SEARCH/REPLACE hunks of one EDIT block body. undefined: the body is malformed (a hunk not closed, no hunks at all). */
export function parseHunks(body: string): Hunk[] | undefined {
  const lines = (body ?? "").replace(/\r/g, "").split("\n");
  const out: Hunk[] = [];
  for (let n = 0; n < lines.length; n++) {
    if (!lines[n].trim()) continue;
    if (!H_SEARCH.test(lines[n])) return undefined;
    const split = lines.findIndex((l, k) => k > n && H_SPLIT.test(l));
    const end = split < 0 ? -1 : lines.findIndex((l, k) => k > split && H_REPLACE.test(l));
    if (split < 0 || end < 0) return undefined;
    out.push({ search: lines.slice(n + 1, split).join("\n"), replace: lines.slice(split + 1, end).join("\n") });
    n = end;
  }
  return out.length ? out : undefined;
}

const count = (hay: string, needle: string): number => { let c = 0; for (let i = hay.indexOf(needle); i >= 0; i = hay.indexOf(needle, i + 1)) c++; return c; };

/**
 * Applies the hunks to the whole base file, in order. Each SEARCH must be non-empty and match the current text exactly once (a second
 * try ignores trailing spaces on each line); anything else refuses the whole edit, so nothing half-applied is ever committed.
 */
export function applyHunks(path: string, base: string, hunks: Hunk[]): { ok: true; content: string } | { ok: false; why: string } {
  let cur = base.replace(/\r/g, "");
  for (const [i, h] of hunks.entries()) {
    const at = `${path} edit ${i + 1} of ${hunks.length}`;
    if (!h.search.trim()) return { ok: false, why: `${at} has an empty SEARCH: copy the exact existing lines to replace (to add text, search for the line it goes next to and repeat that line in REPLACE)` };
    let search = h.search, text = cur;
    let c = count(text, search);
    if (c === 0) {
      const trimEnd = (s: string) => s.split("\n").map((l) => l.replace(/[ \t]+$/, "")).join("\n");
      if (count(trimEnd(cur), trimEnd(search)) === 1) { text = trimEnd(cur); search = trimEnd(search); c = 1; }
    }
    if (c === 0) return { ok: false, why: `${at}: its SEARCH text is not in the file on the default branch (copy it exactly, character for character)` };
    if (c > 1) return { ok: false, why: `${at}: its SEARCH text appears ${c} times in the file; include more surrounding lines so it matches once` };
    cur = text.replace(search, () => h.replace);
  }
  return { ok: true, content: cur.endsWith("\n") || !cur ? cur : `${cur}\n` };
}

/** The names a JavaScript / TypeScript module exports (declarations, export lists, default). Empty for other languages. */
export function exportedNames(path: string, content: string): Set<string> {
  const out = new Set<string>();
  if (!["js", "mjs", "cjs", "jsx", "ts", "mts", "cts", "tsx"].includes(ext(path))) return out;
  const src = content.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  for (const m of src.matchAll(/^\s*export\s+(?:declare\s+)?(?:default\s+)?(?:async\s+)?(?:abstract\s+)?(?:function\*?|const|let|var|class|interface|type|enum|namespace)\s+([A-Za-z_$][\w$]*)/gm)) out.add(m[1]);
  for (const m of src.matchAll(/^\s*export\s+(?:type\s+)?\{([^}]*)\}/gm)) for (const part of m[1].split(",")) { const n = /(?:\bas\s+)?([A-Za-z_$][\w$]*)\s*$/.exec(part.trim()); if (n && n[1] !== "type") out.add(n[1]); }
  if (/^\s*export\s+default\b/m.test(src)) out.add("default");
  return out;
}

/** Lines of the base that the new file no longer has (as a multiset, so a duplicated line removed once counts once). Blank lines skipped. */
export function deletedLines(base: string, content: string): string[] {
  const left = new Map<string, number>();
  for (const l of content.split("\n")) { const k = l.trim(); if (k) left.set(k, (left.get(k) ?? 0) + 1); }
  const gone: string[] = [];
  for (const l of base.split("\n")) {
    const k = l.trim();
    if (!k) continue;
    const n = left.get(k) ?? 0;
    if (n > 0) left.set(k, n - 1); else gone.push(k);
  }
  return gone;
}

/** The base file as GitHub's MCP get_file_contents returns it through MIND's gateway ("successfully downloaded text file (SHA: x)\n..."). */
export function parseFileContents(text: string): { sha?: string; content: string } | undefined {
  const m = /^successfully downloaded (?:text|binary)? ?file \(SHA: ([0-9a-f]{7,40})\)\r?\n?/i.exec(text ?? "");
  if (m) return { sha: m[1], content: text.slice(m[0].length) };
  try {
    const j = JSON.parse(text) as { sha?: string; content?: string; encoding?: string; type?: string };
    if (j && typeof j.content === "string" && (j.type === undefined || j.type === "file")) return { sha: j.sha, content: j.encoding === "base64" ? Buffer.from(j.content, "base64").toString("utf8") : j.content };
  } catch { /* not JSON */ }
  return undefined;
}

/** A not-found answer from get_file_contents: the file is new on that branch. */
export const isNotFound = (text: string): boolean => /does not exist|not found|404|does not point to a file/i.test(text ?? "");

const ext = (path: string): string => (/\.([a-z0-9]+)$/i.exec(path)?.[1] ?? "").toLowerCase();
export const CODE_EXT = new Set(["js", "mjs", "cjs", "jsx", "ts", "mts", "cts", "tsx", "py", "json", "yml", "yaml", "go", "rs", "rb", "java", "kt", "swift", "php", "sh", "bash", "css", "scss", "sql", "toml", "html", "vue", "svelte", "c", "h", "cpp", "cs"]);

/** The citation markers the bots put on verified claims in their write-ups (SURFACE✓ #c22, MIND✓ #c20). They never belong in a file. */
export const CITATION_MARK = /\b(?:SURFACE|MIND|WEB|REPO|SOURCE)\s?✓|✓\s?#c\d+/;

/**
 * True when a "code" file reads like a write-up: a few long lines of sentences. The parsers below catch most of it; this catches the
 * languages we cannot parse here (and YAML, where a sentence is a valid scalar).
 */
export function looksLikeProse(content: string): boolean {
  const lines = content.split("\n").map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return false;
  // Jan 1 2027: a sentence inside a string literal is data in code (a content module such as wick-and-edge's articles.ts is mostly
  // quoted paragraphs), not a write-up committed in place of the file
  const quoted = (l: string) => /^(?:[\w$]+\s*:\s*)?["'`].*["'`]\s*[,;)\]]?\s*$/.test(l);
  const sentencey = (l: string) => !quoted(l) && l.split(/\s+/).length >= 12 && (l.match(/[a-z0-9)\]]\.\s+[A-Z(]/g) ?? []).length >= 1 && !/[;{}]\s*$/.test(l);
  const prose = lines.filter(sentencey).length;
  return lines.length <= 3 ? prose >= 1 : prose / lines.length > 0.5;
}

/** A YAML document that is a mapping or a sequence (a bare sentence is valid YAML, a config file is not a sentence). */
function yamlShaped(content: string): boolean {
  const lines = content.split("\n").filter((l) => l.trim() && !/^\s*#/.test(l) && !/^\s*(---|\.\.\.)\s*$/.test(l));
  if (!lines.length) return false;
  const KEY = /^\s*(?:-\s+)?["']?[A-Za-z0-9_.$@/-]+(?:\s[A-Za-z0-9_.-]+){0,3}["']?\s*:(?:\s|$)/;
  const LIST = /^\s*-(?:\s|$)/;
  if (!KEY.test(lines[0]) && !LIST.test(lines[0])) return false;
  const structural = lines.filter((l) => KEY.test(l) || LIST.test(l) || /^\s+\S/.test(l)).length;
  return structural / lines.length >= 0.8;
}

export interface SyntaxResult { ok: boolean; why?: string; skipped?: boolean }
export type SyntaxCheck = (path: string, content: string) => SyntaxResult;

const firstLine = (s: string) => s.split("\n").map((l) => l.trim()).find((l) => /error/i.test(l)) ?? s.trim().split("\n")[0] ?? "";

/** True when this process is bun (bun test, bun run, or the `bun build --compile` daebot binary), not node. */
const isBun = typeof (process.versions as Record<string, string | undefined>).bun === "string";

/**
 * The binary that runs `--check`. Under node it is this process. Under bun it must be the `node` on PATH: bun has no node-style
 * `--check`, and in the compiled daebot binary process.execPath is daebot itself, so spawning it would start the CLI. Every valid
 * file was refused that way (`bun test` failed "v7.4 guard: real code and config parse" from PR #622 on). No node on PATH: the
 * spawn fails and the check is skipped, not failed.
 */
export const nodeForCheck = (): string => (isBun ? "node" : process.execPath);

/** bun's transpiler as a TypeScript type-stripper (throws on a parse error), or undefined outside bun. */
const bunStripTypes = (): ((s: string) => string) | undefined => {
  const B = (globalThis as { Bun?: { Transpiler: new (o: { loader: string }) => { transformSync: (s: string) => string } } }).Bun;
  if (!B?.Transpiler) return undefined;
  const t = new B.Transpiler({ loader: "ts" });
  return (s) => t.transformSync(s);
};

/**
 * Parses the file with the real tools on this machine: `node --check` for JavaScript (TypeScript first stripped of its types by node's
 * own stripTypeScriptTypes), `python3 -m py_compile` for Python, JSON.parse, and a YAML shape check. A language we cannot parse here,
 * or a missing python3, is skipped (the prose check still runs).
 */
export const checkSyntax: SyntaxCheck = (path, content) => {
  const e = ext(path);
  if (e === "json") { try { JSON.parse(content); return { ok: true }; } catch (err) { return { ok: false, why: `not valid JSON (${String((err as Error).message).slice(0, 100)})` }; } }
  if (e === "yml" || e === "yaml") return yamlShaped(content) ? { ok: true } : { ok: false, why: "not a YAML mapping or list (it reads as plain text)" };
  if (!["js", "mjs", "cjs", "ts", "mts", "cts", "py"].includes(e)) return { ok: true, skipped: true };
  let src = content;
  if (["ts", "mts", "cts"].includes(e)) {
    // node:module stripTypeScriptTypes (node >= 22.13). Unavailable: skipped, not failed.
    let strip: ((s: string) => string) | undefined;
    try { strip = (process as unknown as { getBuiltinModule?: (n: string) => { stripTypeScriptTypes?: (s: string) => string } }).getBuiltinModule?.("node:module")?.stripTypeScriptTypes; } catch { strip = undefined; }
    // Under bun (bun test, or the bun-compiled daebot binary) node:module has no stripTypeScriptTypes: bun's own transpiler strips the
    // types instead and throws on a parse error, the same contract.
    if (!strip) strip = bunStripTypes();
    if (!strip) return { ok: true, skipped: true };
    try { src = strip(content); } catch (err) { return { ok: false, why: `not valid TypeScript (${String((err as Error).message).split("\n")[0].slice(0, 120)})` }; }
  }
  const dir = mkdtempSync(join(tmpdir(), "ap-prfile-"));
  try {
    if (e === "py") {
      const f = join(dir, "check.py");
      writeFileSync(f, src);
      const r = spawnSync("python3", ["-m", "py_compile", f], { encoding: "utf8", timeout: 15_000 });
      if (r.error) return { ok: true, skipped: true };
      return r.status === 0 ? { ok: true } : { ok: false, why: `not valid Python (${firstLine(r.stderr || r.stdout).slice(0, 120)})` };
    }
    // An explicit .cjs / .mjs for each try: node 22's --check on a plain .js that fails as CommonJS retries it as an ES module and
    // exits 0 even when that parse fails too (seen on 22.18 with a broken `export function f( {`). Ambiguous files try both.
    const kinds = e === "cjs" || e === "cts" ? ["cjs"] : e === "mjs" || e === "mts" ? ["mjs"] : /^\s*(?:import|export)\b/m.test(src) ? ["mjs", "cjs"] : ["cjs", "mjs"];
    let why = "";
    for (const k of kinds) {
      const f = join(dir, `check.${k}`);
      writeFileSync(f, src);
      const r = spawnSync(nodeForCheck(), ["--check", f], { encoding: "utf8", timeout: 15_000 });
      if (r.error) return { ok: true, skipped: true };
      if (r.status === 0) return { ok: true };
      why ||= firstLine(r.stderr || r.stdout);
    }
    return { ok: false, why: `not valid ${["ts", "mts", "cts"].includes(e) ? "TypeScript" : "JavaScript"} (${why.slice(0, 120)})` };
  } finally { rmSync(dir, { recursive: true, force: true }); }
};

export interface PrFileCheck {
  path: string;
  /** the new file, as the PR would commit it */
  content: string;
  /** the file on the base branch, when it exists there (undefined: a new file) */
  base?: string;
  /** the base text was cut off by the gateway, so the real file is at least this long */
  baseTruncated?: boolean;
  /** the step's title and the board to-do's title: "delete", "remove the file", "replace with a stub" allow a big shrink */
  task?: string;
  /** Jan 1 2027: the content came from the worker's whole-file FILE block (not EDIT hunks the lane applied to the whole base) */
  wholeFile?: boolean;
}

/** A shrink is allowed only when the task says the file is being cut down on purpose. */
const SHRINK_OK = /\b(delete|remove (?:the )?(?:file|contents?)|empty (?:the )?file|truncate|stub (?:it )?out|replace (?:it |the file )?with a stub|strip (?:it )?down)\b/i;

/**
 * Whether the file may be committed. Refused, with the reason the worker reads on its revision:
 * - it carries the bots' citation markers (SURFACE✓, MIND✓): a write-up, not the file
 * - a code or config file that does not parse (node --check, py_compile, JSON.parse, YAML shape) or reads as sentences
 * - an edit that cuts the existing file by more than 70%, or to under 5 lines, unless the task says so
 * - (Jan 1 2027) an edit that deletes more than 20% of the existing file's lines, or removes an exported name, unless the task says so
 * - (Jan 1 2027) any change to an existing file the lane could not read whole, and a whole-file rewrite of an existing file over
 *   WHOLE_FILE_MAX characters (it must come as EDIT hunks)
 */
export function validatePrFile(c: PrFileCheck, syntax: SyntaxCheck = checkSyntax): { ok: true } | { ok: false; why: string } {
  const content = c.content ?? "";
  if (!content.trim()) return { ok: false, why: `${c.path} is empty` };
  if (CITATION_MARK.test(content)) return { ok: false, why: `${c.path} contains the citation markers of a write-up (SURFACE✓ / MIND✓ #c..): the summary was committed instead of the file` };
  const e = ext(c.path);
  if (CODE_EXT.has(e)) {
    const s = syntax(c.path, content);
    if (!s.ok) return { ok: false, why: `${c.path} is ${s.why ?? "not valid code"}` };
    if (looksLikeProse(content)) return { ok: false, why: `${c.path} reads as prose sentences, not ${e} code` };
  }
  if (c.base !== undefined && c.baseTruncated) return { ok: false, why: `${c.path} on the default branch is longer than the autopilot could read, so the change cannot be checked against the whole file: nothing is committed` };
  if (c.base !== undefined && c.wholeFile && c.base.length > WHOLE_FILE_MAX) return { ok: false, why: `${c.path} is ${c.base.length} characters, too long to rewrite whole (a rewritten copy drops parts of it): send the change as SEARCH/REPLACE hunks in an EDIT block (<<<EDIT ${c.path}>>> ... <<<END EDIT>>>)` };
  if (c.base !== undefined && c.base.trim() && !SHRINK_OK.test(c.task ?? "")) {
    const was = c.base.length, now = content.length;
    const wasLines = c.base.split("\n").filter((l) => l.trim()).length;
    const nowLines = content.split("\n").filter((l) => l.trim()).length;
    if (now < was * 0.3) return { ok: false, why: `${c.path} would shrink from ${was} to ${now} characters (over 70% cut)${c.baseTruncated ? ", and the existing file is longer still" : ""}: write the whole edited file, not a summary of the edit` };
    if (wasLines >= 5 && nowLines < 5) return { ok: false, why: `${c.path} would go from ${wasLines} lines to ${nowLines}: write the whole edited file, not a summary of the edit` };
  }
  if (c.base !== undefined && c.base.trim() && !SHRINK_OK.test(c.task ?? "")) {
    const baseLines = c.base.split("\n").filter((l) => l.trim()).length;
    const gone = deletedLines(c.base, content);
    if (baseLines >= 10 && gone.length > baseLines * DELETE_MAX_RATIO) return { ok: false, why: `${c.path}: the change deletes ${gone.length} of its ${baseLines} lines (over ${Math.round(DELETE_MAX_RATIO * 100)}%), e.g. "${gone[0].slice(0, 80)}": change only what the task needs and keep everything else` };
    const now = exportedNames(c.path, content);
    const lost = [...exportedNames(c.path, c.base)].filter((n) => !now.has(n) && !new RegExp(`\\b${n.replace(/\$/g, "\\$")}\\b`).test(c.task ?? ""));
    if (lost.length) return { ok: false, why: `${c.path}: the change removes the export${lost.length === 1 ? "" : "s"} ${lost.slice(0, 5).join(", ")} that other files may import: keep ${lost.length === 1 ? "it" : "them"}` };
  }
  return { ok: true };
}
