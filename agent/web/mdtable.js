// GFM pipe tables for the app's markdown renderer (web/app.js renderMarkdown: chat replies, markdown canvases, MIND docs in the
// Workspace). A table is a header row, a separator row (---, with optional alignment colons) with the same number of cells, then body
// rows until a blank line or a line with no pipe. Found Dec 5 2026: a costed plan as a markdown canvas showed its table as raw pipes.
// Built with createElement and textContent only (each cell's text goes through the renderer's own inline(), which escapes by construction).

/** One row's cells: outer pipes dropped, `\|` kept as a pipe, pipes inside `code` spans not splitting. */
export function splitRow(line) {
  let s = String(line ?? "").trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  const cells = [];
  let cur = "", code = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "\\" && s[i + 1] === "|") { cur += "|"; i++; continue; }
    if (ch === "`") code = !code;
    if (ch === "|" && !code) { cells.push(cur.trim()); cur = ""; continue; }
    cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

/** The alignments of a separator row ("left" | "center" | "right" | ""), or null when the line is not one. */
export function parseAlign(line) {
  const s = String(line ?? "").trim();
  if (!s.includes("-") || !/^\|?[\s:|-]+\|?$/.test(s)) return null;
  const cells = splitRow(s);
  if (!cells.length || cells.some((c) => !/^:?-{1,}:?$/.test(c))) return null;
  if (cells.length === 1 && !s.includes("|")) return null;
  return cells.map((c) => (c.startsWith(":") && c.endsWith(":") ? "center" : c.endsWith(":") ? "right" : c.startsWith(":") ? "left" : ""));
}

/** The table that starts at lines[i], or null: { header, align, rows, next } (next = the first line after it). */
export function tableAt(lines, i) {
  const head = lines[i], sep = lines[i + 1];
  if (typeof head !== "string" || typeof sep !== "string" || !head.includes("|")) return null;
  const align = parseAlign(sep);
  if (!align) return null;
  const header = splitRow(head);
  if (header.length !== align.length) return null;
  const rows = [];
  let j = i + 2;
  while (j < lines.length && lines[j].trim() !== "" && lines[j].includes("|")) {
    const cells = splitRow(lines[j]);
    // GFM: a short row is padded, extra cells are dropped.
    rows.push(Array.from({ length: header.length }, (_, k) => cells[k] ?? ""));
    j++;
  }
  return { header, align, rows, next: j };
}

/** The table as DOM: a scroll box (wide tables scroll sideways on a phone, the page does not) holding a <table>. */
export function buildTable(doc, t, inline) {
  const box = doc.createElement("div"); box.className = "md-table";
  const table = doc.createElement("table");
  const cell = (tag, text, k) => {
    const c = doc.createElement(tag);
    if (t.align[k]) c.className = `al-${t.align[k]}`;
    inline(c, text);
    return c;
  };
  const thead = doc.createElement("thead"), hr = doc.createElement("tr");
  t.header.forEach((text, k) => hr.append(cell("th", text, k)));
  thead.append(hr); table.append(thead);
  if (t.rows.length) {
    const tbody = doc.createElement("tbody");
    for (const r of t.rows) { const tr = doc.createElement("tr"); r.forEach((text, k) => tr.append(cell("td", text, k))); tbody.append(tr); }
    table.append(tbody);
  }
  box.append(table);
  return box;
}
