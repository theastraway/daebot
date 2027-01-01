// Draws a real file in the Workspace (canvas.js): a PDF page by page (pdf.js, vendored), a picture, a CSV as a table, markdown, JSON or text.
// The file's bytes come from the chat's own attachments; nothing in a file ever runs in this page. An html or svg file is drawn by canvas.js
// in the same sandboxed frame a canvas gets. Built with createElement and textContent only.

const MAX_TEXT = 400_000, MAX_ROWS = 2000, MAX_COLS = 60;

/** How a file is shown: pdf | image | frame (html, svg) | markdown | table | text | none (download only). */
export function fileView(mime) {
  const m = String(mime || "").toLowerCase();
  if (m === "application/pdf") return "pdf";
  if (/^image\/(?:png|jpeg|gif|webp)$/.test(m)) return "image";
  if (m === "text/html" || m === "image/svg+xml") return "frame";
  if (m === "text/markdown") return "markdown";
  if (m === "text/csv") return "table";
  if (m === "application/json" || m.startsWith("text/")) return "text";
  return "none";
}

/** What kind of file it is, in words, for the bar and the chat card. */
export function fileKind(f) {
  const ext = /\.([a-z0-9]{1,5})$/i.exec(String(f?.name || ""));
  const kind = fileView(f?.mime) === "pdf" ? "PDF" : fileView(f?.mime) === "image" ? "Picture" : ext ? ext[1].toUpperCase() : "File";
  return f?.pages ? `${kind} · ${f.pages} page${f.pages === 1 ? "" : "s"}` : kind;
}

/** CSV or TSV text as rows (quotes, doubled quotes and newlines inside quotes handled). */
export function csvRows(text, max = MAX_ROWS + 1) {
  const t = String(text ?? "").replace(/^\uFEFF/, ""), head = t.slice(0, t.indexOf("\n") === -1 ? undefined : t.indexOf("\n"));
  const count = (c) => head.split(c).length - 1;
  const sep = count("\t") > count(",") ? "\t" : count(";") > count(",") ? ";" : ",";
  const rows = []; let row = [], cell = "", q = false;
  for (let i = 0; i < t.length && rows.length < max; i++) {
    const c = t[i];
    if (q) { if (c === '"') { if (t[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; continue; }
    if (c === '"' && cell === "") q = true;
    else if (c === sep) { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && t[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
    else cell += c;
  }
  if (rows.length < max && (cell !== "" || row.length)) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.length > 1 || r[0] !== "");
}

let pdfjs;
const loadPdfjs = () => (pdfjs ??= import("/vendor/pdfjs/pdf.min.mjs").then((m) => { m.GlobalWorkerOptions.workerSrc = "/vendor/pdfjs/pdf.worker.min.mjs"; return m; }).catch((e) => { pdfjs = undefined; throw e; }));

/** Draws the PDF into `stage`. Returns a function that stops it and frees its memory. */
async function drawPdf({ stage, data, h, alive }) {
  const lib = await loadPdfjs();
  const task = lib.getDocument({ data, standardFontDataUrl: "/vendor/pdfjs/standard_fonts/", wasmUrl: "/vendor/pdfjs/wasm/", useWasm: false, isEvalSupported: false });
  const doc = await task.promise;
  if (!alive()) { void task.destroy(); return () => {}; }
  const wrap = h("div", "fv-pdf"), bar = h("div", "fv-bar"), scroll = h("div", "fv-scroll");
  scroll.tabIndex = 0; scroll.setAttribute("aria-label", "Pages");
  const where = h("label", "fv-where"), pageIn = document.createElement("input");
  pageIn.className = "fv-page-in"; pageIn.type = "text"; pageIn.inputMode = "numeric"; pageIn.value = "1"; pageIn.setAttribute("aria-label", "Go to page"); pageIn.title = "Type a page number and press Enter";
  where.append("Page", pageIn, `of ${doc.numPages}`);
  const btn = (text, label) => { const b = h("button", "cv-tbtn", text); b.type = "button"; b.setAttribute("aria-label", label); b.title = label; return b; };
  const out = btn("−", "Zoom out"), pct = h("span", "fv-pct", ""), inn = btn("+", "Zoom in"), fit = btn("Fit width", "Fit the page to the width");
  const up = btn("Previous", "Previous page"), down = btn("Next", "Next page");
  bar.append(where, up, down, h("span", "fv-gap"), out, pct, inn, fit);
  up.hidden = down.hidden = doc.numPages < 2; pageIn.disabled = doc.numPages < 2;
  wrap.append(bar, scroll); stage.replaceChildren(wrap);
  const first = await doc.getPage(1), base = first.getViewport({ scale: 1 });
  let zoom = 1, stopped = false, gen = 0;
  const pages = [];
  const fitScale = (vp) => Math.max(0.1, Math.min(1.6, (scroll.clientWidth - 32) / vp.width)); // never blown up past a comfortable size on a wide screen
  const size = (p) => { const s = fitScale(p.base) * zoom; p.scale = s; p.box.style.width = `${Math.floor(p.base.width * s)}px`; p.box.style.height = `${Math.floor(p.base.height * s)}px`; p.box.style.setProperty("--total-scale-factor", String(s)); };
  for (let n = 1; n <= doc.numPages; n++) {
    const box = h("div", "fv-page"); box.setAttribute("aria-label", `Page ${n}`);
    const p = { n, box, base, scale: 1, drawn: 0, page: n === 1 ? first : null };
    size(p); pages.push(p); scroll.append(box);
  }
  async function draw(p) {
    const g = gen; if (p.drawn === g + 1 || stopped) return;
    p.drawn = g + 1;
    try {
      p.page ??= await doc.getPage(p.n);
      if (stopped || g !== gen) return;
      p.base = p.page.getViewport({ scale: 1 }); size(p);
      const vp = p.page.getViewport({ scale: p.scale });
      const dpr = Math.min(window.devicePixelRatio || 1, Math.sqrt(16_000_000 / (vp.width * vp.height))); // phones refuse larger canvases
      const c = document.createElement("canvas"); c.width = Math.floor(vp.width * dpr); c.height = Math.floor(vp.height * dpr);
      await p.page.render({ canvas: c, viewport: vp, transform: dpr === 1 ? undefined : [dpr, 0, 0, dpr, 0, 0] }).promise;
      if (stopped || g !== gen) return;
      const text = h("div", "textLayer"); // the page's words, invisible over the picture, so they can be selected and copied
      p.box.replaceChildren(c, text);
      await new lib.TextLayer({ textContentSource: p.page.streamTextContent(), container: text, viewport: vp }).render().catch(() => {});
    } catch (e) { if (!stopped && g === gen) p.box.replaceChildren(h("p", "cv-empty", `Page ${p.n} could not be drawn.`)); }
  }
  const near = new Set();
  const io = new IntersectionObserver((es) => { for (const e of es) { const p = pages[Number(e.target.dataset.i)]; if (e.isIntersecting) { near.add(p); void draw(p); } else { near.delete(p); if (pages.length > 12) { p.drawn = 0; p.box.replaceChildren(); } } } }, { root: scroll, rootMargin: "800px 0px" });
  pages.forEach((p, i) => { p.box.dataset.i = String(i); io.observe(p.box); });
  const again = () => { gen++; pct.textContent = `${Math.round(fitScale(base) * zoom * 100)}%`; pages.forEach(size); for (const p of near) void draw(p); };
  const to = (z) => { const at = scroll.scrollTop / Math.max(1, scroll.scrollHeight); zoom = Math.max(0.25, Math.min(5, z)); again(); scroll.scrollTop = at * scroll.scrollHeight; };
  out.addEventListener("click", () => to(zoom / 1.25)); inn.addEventListener("click", () => to(zoom * 1.25)); fit.addEventListener("click", () => to(1));
  const pageAt = () => { const mid = scroll.scrollTop + scroll.clientHeight / 2; let n = 1; for (const p of pages) if (p.box.offsetTop - scroll.offsetTop <= mid) n = p.n; return n; };
  const mark = () => { const n = pageAt(); if (document.activeElement !== pageIn) pageIn.value = String(n); up.disabled = n <= 1; down.disabled = n >= doc.numPages; };
  const toPage = (n) => { const p = pages[Math.max(1, Math.min(doc.numPages, n)) - 1]; scroll.scrollTop = p.box.offsetTop - scroll.offsetTop - 12; mark(); };
  up.addEventListener("click", () => toPage(pageAt() - 1)); down.addEventListener("click", () => toPage(pageAt() + 1));
  const typed = () => { const n = parseInt(pageIn.value, 10); if (n) toPage(n); pageIn.value = String(pageAt()); };
  pageIn.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); typed(); pageIn.select(); } });
  pageIn.addEventListener("focus", () => pageIn.select()); pageIn.addEventListener("blur", typed);
  scroll.addEventListener("keydown", (e) => { const by = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0; if (by && scroll.scrollWidth <= scroll.clientWidth) { e.preventDefault(); toPage(pageAt() + by); } });
  scroll.addEventListener("scroll", mark, { passive: true }); mark();
  let width = scroll.clientWidth, timer = 0;
  const ro = new ResizeObserver(() => { if (Math.abs(scroll.clientWidth - width) < 4) return; width = scroll.clientWidth; clearTimeout(timer); timer = setTimeout(again, 120); });
  ro.observe(scroll);
  pct.textContent = `${Math.round(fitScale(base) * 100)}%`;
  return () => { stopped = true; gen++; clearTimeout(timer); io.disconnect(); ro.disconnect(); void task.destroy(); };
}

function table(h, text) {
  const rows = csvRows(text), cut = rows.length > MAX_ROWS, box = h("div", "md-table fv-table"), t = h("table");
  const line = (r, tag) => { const tr = h("tr"); for (const c of r.slice(0, MAX_COLS)) tr.append(h(tag, "", c)); return tr; };
  if (rows.length) { const th = h("thead"); th.append(line(rows[0], "th")); const tb = h("tbody"); for (const r of rows.slice(1, MAX_ROWS)) tb.append(line(r, "td")); t.append(th, tb); }
  box.append(t);
  const out = h("div", "cv-doc"); out.append(box);
  if (cut) out.append(h("p", "cv-empty", `The first ${MAX_ROWS} rows. Download the file for all of them.`));
  return out;
}

/** Draws a file into the stage. `data` is its bytes (ArrayBuffer). Returns what stops it. */
export async function drawFile({ stage, file, data, h, renderMarkdown, alive = () => true }) {
  const view = fileView(file.mime), none = () => {};
  if (view === "pdf") return drawPdf({ stage, data: new Uint8Array(data), h, alive });
  if (view === "image") {
    const src = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(new Blob([data], { type: file.mime })); });
    if (!alive()) return none;
    const box = h("div", "fv-image"), img = document.createElement("img"); img.src = src; img.alt = file.title || file.name;
    img.addEventListener("click", () => box.classList.toggle("is-full")); // actual size and back
    box.append(img); stage.replaceChildren(box); return none;
  }
  if (view === "none") { stage.replaceChildren(h("p", "cv-empty", `${file.name} has no preview here. Use Download to open it on this device.`)); return none; }
  let text = new TextDecoder().decode(data);
  if (view === "table") { stage.replaceChildren(table(h, text)); return none; }
  const cut = text.length > MAX_TEXT; if (cut) text = text.slice(0, MAX_TEXT);
  const doc = h("article", view === "markdown" ? "cv-doc md" : "cv-doc");
  if (view === "markdown") doc.append(renderMarkdown(text));
  else { if (file.mime === "application/json" && !cut) try { text = JSON.stringify(JSON.parse(text), null, 2); } catch { /* shown as written */ } doc.append(h("pre", "fv-text", text)); }
  if (cut) doc.append(h("p", "cv-empty", "The start of a long file. Download it for the rest."));
  stage.replaceChildren(doc);
  return none;
}
