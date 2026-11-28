// Pages on the editing page. The paper is one continuous flow; this plugin measures it and inserts a non-editable gap (the page's bottom margin,
// the space between sheets and the next top margin) wherever a page ends, so text never crosses a page edge. Gaps are decorations: they are
// not in the document, so RASH, the history, collaboration and every export are untouched.
// The sheet (see Workspace) carries the geometry: data-page-hc (content height of one page) and data-page-pitch (page + space between), in px.
// A style with columns after page 1 (Style.page.rest) also sets data-page-strip, -cols and -colgap: see placeColumns.
import { Plugin, PluginKey } from "prosemirror-state";
import { Decoration, DecorationSet, type EditorView } from "prosemirror-view";
import { DOMSerializer, type Node as PMNode } from "prosemirror-model";

/** notes: the footnotes (ids of their doc-endnote items) set at the foot of the page that ends here; foot: from the gap's bottom edge up to that page's text bottom, in px. */
export type Gap = { pos: number; h: number; notes?: string[]; foot?: number };
/** gaps: where the pages end. cut: with columns, the position where page 2's text starts (blocks before it span the columns); -1 until measured. */
/** tail: the notes of the last page, and the padding that pushes them down to its text bottom. */
export type Pages = { gaps: Gap[]; cut: number; tail?: { notes: string[]; pad: number } };
export const paginationKey = new PluginKey<Pages>("pagination");

// A paragraph is split between lines and a table taller than a page between rows; everything else moves whole to the next page. shortcut: a list, code block or image taller than a page overflows it.
const LEAF = "p, h1, figure, ul, ol, pre, blockquote";
const gapDom = (h: number, row: boolean, notes?: () => HTMLElement, foot = 0) => () => {
  const d = document.createElement(row ? "tr" : "div");
  d.className = "page-gap";
  d.contentEditable = "false";
  d.style.cssText = `display:block;position:relative;height:${h}px;pointer-events:none;user-select:none`;
  if (notes) { const n = notes(); n.style.cssText = `position:absolute;left:0;right:0;bottom:${foot}px`; d.append(n); }
  return d;
};

/** The footnotes of a page as the class sets them: a short rule, then each note with its raised number. The notes' text is the doc-endnote items' (read-only copies). */
function noteBox(doc: PMNode, ids: string[]) {
  const nums = new Map<string, number>(), items = new Map<string, PMNode>();
  doc.descendants((n) => {
    if (n.type.name === "list_item" && n.attrs.id) items.set(n.attrs.id, n);
    const href = n.isText ? String(n.marks.find((m) => m.type.name === "link")?.attrs.href ?? "") : "";
    if (href.startsWith("#fn-") && !nums.has(href.slice(1))) nums.set(href.slice(1), nums.size + 1);
  });
  const box = document.createElement("div"), ser = DOMSerializer.fromSchema(doc.type.schema);
  box.className = "page-notes";
  for (const id of ids) {
    const row = document.createElement("div"), sup = document.createElement("sup"), p = items.get(id)?.firstChild;
    row.className = "p-note"; sup.textContent = String(nums.get(id) ?? "");
    row.append(sup, p ? ser.serializeFragment(p.content) : "");
    box.append(row);
  }
  return box;
}

const SEP = 8; // px: the rule above a page's first note and the gap under it
/** The height of each note as it will be set at the page foot: a hidden copy in the text's width, with the style's own .p-note look. */
function noteHeights(root: HTMLElement, ids: Set<string>, z: number) {
  const box = document.createElement("div"), hs = new Map<string, number>();
  box.className = "paper-pdf page-notes";
  box.style.cssText = `position:absolute;left:0;top:0;width:${parseFloat(getComputedStyle(root).width)}px;visibility:hidden;pointer-events:none`;
  const rows = [...ids].map((id) => {
    const li = root.querySelector(`li[id="${id}"]`), row = document.createElement("div");
    row.className = "p-note"; row.innerHTML = `<sup>1</sup>${li?.querySelector("p")?.innerHTML ?? ""}`;
    box.append(row); return [id, row] as const;
  });
  root.parentElement!.append(box);
  try { for (const [id, row] of rows) hs.set(id, row.getBoundingClientRect().height / z); } finally { box.remove(); }
  return hs;
}

/** The blocks that lie wholly before `cut` (all of them when it is not known yet): in a multicolumn sheet these span the columns, which is page 1. */
function spanners(doc: PMNode, cut: number) {
  const out: [number, number][] = [], end = cut < 0 ? doc.content.size : cut;
  doc.descendants((n, pos) => {
    if (pos >= end || !n.isBlock) return false;
    if (pos + n.nodeSize <= end) { out.push([pos, pos + n.nodeSize]); return false; }
    return true; // holds the cut: its children before it span, the rest are in columns
  });
  return out;
}

export const pagination = () => new Plugin<Pages>({
  key: paginationKey,
  state: {
    init: () => ({ gaps: [], cut: -1 }),
    apply: (tr, v) => tr.getMeta(paginationKey) ?? (tr.docChanged ? { gaps: v.gaps.map((g) => ({ ...g, pos: tr.mapping.map(g.pos) })), tail: v.tail, cut: v.cut < 0 ? v.cut : tr.mapping.map(v.cut) } : v),
  },
  props: {
    decorations: (state) => {
      const { gaps, cut, tail } = paginationKey.getState(state)!;
      return DecorationSet.create(state.doc, [
        ...gaps.map((g) => Decoration.widget(Math.min(g.pos, state.doc.content.size), gapDom(g.h, state.doc.resolve(Math.min(g.pos, state.doc.content.size)).parent.type.name === "table", g.notes && (() => noteBox(state.doc, g.notes!)), g.foot), { side: -1, key: `gap-${g.pos}-${g.h}-${g.notes?.join()}-${g.foot}`, ignoreSelection: true, stopEvent: () => true })),
        ...(tail ? [Decoration.widget(state.doc.content.size, () => { const d = document.createElement("div"); d.className = "page-tail"; d.contentEditable = "false"; d.style.cssText = `padding-top:${tail.pad}px;pointer-events:none;user-select:none`; d.append(noteBox(state.doc, tail.notes)); return d; }, { side: 1, key: `tail-${tail.pad}-${tail.notes.join()}`, ignoreSelection: true, stopEvent: () => true })] : []),
        ...spanners(state.doc, cut).map(([a, b]) => Decoration.node(a, b, { class: "pg-span" })),
      ]);
    },
  },
  view: (view) => {
    let raf = 0;
    const schedule = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; paginate(view); }); };
    schedule();
    // The paper's text can move without an edit: the window or the sheet is resized, the fonts or an image finish loading, or the style (page size, margins) changes.
    const root = view.dom as HTMLElement, sheet = root.closest<HTMLElement>("[data-page-hc], [data-page-off]") ?? root.parentElement!;
    const ro = new ResizeObserver(schedule), mo = new MutationObserver(schedule);
    ro.observe(root); ro.observe(sheet);
    mo.observe(sheet, { attributes: true, attributeFilter: ["data-page-hc", "data-page-pitch", "style"] });
    root.addEventListener("load", schedule, true); // <img> load does not bubble
    document.fonts?.ready.then(schedule);
    return { update: schedule, destroy: () => { cancelAnimationFrame(raf); ro.disconnect(); mo.disconnect(); root.removeEventListener("load", schedule, true); } };
  },
});

/** The lines of a paragraph, from the browser's own layout: top, bottom and left edge of each, in viewport px. */
function lines(el: HTMLElement, z: number, colOf = (_x: number) => 0) {
  const rows = new Map<number, { top: number; bottom: number; left: number }>(), range = document.createRange(), walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    range.selectNodeContents(n);
    for (const r of range.getClientRects()) {
      if (!r.height) continue;
      const k = colOf(r.left) * 1e6 + Math.round(r.top), row = rows.get(k); // in columns, two lines can share a top
      if (row) { row.bottom = Math.max(row.bottom, r.bottom); row.left = Math.min(row.left, r.left); } else rows.set(k, { top: r.top, bottom: r.bottom, left: r.left });
    }
  }
  // Glyph boxes are shorter than the line box that the PDF's layout breaks on: grow each row by its half-leading, above and below.
  const lh = parseFloat(getComputedStyle(el).lineHeight);
  return [...rows.entries()].sort((a, b) => a[0] - b[0]).map(([, l]) => l).map((l) => { const lead = Number.isFinite(lh) ? Math.max(0, (lh * z - (l.bottom - l.top)) / 2) : 0; return { ...l, top: l.top - lead, bottom: l.bottom + lead }; });
}

function paginate(view: EditorView) {
  const root = view.dom as HTMLElement, gaps = [...root.querySelectorAll<HTMLElement>(".page-gap")];
  if (root.closest("[data-page-cols]")) { // columns: the gaps stay (they split the columns into pages) but take no height while the text is measured
    const hs = gaps.map((g) => g.style.height);
    gaps.forEach((g) => g.style.setProperty("height", "0px"));
    try { return placeColumns(view); } finally { gaps.forEach((g, i) => g.style.setProperty("height", hs[i])); }
  }
  gaps.forEach((g) => g.style.setProperty("display", "none")); // measure the text as it flows with no gaps, so nothing has to be backed out of the numbers
  try { place(view); } finally { gaps.forEach((g) => g.style.setProperty("display", "block")); }
}

function clear(view: EditorView) {
  const v = paginationKey.getState(view.state);
  if (v?.gaps.length || (v && v.cut >= 0)) view.dispatch(view.state.tr.setMeta(paginationKey, { gaps: [], cut: -1 }).setMeta("addToHistory", false));
}

/** The blocks the paper breaks between (outermost only). */
const blocks = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>("p, h1, figure, pre, blockquote, ul > li, ol > li")]
  .filter((el) => !el.closest(".page-gap") && !(el.tagName === "LI" ? el.parentElement!.parentElement! : el.parentElement!).closest("figure, ul, ol, pre, blockquote")); // a list breaks between its items

// Columns after page 1. The sheet is one multicolumn container: the blocks of page 1 span the columns (.pg-span) and each page break is a spanner too, so every page's
// columns balance on their own. Where the pages end comes from the browser: hidden copies of the paper are filled into fixed-height columns, one as wide as page 1's text
// (its first block that does not fit is where the columns start), one in the style's columns (each time the text enters an odd column, a new page starts).
// shortcut: page 1 is cut between blocks, never inside a paragraph (the PDF cuts inside); a figure taller than a page overflows it.
function placeColumns(view: EditorView) {
  const root = view.dom as HTMLElement, sheet = root.closest<HTMLElement>("[data-page-hc]")!, host = root.parentElement!;
  const hc = Number(sheet.dataset.pageHc), pitch = Number(sheet.dataset.pagePitch), strip = Number(sheet.dataset.pageStrip), cols = Number(sheet.dataset.pageCols), cgap = Number(sheet.dataset.pageColgap);
  const z = parseFloat(getComputedStyle(sheet).zoom) || 1, W = parseFloat(getComputedStyle(root).width);
  if (!root.isConnected || !hc || !pitch || !(W > 0)) return clear(view);
  const colW = (W - cgap * (cols - 1)) / cols, all = blocks(root), shown = all.map((el) => el.offsetHeight > 0);
  const posBefore = (el: HTMLElement) => view.posAtDOM(el.parentNode!, [...el.parentNode!.childNodes].indexOf(el));

  // A copy of the paper, laid out in `count` columns of `width` that are a page tall. `from`: the first block (index in `all`) it keeps.
  const lay = (width: number, count: number, gap: number, from: number) => {
    const c = root.cloneNode(true) as HTMLElement, mine = blocks(c);
    c.removeAttribute("contenteditable");
    c.querySelectorAll(".page-gap").forEach((e) => e.remove());
    c.querySelectorAll("[id]").forEach((e) => e.removeAttribute("id"));
    c.querySelectorAll(".pg-span").forEach((e) => e.classList.remove("pg-span"));
    mine.slice(0, from).forEach((e) => e.remove());
    c.style.cssText = `position:absolute;left:0;top:0;margin:0;width:${width}px;height:${hc}px;visibility:hidden;pointer-events:none;overflow:visible;column-fill:auto;column-count:${count};column-gap:${gap}px`;
    host.append(c);
    const left = c.getBoundingClientRect().left, colOf = (x: number) => Math.max(0, Math.floor(((x - left) / z + 1) / ((width - gap * (count - 1)) / count + gap)));
    return { c, mine, colOf, done: () => c.remove() };
  };

  // 1. Page 1: the first block that does not lie wholly in the first column.
  let cutAt = -1;
  const a = lay(W - strip, 1, 0, 0);
  try {
    const right = a.c.getBoundingClientRect().left + (W - strip) * z;
    cutAt = all.findIndex((_, i) => shown[i] && a.mine[i].getBoundingClientRect().right > right + 1);
  } finally { a.done(); }
  const cut = cutAt < 0 ? view.state.doc.content.size : posBefore(all[cutAt]);

  // 2. The pages after it: a page starts wherever the text enters an even column.
  const starts: number[] = [];
  if (cutAt >= 0) {
    const b = lay(W, cols, cgap, cutAt);
    try {
      let page = 0;
      for (let i = cutAt; i < all.length; i++) {
        if (!shown[i]) continue;
        const el = b.mine[i], tag = el.tagName;
        const rows = tag === "P" || tag === "LI" ? lines(el, z, b.colOf) : [];
        const units = rows.length ? rows : [el.getBoundingClientRect()];
        for (let r = 0; r < units.length; r++) {
          const to = Math.floor(b.colOf(units[r].left) / cols);
          if (to <= page) continue;
          page = to;
          starts.push(r === 0 ? posBefore(all[i]) : at(view, all[i], el, units[r].top, b.colOf, units[r].left, z));
        }
      }
    } finally { b.done(); }
  }

  // 3. The gaps. Where they are first (with no height), then how tall each one must be: the balanced columns of a page end where the gap starts, and the next page starts a pitch later.
  const brk = cutAt >= 0 ? [cut, ...starts.filter((p) => p > cut)] : [], now = paginationKey.getState(view.state)!;
  const same = brk.length === now.gaps.length && brk.every((p, i) => p === now.gaps[i].pos);
  if (now.cut !== cut || !same) view.dispatch(view.state.tr.setMeta(paginationKey, { gaps: brk.map((pos) => ({ pos, h: 0 })), cut }).setMeta("addToHistory", false));
  const tops = [...root.querySelectorAll<HTMLElement>(".page-gap")].map((g) => (g.getBoundingClientRect().top - root.getBoundingClientRect().top) / z);
  const out: Gap[] = [];
  let shift = 0, pageNo = 0;
  brk.forEach((pos, i) => {
    const y = (tops[i] ?? 0) + shift, to = Math.max(pageNo + 1, Math.ceil(y / pitch)), h = Math.max(0, Math.round(to * pitch - y));
    out.push({ pos, h }); shift += h; pageNo = to;
  });
  sheet.style.setProperty("--sheets", String(Math.max(2, pageNo + 1)));
  const cur = paginationKey.getState(view.state)!;
  if (out.length === cur.gaps.length && out.every((g, k) => g.pos === cur.gaps[k].pos && Math.abs(g.h - cur.gaps[k].h) <= 1)) return;
  view.dispatch(view.state.tr.setMeta(paginationKey, { gaps: out, cut }).setMeta("addToHistory", false));
}

/** The document position of the first character on the row that starts at (left, top) of `copy`'s paragraph or list; `orig` is the same block in the real text. */
function at(view: EditorView, orig: HTMLElement, copy: HTMLElement, top: number, colOf: (x: number) => number, left: number, z: number) {
  const texts = (e: HTMLElement) => { const t: Text[] = []; for (const w = document.createTreeWalker(e, NodeFilter.SHOW_TEXT); w.nextNode(); ) t.push(w.currentNode as Text); return t; };
  const ct = texts(copy), chars: [number, number][] = [];
  ct.forEach((n, i) => { for (let o = 0; o < n.data.length; o++) chars.push([i, o]); });
  const range = document.createRange(), key = (i: number) => { // a character's row, as (column, top); collapsed spaces have no box: take the next one that has
    for (let j = i; j < chars.length; j++) { range.setStart(ct[chars[j][0]], chars[j][1]); range.setEnd(ct[chars[j][0]], chars[j][1] + 1); const r = range.getClientRects()[0]; if (r?.height) return colOf(r.left) * 1e6 + Math.round(r.top); }
    return Infinity;
  };
  const want = colOf(left) * 1e6 + Math.round(top);
  let lo = 0, hi = chars.length - 1;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (key(mid) >= want - 3) hi = mid; else lo = mid + 1; } // -3: the row's top was grown by its half-leading
  const [ni, off] = chars[lo] ?? [0, 0], node = texts(orig)[ni];
  return node ? view.posAtDOM(node, off) : view.posAtDOM(orig, 0);
}

function place(view: EditorView) {
  const root = view.dom as HTMLElement, sheet = root.closest<HTMLElement>("[data-page-hc]");
  if (!root.isConnected) return;
  if (!sheet) return clear(view); // not a paginated view (the plain HTML page): no gaps
  const hc = Number(sheet.dataset.pageHc), pitch = Number(sheet.dataset.pagePitch), box = root.getBoundingClientRect();
  if (!hc || !pitch) return clear(view);
  if (!box.width) return;
  const z = parseFloat(getComputedStyle(sheet).zoom) || 1; // CSS zoom: rects are in zoomed px (not rect/offset width, whose rounding is worth pixels over a long paper)
  // A gap between two blocks stops their margins from collapsing, which adds the smaller one to the distance; `sep` is that extra, which a new gap must give back.
  const px = (e: Element, side: "marginTop" | "marginBottom") => parseFloat(getComputedStyle(e)[side]) || 0;
  const sep = (before: Element | null, after: Element | null) => before && after ? Math.min(px(before, "marginBottom"), px(after, "marginTop")) : 0;
  const nat = (y: number) => (y - box.top) / z; // the gaps are hidden while measuring (see paginate), so this is the unpaginated position, in layout px

  const leaves = [...root.querySelectorAll<HTMLElement>(LEAF)].filter((el) => el.offsetHeight > 0 && !el.closest(".page-gap") && !el.parentElement!.closest("figure, ul, ol, pre, blockquote"));
  const posBefore = (el: HTMLElement) => view.posAtDOM(el.parentNode!, [...el.parentNode!.childNodes].indexOf(el));
  const out: Gap[] = [];
  // Footnotes at the page foot (data-page-notes: the style's PDF sets them there): the notes of a page take room off its bottom.
  const idOf = (a: Element) => a.getAttribute("href")!.slice(1), callsOf = new Map<HTMLElement, HTMLElement[]>(), hs = new Map<string, number>();
  if (sheet.dataset.pageNotes != null) {
    const want = new Set<string>();
    for (const el of leaves) { const cs = [...el.querySelectorAll<HTMLElement>('a[href^="#fn-"]')]; if (cs.length) { callsOf.set(el, cs); cs.forEach((c) => want.add(idOf(c))); } }
    noteHeights(root, want, z).forEach((h, id) => hs.set(id, h));
  }
  const room = (ids: string[]) => (ids.length ? SEP + ids.reduce((t, id) => t + (hs.get(id) ?? 0), 0) : 0);
  const idsOf = (el: HTMLElement) => (callsOf.get(el) ?? []).map(idOf).filter((id) => hs.has(id));
  let noteIds: string[] = [];
  let shift = 0, page = 0, heading: { pos: number; top: number; sep: number; mt: number } | null = null, prev: HTMLElement | null = null;
  const end = () => page * pitch + hc;
  const breakAt = (pos: number, natTop: number, extra = 0, keep = 0) => { // the next page's top is where natTop lands (a block taller than a page may already be past the next top)
    const y = natTop + shift, to = Math.max(page + 1, Math.ceil(y / pitch)), h = Math.round(to * pitch + keep - y - extra); // keep: a block that moves whole keeps its top margin, like the PDF
    out.push({ pos, h, ...(noteIds.length ? { notes: noteIds, foot: pitch - hc } : {}) }); noteIds = []; shift += h + extra; page = to; heading = null;
  };

  for (const el of leaves) {
    const r = el.getBoundingClientRect(), top = nat(r.top), bottom = nat(r.bottom);
    const start = el.tagName === "H1" ? { pos: posBefore(el), top, sep: sep(prev, el), mt: px(el, "marginTop") } : null;
    const mine = idsOf(el);
    if (bottom + shift <= end() - room([...noteIds, ...mine])) { noteIds.push(...mine); if (start) heading = start; prev = el; continue; }
    // The units a block can be cut between: a paragraph's lines, or the rows of a table that cannot fit on one page.
    const rows = el.tagName === "FIGURE" && bottom - top > hc ? [...el.querySelectorAll<HTMLElement>("tr")] : null;
    const units = rows ? rows.map((tr) => tr.getBoundingClientRect()) : el.tagName === "P" ? lines(el, z) : null;
    const split = () => {
      const ls = units!, min = rows ? 1 : 2;
      // Each note belongs to the page that holds the line (or row) with its call.
      const calls = (callsOf.get(el) ?? []).map((a) => { const r = a.getBoundingClientRect(), cy = r.top + r.height / 2; let k = 0; ls.forEach((l, j) => { if (cy >= l.top - 1) k = j; }); return { id: idOf(a), k }; }).filter((c) => hs.has(c.id));
      const idsIn = (a: number, b: number) => calls.filter((c) => c.k >= a && c.k <= b).map((c) => c.id);
      let base = noteIds, from = 0;
      for (;;) {
        let i = ls.findIndex((l, k) => k >= from && nat(l.bottom) + shift > end() - room([...base, ...idsIn(from, k)]));
        if (i < 0) break;
        if (!rows && ls.length - i < 2) i = ls.length - 2; // no single last line alone on the next page
        if (from === 0 && i < min) break; // no single first line alone at the bottom: the whole block moves
        i = Math.max(i, from + 1);
        const at = rows ? posBefore(rows[i]) : view.posAtCoords({ left: ls[i].left + 1, top: ls[i].top + (ls[i].bottom - ls[i].top) / 2 })?.pos;
        if (at == null) break;
        noteIds = [...base, ...idsIn(from, i - 1)];
        breakAt(at, nat(ls[i].top)); base = []; from = i;
      }
      if (from > 0) noteIds = idsIn(from, ls.length - 1);
      return from > 0;
    };
    if (units && split()) { prev = el; continue; }
    // The block (with a heading right above it) starts the next page.
    if (heading && prev && prev.tagName === "H1") breakAt(heading.pos, heading.top, heading.sep, heading.mt); else breakAt(posBefore(el), top, sep(prev, el), px(el, "marginTop"));
    if (units && bottom + shift > end() - room(mine)) { if (!split()) noteIds = mine; } else noteIds = mine; // still taller than the page it moved to: continue on the pages after
    if (start) heading = start;
    prev = el;
  }

  sheet.style.setProperty("--sheets", String(Math.max(2, page + 1)));
  // The last page's notes: pushed down to its text bottom.
  const tail = noteIds.length && prev ? { notes: noteIds, pad: Math.max(0, Math.round(end() - room(noteIds) - (nat(prev.getBoundingClientRect().bottom) + shift))) } : undefined;
  const state = paginationKey.getState(view.state), now = state?.gaps ?? [], notesOf = (g: Gap) => (g.notes ?? []).join();
  if (out.length === now.length && out.every((g, k) => g.pos === now[k].pos && Math.abs(g.h - now[k].h) <= 1 && notesOf(g) === notesOf(now[k])) && state?.cut === -1 && JSON.stringify(tail) === JSON.stringify(state?.tail)) return;
  view.dispatch(view.state.tr.setMeta(paginationKey, { gaps: out, cut: -1, tail }).setMeta("addToHistory", false));
}
