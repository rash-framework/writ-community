// ProseMirror setup for RASH papers: commands, keymaps, remote-change highlights, collaboration.
import { pagination } from "./paginate.ts";
import { EditorState, TextSelection, NodeSelection, Plugin, PluginKey, type Command, type Transaction } from "prosemirror-state";
import { Decoration, DecorationSet, type EditorView } from "prosemirror-view";
import { Slice, Mark, type Fragment, type Node as PMNode, type NodeType, type ResolvedPos } from "prosemirror-model";
import { Transform, StepMap } from "prosemirror-transform";
import { keymap } from "prosemirror-keymap";
import { baseKeymap, toggleMark, setBlockType, wrapIn, lift } from "prosemirror-commands";
import { wrapInList, splitListItem, liftListItem, sinkListItem } from "prosemirror-schema-list";
import { notify } from "./notify.ts";
import { blockedByCompare } from "./compare.ts";
import { dropCursor } from "prosemirror-dropcursor";
import { gapCursor, GapCursor } from "prosemirror-gapcursor";
import * as Y from "yjs";
import { HocuspocusProvider } from "@hocuspocus/provider";
// undoCommand/redoCommand, not undo/redo: the latter undo immediately even when only asked "can you?" (dispatch undefined).
import { ySyncPlugin, yCursorPlugin, yUndoPlugin, undoCommand as undo, redoCommand as redo, ySyncPluginKey, updateYFragment, yXmlFragmentToProseMirrorRootNode } from "y-prosemirror";
import { cursorBuilder, selectionBuilder } from "./peers.ts";
import { printed } from "./printed.ts";
import { references, citeCounts, citeStyleOf, dropRef, relabelCites, tidyBib, bibKey, type Bib } from "./references.ts";
import { schema as S, cslOf, type Csl, rashProblems, parseRASH, byline, paperMeta, headField, HEAD, HEAD_FIELDS, headPos, bodyStart, FIELD, ops, original, sanitizeDoc, stripForeignMarkup, asSuggestions } from "@writeditor/rash";

export { FIELD };
import { shortcuts, makeSection } from "./shortcuts.ts";
import { suggestMode, toggleSuggest } from "./suggest.ts";
import { reviewFocus, commentKey, stepKey } from "./comments.ts";

import { API_URL, COLLAB_URL } from "./urls.ts";
export { API_URL, COLLAB_URL };

const uid = (p: string) => `${p}-${Math.random().toString(36).slice(2, 8)}`;

// ---------- commands ----------
export const sectionDepth = ($pos: ResolvedPos) => {
  let d = $pos.depth;
  while (d > 0 && $pos.node(d).type !== S.nodes.section) d--;
  return d;
};

export const insertSection = (sub: boolean): Command => (state, dispatch) => {
  const $from = state.selection.$from, d = sectionDepth($from);
  // From inside a section's text, close it at the cursor: what follows moves into the new (sub)section, as with "# ".
  if (d && $from.depth > d && $from.parent.type !== S.nodes.heading) {
    const at = $from.after(d + 1), tr = state.tr.insert(at, S.nodes.paragraph.create(null, S.text("Untitled")));
    const done = makeSection(state, at + 1, 0, sub ? d + 1 : d, tr);
    if (done) {
      if (dispatch) dispatch(done.setSelection(TextSelection.create(done.doc, done.selection.from, done.selection.from + 8)));
      return true;
    }
  }
  const back = d > 0 && !sub && /^doc-(bibliography|endnotes)$/.test($from.node(1).attrs.role); // new sections go before the back matter
  const pos = d === 0 ? state.doc.content.size : sub ? $from.end(d) : back ? $from.before(1) : $from.after(d);
  const node = S.nodes.section.create({ id: uid("s") }, [S.nodes.heading.create(null, S.text("Untitled")), S.nodes.paragraph.create()]);
  if (dispatch) {
    const tr = state.tr.insert(pos, node);
    dispatch(tr.setSelection(TextSelection.create(tr.doc, pos + 2, pos + 10)).scrollIntoView());
  }
  return true;
};

/** Insert a figure (image or table + caption) after the block holding the cursor; returns where it went. */
const insertFloat = (id: string, body: PMNode, caption: string, cursor: (figPos: number) => number): Command => (state, dispatch) => {
  const $from = state.selection.$from, d = sectionDepth($from);
  if (d === 0 || $from.depth < d + 1) return false;
  const pos = $from.after(d + 1);
  const fig = S.nodes.figure.create({ id: uid(id) }, [body, S.nodes.figcaption.create(null, caption ? S.text(caption) : null)]);
  if (dispatch) { const tr = state.tr.insert(pos, fig); dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve(cursor(pos)))).scrollIntoView()); }
  return true;
};
// Cursor lands in the caption for images, in the first header cell for tables.
export const insertFigure = (src: string, caption: string, alt = caption) =>
  insertFloat("fig", S.nodes.image.create({ src, alt }), caption, (p) => p + 3);

/** The paper's images in reading order, for the Files panel. */
export const images = (doc: PMNode) => {
  const out: { pos: number; src: string; alt: string; caption: string; id: string | null }[] = [];
  doc.descendants((n, pos) => { if (n.type === S.nodes.figure && n.firstChild?.type === S.nodes.image) out.push({ pos, src: n.firstChild.attrs.src, alt: n.firstChild.attrs.alt, caption: n.lastChild?.textContent ?? "", id: n.attrs.id }); });
  return out;
};
export const insertTable = insertFloat("tab", S.nodes.table.create(null, [true, false].map((header) =>
  S.nodes.table_row.create(null, [1, 2, 3].map(() => S.nodes.table_cell.create({ header }))))), "", (p) => p + 4);
export const insertListing = insertFloat("lst", S.nodes.code_block.create(), "", (p) => p + 2);

/**
 * Delete a figure or table and leave the cursor on the empty line after it (one is added if the next block has text),
 * so focus stays in the paper instead of falling between blocks.
 */
const removeFigureAt = (tr: Transaction, from: number) => {
  tr.delete(from, from + tr.doc.nodeAt(from)!.nodeSize);
  const next = tr.doc.nodeAt(from);
  if (!(next?.type === S.nodes.paragraph && !next.content.size)) tr.insert(from, S.nodes.paragraph.create());
  return tr.setSelection(TextSelection.create(tr.doc, from + 1)).scrollIntoView();
};

/** Remove the figure or table holding the cursor, or the selected image or figure. */
export const removeFloat: Command = (state, dispatch) => {
  const s = state.selection;
  if (s instanceof NodeSelection && s.node.type === S.nodes.figure) { if (dispatch) dispatch(removeFigureAt(state.tr, s.from)); return true; }
  const $from = s.$from;
  for (let d = $from.depth; d > 0; d--) {
    if ($from.node(d).type !== S.nodes.figure) continue;
    if (dispatch) dispatch(removeFigureAt(state.tr, $from.before(d)));
    return true;
  }
  return false;
};

const topSections = (doc: PMNode) => { let n = 0; doc.forEach((c) => { if (c.type === S.nodes.section) n++; }); return n; };
/** Delete the section at `from`; the cursor goes to the next line, else the one before. */
const removeSectionAt = (tr: Transaction, from: number) => {
  tr.delete(from, from + tr.doc.nodeAt(from)!.nodeSize);
  return tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(from, tr.doc.content.size)), 1)).scrollIntoView();
};

/** Remove the section holding the cursor. A paper keeps at least one top-level section. */
export const removeSection: Command = (state, dispatch) => {
  const $from = state.selection.$from, d = sectionDepth($from);
  if (d === 0 || (d === 1 && topSections(state.doc) < 2)) return false;
  if (dispatch) dispatch(removeSectionAt(state.tr, $from.before(d)));
  return true;
};

/**
 * Turn a heading into a paragraph, which dissolves its section: the paragraph and the blocks join the end of the previous section's text (its deepest
 * last subsection, so reading order holds) and the subsections follow as its children. With no previous sibling they join
 * the parent section instead, and the subsections move up a level. Nowhere to go (so the heading stays) for a first
 * top-level section, or one after a role section such as the abstract: text must not vanish into it.
 */
const dropHeading: Command = (state, dispatch) => {
  const $from = state.selection.$from, d = sectionDepth($from);
  const sec = $from.node(d), at = $from.before(d), parent = $from.node(d - 1), i = $from.index(d - 1);
  const blocks: PMNode[] = [S.nodes.paragraph.create(null, $from.parent.content)], subs: PMNode[] = [];
  sec.forEach((c, _, j) => { if (j) (c.type === S.nodes.section ? subs : blocks).push(c); });
  const prev = i > 0 && parent.child(i - 1).type === S.nodes.section; // a previous sibling section (the header nodes and blocks don't count)
  if (prev ? parent.child(i - 1).attrs.role : parent.type !== S.nodes.section) return false;
  if (dispatch) {
    const tr = state.tr.delete(at, at + sec.nodeSize);
    let end = at; // where the blocks go
    if (prev) {
      end = at - 1;
      for (let n = parent.child(i - 1); n.lastChild?.type === S.nodes.section; n = n.lastChild) end--;
      tr.insert(at - 1, subs);
    } else tr.insert(at, subs);
    tr.insert(end, blocks);
    dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve(end), 1)).scrollIntoView());
  }
  return true;
};

// Backspace at the start of a heading removes its section if empty, else turns the heading into a paragraph; on a selected image or figure it removes the figure.
export const backspaceRemoves: Command = (state, dispatch) => {
  const s = state.selection;
  if (s instanceof NodeSelection && (s.node.type === S.nodes.image || s.node.type === S.nodes.figure)) return removeFloat(state, dispatch);
  const { $from } = s;
  if (!s.empty || $from.parent.type !== S.nodes.heading || $from.parentOffset > 0) return false;
  if ((!$from.node($from.depth - 1).textContent && removeSection(state, dispatch)) || dropHeading(state, dispatch)) return true;
  if (dispatch) notify("This heading can't become text here: the section before it is the abstract or there is nothing above to join.", "info");
  return false;
};

// A small "×" in the top-right corner of each figure, table and the abstract (shown on hover by CSS) removes it.
const floatRemove = new Plugin({
  props: {
    decorations(state) {
      const decos: Decoration[] = [];
      const x = (pos: number, what: string, ok: (n: PMNode | null) => boolean, remove: (tr: Transaction, at: number) => Transaction) =>
        decos.push(Decoration.widget(pos + 1, (view, getPos) => {
          const b = Object.assign(el("button", "", "float-remove"), { type: "button", title: `Remove ${what}`, contentEditable: "false" });
          b.innerHTML = '<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 2.5l7 7m0-7l-7 7" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';
          b.setAttribute("aria-label", `Remove ${what}`);
          b.addEventListener("mousedown", (e) => e.preventDefault()); // keep the editor's selection and focus
          b.addEventListener("click", () => {
            const at = getPos()! - 1;
            if (ok(view.state.doc.nodeAt(at))) view.dispatch(remove(view.state.tr, at));
            view.focus();
          });
          return b;
        }, { side: -1, key: `x-${what}`, stopEvent: () => true }));
      const removable = topSections(state.doc) > 1;
      state.doc.descendants((n, pos) => {
        if (n.attrs.role === "doc-abstract" && removable) x(pos, "abstract", (m) => m?.attrs.role === "doc-abstract", removeSectionAt);
        if (n.type !== S.nodes.figure) return n.type === S.nodes.section || n.type === S.nodes.doc;
        x(pos, ({ table: "table", code_block: "listing" } as Record<string, string>)[n.firstChild!.type.name] ?? "figure", (m) => m?.type === S.nodes.figure, removeFigureAt);
        return false;
      });
      return DecorationSet.create(state.doc, decos);
    },
  },
});

/**
 * A caption never outlives its image. Deleting a selected image any other way (cut, typing over it, dragging it out)
 * makes ProseMirror refill the figure with a blank image to keep it valid; drop such figures, caption included.
 */
export const figureGuard = new Plugin({
  appendTransaction(trs, _old, state) {
    // Remote changes were already cleaned up by the client that made them.
    if (!trs.some((tr) => tr.docChanged) || trs.some((tr) => tr.getMeta(ySyncPluginKey)?.isChangeOrigin)) return null;
    const blank: number[] = [];
    state.doc.descendants((n, pos) => {
      if (n.type === S.nodes.figure && n.firstChild!.type === S.nodes.image && !n.firstChild!.attrs.src) blank.push(pos);
      return n.type === S.nodes.section || n.type === S.nodes.doc;
    });
    if (!blank.length) return null;
    const tr = state.tr;
    for (const pos of blank.reverse()) removeFigureAt(tr, pos);
    return tr;
  },
});

/**
 * Tables are plain grids. Pasted, dropped or dragged-in HTML can make rows uneven, which every table command assumes away:
 * pad short rows with empty cells. Drops that would split sections, or put a block in a cell or caption, are refused (the editor would invent wrappers).
 */
export const tableGuard = new Plugin({
  appendTransaction(trs, _old, state) {
    if (!trs.some((tr) => tr.docChanged) || trs.some((tr) => tr.getMeta(ySyncPluginKey)?.isChangeOrigin)) return null;
    const pads: [number, number, boolean][] = [];
    state.doc.descendants((n, pos) => {
      if (n.type !== S.nodes.table) return true;
      const width = Math.max(...n.content.content.map((r) => r.childCount));
      n.forEach((row, off) => { if (row.childCount < width) pads.push([pos + 1 + off + row.nodeSize - 1, width - row.childCount, !!row.firstChild?.attrs.header]); });
      return false;
    });
    if (!pads.length) return null;
    const tr = state.tr;
    for (const [at, n, header] of pads.reverse()) tr.insert(at, times(n, () => S.nodes.table_cell.create({ header })));
    return tr;
  },
  props: {
    // A pasted structure the schema can't hold (a section without a heading) would crash the fitting step: paste its text instead.
    handlePaste(view, _e, slice) {
      try { slice.content.forEach((n) => n.check()); return false; } catch { notify("That structure can't go in a paper here, so it was pasted as plain text.", "info"); view.pasteText(slice.content.textBetween(0, slice.content.size, "\n\n")); return true; }
    },
    handleDrop(view, e, slice) {
      const at = view.posAtCoords({ left: e.clientX, top: e.clientY });
      const parent = at && view.state.doc.resolve(at.pos).parent;
      let inner = slice.content, open = Math.min(slice.openStart, slice.openEnd); // open ends are just the ancestors the slice was cut from
      while (open-- > 0 && inner.childCount === 1) inner = inner.firstChild!.content;
      let sections = false; // a range cut across sections would split them (headings must stay first); sections move through the outline, not by drag
      inner.descendants((n) => { if (n.type === S.nodes.section || n.type === S.nodes.heading) sections = true; return !sections; });
      if (sections) return notify("Sections and headings can't be moved by dragging; use the outline."), true;
      if (parent && (parent.type === S.nodes.table_cell || parent.type === S.nodes.figcaption) && inner.firstChild?.isBlock) return notify("A table cell or caption only holds text, so that block can't go there."), true;
      return false;
    },
  },
});

// ---------- tables (no row/col spans, so the table is a plain grid) ----------
const cellAt = (state: EditorState) => {
  const $from = state.selection.$from, d = $from.depth;
  if ($from.parent.type !== S.nodes.table_cell) return null;
  return { table: $from.node(d - 2), pos: $from.before(d - 2), row: $from.index(d - 2), col: $from.index(d - 1) };
};
/** The cells the selection touches, as a rectangle between the cell holding one end and the cell holding the other. */
export const cellRange = (state: EditorState) => {
  const { $from, $to } = state.selection, d = $from.depth;
  if ($from.parent.type !== S.nodes.table_cell || $to.parent.type !== S.nodes.table_cell || $to.depth !== d || $from.before(d - 2) !== $to.before(d - 2)) return null;
  const [ra, rb, ca, cb] = [$from.index(d - 2), $to.index(d - 2), $from.index(d - 1), $to.index(d - 1)];
  return { table: $from.node(d - 2), pos: $from.before(d - 2), r1: Math.min(ra, rb), r2: Math.max(ra, rb), c1: Math.min(ca, cb), c2: Math.max(ca, cb) };
};
type Rect = NonNullable<ReturnType<typeof cellRange>>;
/** Position (before the cell) and node of every cell in the rectangle. */
const rectCells = (a: Rect) => {
  const out: { pos: number; node: PMNode }[] = [];
  let pos = a.pos + 1;
  a.table.forEach((row, _, r) => {
    let p = pos + 1;
    if (r >= a.r1 && r <= a.r2) row.forEach((c, __, j) => { if (j >= a.c1 && j <= a.c2) out.push({ pos: p, node: c }); p += c.nodeSize; });
    pos += row.nodeSize;
  });
  return out;
};
/** Rebuild the table from an edited grid of cells; drops the whole figure when nothing is left. */
const tableEdit = (f: (grid: PMNode[][], a: Rect) => [number, number]): Command => (state, dispatch) => {
  const at = cellRange(state);
  if (!at) return false;
  if (!dispatch) return true;
  const grid = at.table.content.content.map((r) => [...r.content.content]);
  const [row, col] = f(grid, at);
  const rows = grid.filter((r) => r.length);
  if (!rows.length) return removeFloat(state, dispatch);
  const resized = rows[0].length !== at.table.firstChild!.childCount; // the columns changed: dragged widths no longer add up
  const table = S.nodes.table.create(null, rows.map((r) => S.nodes.table_row.create(null, resized ? r.map((c) => c.type.create({ ...c.attrs, width: null }, c.content)) : r)));
  let pos = at.pos + 2;
  table.forEach((r, _, i) => { if (i < Math.min(row, rows.length - 1)) pos += r.nodeSize; });
  rows[Math.min(row, rows.length - 1)].forEach((c, j) => { if (j < Math.min(col, rows[Math.min(row, rows.length - 1)].length - 1)) pos += c.nodeSize; });
  const tr = state.tr.replaceWith(at.pos, at.pos + at.table.nodeSize, table);
  dispatch(tr.setSelection(TextSelection.create(tr.doc, pos + 1)));
  return true;
};
/** Drag the right edge of a table cell to move the border between two columns; one edit on release (widths are % of the table). */
export const columnResize = new Plugin({ props: { handleDOMEvents: {
  mousemove(view, e) { view.dom.classList.toggle("col-resizing", !!edgeCell(view, e)); return false; },
  mousedown(view, e) {
    const cell = edgeCell(view, e);
    if (!cell) return false;
    e.preventDefault();
    const cells = [...cell.parentElement!.children] as HTMLElement[], i = cells.indexOf(cell), tbl = cell.closest("table")!;
    const before = tbl.getBoundingClientRect().width, share = cells.map((c) => (c.getBoundingClientRect().width / before) * 100);
    cells.forEach((c, k) => { c.style.width = `${share[k]}%`; }); // sized cells make the table fill the text width (globals.css); measure it that way
    const total = tbl.getBoundingClientRect().width, w = share, pair = w[i] + w[i + 1], x0 = e.clientX;
    let now = w;
    const move = (m: MouseEvent) => {
      const a = Math.min(pair - 5, Math.max(5, w[i] + ((m.clientX - x0) / total) * 100));
      now = w.map((x, k) => (k === i ? a : k === i + 1 ? pair - a : x));
      cells.forEach((c, k) => { c.style.width = `${now[k]}%`; });
    };
    const up = () => {
      removeEventListener("mousemove", move); removeEventListener("mouseup", up);
      const node = view.state.doc.nodeAt(view.posAtDOM(tbl, 0) - 1);
      if (!node || node.type !== S.nodes.table) return;
      if (now.some((x) => !Number.isFinite(x))) return; // a hidden table measures 0 wide
      const tr = view.state.tr, widths = now.map((x) => String(Math.min(100, Math.max(5, Math.round(x))))); // the schema refuses anything outside 5-100
      let pos = view.posAtDOM(tbl, 0); // start of the first row
      node.forEach((row) => { let p = pos + 1; row.forEach((c, _, k) => { if (c.attrs.width !== widths[k]) tr.setNodeAttribute(p, "width", widths[k]); p += c.nodeSize; }); pos += row.nodeSize; });
      if (tr.docChanged) view.dispatch(tr);
    };
    addEventListener("mousemove", move); addEventListener("mouseup", up);
    return true;
  },
} } });
const edgeCell = (view: EditorView, e: MouseEvent) => {
  const c = view.editable ? (e.target as Element).closest<HTMLElement>("td, th") : null;
  return c && c.nextElementSibling && view.dom.contains(c) && Math.abs(e.clientX - c.getBoundingClientRect().right) <= 4 ? c : null;
};
const cell = (like: PMNode) => S.nodes.table_cell.create({ header: like.attrs.header });
const times = <T,>(n: number, f: () => T) => Array.from({ length: n }, f);
// Like Google Docs, every operation covers the selected rows or columns: select 2 rows, insert, get 2 new rows.
// Above/left copy the header flag of the row/column they sit next to, so a row above the header is a header row too.
export const tables = {
  addRowAbove: tableEdit((g, a) => { g.splice(a.r1, 0, ...times(a.r2 - a.r1 + 1, () => g[a.r1].map(cell))); return [a.r1, a.c1]; }),
  addRow: tableEdit((g, a) => { g.splice(a.r2 + 1, 0, ...times(a.r2 - a.r1 + 1, () => g[a.r2].map(() => S.nodes.table_cell.create()))); return [a.r2 + 1, a.c1]; }),
  addColumnLeft: tableEdit((g, a) => { g.forEach((row) => row.splice(a.c1, 0, ...times(a.c2 - a.c1 + 1, () => cell(row[0])))); return [a.r1, a.c1]; }),
  addColumn: tableEdit((g, a) => { g.forEach((row) => row.splice(a.c2 + 1, 0, ...times(a.c2 - a.c1 + 1, () => cell(row[0])))); return [a.r1, a.c2 + 1]; }),
  toggleHeader: tableEdit((g, a) => { const on = !g[0][0].attrs.header; g[0] = g[0].map((x) => S.nodes.table_cell.create({ header: on }, x.content)); return [a.r1, a.c1]; }),
  removeRow: tableEdit((g, a) => { g.splice(a.r1, a.r2 - a.r1 + 1); return [a.r1, a.c1]; }),
  removeColumn: tableEdit((g, a) => { g.forEach((row) => row.splice(a.c1, a.c2 - a.c1 + 1)); return [a.r1, a.c1]; }),
};
/** Backspace/Delete over several cells empties them (deleting across cell edges would break the grid). */
export const clearCells: Command = (state, dispatch) => {
  const a = cellRange(state);
  if (!a || state.selection.$from.sameParent(state.selection.$to)) return false;
  if (dispatch) {
    const cells = rectCells(a), tr = state.tr;
    for (const c of cells.reverse()) if (c.node.content.size) tr.delete(c.pos + 1, c.pos + c.node.nodeSize - 1);
    dispatch(tr.setSelection(TextSelection.create(tr.doc, cells[cells.length - 1].pos + 1)));
  }
  return true;
};
/**
 * Select cells by dragging (or Shift+click) from one cell to another: the browser's own table selection stops at two cells and a text
 * selection across cells breaks the grid. The selection is a text selection from the first cell to the last; cellRange makes the rectangle of it.
 */
export const cellDrag = new Plugin({ props: {
  handleDOMEvents: {
    // Ours from the first press (the browser would start its own selection): double and triple click stay native, and so do links, citations and chips.
    mousedown(view, e) {
      const t = e.target as Element, td = view.editable && e.button === 0 && e.detail === 1 && !t.closest?.("a, [contenteditable=false]") ? t.closest<HTMLElement>("td, th") : null;
      if (!td || !view.dom.contains(td)) return false;
      const tbl = td.closest("table"), at = (ev: MouseEvent) => view.posAtCoords({ left: ev.clientX, top: ev.clientY })?.pos;
      const here = at(e);
      if (here == null) return false;
      const anchor = e.shiftKey && cellAt(view.state) ? view.state.selection.anchor : here, a0 = view.state.doc.resolve(anchor);
      if (a0.parent.type !== S.nodes.table_cell) return false;
      e.preventDefault(); view.focus();
      const go = (pos: number) => {
        const $h = view.state.doc.resolve(pos);
        if ($h.parent.type !== S.nodes.table_cell || $h.before($h.depth - 2) !== a0.before(a0.depth - 2)) return;
        const sameCell = $h.before() === a0.before();
        const [from, to] = sameCell ? [anchor, pos] : $h.pos < a0.pos ? [a0.end(), $h.start()] : [a0.start(), $h.end()]; // whole cells at both ends, so the rectangle is what is shaded
        if (view.state.selection.anchor !== from || view.state.selection.head !== to) view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, from, to)));
      };
      go(here);
      const move = (m: MouseEvent) => { const p = at(m); if (p != null && tbl?.contains(view.domAtPos(p).node)) go(p); };
      const up = () => { removeEventListener("mousemove", move); removeEventListener("mouseup", up); };
      addEventListener("mousemove", move); addEventListener("mouseup", up);
      return true;
    },
  },
  // Typing over several cells empties them and types in the first; replacing across cell edges would tear the grid.
  handleTextInput(view, _from, _to, text) {
    const a = cellRange(view.state);
    if (!a || view.state.selection.$from.sameParent(view.state.selection.$to)) return false;
    const cells = rectCells(a), tr = view.state.tr;
    for (const c of cells.slice().reverse()) if (c.node.content.size) tr.delete(c.pos + 1, c.pos + c.node.nodeSize - 1);
    tr.insertText(text, cells[0].pos + 1);
    view.dispatch(tr.setSelection(TextSelection.create(tr.doc, cells[0].pos + 1 + text.length)));
    return true;
  },
} });
/** Shade the cells of a multi-cell selection. */
export const cellShade = new Plugin({
  props: {
    decorations(state) {
      const a = cellRange(state);
      if (!a || (a.r1 === a.r2 && a.c1 === a.c2)) return null;
      return DecorationSet.create(state.doc, rectCells(a).map((c) => Decoration.node(c.pos, c.pos + c.node.nodeSize, { class: "cell-sel" })));
    },
  },
});
/** Tab / Shift-Tab move between cells; Tab in the last cell adds a row. */
const goCell = (dir: 1 | -1): Command => (state, dispatch) => {
  const at = cellAt(state);
  if (!at) return false;
  const cols = at.table.child(at.row).childCount, i = at.row * cols + at.col + dir;
  if (i < 0) return true;
  if (i >= at.table.childCount * cols) return dir > 0 && tables.addRow(state, dispatch);
  if (dispatch) {
    let pos = at.pos + 2;
    for (let r = 0; r < Math.floor(i / cols); r++) pos += at.table.child(r).nodeSize;
    for (let c = 0; c < i % cols; c++) pos += at.table.child(Math.floor(i / cols)).child(c).nodeSize;
    dispatch(state.tr.setSelection(TextSelection.create(state.doc, pos + 1)));
  }
  return true;
};

/** The gap cursor may sit between blocks, but between the cells of a row typing there would add a cell: put it in the nearest cell instead. */
export const noGapInRow = new Plugin({
  appendTransaction(_trs, _old, state) {
    const sel = state.selection;
    if (!(sel instanceof GapCursor) || sel.$from.parent.type !== S.nodes.table_row) return null;
    return state.tr.setSelection(TextSelection.near(sel.$from, sel.$from.nodeAfter ? 1 : -1));
  },
});
/** Shift+arrow at the edge of a cell extends the selection into the next cell (whole cells, like dragging). */
const extendCell = (dr: number, dc: number, dir: "left" | "right" | "up" | "down"): Command => (state, dispatch, view) => {
  const { $head, $anchor } = state.selection;
  if (!view || $head.parent.type !== S.nodes.table_cell || $anchor.parent.type !== S.nodes.table_cell || !view.endOfTextblock(dir)) return false;
  const d = $head.depth, table = $head.node(d - 2), tpos = $head.before(d - 2);
  if ($anchor.before($anchor.depth - 2) !== tpos) return false;
  const r = $head.index(d - 2) + dr, c = $head.index(d - 1) + dc;
  if (r < 0 || r >= table.childCount || c < 0 || c >= table.child(r).childCount) return true; // the table's edge: stay
  let pos = tpos + 2;
  for (let k = 0; k < r; k++) pos += table.child(k).nodeSize;
  for (let k = 0; k < c; k++) pos += table.child(r).child(k).nodeSize;
  const cell = table.child(r).child(c);
  if (dispatch) dispatch(state.tr.setSelection(TextSelection.create(state.doc, $anchor.pos, dir === "right" || dir === "down" ? pos + cell.nodeSize - 1 : pos + 1)));
  return true;
};
/** Up/Down in a table cell: on the first/last line, go to the cell above/below (the browser's own move lands on the row itself, between cells). Above the first row or below the last, leave the table. */
const goRow = (dir: 1 | -1): Command => (state, dispatch, view) => {
  const at = cellAt(state);
  if (!at || !view || !state.selection.empty || !view.endOfTextblock(dir > 0 ? "down" : "up")) return false;
  const r = at.row + dir;
  if (r < 0 || r >= at.table.childCount) {
    if (dispatch) dispatch(state.tr.setSelection(TextSelection.near(state.doc.resolve(dir > 0 ? at.pos + at.table.nodeSize : at.pos), dir)).scrollIntoView());
    return true;
  }
  let pos = at.pos + 2; // before the first cell of row r
  for (let k = 0; k < r; k++) pos += at.table.child(k).nodeSize;
  const row = at.table.child(r);
  for (let c = 0; c < Math.min(at.col, row.childCount - 1); c++) pos += row.child(c).nodeSize;
  if (dispatch) {
    const box = (view.nodeDOM(pos) as HTMLElement | null)?.getBoundingClientRect(), x = view.coordsAtPos(state.selection.from).left;
    const hit = box && view.posAtCoords({ left: Math.min(Math.max(x, box.left + 2), box.right - 2), top: box.top + box.height / 2 })?.pos; // keep the column you were in
    dispatch(state.tr.setSelection(TextSelection.create(state.doc, hit != null && hit > pos && hit < pos + row.child(Math.min(at.col, row.childCount - 1)).nodeSize ? hit : pos + 1)).scrollIntoView());
  }
  return true;
};

/** The "+" menu belongs to the paper body: sections after the abstract (the header has its own "Add …" prompts). */
export const inBody = (state: EditorState) => {
  const $from = state.selection.$from;
  if (!sectionDepth($from)) return false;
  let abstract = -1;
  state.doc.forEach((n, _, i) => { if (n.attrs.role === "doc-abstract") abstract = i; });
  return $from.index(0) > abstract;
};

/** H1/H2/H3: turn the paragraph at the cursor into a section heading at that depth (same as typing "# "). */
export const toSection = (level: number): Command => (state, dispatch) => {
  const tr = makeSection(state, state.selection.$from.start(), 0, level);
  if (tr && dispatch) dispatch(tr);
  return !!tr;
};

/** Insert a citation "[n]" linking to a bibliography entry (RASH: <a href="#id">). */
export const insertCite = (id: string, label: string): Command => (state, dispatch) => {
  if (!state.selection.$from.parent.type.allowsMarkType(S.marks.link)) return false;
  if (dispatch) dispatch(state.tr.replaceSelectionWith(S.text(label, [S.marks.link.create({ href: `#${id}` })]), false).scrollIntoView());
  return true;
};

/** Ask the page to open the Cite or Cross-reference picker (it lives in the Workspace). Only where a link can go. */
export const openPick = (kind: "cite" | "xref"): Command => (state, dispatch) => {
  if (!state.selection.$from.parent.type.allowsMarkType(S.marks.link)) return false;
  if (dispatch) dispatchEvent(new CustomEvent("writ:pick", { detail: kind }));
  return true;
};

/** A citation or cross-reference is one block: a link to a paper id ("#b1", "#fig-1"; footnote markers have their own guard). */
const isRef = (m: { type: unknown; attrs: Record<string, unknown> }) => m.type === S.marks.link && /^#(?!fn-)./.test(String(m.attrs.href));
/** The citation next to the cursor on one side (dir) as a range, or the one around `pos` when dir is 0. */
const refRun = ($p: ResolvedPos, dir: -1 | 0 | 1) => {
  const at = $p.parentOffset, c = dir < 0 ? $p.parent.childBefore(at) : $p.parent.childAfter(at);
  if (!c.node?.isText || !c.node.marks.some(isRef) || (dir === 0 && (c.offset >= at || at >= c.offset + c.node.nodeSize))) return null;
  return { from: $p.start() + c.offset, to: $p.start() + c.offset + c.node.nodeSize };
};
/** Backspace / Delete next to a citation remove all of it. */
const deleteRef = (dir: -1 | 1): Command => (state, dispatch) => {
  const { empty, $from } = state.selection, run = empty && refRun($from, dir);
  if (!run) return false;
  if (dispatch) dispatch(state.tr.delete(run.from, run.to).scrollIntoView());
  return true;
};
const inBibliography = (state: EditorState) => { const { $from, $to } = state.selection; return [$from, $to].some(($) => $.depth >= 1 && $.node(1).attrs.role === "doc-bibliography"); };
let lastNag = 0;
const bibNag = () => { if (Date.now() - lastNag > 4000) { lastNag = Date.now(); notify("The reference list is edited in the References panel.", "info"); } return true; };
/** Citations are blocks (click selects one whole, typing inside one does nothing); the reference list is read-only in the page (the References panel edits it). */
export const refGuard = new Plugin({
  props: {
    decorations: (state) => { let d: Decoration[] = []; state.doc.forEach((n, pos) => { if (n.attrs.role === "doc-bibliography") d = [Decoration.node(pos, pos + n.nodeSize, { contenteditable: "false" })]; }); return d.length ? DecorationSet.create(state.doc, d) : null; },
    handleClick: (view, pos) => { const run = refRun(view.state.doc.resolve(pos), 0); if (!run) return false; view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, run.from, run.to))); return true; },
    handleTextInput: (view, from, to) => (inBibliography(view.state) ? bibNag() : from === to && !!refRun(view.state.doc.resolve(from), 0)),
    handlePaste: (view) => inBibliography(view.state) && bibNag(),
    handleKeyDown: (view, e) => {
      const mod = e.ctrlKey || e.metaKey, edit = /^(Backspace|Delete|Enter)$/.test(e.key) || (!mod && !e.altKey && e.key.length === 1) || (mod && /^[xv]$/i.test(e.key));
      return edit && inBibliography(view.state) ? bibNag() : false;
    },
  },
});

/** Selections never end inside a citation: an end that lands in one moves out to include all of it. */
export const wholeRefs = new Plugin({
  appendTransaction(_trs, old, state) {
    const sel = state.selection;
    if (!(sel instanceof TextSelection) || sel.eq(old.selection)) return null;
    const a = refRun(sel.$anchor, 0), h = refRun(sel.$head, 0);
    if (!a && !h) return null;
    const move = sel.empty ? (sel.head > old.selection.head ? "to" : "from") : null;
    const edge = (r: { from: number; to: number } | null, pos: number, lo: boolean) => (r ? (move ? r[move] : lo ? r.from : r.to) : pos);
    const lo = Math.min(sel.anchor, sel.head) === sel.anchor, anchor = edge(a, sel.anchor, lo), head = edge(h, sel.head, !lo);
    return anchor === sel.anchor && head === sel.head ? null : state.tr.setSelection(TextSelection.create(state.doc, anchor, head));
  },
});

/**
 * The bibliography keeps only what the text cites: an entry whose last citation was removed goes, and the remaining numbers close up.
 * A cut holds its entries until the next edit, so pasting the citation back finds them. Pruned entries are remembered in the plugin state for the References panel.
 * Every local edit also tidies the list (`tidyBib`): unique ids, alphabetical order, the "References" heading.
 */
export const bibGuard = new Plugin<Bib>({
  key: bibKey,
  state: {
    init: () => ({ held: new Set(), kept: new Map() }),
    apply(tr, v, _old, state) {
      const forget = tr.getMeta(bibKey)?.forget as string | undefined;
      const lib = tr.getMeta(bibKey)?.lib as [string, { text: string; csl: Csl | null }][] | undefined; // the paper's saved library, merged in once the paper has loaded
      if (!tr.docChanged && !forget && !lib) return v;
      const kept = new Map(v.kept);
      if (lib) { const have = new Set(references(state.doc).map((r) => r.text)); for (const [id, e] of lib) if (!have.has(e.text)) kept.set(id, e); }
      if (tr.docChanged) {
        const now = new Set(references(state.doc).map((r) => r.id));
        for (const r of references(tr.before)) if (!now.has(r.id)) kept.set(r.id, { text: r.text, csl: r.csl });
        for (const id of now) kept.delete(id);
      }
      if (forget) kept.delete(forget);
      return { kept, held: tr.docChanged ? (tr.getMeta("uiEvent") === "cut" ? lostCites(tr.before, state.doc, v.held) : new Set()) : v.held };
    },
  },
  appendTransaction(trs, old, state) {
    if (!trs.some((tr) => tr.docChanged) || trs.some((tr) => tr.getMeta(ySyncPluginKey)?.isChangeOrigin)) return null;
    const tr = state.tr;
    if (!trs.some((tr) => tr.getMeta("uiEvent") === "cut")) {
      const lost = lostCites(old.doc, state.doc, bibKey.getState(old)!.held);
      for (const id of lost) dropRef(tr, id);
      if (lost.size) relabelCites(tr, citeStyleOf(tr.doc));
    }
    tidyBib(tr); // ids, order and heading, whatever the edit did
    return tr.docChanged ? tr : null;
  },
});
/** Bibliography entries cited before (or held) and not cited now. */
const lostCites = (before: PMNode, now: PMNode, held: Set<string>) => {
  const was = citeCounts(before), is = citeCounts(now), out = new Set(held);
  for (const r of references(before)) if (was.has(r.id)) out.add(r.id);
  for (const id of [...out]) if (is.has(id)) out.delete(id);
  return out;
};

/** A note never outlives its link: drop doc-endnote items nobody links to (and an emptied Notes section), then renumber the labels. */
export const footnoteGuard = new Plugin({
  appendTransaction(trs, _old, state) {
    if (!trs.some((tr) => tr.docChanged) || trs.some((tr) => tr.getMeta(ySyncPluginKey)?.isChangeOrigin)) return null;
    const notes: { id: string; from: number; to: number }[] = [], links: { from: number; to: number; id: string }[] = [];
    state.doc.descendants((n, pos) => {
      if (n.type === S.nodes.list_item && n.attrs.role === "doc-endnote") notes.push({ id: n.attrs.id, from: pos, to: pos + n.nodeSize });
      const l = n.isText && n.marks.find((m) => m.type === S.marks.link && /^#fn-/.test(m.attrs.href));
      if (l) links.push({ from: pos, to: pos + n.nodeSize, id: l.attrs.href.slice(1) });
    });
    if (!notes.length) return null;
    const live = notes.filter((x) => links.some((l) => l.id === x.id));
    const tr = state.tr;
    for (const x of notes.slice().reverse()) {
      if (live.includes(x)) continue;
      const $p = state.doc.resolve(x.from), list = $p.parent;
      if (list.childCount === 1 && $p.depth > 1) { const at = $p.before($p.depth - 1), sec = $p.node($p.depth - 1); tr.delete(at, at + sec.nodeSize); } // last note: drop the whole Notes section
      else tr.delete(x.from, x.to);
    }
    for (const l of links.slice().reverse()) {
      const i = live.findIndex((x) => x.id === l.id);
      if (i >= 0 && state.doc.textBetween(l.from, l.to) !== String(i + 1)) tr.replaceWith(tr.mapping.map(l.from), tr.mapping.map(l.to), S.text(String(i + 1), [S.marks.link.create({ href: `#${l.id}` })]));
    }
    return tr.steps.length ? tr : null;
  },
});

/**
 * Footnote at the cursor: a link to a doc-endnote item (RASH/DPUB-ARIA) in a "Notes" section, created before the
 * references on first use. Items sit in reading order and every link label is renumbered to its item's place.
 * footnoteGuard sweeps notes whose link is gone and renumbers the rest.
 */
export const insertFootnote: Command = (state, dispatch) => {
  const $from = state.selection.$from;
  if (!$from.parent.type.allowsMarkType(S.marks.link) || $from.parent.type === S.nodes.heading) return false; // a note mark would end up in the outline text
  for (let d = $from.depth; d > 0; d--) if ($from.node(d).attrs.role === "doc-endnotes") return false; // no notes inside notes
  const find = (doc: PMNode) => {
    let hit: { pos: number; list: PMNode } | null = null;
    doc.forEach((n, p) => { if (!hit && n.attrs.role === "doc-endnotes") n.forEach((c, o) => { if (!hit && c.type === S.nodes.ordered_list) hit = { pos: p + 1 + o + 1, list: c }; }); });
    return hit as { pos: number; list: PMNode } | null;
  };
  const has = find(state.doc);
  if (!has && hasRole(state.doc, "doc-endnotes")) return false; // a Notes section someone emptied of its list
  if (!dispatch) return true;

  const id = uid("fn"), item = S.nodes.list_item.create({ id, role: "doc-endnote" }, S.nodes.paragraph.create());
  const ids = new Set<string>(), links = (doc: PMNode) => {
    const out: { from: number; to: number; id: string }[] = [];
    doc.descendants((n, pos) => { const l = n.isText && n.marks.find((m) => m.type === S.marks.link); if (l && ids.has(l.attrs.href.slice(1))) out.push({ from: pos, to: pos + n.nodeSize, id: l.attrs.href.slice(1) }); });
    return out;
  };
  has?.list.forEach((li) => ids.add(li.attrs.id));
  const before = links(state.doc).filter((l) => l.from < $from.pos).length;
  ids.add(id);

  const tr = state.tr.replaceSelectionWith(S.text("1", [S.marks.link.create({ href: `#${id}` })]), false);
  let noteAt: number; // where the new note's paragraph starts
  const list = find(tr.doc);
  if (list) {
    const i = Math.min(before, list.list.childCount);
    let at = list.pos;
    for (let j = 0; j < i; j++) at += list.list.child(j).nodeSize;
    tr.insert(at, item);
    noteAt = at + 1;
  } else {
    let at = tr.doc.content.size;
    tr.doc.forEach((n, pos) => { if (n.attrs.role === "doc-bibliography") at = Math.min(at, pos); });
    const heading = S.nodes.heading.create(null, S.text("Notes"));
    tr.insert(at, S.nodes.section.create({ role: "doc-endnotes" }, [heading, S.nodes.ordered_list.create(null, item)]));
    noteAt = at + heading.nodeSize + 3;
  }
  // Renumber by reading order of the items, back to front so earlier positions stay valid.
  const order: string[] = [];
  find(tr.doc)!.list.forEach((li) => order.push(li.attrs.id));
  const steps = tr.steps.length;
  for (const l of links(tr.doc).reverse()) {
    const label = String(order.indexOf(l.id) + 1);
    if (tr.doc.textBetween(l.from, l.to) !== label) tr.replaceWith(l.from, l.to, S.text(label, [S.marks.link.create({ href: `#${l.id}` })]));
  }
  dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve(tr.mapping.slice(steps).map(noteAt) + 1))).scrollIntoView());
  return true;
};

export const toggleLink = (href: string | null): Command => (state, dispatch) => {
  const { from, to } = state.selection;
  if (state.doc.rangeHasMark(from, to, S.marks.link)) return toggleMark(S.marks.link)(state, dispatch);
  if (!href) return false;
  let ok = /^(https?:|mailto:)/.test(href) || !dispatch; // no dispatch: just asking whether a link can be made
  if (!ok && href.startsWith("#")) state.doc.descendants((n) => { ok ||= n.attrs.id === href.slice(1); return !ok; });
  if (!ok) return notify("A link needs an http(s) or mailto address, or #id of something in the paper.", "info"), false;
  return toggleMark(S.marks.link, { href })(state, dispatch);
};

/**
 * "/" at the start of an empty line or after a space opens the insert menu. The plugin state is the position of the "/"
 * while the menu is open (null otherwise); it closes when the cursor leaves the "/word" being typed.
 */
export const slashKey = new PluginKey<number | null>("slash");
export const slash = new Plugin<number | null>({
  key: slashKey,
  state: {
    init: () => null,
    apply(tr, from, _old, state) {
      const open = tr.getMeta(slashKey);
      if (open !== undefined) return open;
      if (from == null) return null;
      from = tr.mapping.map(from);
      const sel = state.selection;
      return sel.empty && sel.from > from && /^\/\w*$/.test(state.doc.textBetween(from, sel.from, "\0", "\0")) ? from : null;
    },
  },
  props: {
    handleTextInput(view, from, to, text) {
      const $from = view.state.doc.resolve(from);
      // At the start of a heading, caption or cell the menu stays closed: say why instead of looking broken.
      if (text === "/" && !$from.parentOffset && $from.parent.isTextblock && $from.parent.type !== S.nodes.paragraph) notify("The / menu works in body paragraphs: put the cursor in one to insert here.", "info");
      if (text !== "/" || $from.parent.type !== S.nodes.paragraph || !sectionDepth($from)) return false;
      if ($from.parentOffset && !/\s$/.test($from.parent.textBetween(Math.max(0, $from.parentOffset - 1), $from.parentOffset))) return false;
      view.dispatch(view.state.tr.insertText("/", from, to).setMeta(slashKey, from));
      return true;
    },
  },
});

/** Enter in a caption leaves the figure: onto the paragraph after it, adding an empty one when the figure ends its section. */
export const captionEnter: Command = (state, dispatch) => {
  const { $from } = state.selection;
  if ($from.parent.type !== S.nodes.figcaption) return false;
  if (dispatch) {
    const after = $from.after($from.depth - 1), next = state.doc.resolve(after).nodeAfter;
    const tr = next?.type === S.nodes.paragraph ? state.tr : state.tr.insert(after, S.nodes.paragraph.create());
    dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve(after + 1))).scrollIntoView());
  }
  return true;
};

/** Enter in an empty last paragraph of a section (an abstract, say) leaves it: the paragraph moves to the top of the next section's body. */
export const leaveSection: Command = (state, dispatch) => {
  const { $from } = state.selection;
  if (!state.selection.empty || $from.parent.type !== S.nodes.paragraph || $from.parent.content.size || $from.depth < 1) return false;
  const sec = $from.node(-1);
  if (sec.type !== S.nodes.section || sec.childCount < 3 || $from.index(-1) !== sec.childCount - 1) return false; // keep a section's only paragraph
  for (let d = $from.depth - 1; d >= 1; d--) { // the nearest section after this one, at this level or above
    const parent = $from.node(d - 1), i = $from.index(d - 1);
    if (parent.type !== S.nodes.section && parent.type !== S.nodes.doc || i + 1 >= parent.childCount || parent.child(i + 1).type !== S.nodes.section) continue;
    if (dispatch) {
      const p = $from.before(), next = $from.after(d) - 2; // the next section's start once the empty paragraph is gone
      const tr = state.tr.delete(p, p + 2);
      const afterHeading = next + 1 + tr.doc.nodeAt(next)!.child(0).nodeSize;
      tr.insert(afterHeading, S.nodes.paragraph.create());
      dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve(afterHeading + 1))).scrollIntoView());
    }
    return true;
  }
  if (!sec.attrs.role || $from.depth !== 2) return false; // a named section (the abstract) that ends the paper: Enter starts the next section instead of piling up empty paragraphs
  if (dispatch) {
    const p = $from.before(), at = $from.after(1) - 2, tr = state.tr.delete(p, p + 2);
    tr.insert(at, S.nodes.section.create(null, [S.nodes.heading.create(), S.nodes.paragraph.create()]));
    dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve(at + 2))).scrollIntoView());
  }
  return true;
};

// Enter anywhere in the header jumps into the paper.
const HEADER = new Set([S.nodes.title, S.nodes.subtitle, S.nodes.authors, S.nodes.keywords]);
export const headerEnter: Command = (state, dispatch) => {
  if (!HEADER.has(state.selection.$from.parent.type)) return false;
  if (dispatch) dispatch(state.tr.setSelection(TextSelection.near(state.doc.resolve(bodyStart(state.doc)))));
  return true;
};

/** Append an empty author and select it; the selected author is what the author card edits. */
export const addAuthor: Command = (state, dispatch) => {
  const pos = headPos(state.doc, HEAD.authors) + state.doc.child(HEAD.authors).content.size;
  if (dispatch) { const tr = state.tr.insert(pos, S.nodes.author.create()); dispatch(tr.setSelection(NodeSelection.create(tr.doc, pos))); }
  return true;
};
const hasRole = (doc: PMNode, role: string) => { let has = false; doc.forEach((n) => { has ||= n.attrs.role === role; }); return has; };
/** Insert a named section with an empty paragraph and put the cursor in it. */
const addRoleSection = (role: string, heading: string, pos: (doc: PMNode) => number): Command => (state, dispatch) => {
  if (hasRole(state.doc, role)) return false; // one per paper
  const at = pos(state.doc);
  const node = S.nodes.section.create({ role }, [S.nodes.heading.create(null, S.text(heading)), S.nodes.paragraph.create()]);
  if (dispatch) { const tr = state.tr.insert(at, node); dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve(at + node.nodeSize - 2))).scrollIntoView()); }
  return true;
};
/** The abstract goes first; acknowledgements go just before the references, or last. */
export const addAbstract = addRoleSection("doc-abstract", "Abstract", bodyStart);
export const addAcknowledgements = addRoleSection("doc-acknowledgements", "Acknowledgements", (doc) => {
  let at = doc.content.size;
  doc.forEach((n, pos) => { if (n.attrs.role === "doc-bibliography") at = Math.min(at, pos); });
  return at;
});
/**
 * Funding, competing interests and data availability: RASH has no role for them (see packages/rash/RASH-GAPS.md), so they are plain
 * sections with a fixed id, just before the acknowledgements, references or notes. One per paper.
 */
export const addStatement = (id: string, heading: string): Command => (state, dispatch) => {
  let has = false, at = state.doc.content.size;
  state.doc.forEach((n, pos) => {
    has ||= n.attrs.id === id;
    if (/^doc-(acknowledgements|bibliography|endnotes)$/.test(n.attrs.role)) at = Math.min(at, pos);
  });
  if (has) return false;
  const node = S.nodes.section.create({ id }, [S.nodes.heading.create(null, S.text(heading)), S.nodes.paragraph.create()]);
  if (dispatch) { const tr = state.tr.insert(at, node); dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve(at + node.nodeSize - 2))).scrollIntoView()); }
  return true;
};
export const selectedAuthor = (state: EditorState) => {
  const s = state.selection;
  return s instanceof NodeSelection && s.node.type === S.nodes.author ? { pos: s.from, node: s.node } : null;
};

// Header chrome, derived from the doc: "+ Add …" for each missing header line and the abstract, affiliation numbers
// (and * for corresponding authors) after each name, then the numbered affiliation list and "+ Add author".
const el = (tag: string, text: string, className = "") => Object.assign(document.createElement(tag), { textContent: text, className });
/** A button inside the editor that acts without taking focus away from it. */
const button = (text: string, className: string, onClick: () => void) => {
  const b = Object.assign(el("button", text, className), { type: "button", contentEditable: "false" });
  b.addEventListener("mousedown", (e) => e.preventDefault());
  b.addEventListener("click", onClick);
  return b;
};
/** A link that opens outside the editor (new tab for the web, the mail app for mailto:). */
const link = (href: string, text: string, className: string, title: string) => {
  const a = Object.assign(el("a", text, className), { href, title });
  if (href.startsWith("http")) Object.assign(a, { target: "_blank", rel: "noopener noreferrer" });
  return a;
};
const focusKey = new PluginKey<boolean>("focus");
const LINES = [[HEAD.title, "title"], [HEAD.subtitle, "subtitle"], [HEAD.keywords, "keywords"]] as const;
const bylineChrome = new Plugin<boolean>({
  key: focusKey,
  // Whether the editor has focus, so an empty line shows "+ Add …" until someone is actually typing in it.
  state: { init: () => false, apply: (tr, focused) => tr.getMeta(focusKey) ?? focused },
  props: {
    handleDOMEvents: {
      focus: (view) => { view.dispatch(view.state.tr.setMeta(focusKey, true)); return false; },
      blur: (view) => { view.dispatch(view.state.tr.setMeta(focusKey, false)); return false; },
    },
    decorations(state) {
      const doc = state.doc, by = byline(doc), decos: Decoration[] = [];
      for (const [i, what] of LINES) {
        if (doc.child(i).content.size) continue;
        const start = headPos(doc, i), node = (cls: string) => Decoration.node(start - 1, start + 1, { class: cls });
        if (focusKey.getState(state) && state.selection.$from.pos === start) decos.push(node("is-empty"));
        else if (i === HEAD.subtitle && !doc.child(HEAD.title).content.size) decos.push(node("is-collapsed")); // title first
        // Read the position on click: a keyed widget keeps its DOM, and this closure, while the lines above it change.
        else decos.push(Decoration.widget(start, (view) => button(`+ Add ${what}`, "add-btn", () => {
          view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, headPos(view.state.doc, i))));
          view.focus();
        }), { side: -1, key: what, stopEvent: () => true }));
      }
      // Keywords read as tags; clicking them shows the comma-separated text to edit.
      const kw = doc.child(HEAD.keywords), kwStart = headPos(doc, HEAD.keywords), tags = paperMeta(doc).keywords;
      const editingKw = focusKey.getState(state) && state.selection.$from.depth === 1 && state.selection.$from.index(0) === HEAD.keywords;
      if (tags.length && !editingKw) {
        decos.push(Decoration.inline(kwStart, kwStart + kw.content.size, { class: "kw-raw" }));
        decos.push(Decoration.widget(kwStart, (view) => {
          const b = button("", "kw-tags", () => {
            const d = view.state.doc;
            view.dispatch(view.state.tr.setSelection(TextSelection.create(d, headPos(d, HEAD.keywords) + d.child(HEAD.keywords).content.size)));
            view.focus();
          });
          b.title = "Edit keywords";
          b.append(...tags.map((t) => el("span", t, "kw-tag")));
          return b;
        }, { side: -1, key: `kw-${tags.join("\n")}`, stopEvent: () => true }));
      }
      doc.descendants((n, pos) => {
        if (n.type === S.nodes.heading && !n.content.size) decos.push(Decoration.node(pos, pos + 2, { class: "is-empty" }));
        return n.type === S.nodes.doc || n.type === S.nodes.section;
      });
      if (!hasRole(doc, "doc-abstract")) decos.push(Decoration.widget(bodyStart(doc), (view) =>
        button("+ Add abstract", "add-btn add-abstract", () => { addAbstract(view.state, view.dispatch); view.focus(); }),
        { side: -1, key: "abstract", stopEvent: () => true }));
      // The selected author and the date, for a style that draws the byline from its own markup (components/adapters/byline.ts); a node decoration reaches that node view's update.
      const aStart = headPos(doc, HEAD.authors), sel = selectedAuthor(state);
      decos.push(Decoration.node(aStart - 1, aStart + doc.child(HEAD.authors).content.size + 1, {}, { sel: sel ? sel.pos - aStart : -1, date: headField(doc, "date") }));
      let i = 0, pos = headPos(doc, HEAD.authors);
      doc.child(HEAD.authors).forEach((n) => {
        pos += n.nodeSize;
        const a = n.attrs.name.trim() ? by.authors[i++] : null;
        const marks = a ? [...a.refs, ...(a.corresponding ? ["*"] : [])].join(",") : "";
        // Each author's own affiliations and email, hidden unless the style sets authors in columns; see the styles repo.
        const own = a ? [...a.affiliations, ...(a.email ? [a.email] : [])] : [];
        if (marks || a?.orcid || own.length) decos.push(Decoration.widget(pos, () => {
          const box = el("span", "", "author-marks");
          if (marks) box.append(el("sup", marks));
          if (a?.orcid) box.append(link(`https://orcid.org/${encodeURIComponent(a.orcid)}`, "iD", "orcid", `ORCID ${a.orcid}`));
          if (own.length) box.append(...own.map((t) => el("span", t, t === a?.email ? "author-line author-mail" : "author-line")));
          return box;
        }, { side: -1, key: `marks-${marks}-${a?.orcid}-${own.join("|")}`, stopEvent: () => true }));
      });
      const contacts = by.authors.filter((a) => a.corresponding), emails = by.authors.filter((a) => a.email);
      const note = contacts.length ? `Corresponding author${contacts.length > 1 ? "s" : ""}: ${contacts.map((a) => a.name).join(", ")}` : "";
      decos.push(Decoration.widget(pos, (view) => {
        const box = el("span", "", "byline-extra");
        const add = button("+ Add author", "add-btn", () => addAuthor(view.state, view.dispatch));
        // p-aff (and data-note for the lines that are not affiliations) is the shared name a style's CSS uses; see the rash-framework/styles repo.
        const row = (mark: string, text: string, isNote = false) => { const r = el("span", "", "affiliation p-aff"); if (isNote) r.setAttribute("data-note", ""); r.append(el("sup", mark), text); return r; };
        const when = headField(doc, "date"); // shown by styles that print a date under the authors
        if (when) box.append(el("span", new Date(when + "T00:00").toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" }), "byline-date"));
        box.append(add, ...by.affiliations.map((a, n) => row(String(n + 1), a)), ...(note ? [row("*", note, true)] : []));
        if (emails.length) {
          const r = el("span", "", "affiliation p-aff emails"); r.setAttribute("data-note", "");
          emails.forEach((a, n) => r.append(n ? ", " : "", link(`mailto:${a.email}`, a.email, "", `Email ${a.name}`)));
          box.append(r);
        }
        return box;
      }, { side: 1, key: [...by.affiliations, note, headField(doc, "date"), ...emails.map((a) => a.email)].join("\n"), stopEvent: () => true }));
      return DecorationSet.create(doc, decos);
    },
  },
});

export const marks = {
  strong: toggleMark(S.marks.strong), em: toggleMark(S.marks.em), underline: toggleMark(S.marks.underline), strike: toggleMark(S.marks.strike), code: toggleMark(S.marks.code), math: toggleMark(S.marks.math),
  sup: toggleMark(S.marks.sup), sub: toggleMark(S.marks.sub),
};
/** Like wrapInList, but inside the other kind of list it switches that list's kind instead of doing nothing. */
const listAs = (type: NodeType, other: NodeType): Command => (state, dispatch) => {
  const { $from } = state.selection;
  for (let d = $from.depth; d > 0 && $from.node(d).type !== type; d--) {
    if ($from.node(d).type !== other) continue;
    if (dispatch) dispatch(state.tr.setNodeMarkup($from.before(d), type));
    return true;
  }
  return wrapInList(type)(state, dispatch);
};
export const blocks = {
  paragraph: setBlockType(S.nodes.paragraph), code: setBlockType(S.nodes.code_block), equation: setBlockType(S.nodes.display_math), quote: wrapIn(S.nodes.blockquote),
  bullets: listAs(S.nodes.bullet_list, S.nodes.ordered_list), numbers: listAs(S.nodes.ordered_list, S.nodes.bullet_list),
};
export { undo, redo };

// ---------- highlight what other people and agents just changed ----------
type Remote = { ready: boolean; set: DecorationSet };
const remoteKey = new PluginKey<Remote>("remote");
export const remoteHighlights = new Plugin<Remote>({
  key: remoteKey,
  state: {
    init: () => ({ ready: false, set: DecorationSet.empty }),
    apply(tr, prev) {
      const meta = tr.getMeta(remoteKey);
      if (meta === "clear") return { ready: true, set: DecorationSet.empty };
      if (meta === "ready") return { ready: true, set: prev.set };
      const set = prev.set.map(tr.mapping, tr.doc);
      // Loading the paper is not "a change by someone else": highlight only after the first sync.
      if (!prev.ready || !tr.docChanged || !tr.getMeta(ySyncPluginKey)?.isChangeOrigin) return { ready: prev.ready, set };
      return { ready: true, set };
    },
  },
  props: { decorations: (s) => remoteKey.getState(s)!.set },
});
export const markSynced = (tr: Transaction) => tr.setMeta(remoteKey, "ready");

// ---------- review what someone else changed: struck-out old text, green new text, Accept / Reject ----------
// A review keeps the paper as it was before the first unreviewed remote edit (`base`) and diffs against it, so
// continuous typing by a co-author stays one review, and only the words that differ are marked.
export type Span = { from: number; to: number; old: Slice };
export type Review = { spans: Span[]; base: PMNode; actor: string; agent: boolean; version: boolean; revert?: string };
// `version`: a comparison with a saved version, kept while you keep editing (a co-author's edit is dropped when you type).
// `spans` (not for a version comparison) are fixed when the remote edit lands and mapped through your own edits; `local`: you edited since.
type RS = { base: PMNode | null; actor: string; agent: boolean; version?: boolean; revert?: string; spans?: Span[]; local?: boolean };
const reviewKey = new PluginKey<RS>("review");

/** Changed ranges of `b` against `a` (both with the same node type), as tight as the structure allows: paragraphs are diffed inside, not whole. */
export function diffSpans(a: PMNode, b: PMNode, pa: number, pb: number, out: Span[]) {
  if (a.inlineContent) {
    const s = b.content.findDiffStart(a.content);
    if (s == null) return;
    let { a: eb, b: ea } = b.content.findDiffEnd(a.content)!;
    const o = s - Math.min(ea, eb);
    if (o > 0) { ea += o; eb += o; }
    // Widen to whole words: "reach" vs "address" reads better as "reachable" vs "addressable". One char per leaf keeps indexes = offsets.
    const tb = b.textBetween(0, b.content.size, "", "\ufffc"), ta = a.textBetween(0, a.content.size, "", "\ufffc");
    let st = s;
    const W = { test: (c: string) => /[^\s\ufffc]/.test(c) }; // a word character: not a space and not an inline object (an author chip is its own unit)
    while (st > 0 && W.test(tb[st - 1] ?? " ") && W.test(tb[st] ?? " ")) st--; // only when the change starts inside a word: text added after a space leaves the word before it alone
    while (eb < tb.length && W.test(tb[eb])) eb++;
    while (ea < ta.length && W.test(ta[ea])) ea++;
    out.push({ from: pb + st, to: pb + eb, old: a.slice(st, ea) });
    return;
  }
  const ca: PMNode[] = [], cb: PMNode[] = [];
  a.forEach((n) => ca.push(n)); b.forEach((n) => cb.push(n));
  const offs = (cs: PMNode[], at: number) => cs.reduce((o, n) => (o.push(o[o.length - 1] + n.nodeSize), o), [at]);
  const oa = offs(ca, pa), ob = offs(cb, pb);
  // The five header nodes are always there: compare them one by one, so a changed title or DOI is its own change whatever happens in the body.
  const head = a.type === S.nodes.doc ? Math.min(Object.keys(HEAD).length, ca.length, cb.length) : 0; // (the paper before its very first edit has no nodes at all)
  const pair = (k: number) => { // same position in both: equal, or diffed inside, or (different kind or attributes such as id/role/level, or an atom like the hidden details) replaced whole
    if (ca[k].eq(cb[k])) return;
    if (ca[k].sameMarkup(cb[k]) && !ca[k].isLeaf) diffSpans(ca[k], cb[k], oa[k] + 1, ob[k] + 1, out);
    else out.push({ from: ob[k], to: ob[k + 1], old: a.slice(oa[k] - pa, oa[k + 1] - pa) });
  };
  for (let k = 0; k < head; k++) pair(k);
  let p = head, q = 0;
  while (p < ca.length && p < cb.length && ca[p].eq(cb[p])) p++;
  while (q < ca.length - p && q < cb.length - p && ca[ca.length - 1 - q].eq(cb[cb.length - 1 - q])) q++;
  // The changed middle: old children i0..i1 against new j0..j1.
  const middle = (i0: number, i1: number, j0: number, j1: number) => {
    const ma = i1 - i0, mb = j1 - j0, m = Math.min(ma, mb);
    if (!ma && !mb) return;
    // A different number of blocks (a paragraph split or joined, a section started, blocks added or removed) with more than one edit:
    // line up the blocks that did not change and diff each gap on its own, or every block after the first edit is paired with the wrong one.
    if (ma !== mb && ma && mb && ma * mb <= 250_000) {
      const L = Array.from({ length: ma + 1 }, () => new Uint32Array(mb + 1)); // longest common run of unchanged blocks, from the end
      for (let x = ma - 1; x >= 0; x--) for (let y = mb - 1; y >= 0; y--) L[x][y] = ca[i0 + x].eq(cb[j0 + y]) ? L[x + 1][y + 1] + 1 : Math.max(L[x + 1][y], L[x][y + 1]);
      if (L[0][0]) {
        let x = 0, y = 0, gx = 0, gy = 0;
        while (x < ma && y < mb) {
          if (ca[i0 + x].eq(cb[j0 + y])) { middle(i0 + gx, i0 + x, j0 + gy, j0 + y); x++; y++; gx = x; gy = y; }
          else if (L[x + 1][y] >= L[x][y + 1]) x++; else y++;
        }
        return middle(i0 + gx, i1, j0 + gy, j1);
      }
    }
    // Pairwise; whatever is left over was added or removed. Neighbouring blocks replaced whole are ONE change:
    // put back one by one, a block could land after a subsection, where the schema refuses it and the undo comes out mangled.
    const pairwise: Span[] = [];
    let run = -1;
    const flush = (ka: number, kb: number) => { if (run >= 0) pairwise.push({ from: ob[j0 + run - i0], to: ob[kb], old: a.slice(oa[run] - pa, oa[ka] - pa) }); run = -1; };
    for (let k = 0; k < m; k++) {
      const x = ca[i0 + k], y = cb[j0 + k];
      if (x.eq(y)) { flush(i0 + k, j0 + k); continue; }
      if (x.sameMarkup(y) && !x.isLeaf) { flush(i0 + k, j0 + k); diffSpans(x, y, oa[i0 + k] + 1, ob[j0 + k] + 1, pairwise); }
      else if (run < 0) run = i0 + k;
    }
    if (ma !== mb && run < 0) run = i0 + m;
    flush(i1, j1);
    // A paragraph split or joined, or a section started in the middle of one (Enter, Backspace, "#"), changes the number of blocks,
    // so pairing marks everything after the cut. The one range where the text really differs, ignoring wrapper attributes, is often
    // far smaller: use it when it is, and only if putting it back gives exactly the old blocks.
    const tight = ma !== mb && (() => {
      const fa = a.slice(oa[i0] - pa, oa[i1] - pa).content, fb = b.slice(ob[j0] - pb, ob[j1] - pb).content;
      const st = diffStart(fa, fb, 0), end = diffEnd(fa, fb, fa.size, fb.size);
      if (st == null || !end) return null;
      let { a: ea, b: eb } = end;
      const o = st - Math.min(ea, eb);
      if (o > 0) { ea += o; eb += o; }
      const span = { from: ob[j0] + st, to: ob[j0] + eb, old: a.slice(oa[i0] - pa + st, oa[i0] - pa + ea) };
      try {
        const at = ob[j0] - pb, r = new Transform(b).replace(span.from - pb, span.to - pb, span.old).doc;
        return r.content.size - b.content.size === fa.size - fb.size && r.slice(at, at + fa.size).content.eq(fa) && r.slice(0, at).content.eq(b.slice(0, at).content) && r.slice(at + fa.size).content.eq(b.slice(at + fb.size).content) ? span : null;
      } catch { return null; }
    })();
    const cost = (ss: Span[]) => ss.reduce((n, x) => n + x.to - x.from + x.old.size, 0);
    out.push(...(tight && cost([tight]) < cost(pairwise) ? [tight] : pairwise));
  };
  middle(p, ca.length - q, p, cb.length - q);
}
// Fragment.findDiffStart / findDiffEnd, except that nodes of the same type are entered even when their attributes differ
// (a new section gets a new id): the caller checks the result by applying it.
function diffStart(a: Fragment, b: Fragment, pos: number): number | null {
  for (let i = 0; ; i++) {
    if (i === a.childCount || i === b.childCount) return a.childCount === b.childCount ? null : pos;
    const x = a.child(i), y = b.child(i);
    if (x === y) { pos += x.nodeSize; continue; }
    if (x.type !== y.type || !Mark.sameSet(x.marks, y.marks)) return pos;
    if (x.isText && x.text !== y.text) { for (let j = 0; x.text![j] === y.text![j]; j++) pos++; return pos; }
    if (x.content.size || y.content.size) { const inner = diffStart(x.content, y.content, pos + 1); if (inner != null) return inner; }
    pos += x.nodeSize;
  }
}
function diffEnd(a: Fragment, b: Fragment, posA: number, posB: number): { a: number; b: number } | null {
  for (let iA = a.childCount, iB = b.childCount; ;) {
    if (iA === 0 || iB === 0) return iA === iB ? null : { a: posA, b: posB };
    const x = a.child(--iA), y = b.child(--iB);
    if (x === y) { posA -= x.nodeSize; posB -= x.nodeSize; continue; }
    if (x.type !== y.type || !Mark.sameSet(x.marks, y.marks)) return { a: posA, b: posB };
    if (x.isText && x.text !== y.text) {
      for (let k = 0, n = Math.min(x.text!.length, y.text!.length); k < n && x.text![x.text!.length - k - 1] === y.text![y.text!.length - k - 1]; k++) { posA--; posB--; }
      return { a: posA, b: posB };
    }
    if (x.content.size || y.content.size) { const inner = diffEnd(x.content, y.content, posA - 1, posB - 1); if (inner) return inner; }
    posA -= x.nodeSize; posB -= y.nodeSize;
  }
}

/** True when two docs differ only in suggestion and comment marks (suggested text counts as absent). */
export const onlyAnnotations = (a: PMNode, b: PMNode) => {
  if (a.eq(b)) return false; // no change at all is not "only annotations"
  const bare = (d: PMNode) => { const o = original(d); return new Transform(o).removeMark(0, o.content.size, S.marks.comment).doc; };
  return bare(a).eq(bare(b));
};
/** y-prosemirror applies every remote update as ONE replace of the whole document, so `tr.mapping` sends every position to 0 or the end and a pending span would swell to the entire paper. The real change is the range where the two documents differ. */
const remoteMap = (a: PMNode, b: PMNode) => {
  const s = a.content.findDiffStart(b.content);
  if (s == null) return StepMap.empty;
  let { a: ea, b: eb } = a.content.findDiffEnd(b.content)!;
  const o = s - Math.min(ea, eb);
  if (o > 0) { ea += o; eb += o; }
  return new StepMap([s, ea - s, eb - s]);
};
export const agentReview = new Plugin<RS>({
  key: reviewKey,
  state: {
    init: () => ({ base: null, actor: "", agent: false }),
    apply(tr, prev, oldState) {
      const meta = tr.getMeta(reviewKey);
      if (meta === "done") return { base: null, actor: "", agent: false };
      if (typeof meta?.accept === "number") { // accept one change: it stops being pending, the text stays
        const rest = (prev.spans ?? (prev.base ? (() => { const o: Span[] = []; diffSpans(prev.base, tr.doc, 0, 0, o); return o; })() : [])).filter((_, i) => i !== meta.accept);
        return rest.length ? { ...prev, spans: rest, local: true } : { base: null, actor: "", agent: false };
      }
      if (meta?.compare) return { base: meta.compare, actor: meta.label, agent: true, version: true, revert: meta.revert };
      // The server's "someone changed it" notice arrives after the update itself and names who.
      // Everyone who edited since the last review is named; one agent among them makes it an Accept/Reject review.
      // The notice can arrive before the update it describes, so the name is kept even while there is nothing to diff yet (it shows once the update lands).
      const diff = (a: PMNode) => { const o: Span[] = []; diffSpans(a, tr.doc, 0, 0, o); return o; };
      // your edit: a span you typed in or over (its content changed) is dropped, the rest moves along
      const yOrigin = !!tr.getMeta(ySyncPluginKey)?.isChangeOrigin, mp = yOrigin && tr.docChanged ? remoteMap(oldState.doc, tr.doc) : tr.mapping;
      const mapped = () => (prev.spans ?? []).flatMap((s) => { const f = tr.mapping.map(s.from, 1), t = tr.mapping.map(s.to, -1); return t - f === s.to - s.from && oldState.doc.slice(s.from, s.to).eq(tr.doc.slice(f, t)) ? [{ ...s, from: f, to: t }] : []; });
      // a remote edit after yours: earlier spans grow around it, and the change itself (diff of the doc before/after it) is added
      const remote = (base: PMNode) => {
        if (!prev.local) return diff(base);
        const keep = (prev.spans ?? []).map((s) => ({ ...s, from: mp.map(s.from, -1), to: mp.map(s.to, 1) })), nw: Span[] = [];
        diffSpans(oldState.doc, tr.doc, 0, 0, nw);
        return [...keep, ...nw.filter((n) => !keep.some((k) => n.from <= k.to && k.from <= n.to))].sort((a, b) => a.from - b.from);
      };
      const fresh = (base: PMNode | null) => base ? (prev.local ? prev.spans : diff(base)) : undefined; // a notice changes no text
      if (meta?.actor) return prev.version ? prev : { ...prev, base: prev.base, spans: fresh(prev.base), actor: prev.actor.split(", ").includes(meta.actor) ? prev.actor : [prev.actor, meta.actor].filter(Boolean).join(", "), agent: prev.agent || !!meta.agent };
      if (!tr.docChanged) return prev;
      if (prev.version) return prev; // the base stays the saved version, whoever edits
      if (tr.getMeta(ySyncPluginKey)?.isUndoRedoOperation) return prev.spans ? { ...prev, spans: prev.spans.map((s) => ({ ...s, from: mp.map(s.from, -1), to: mp.map(s.to, 1) })) } : prev; // your own Ctrl+Z / Ctrl+Y comes back through Yjs but is not a co-author's edit
      if (tr.getMeta(ySyncPluginKey)?.isChangeOrigin && onlyAnnotations(oldState.doc, tr.doc)) return prev.spans ? { ...prev, spans: prev.spans.map((s) => ({ ...s, from: mp.map(s.from, -1), to: mp.map(s.to, 1) })) } : prev; // suggestions and comments are their own review
      if (tr.getMeta(ySyncPluginKey)?.isChangeOrigin) return remoteKey.getState(oldState)?.ready ? (() => { const base = prev.base ?? oldState.doc; return { ...prev, base, spans: remote(base) }; })() : prev;
      // you edited: spans you did not touch stay pending, the ones you typed in or over are now your text
      const spans = mapped();
      return spans.length ? { ...prev, spans, local: true } : { base: null, actor: "", agent: false };
    },
  },
  props: {
    decorations(state) {
      const r = getReview(state);
      if (!r) return null;
      const decos: Decoration[] = [];
      const at = state.selection.from, cur = r.spans.find((s) => at >= s.from && at <= s.to); // the change the arrows are on: ringed
      for (const { from, to, old } of r.spans) {
        const split = to - from === 2 && !old.size && state.doc.resolve(from).parent !== state.doc.resolve(to).parent, join = from === to && old.openStart > 0 && old.openEnd > 0 && old.content.childCount === 2 && !plain(old.content).trim(); // (whole blocks removed are a closed slice: shown as struck text) // a paragraph break added / removed
        if (split || join) { decos.push(Decoration.widget(from, () => Object.assign(document.createElement(split ? "ins" : "del"), { className: `${split ? "rv-ins" : "rv-del"}${from === cur?.from ? " rv-active" : ""}`, textContent: "¶", title: split ? "New paragraph break" : "Paragraph break removed" }), { side: -1 })); continue; }
        const del = plain(old.content); // removed text stays visible, struck out, for people and agents alike
        if (state.doc.nodeAt(from)?.type.name === "headmeta") { // hidden paper details (DOI, date, license...): shown as a line in the page
          decos.push(Decoration.widget(from, () => {
            const el = Object.assign(document.createElement("div"), { className: "rv-meta" }), after = plain(state.doc.slice(from, to).content);
            el.append("Paper details: ", ...(del ? [Object.assign(document.createElement("del"), { className: "rv-del", textContent: del }), " "] : []), ...(after ? [Object.assign(document.createElement("ins"), { className: "rv-ins", textContent: after })] : []));
            return el;
          }, { side: -1 }));
          continue;
        }
        if (del) decos.push(Decoration.widget(from, () => Object.assign(document.createElement("del"), { className: from === cur?.from ? "rv-del rv-active" : "rv-del", textContent: del + " " }), { side: -1 }));
        if (to > from) decos.push(Decoration.inline(from, to, { class: from === cur?.from ? "rv-ins rv-active" : "rv-ins", title: "Click to see who changed this" }));
      }
      return DecorationSet.create(state.doc, decos);
    },
  },
});
export const markRemoteEdit = (tr: Transaction, actor: string, agent: boolean) => tr.setMeta(reviewKey, { actor, agent });
/** The paper as stored in a saved version (a Yjs update). */
export function versionDoc(bytes: Uint8Array) {
  const d = new Y.Doc();
  Y.applyUpdate(d, bytes);
  return yXmlFragmentToProseMirrorRootNode(d.getXmlFragment(FIELD), S);
}
/** A node's text for review: authors by name (+ their details), hidden paper details as "key value" pairs. Without this a removed author or a changed DOI has no text to show. */
const FIELD_NAME = { date: "Publication date", doi: "DOI", license: "License", type: "Article type", language: "Language" };
const leafText = (n: PMNode) => {
  if (n.type.name === "author") {
    const a = n.attrs;
    return [a.name, a.email, a.orcid && `ORCID ${a.orcid}`, a.affiliations && String(a.affiliations).split("\n").join("; "), a.corresponding && "corresponding", a.roles].filter(Boolean).join(" · ");
  }
  if (n.type.name === "headmeta") {
    try {
      return (JSON.parse(String(n.attrs.items) || "[]") as { tag: string; attrs: Record<string, string> }[]).map((i) => {
        const k = (Object.keys(HEAD_FIELDS) as (keyof typeof HEAD_FIELDS)[]).find((f) => HEAD_FIELDS[f].tag === i.tag && i.attrs[HEAD_FIELDS[f].key] === HEAD_FIELDS[f].is);
        return k ? `${FIELD_NAME[k]}: ${i.attrs[HEAD_FIELDS[k].value]}` : Object.values(i.attrs).join(" ");
      }).join("; ");
    } catch { return ""; }
  }
  return "";
};
export const plain = (f: Fragment) => f.textBetween(0, f.size, " ", leafText);

// Private-use characters that mark inserted / deleted text in a copy of the paper, for the Split panes (see markChanges).
const MARK = { ins0: "\ue000", ins1: "\ue001", del0: "\ue002", del1: "\ue003" };
/** A copy of the paper with the review's changes marked by delimiter characters in the text (hidden details and authors have no text to carry them: shown in the page only). */
export function markChanges(state: EditorState, spans: Span[]): PMNode {
  const tr = state.tr;
  for (const { from, to, old } of [...spans].reverse()) { // last first, so earlier positions hold
    const del = plain(old.content);
    try {
      if (state.doc.resolve(from).parent.inlineContent) {
        if (to > from) tr.insertText(MARK.ins1, to);
        tr.insertText((del ? MARK.del0 + del + MARK.del1 : "") + (to > from ? MARK.ins0 : ""), from);
      } else { // whole blocks added (marked inside) or removed (shown as a struck-out paragraph)
        const blocks: [number, PMNode][] = [];
        state.doc.nodesBetween(from, to, (n, pos) => { if (n.isTextblock) { blocks.push([pos, n]); return false; } });
        for (const [pos, n] of blocks.reverse()) { tr.insertText(MARK.ins1, pos + n.nodeSize - 1); tr.insertText(MARK.ins0, pos + 1); }
        if (del && !state.doc.resolve(from).parent.isTextblock) tr.insert(from, S.nodes.paragraph.create(null, S.text(MARK.del0 + del + MARK.del1)));
      }
    } catch { /* this change has no place for text (authors, hidden details) */ }
  }
  return tr.doc;
}
/**
 * Paper details and authors have no text to carry a mark, but they appear as lines in the HTML head. For the source pane:
 * head lines that are new get marked inserted, lines that are gone are shown struck out. Lines already marked inside (the title) are left alone.
 */
export function markHead(marked: string, baseHtml: string, currentHtml: string) {
  const head = (h: string) => h.slice(0, h.indexOf("<body") < 0 ? h.length : h.indexOf("<body")).split("\n");
  const had = new Set(head(baseHtml)), has = new Set(head(currentHtml)), lines = head(marked), rest = marked.slice(lines.join("\n").length);
  const key = (l: string) => l.trim().match(/^<\w+(?: (?:name|property|about)="[^"]*")*/)?.[0]; // "<title", "<meta name=\"citation_title\""
  const edited = new Set(lines.filter((l) => /[\ue000-\ue003]/.test(l)).map(key));
  const out = lines.map((l) => (!/[\ue000-\ue003]/.test(l) && l.trim() && !had.has(l) ? MARK.ins0 + l + MARK.ins1 : l));
  const gone = head(baseHtml).filter((l) => l.trim() && !has.has(l) && !edited.has(key(l))).map((l) => MARK.del0 + l + MARK.del1);
  const at = out.findIndex((l) => l.includes("</head>")); // removed lines go just before the end of the head
  out.splice(at < 0 ? out.length : at, 0, ...gone);
  return out.join("\n") + rest;
}
/** Marked RASH HTML to markup: <ins>/<del> in the body; stripped from the head, where tags would be text or break attributes. */
export function markupHtml(html: string) {
  const i = html.indexOf("<body"), cut = i < 0 ? html.length : i;
  return html.slice(0, cut).replace(/[\ue000-\ue003]/g, "") + html.slice(cut)
    .replace(/\ue000/g, '<ins class="rv-ins">').replace(/\ue001/g, "</ins>").replace(/\ue002/g, '<del class="rv-del">').replace(/\ue003/g, "</del>");
}
/** Same marks as React-free parts for the source pane: [kind, text] runs. */
export function markRuns(html: string): [("ins" | "del" | ""), string][] {
  const out: [("ins" | "del" | ""), string][] = []; let kind: "ins" | "del" | "" = "";
  for (const t of html.split(/([\ue000-\ue003])/)) {
    if (t === MARK.ins0) kind = "ins"; else if (t === MARK.del0) kind = "del"; else if (t === MARK.ins1 || t === MARK.del1) kind = ""; else if (t) out.push([kind, t]);
  }
  return out;
}
export type Summary = { n: number; add: number; del: number; secs: string[] };
const words = (t: string) => t.split(/\s+/).filter(Boolean).length;
/** What changed between `before` and `doc`: passages, words added and removed, and the headings of the sections touched. n = -1: `before` is empty (the paper was created). */
export function summarize(before: PMNode, doc: PMNode): Summary {
  if (!before.childCount) return { n: -1, add: 0, del: 0, secs: [] };
  const spans: Span[] = [], secs = new Set<string>();
  diffSpans(before, doc, 0, 0, spans);
  let add = 0, del = 0;
  for (const sp of spans) {
    add += words(doc.textBetween(sp.from, Math.min(sp.to, doc.content.size), " "));
    del += words(sp.old.content.textBetween(0, sp.old.content.size, " "));
    const $p = doc.resolve(Math.min(sp.from, doc.content.size));
    for (let d = $p.depth; d > 0; d--) if ($p.node(d).type.name === "section") { const h = $p.node(d).firstChild?.textContent.trim(); if (h) secs.add(h); break; }
  }
  return { n: spans.length, add, del, secs: [...secs] };
}

/** Show what changed since a saved version (old text struck, new text green); Reject all restores it. */
export const compareTo = (tr: Transaction, base: PMNode, label: string, revert: string) => tr.setMeta(reviewKey, { compare: base, label, revert });
export function getReview(state: EditorState): Review | null {
  const { base, actor, agent, version, revert, spans: kept } = reviewKey.getState(state)!;
  if (!base || !actor || !(agent || version)) return null; // co-authors' own edits are not reviewed in the page: they live in History
  const spans: Span[] = kept && !version ? kept : [];
  if (!kept || version) diffSpans(base, state.doc, 0, 0, spans);
  return spans.length ? { spans, base, actor, agent, version: !!version, revert } : null;
}
/** Keep one change of the review (it stops being pending). */
export const acceptChange = (state: EditorState, i: number) => state.tr.setMeta(reviewKey, { accept: i });
/** Put back what was there before one change. A normal edit by the reviewer, so it syncs; the other changes stay pending. */
export function rejectChange(state: EditorState, i: number) {
  const s = getReview(state)!.spans[i];
  return state.tr.replace(s.from, s.to, s.old);
}
export const acceptReview = (state: EditorState) => state.tr.setMeta(reviewKey, "done");
export function rejectReview(state: EditorState) {
  const tr = state.tr;
  for (const { from, to, old } of [...getReview(state)!.spans].reverse()) tr.replace(from, to, old); // last first, so earlier positions hold
  return tr.setMeta(reviewKey, "done"); // a normal edit by the reviewer, so it syncs
}
/** "1 change", "3 changes": each marked passage, whatever it is (a title, an author, a detail, a sentence). */
export const changeCount = (r: Review) => `${r.spans.length} change${r.spans.length > 1 ? "s" : ""}`;

// ---------- a restore must not break the author who has the removed object selected ----------
// shortcut: reaches into y-prosemirror 1.3.7 (binding._observeFunction / beforeTransactionSelection). Its restoreRelativeSelection calls
// NodeSelection.create(doc, null) when someone else's change deleted the node you had selected (an author chip, a figure): the update throws,
// your editor stays out of sync and writes the deleted node back. Remove this when upstream guards that.
const selectionGuard = new Plugin({
  view(view) {
    const b = (ySyncPluginKey.getState(view.state) as any)?.binding;
    if (!b?._observeFunction) return {};
    const orig = b._observeFunction;
    b.type.unobserveDeep(orig);
    b._observeFunction = (events: unknown, tr: unknown) => {
      const sel = b.beforeTransactionSelection;
      let gone = false; // the selected node's Yjs item: deleted by this very change means there is nothing to restore the selection to
      try { gone = sel?.type === "node" && !!sel.anchor?.item && !!Y.getItem(b.doc.store, sel.anchor.item).deleted; } catch { /* not in the store: nothing to guard */ }
      if (gone) b.beforeTransactionSelection = { type: "text", anchor: sel.anchor, head: sel.anchor }; // a plain cursor where the node was
      orig(events, tr);
    };
    b.type.observeDeep(b._observeFunction);
    return {};
  },
});

// ---------- state ----------
export function createState(ydoc: Y.Doc, provider: HocuspocusProvider) {
  return EditorState.create({
    schema: S,
    plugins: [
      ySyncPlugin(ydoc.getXmlFragment(FIELD)),
      pagination(),
      selectionGuard,
      yCursorPlugin(provider.awareness!, { cursorBuilder, selectionBuilder }),
      yUndoPlugin(),
      refGuard, wholeRefs,
      shortcuts,
      keymap({
        "Mod-b": marks.strong, "Mod-i": marks.em, "Mod-u": marks.underline, "Mod-Shift-x": marks.strike, Backspace: (s, d) => deleteRef(-1)(s, d) || clearCells(s, d) || backspaceRemoves(s, d), Delete: (s, d) => deleteRef(1)(s, d) || clearCells(s, d) || backspaceRemoves(s, d),
        // Ctrl/Cmd+Backspace on a selected object removes it like Backspace does; otherwise the usual word delete.
        "Mod-Backspace": backspaceRemoves, "Ctrl-Backspace": backspaceRemoves, "Mod-Delete": backspaceRemoves, "Mod-`": marks.code,
        "Mod-Alt-s": (s, d, v) => blockedByCompare(!!getReview(s)?.version) || toggleSuggest(s, d, v), "Mod-Alt-m": commentKey, "Mod-Alt-c": openPick("cite"), "Mod-Alt-r": openPick("xref"), "Alt-ArrowDown": stepKey(1), "Alt-ArrowUp": stepKey(-1), "Mod-z": undo, "Shift-Mod-z": redo, "Mod-y": redo, "Mod-Enter": insertSection(false), "Mod-[": lift,
        Enter: (s, d) => headerEnter(s, d) || captionEnter(s, d) || leaveSection(s, d) || goCell(1)(s, d) || splitListItem(S.nodes.list_item)(s, d), // splitting a cell would make rows uneven
        ArrowDown: goRow(1), ArrowUp: goRow(-1), "Shift-ArrowRight": extendCell(0, 1, "right"), "Shift-ArrowLeft": extendCell(0, -1, "left"), "Shift-ArrowDown": extendCell(1, 0, "down"), "Shift-ArrowUp": extendCell(-1, 0, "up"),
        Tab: (s, d) => goCell(1)(s, d) || sinkListItem(S.nodes.list_item)(s, d), "Shift-Tab": (s, d) => goCell(-1)(s, d) || liftListItem(S.nodes.list_item)(s, d),
      }),
      keymap(baseKeymap), dropCursor(), gapCursor(), noGapInRow, remoteHighlights, printed, agentReview, bylineChrome, floatRemove, columnResize, cellDrag, slash, cellShade, figureGuard, tableGuard, footnoteGuard, bibGuard, suggestMode, reviewFocus,
    ],
  });
}

/** Replace the editor content with parsed RASH, touching only what differs (keeps undo and cursors sane). */
export function diffReplace(state: EditorState, html: string): Transaction | null {
  const next = parseRASH(html), cur = state.doc;
  const start = cur.content.findDiffStart(next.content);
  if (start == null) return null;
  let { a: endA, b: endB } = cur.content.findDiffEnd(next.content)!;
  const overlap = start - Math.min(endA, endB);
  if (overlap > 0) { endA += overlap; endB += overlap; }
  const tr = state.tr;
  try { tr.replace(start, endA, next.slice(start, endB)); } catch { tr.replaceWith(0, cur.content.size, next.content); }
  return tr;
}

/**
 * Write to the paper as a different collaborator (e.g. "Claude, via Ana"), over its own connection,
 * so the server's change log attributes the edit to that actor, not to the person at the keyboard.
 */
export async function editAs(paper: string, actor: string, code: string, change: (doc: PMNode) => PMNode) {
  const ydoc = new Y.Doc();
  const provider = new HocuspocusProvider({ url: COLLAB_URL, name: paper, document: ydoc, token: JSON.stringify({ actor, kind: "agent", code }) });
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Could not reach the collaboration server")), 10_000);
      provider.on("synced", () => { clearTimeout(timer); resolve(); });
      provider.on("authenticationFailed", () => { clearTimeout(timer); reject(new Error("Your sign-in was rejected; it may have expired. Sign in again.")); });
    });
    const frag = ydoc.getXmlFragment(FIELD);
    const cur = yXmlFragmentToProseMirrorRootNode(frag, S), changed = sanitizeDoc(stripForeignMarkup(cur, change(cur)));
    changed.check();
    // The agent only suggests: its edit is stored as suggestion marks, never as a direct write. Anything that cannot be a text suggestion is refused.
    const sug = asSuggestions(cur, changed, { by: actor, agent: true });
    if (sug.direct || sug.whole) throw new Error("Claude can only suggest text changes. It cannot change figures, tables, code, formulas or the header; nothing was changed.");
    const next = sug.doc;
    next.check();
    const had = new Set(rashProblems(cur)), added = rashProblems(next).filter((p) => !had.has(p)); // same gate as the server's agent writes
    if (added.length) throw new Error(`Claude's edit would break RASH (${[...new Set(added)].join("; ")}); nothing was changed.`);
    ydoc.transact(() => updateYFragment(ydoc, frag, next, { mapping: new Map(), isOMark: new Map() }));
    await new Promise<void>((resolve) => {
      if (!provider.hasUnsyncedChanges) return resolve();
      provider.on("unsyncedChanges", ({ number }: { number: number }) => number === 0 && resolve());
    });
  } finally {
    provider.destroy();
    ydoc.destroy();
  }
}

export const replaceSection = ops.replaceSection;
