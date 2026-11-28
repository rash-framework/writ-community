// Text edits made in the HTML pane must land in the editor as small, exact changes, and editor edits must come back out as RASH.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseHTML } from "linkedom";
import { EditorState, TextSelection, type Command } from "prosemirror-state";
import { setDOM, schema, parseRASH, serializeRASH, outline, byline, HEAD, headPos } from "@writeditor/rash";
import { plain, markChanges, markHead, markupHtml, markRuns, versionDoc, remoteHighlights, markSynced, markRemoteEdit, agentReview, compareTo, getReview, rejectReview, acceptReview, diffSpans, type Span, diffReplace, addAuthor, addAbstract, selectedAuthor, insertTable, insertFigure, tables, removeFloat, removeSection, inBody, figureGuard, tableGuard, addAcknowledgements, addStatement, headerEnter, insertFootnote, insertListing, captionEnter, leaveSection, backspaceRemoves, clearCells, slash, slashKey, insertSection, blocks, toggleLink } from "./editor.ts";
import { citeCounts, addReference, updateReference, removeReference, restyleCites, citeStyleOf, references } from "./references.ts";
import { toSection } from "./editor.ts";
import { ySyncPluginKey } from "y-prosemirror";
import * as Y from "yjs";
import { prosemirrorToYXmlFragment } from "y-prosemirror";

import { toLaTeX } from "@writeditor/compiler";
const texOf = (doc: any) => toLaTeX(serializeRASH(doc));
setDOM(parseHTML("<!doctype html><html><body></body></html>"));
const sample = readFileSync(new URL(import.meta.resolve("@writeditor/rash/sample.html")), "utf8");
const fresh = () => EditorState.create({ schema, doc: parseRASH(sample) });

/** Edit the serialized HTML as text, apply it, and check the editor now serializes to exactly that text. */
function editHTML(f: (html: string) => string) {
  const state = fresh(), html = serializeRASH(state.doc), next = f(html);
  assert.notEqual(next, html, "edit did not change the HTML");
  const tr = diffReplace(state, next)!;
  tr.doc.check();
  assert.equal(serializeRASH(tr.doc), next);
  return tr;
}

test("changing a word touches only that word", () => {
  const tr = editHTML((h) => h.replace("beautiful PDFs", "lovely PDFs"));
  assert.equal(tr.steps.length, 1);
  const { from, to } = tr.steps[0] as unknown as { from: number; to: number };
  assert.ok(to - from <= "beautiful".length, `replaced ${to - from} positions`);
});

test("wrapping text in a tag adds the mark", () => {
  const tr = editHTML((h) => h.replace("semantic HTML", "<em>semantic HTML</em>"));
  let found = false;
  tr.doc.descendants((n) => { if (n.isText && n.text === "semantic HTML" && n.marks.some((m) => m.type.name === "em")) found = true; });
  assert.ok(found);
});

test("adding a section in HTML adds it to the outline", () => {
  const tr = editHTML((h) => h.replace('  <section role="doc-bibliography">',
    '  <section id="results">\n    <h1>Results</h1>\n    <p>It works.</p>\n  </section>\n  <section role="doc-bibliography">'));
  assert.ok(outline(tr.doc).some((i) => i.id === "results" && i.text === "Results"));
});

test("deleting a paragraph and editing a citation", () => {
  editHTML((h) => h.replace(/\s*<blockquote>[\s\S]*?<\/blockquote>/, "").replace('<a href="#b1">[1]</a>', '<a href="#b1">[1, 2]</a>'));
});

test("unchanged HTML is a no-op", () => {
  const state = fresh();
  assert.ok(diffReplace(state, serializeRASH(state.doc)) === null); // not assert.equal: a failure would pretty-print the whole Transaction (GBs)
});

test("half-typed HTML never produces an invalid paper", () => {
  const state = fresh();
  const html = serializeRASH(state.doc).replace("<p>An inline", "<p><strong>An inline");
  diffReplace(state, html)?.doc.check();
});

test("text typed in the editor comes out escaped, and parses back to the same paper", () => {
  const state = fresh();
  let pos = 0;
  state.doc.descendants((n, p) => { if (!pos && n.type.name === "paragraph") pos = p + 1; });
  const doc = state.apply(state.tr.insertText("<b>x & y</b> ", pos)).doc;
  const html = serializeRASH(doc);
  assert.ok(html.includes("&lt;b&gt;x &amp; y&lt;/b&gt; "));
  assert.ok(parseRASH(html).eq(doc));
});

test("adding an author selects it for editing, and its details reach the RASH head", () => {
  let state = fresh();
  addAuthor(state, (tr) => { state = state.apply(tr); });
  const { pos } = selectedAuthor(state)!;
  state = state.apply(state.tr.setNodeAttribute(pos, "name", "Li Wei").setNodeAttribute(pos, "affiliations", "MIT\n"));
  state.doc.check();
  assert.equal(selectedAuthor(state)!.node.attrs.name, "Li Wei", "editing a field keeps the author selected");
  assert.deepEqual(byline(state.doc).authors.map((a) => [a.name, a.refs]), [["Jane Doe", []], ["Li Wei", [1]]], "added after the existing author");
  assert.ok(serializeRASH(state.doc).includes('<meta about="#affiliation_1" typeof="schema:Organization" property="schema:name" content="MIT"/>'));
});

test("typing in the byline cannot put loose text among the authors", () => {
  const state = fresh(), pos = headPos(state.doc, HEAD.authors);
  const tr = state.tr.setSelection(TextSelection.create(state.doc, pos)).insertText("x");
  tr.doc.check();
  assert.equal(tr.doc.child(HEAD.authors).childCount, 1);
});

test("a paper without an abstract can get exactly one, first, with the cursor in it", () => {
  assert.equal(addAbstract(fresh()), false, "the sample already has one");
  let state = EditorState.create({ schema, doc: parseRASH("<html><body><section><h1>Intro</h1></section></body></html>") });
  assert.equal(state.doc.child(0).content.size, 0, "a missing title stays empty, so the editor offers to add it");
  addAbstract(state, (tr) => { state = state.apply(tr); });
  state.doc.check();
  assert.deepEqual(outline(state.doc).map((i) => i.kind), ["doc-abstract", "section"]);
  assert.equal(state.selection.$from.parent.type.name, "paragraph");
  assert.equal(addAbstract(state), false);
});

const apply = (state: EditorState, cmd: (s: EditorState, d: (tr: import("prosemirror-state").Transaction) => void) => boolean) => {
  let next = state;
  assert.ok(cmd(state, (tr) => { next = state.apply(tr); }), "command refused");
  next.doc.check();
  return next;
};
const cursorIn = (state: EditorState, text: string) => {
  let pos = -1;
  state.doc.descendants((n, p) => { if (pos < 0 && n.isTextblock && n.textContent === text) pos = p + 1; });
  return state.apply(state.tr.setSelection(TextSelection.create(state.doc, pos)));
};
const grid = (state: EditorState) => {
  const rows: string[] = [];
  state.doc.descendants((n) => { if (n.type === schema.nodes.table_row) rows.push(n.content.content.map((c) => (c.attrs.header ? "H" : "") + c.textContent).join("|")); return n.type !== schema.nodes.table_cell; });
  return rows.join("/");
};

test("tables: insert, edit rows and columns, and removing the last cell removes the table", () => {
  let s = apply(cursorIn(fresh(), "Introduction"), insertTable);
  assert.equal(grid(s), "H|H|H/||");
  assert.equal(s.selection.$from.parent.type.name, "table_cell");
  s = apply(s, tables.addColumn);
  assert.equal(grid(s), "H|H|H|H/|||");
  s = apply(s, tables.addRow);
  assert.equal(grid(s), "H|H|H|H/|||/|||");
  s = apply(apply(s, tables.removeRow), tables.removeColumn);
  assert.equal(grid(s), "H|H|H/||");
  assert.equal(outline(s.doc).filter((i) => i.kind === "table").length, 1);
  s = apply(s, removeFloat);
  assert.equal(outline(s.doc).filter((i) => i.kind === "table").length, 0);
  assert.equal(s.selection.$from.parent.type.name, "paragraph", "cursor stays in the paper");
  assert.equal(s.selection.$from.parent.content.size, 0, "on an empty line where the table was");
});

test("tables: rows and columns can go above and left, and the header row toggles", () => {
  let s = apply(cursorIn(fresh(), "Introduction"), insertTable);
  s = apply(s, tables.addRowAbove); // cursor is in the header row: the new row is a header row too
  assert.equal(grid(s), "H|H|H/H|H|H/||");
  s = apply(s, tables.addColumnLeft);
  assert.equal(grid(s), "H|H|H|H/H|H|H|H/|||");
  s = apply(s, tables.toggleHeader);
  assert.equal(grid(s), "|||/H|H|H|H/|||", "only the first row changes");
  assert.equal(grid(apply(s, tables.toggleHeader)), "H|H|H|H/H|H|H|H/|||");
  assert.equal(tables.addRowAbove(cursorIn(fresh(), "Introduction")), false, "not in a table");
});

test("tables: operations cover the selected rows and columns, and Backspace over cells empties them", () => {
  const cellPos = (st: EditorState, i: number) => { let k = -1, at = -1; st.doc.descendants((n, p) => { if (n.type === schema.nodes.table_cell && ++k === i) at = p + 1; }); return at; };
  const select = (st: EditorState, a: number, b: number) => st.apply(st.tr.setSelection(TextSelection.create(st.doc, cellPos(st, a), cellPos(st, b))));
  const table = apply(cursorIn(fresh(), "Introduction"), insertTable); // 2 rows x 3 columns, cells 0..5
  const sel = select(table, 0, 4); // rows 0-1, columns 0-1
  assert.equal(grid(apply(sel, tables.addRow)), "H|H|H/||/||/||", "two rows below");
  assert.equal(grid(apply(sel, tables.addRowAbove)), "H|H|H/H|H|H/H|H|H/||", "two rows above, as header rows");
  assert.equal(grid(apply(sel, tables.addColumn)), "H|H|H|H|H/||||", "two columns right");
  assert.equal(grid(apply(sel, tables.addColumnLeft)), "H|H|H|H|H/||||", "two columns left");
  assert.equal(grid(apply(select(table, 1, 1), tables.removeColumn)), "H|H/|", "a single cell still means one column");
  assert.equal(grid(apply(select(table, 2, 5), tables.removeColumn)), "H|H/|", "dragging up or down a column");
  assert.equal(grid(apply(select(table, 0, 4), tables.removeColumn)), "H/", "two columns");
  assert.equal(outline(apply(sel, tables.removeRow).doc).filter((i) => i.kind === "table").length, 0, "every row selected removes the table");
  // dragging backwards (anchor in the later cell) gives the same rectangle
  assert.equal(grid(apply(select(table, 4, 0), tables.addRow)), "H|H|H/||/||/||");
  // Backspace over several cells empties them and keeps the grid
  let typed = table.apply(table.tr.setSelection(TextSelection.create(table.doc, cellPos(table, 0))).insertText("a"));
  typed = typed.apply(typed.tr.setSelection(TextSelection.create(typed.doc, cellPos(typed, 4))).insertText("b"));
  assert.equal(grid(typed), "Ha|H|H/|b|");
  assert.equal(grid(apply(select(typed, 0, 4), clearCells)), "H|H|H/||");
  assert.equal(clearCells(cursorIn(fresh(), "Introduction")), false);
});

test("figures and sections can be removed; the last top-level section stays", () => {
  let s = cursorIn(fresh(), "Introduction");
  s = apply(s, insertFigure("x.png", "Cap"));
  assert.equal(s.selection.$from.parent.type.name, "figcaption");
  const figs = (st: EditorState) => outline(st.doc).filter((i) => i.kind === "figure").length;
  const before = figs(s);
  const blocks = s.doc.content.size;
  s = apply(s, removeFloat);
  assert.equal(figs(s), before - 1);
  assert.ok(s.selection instanceof TextSelection && s.selection.empty && !s.selection.$from.parent.content.size, "cursor on an empty line");
  assert.ok(s.doc.content.size < blocks);
  assert.equal(removeFloat(s), false, "no figure around the cursor any more");
  const empties = (st: EditorState) => { let n = 0; st.doc.descendants((x) => { if (x.type === schema.nodes.paragraph && !x.content.size) n++; }); return n; };
  let f = EditorState.create({ schema, doc: parseRASH('<html><body><section><h1>S</h1><figure><p><img src="a.png"/></p><figcaption>C</figcaption></figure><p></p></section></body></html>') });
  f = apply(cursorIn(f, "C"), removeFloat);
  assert.equal(empties(f), 1, "an empty line already after the figure is reused, not doubled");
  const sections = (st: EditorState) => outline(st.doc).filter((i) => i.kind !== "figure" && i.kind !== "table").length;
  const n = sections(s);
  s = apply(cursorIn(s, "Contributions"), removeSection);
  assert.equal(sections(s), n - 1);
  const lone = EditorState.create({ schema, doc: parseRASH("<html><body><section><h1>Only</h1></section></body></html>") });
  assert.equal(removeSection(cursorIn(lone, "Only")), false);
});

test("the + menu belongs to sections after the abstract", () => {
  const s = fresh();
  assert.equal(inBody(cursorIn(s, s.doc.child(0).textContent)), false, "title");
  assert.equal(inBody(cursorIn(s, "Abstract")), false, "abstract");
  assert.equal(inBody(cursorIn(s, "Introduction")), true);
});

test("deleting a figure's image any way at all takes the caption with it", async () => {
  const { NodeSelection } = await import("prosemirror-state");
  const { deleteSelection } = await import("prosemirror-commands");
  let s = EditorState.create({ schema, doc: parseRASH(sample), plugins: [figureGuard] });
  let fig = -1;
  s.doc.descendants((n, p) => { if (n.type === schema.nodes.figure) fig = p; });
  s = s.apply(s.tr.setSelection(NodeSelection.create(s.doc, fig + 1)));
  deleteSelection(s, (tr) => { s = s.applyTransaction(tr).state; });
  s.doc.check();
  assert.equal(outline(s.doc).filter((i) => i.kind === "figure").length, 0);
  assert.ok(!serializeRASH(s.doc).includes("single source of truth"), "caption is gone too");
  assert.ok(s.selection instanceof TextSelection && s.selection.$from.parent.type === schema.nodes.paragraph, "cursor stays in the paper");
});

test("acknowledgements go just before the references, once", () => {
  let s = fresh();
  s = apply(s, addAcknowledgements);
  assert.deepEqual(outline(s.doc).filter((i) => i.depth === 0 && i.kind !== "figure").map((i) => i.kind).slice(-2), ["doc-acknowledgements", "doc-bibliography"]);
  assert.equal(s.selection.$from.parent.type.name, "paragraph");
  assert.equal(addAcknowledgements(s), false);
});

test("Enter in any header line jumps into the paper", () => {
  const s = fresh();
  for (const i of Object.values(HEAD)) {
    if (i === HEAD.authors || i === HEAD.meta) continue; // atoms only: the cursor never sits inside the byline as text
    const at = s.apply(s.tr.setSelection(TextSelection.create(s.doc, headPos(s.doc, i))));
    const next = apply(at, headerEnter);
    assert.equal(next.selection.$from.parent.type.name, "heading", `line ${i}`);
  }
});

test("footnotes share one Notes section before the references, numbered in reading order, and export as \\footnote", () => {
  let s = fresh();
  const note = (word: string, text: string) => {
    let at = -1;
    s.doc.descendants((n, p) => { if (at < 0 && n.isText && n.text!.includes(word)) at = p + n.text!.indexOf(word) + word.length; });
    s = apply(s.apply(s.tr.setSelection(TextSelection.create(s.doc, at))), insertFootnote);
    s = s.apply(s.tr.insertText(text));
  };
  note("beautiful PDFs", "Later note.");
  note("semantic HTML", "Earlier note."); // earlier in the text, so it becomes note 1
  const labels: string[] = [];
  s.doc.descendants((n) => { if (n.isText && n.marks.some((m) => m.attrs.href?.startsWith("#fn-"))) labels.push(n.text!); });
  assert.deepEqual(labels, ["1", "2"]);
  const kinds = outline(s.doc).filter((i) => i.depth === 0 && i.kind !== "figure").map((i) => i.kind);
  assert.deepEqual(kinds.slice(-2), ["doc-endnotes", "doc-bibliography"]);
  assert.equal(kinds.filter((k) => k === "doc-endnotes").length, 1);
  const tex = texOf(s.doc);
  assert.ok(tex.indexOf("\\footnote{Earlier note.}") < tex.indexOf("\\footnote{Later note.}"));
  assert.ok(!tex.includes("Notes"));
  // the HTML round-trips
  assert.equal(serializeRASH(parseRASH(serializeRASH(s.doc))), serializeRASH(s.doc));
});

const inPara = (state: EditorState, word: string) => { // cursor just after `word` in the first paragraph containing it
  let at = -1;
  state.doc.descendants((n, p) => { if (at < 0 && n.isText && n.text!.includes(word)) at = p + n.text!.indexOf(word) + word.length; });
  return state.apply(state.tr.setSelection(TextSelection.create(state.doc, at)));
};

test("a listing is a numbered, captioned code block that round-trips and exports to LaTeX", () => {
  let s = apply(inPara(fresh(), "beautiful PDFs"), insertListing);
  s = s.apply(s.tr.insertText("x = 1"));
  assert.ok(outline(s.doc).some((i) => i.kind === "listing" && i.n === 1));
  const html = serializeRASH(s.doc);
  assert.ok(html.includes("<figure") && html.includes("<pre><code>x = 1</code></pre>"));
  assert.equal(serializeRASH(parseRASH(html)), html);
  assert.ok(texOf(s.doc).includes("\\begin{verbatim}\nx = 1\n\\end{verbatim}"));
});

test('"/" opens the insert menu on an empty line, follows what is typed, and closes when the cursor leaves it', () => {
  const start = apply(EditorState.create({ schema, doc: fresh().doc, plugins: [slash] }), addAcknowledgements); // empty paragraph, cursor in it
  const view = { state: start, dispatch(tr: import("prosemirror-state").Transaction) { this.state = this.state.apply(tr); } };
  const { from } = start.selection;
  assert.ok(slash.props.handleTextInput!.call(slash, view as never, from, from, "/", () => start.tr));
  assert.equal(slashKey.getState(view.state), from);
  view.dispatch(view.state.tr.insertText("ta"));
  assert.equal(slashKey.getState(view.state), from, "still open while typing the word");
  view.dispatch(view.state.tr.insertText(" "));
  assert.equal(slashKey.getState(view.state), null, "a space ends it");
  // mid-word, "/" is just a character
  const mid = inPara(EditorState.create({ schema, doc: fresh().doc, plugins: [slash] }), "beautiful");
  const at = mid.selection.from;
  assert.equal(slash.props.handleTextInput!.call(slash, { state: mid, dispatch() {} } as never, at, at, "/", () => mid.tr), false);
});

test("Enter in a caption leaves the figure: a new line when it ends its section, the next paragraph otherwise", () => {
  const out = (s: EditorState) => { const $p = s.selection.$from; return [$p.parent.type.name, $p.parent.content.size, $p.node($p.depth - 1).type.name, $p.nodeBefore ?? $p.node($p.depth - 1).child($p.index($p.depth - 1) - 1).type.name] as const; };
  // figure is the last block of the acknowledgements section
  let s = apply(apply(fresh(), addAcknowledgements), insertFigure("x.png", "cap"));
  assert.equal(s.selection.$from.parent.type.name, "figcaption");
  const n = s.doc.nodeSize;
  s = apply(s, captionEnter);
  assert.equal(s.doc.nodeSize, n + 2, "one empty paragraph added");
  assert.deepEqual(out(s).slice(0, 3), ["paragraph", 0, "section"]);
  assert.equal(captionEnter(s), false, "in a paragraph Enter is the normal one");
  // figure followed by a paragraph: reuse it, add nothing
  s = apply(inPara(fresh(), "beautiful PDFs"), insertFigure("x.png", "cap"));
  const m = s.doc.nodeSize;
  s = apply(s, captionEnter);
  assert.equal(s.doc.nodeSize, m);
  assert.equal(s.selection.$from.parent.type.name, "paragraph");
});

test("Backspace at the start of a heading turns it into a paragraph, keeping the text under it in reading order", () => {
  const html = (body: string) => `<html><body><section><h1>A</h1><p>a</p><section><h1>A1</h1><p>deep</p></section></section>${body}</body></html>`;
  const at = (st: EditorState, text: string) => { let p = -1; st.doc.descendants((n, q) => { if (n.type === schema.nodes.heading && n.textContent === text) p = q + 1; }); return st.apply(st.tr.setSelection(TextSelection.create(st.doc, p))); };
  const kinds = (st: EditorState) => outline(st.doc).map((i) => `${i.depth}${i.text}`).join(",");
  const doc = (body: string) => EditorState.create({ schema, doc: parseRASH(html(body)) });
  // after a section that ends in a subsection: its text goes to the end of that subsection, its subsections become children
  let s = apply(at(doc("<section><h1>B</h1><p>body</p><section><h1>Sub</h1><p>x</p></section></section>"), "B"), backspaceRemoves);
  assert.equal(kinds(s), "0A,1A1,1Sub");
  assert.ok(s.doc.textContent.includes("deepBbodySubx"), "the heading text became the first line");
  assert.equal(s.selection.$from.parent.textContent, "B");
  assert.equal(at(doc("<section><h1>B</h1></section>"), "B").selection.$from.parentOffset, 0);
  // not after a role section, and not as the first top-level section
  const abs = EditorState.create({ schema, doc: parseRASH('<html><body><section role="doc-abstract"><h1>Abstract</h1><p>a</p></section><section><h1>Intro</h1><p>body</p></section></body></html>') });
  assert.equal(backspaceRemoves(at(abs, "Intro")), false);
  const first = EditorState.create({ schema, doc: parseRASH("<html><body><section><h1>X</h1><p>body</p></section></body></html>") });
  assert.equal(backspaceRemoves(at(first, "X")), false);
});

test("statements are plain sections before the back matter, one each", () => {
  let s = fresh();
  const funding = addStatement("funding", "Funding");
  funding(s, (tr) => { s = s.apply(tr); });
  const top: { id: unknown; role: unknown }[] = [];
  s.doc.forEach((n, _, i) => { if (i > HEAD.meta) top.push(n.attrs as { id: unknown; role: unknown }); });
  const at = top.findIndex((t) => t.id === "funding");
  assert.ok(at > 0 && top[at].role === null && top[at + 1].role === "doc-bibliography", "a plain section, just before the references");
  assert.equal(funding(s), false, "only one per paper");
});

test("a review marks only the changed words, one span per edited paragraph", () => {
  const before = parseRASH(sample), html = serializeRASH(before);
  const after = parseRASH(html.replace("beautiful PDFs", "lovely PDFs").replace("addressable", "reachable"));
  const spans: Span[] = [];
  diffSpans(before, after, 0, 0, spans);
  assert.equal(spans.length, 2);
  assert.ok(/reachable/.test(after.textBetween(spans[0].from, spans[0].to)) && /lovely/.test(after.textBetween(spans[1].from, spans[1].to)));
  for (const s of spans) assert.ok(s.to - s.from < 15, "span should be a word, not a paragraph");
  // Rejecting restores the old text.
  const tr = EditorState.create({ schema, doc: after }).tr;
  for (const { from, to, old } of [...spans].reverse()) tr.replace(from, to, old);
  assert.equal(serializeRASH(tr.doc), html);
});

test("a review of added or removed paragraphs can be rejected back to the original", () => {
  const html = serializeRASH(parseRASH(sample)), before = parseRASH(html);
  for (const edit of [(h: string) => h.replace(/<p>[^<]*<\/p>/, ""), (h: string) => h.replace("</section>", "<p>Brand new paragraph.</p></section>")]) {
    const after = parseRASH(edit(html));
    assert.notEqual(serializeRASH(after), html, "edit did nothing");
    const spans: Span[] = [];
    diffSpans(before, after, 0, 0, spans);
    assert.ok(spans.length >= 1);
    const tr = EditorState.create({ schema, doc: after }).tr;
    for (const { from, to, old } of [...spans].reverse()) tr.replace(from, to, old);
    assert.equal(serializeRASH(tr.doc), html);
  }
});

test("uneven tables (pasted or dropped) are padded back to a grid", () => {
  const S = schema.nodes, cell = () => S.table_cell.create(), row = (n: number) => S.table_row.create(null, Array.from({ length: n }, cell));
  const table = S.figure.create(null, [S.table.create(null, [row(2), row(1), row(3), row(2)]), S.figcaption.create()]);
  let s = EditorState.create({ schema, doc: parseRASH(sample), plugins: [tableGuard] });
  s = s.apply(s.tr.insert(headPos(s.doc, 5) + 1 + s.doc.child(5).firstChild!.nodeSize, table));
  s.doc.check();
  let widths: number[] = [];
  s.doc.descendants((n) => { if (n.type === S.table && n.childCount === 4) widths = n.content.content.map((r) => r.childCount); });
  assert.deepEqual(widths, [3, 3, 3, 3]);
});

test("adding a reference gives it a fresh id, and round-trips as RASH", () => {
  const state = fresh(), refs = (d: typeof state.doc) => serializeRASH(d).match(/role="doc-biblioentry"/g)?.length;
  let doc = state.doc;
  addReference("  Doe, J.\n(2020). A   title. ")(state, (tr) => { doc = tr.doc; });
  doc.check();
  assert.equal(refs(doc), (refs(state.doc) ?? 0) + 1);
  assert.match(serializeRASH(doc), /doc-biblioentry" id="b-[a-z0-9]+"/); // random: never an id of a pruned entry or a co-author's concurrent add
  assert.ok(serializeRASH(doc).includes("Doe, J. (2020). A title."));
  assert.equal(addReference("   ")(state), false);
});

test("a reference can be edited and deleted, and citations can switch between numbered and author-year", () => {
  const html = `<html><head><title>T</title></head><body><section id="a"><h1>A</h1><p>See <a href="#b1">[1]</a> and <a href="#b2">[2]</a>.</p></section><section role="doc-bibliography" id="r"><h1>R</h1><ul><li role="doc-biblioentry" id="b1" data-csl='{"title":"T1","author":[{"family":"Rivera","given":"Ana"}],"issued":{"date-parts":[[2024]]}}'><p>Rivera (2024). T1.</p></li><li role="doc-biblioentry" id="b2"><p>plain</p></li></ul></section></body></html>`;
  let st = EditorState.create({ schema, doc: parseRASH(html) });
  const go = (c: Command) => { assert.ok(c(st, (tr) => { st = st.apply(tr); })); st.doc.check(); };
  assert.equal(citeStyleOf(st.doc), "numeric");
  go(restyleCites("author-year"));
  assert.ok(serializeRASH(st.doc).includes("(Rivera, 2024)") && serializeRASH(st.doc).includes("[2]"), "entries without authors or year stay numeric");
  assert.equal(citeStyleOf(st.doc), "author-year");
  go(updateReference("b1", "Rivera (2025). New.", { title: "New", author: [{ family: "Rivera" }], issued: { "date-parts": [[2025]] } }));
  assert.equal(references(st.doc)[0].text, "Rivera (2025). New.");
  go(removeReference("b2"));
  assert.ok(!serializeRASH(st.doc).includes('id="b2"') && serializeRASH(st.doc).includes("[2]") && !/href="#b2"/.test(serializeRASH(st.doc)), "the citation stays as text, unlinked");
  go(removeReference("b1"));
  assert.equal(references(st.doc).length, 0);
  assert.equal(removeReference("nope")(st), false);
});

test("citeCounts counts links to each bibliography id", () => {
  const state = fresh();
  assert.ok([...citeCounts(state.doc).keys()].some((id) => /^b\d+$/.test(id)), "sample cites some reference");
});

test("sections, notes, lists and links respect the paper's structure", () => {
  const html = (b: string) => `<html><head><title>T</title></head><body>${b}</body></html>`;
  const at = (doc: ReturnType<typeof parseRASH>, text: string, off = 0) => { let p = -1; doc.descendants((n, q) => { if (p < 0 && n.isTextblock && n.textContent === text) p = q + 1 + off; }); return p; };
  const run = (body: string, text: string, off: number, cmd: Command) => {
    const doc = parseRASH(html(body)); let st = EditorState.create({ doc, selection: TextSelection.create(doc, at(doc, text, off)) });
    const ok = cmd(st, (tr) => { st = st.apply(tr); });
    return { ok, out: serializeRASH(st.doc).replace(/\s+/g, " ") };
  };
  const refs = `<section id="a"><h1>A</h1><p>x</p></section><section role="doc-bibliography" id="r"><h1>R</h1><ul><li role="doc-biblioentry" id="b1"><p>ref</p></li></ul></section>`;
  // new section from inside the references goes before them; the "#" shortcut refuses there
  assert.ok(run(refs, "ref", 0, insertSection(false)).out.indexOf("Untitled") < run(refs, "ref", 0, insertSection(false)).out.indexOf("doc-bibliography"));
  assert.equal(run(refs, "ref", 0, toSection(1)).ok, false);
  // no footnote in a heading
  assert.equal(run(refs, "A", 1, insertFootnote).ok, false);
  // switching list kinds
  assert.match(run(`<section id="a"><h1>A</h1><ul><li><p>x</p></li></ul></section>`, "x", 1, blocks.numbers).out, /<ol>/);
  assert.match(run(`<section id="a"><h1>A</h1><ol><li><p>x</p></li></ol></section>`, "x", 1, blocks.bullets).out, /<ul>/);
  // links: only real targets
  const p = `<section id="a"><h1>A</h1><p>hello</p></section>`;
  const sel = (cmd: Command) => { const doc = parseRASH(html(p)); const st = EditorState.create({ doc, selection: TextSelection.create(doc, at(doc, "hello"), at(doc, "hello", 5)) }); return cmd(st, () => {}); };
  assert.equal(sel(toggleLink("javascript:alert(1)")), false);
  assert.equal(sel(toggleLink("#nope")), false);
  assert.equal(sel(toggleLink("#a")), true);
  assert.equal(sel(toggleLink("https://x.org")), true);
});

test("Section and Subsection close the current section at the cursor, moving what follows into the new one", () => {
  const body = `<section id="a"><h1>A</h1><p>one</p><p>two</p></section><section id="b"><h1>B</h1></section>`;
  const run = (sub: boolean) => {
    const doc = parseRASH(`<html><head><title>T</title></head><body>${body}</body></html>`); let p = -1;
    doc.descendants((n, q) => { if (p < 0 && n.textContent === "one" && n.isTextblock) p = q + 1; });
    let st = EditorState.create({ doc, selection: TextSelection.create(doc, p) });
    assert.ok(insertSection(sub)(st, (tr) => { st = st.apply(tr); }));
    st.doc.check();
    assert.equal(st.doc.textBetween(st.selection.from, st.selection.to), "Untitled");
    return serializeRASH(st.doc).replace(/\s+/g, " ");
  };
  assert.match(run(false), /<section id="a"> <h1>A<\/h1> <p>one<\/p> <\/section> <section id="s-\w+"> <h1>Untitled<\/h1> <p>two<\/p> <\/section> <section id="b">/);
  assert.match(run(true), /<p>one<\/p> <section id="s-\w+"> <h1>Untitled<\/h1> <p>two<\/p> <\/section> <\/section> <section id="b">/);
});

test("comparing with a saved version survives your own edits, and Restore brings the version back", () => {
  const saved = parseRASH(sample);
  let s = EditorState.create({ schema, doc: saved, plugins: [agentReview] });
  s = s.apply(s.tr.insertText("EDITED ", 5)); // changed after the version was saved
  assert.equal(getReview(s), null); // no comparison yet
  s = s.apply(compareTo(s.tr, saved, "v1", "Restore v1"));
  const r = getReview(s)!;
  assert.deepEqual([r.version, r.actor, r.agent], [true, "v1", true]);
  s = s.apply(s.tr.insertText("MORE ", 5)); // typing does not close the comparison
  assert.ok(getReview(s));
  s = s.apply(rejectReview(s));
  assert.ok(s.doc.eq(saved));
  assert.equal(getReview(s), null);
  s = s.apply(s.tr.insertText("x", 5)); s = s.apply(compareTo(s.tr, saved, "v1", "Restore v1")); s = s.apply(acceptReview(s));
  assert.equal(getReview(s), null); // Close
});

test("every co-author's edits stay in the review until dismissed: all names, and their deletions too", () => {
  let s = EditorState.create({ schema, doc: parseRASH(sample), plugins: [remoteHighlights, agentReview] });
  s = s.apply(markSynced(s.tr));
  const remote = (who: string, at: number, del: number) => { // a collaborator deletes text, then the server's notice names them
    s = s.apply(s.tr.delete(at, at + del).setMeta(ySyncPluginKey, { isChangeOrigin: true }));
    s = s.apply(markRemoteEdit(s.tr, who, true));
  };
  remote("Bob", 40, 3); remote("Cy", 80, 3); remote("Bob", 120, 2);
  const r = getReview(s)!;
  assert.equal(r.actor, "Bob, Cy"); // each once
  assert.ok(r.spans.length >= 2 && r.spans.every((x) => x.old.size > 0)); // removed text is kept, so it can be shown struck out
});

const enc = (html: string) => { const y = new Y.Doc(); prosemirrorToYXmlFragment(parseRASH(html), y.getXmlFragment("prosemirror")); return Y.encodeStateAsUpdate(y); };
const page = (t: string) => `<html><body><section><h1>Intro</h1><p>${t}</p></section></body></html>`;
const spansOf = (before: string, after: string) => { const out: Span[] = []; const b = versionDoc(enc(after)); diffSpans(versionDoc(enc(before)), b, 0, 0, out); return out.map((x) => ({ before: plain(x.old.content), after: plain(b.slice(x.from, x.to).content) })); };

test("a change is a removed and an added text", () => {
  assert.deepEqual(spansOf(page("It was happy."), page("It was sleepy.")), [{ before: "happy.", after: "sleepy." }]);
  assert.deepEqual(spansOf(page("same"), page("same")), []);
});

test("text added after a word is an insertion, not a replacement of that word", () => {
  assert.deepEqual(spansOf(page("Alpha text here."), page("Alpha text here. Bob adds this.")), [{ before: "", after: " Bob adds this." }]);
  assert.deepEqual(spansOf(page("It is reachable."), page("It is addressable.")), [{ before: "reachable.", after: "addressable." }]); // inside a word it still widens
});

test("changes to the title, authors and hidden paper details are changes too", () => {
  const base = parseRASH(sample);
  const add = (tr: (t: ReturnType<typeof EditorState.prototype.tr.setMeta>) => unknown) => { const st = EditorState.create({ schema, doc: base }); const t = st.tr; tr(t); return t.doc; };
  const diff = (a: typeof base, b: typeof base) => { const out: Span[] = []; diffSpans(a, b, 0, 0, out); return out.map((x) => ({ before: plain(x.old.content), after: plain(b.slice(x.from, x.to).content) })); };
  // an author who was removed still has text to show
  const withAuthor = add((t) => t.insert(headPos(base, HEAD.authors), schema.nodes.author.create({ name: "Alice", email: "a@x.org" })));
  assert.deepEqual(diff(withAuthor, base), [{ before: "Alice · a@x.org", after: "" }]);
  assert.deepEqual(diff(base, withAuthor), [{ before: "", after: "Alice · a@x.org" }]);
  // so does a hidden detail like the DOI
  const withDoi = add((t) => t.setNodeAttribute(headPos(base, HEAD.meta) - 1, "items", JSON.stringify([{ tag: "meta", attrs: { property: "prism:doi", content: "10.1/x" } }])));
  assert.deepEqual(diff(base, withDoi), [{ before: "", after: "DOI: 10.1/x" }]);
  // and the title
  const titled = add((t) => t.insertText(" (draft)", headPos(base, HEAD.title) + base.child(HEAD.title).content.size));
  assert.deepEqual(diff(base, titled), [{ before: "", after: " (draft)" }]);
});

test("the Split panes get the same changes, marked", () => {
  const st = EditorState.create({ schema, doc: versionDoc(enc(page("It was sleepy."))) });
  const out: Span[] = []; diffSpans(versionDoc(enc(page("It was happy."))), st.doc, 0, 0, out);
  const html = serializeRASH(markChanges(st, out));
  const marked = markupHtml(html);
  assert.match(marked, /<del class="rv-del">happy\.<\/del><ins class="rv-ins">sleepy\.<\/ins>/);
  assert.ok(!/[\ue000-\ue003]/.test(marked)); // no raw markers left
  assert.deepEqual(markRuns(html).filter(([k]) => k).map(([k, t]) => `${k}:${t}`), ["del:happy.", "ins:sleepy."]);
  assert.equal(serializeRASH(st.doc).includes("rv-"), false); // the paper itself is untouched
});

test("hidden details and authors show up in the source pane as marked head lines", () => {
  const base = parseRASH(sample), st = EditorState.create({ schema, doc: base });
  const cur = st.apply(st.tr.setNodeAttribute(headPos(base, HEAD.meta) - 1, "items", JSON.stringify([{ tag: "meta", attrs: { property: "prism:doi", content: "10.1/x" } }])).insertText(" (draft)", headPos(base, HEAD.title) + base.child(HEAD.title).content.size));
  const out: Span[] = []; diffSpans(base, cur.doc, 0, 0, out);
  const runs = markRuns(markHead(serializeRASH(markChanges(cur, out)), serializeRASH(base), serializeRASH(cur.doc))).filter(([k]) => k).map(([k, t]) => `${k}:${t.trim()}`);
  assert.ok(runs.some((r) => r.startsWith("ins:") && r.includes("prism:doi") && r.includes("10.1/x"))); // the DOI line is marked
  assert.ok(runs.some((r) => r === "ins:(draft)" || r.includes("(draft)"))); // the title keeps its inline mark
  assert.ok(!runs.some((r) => r.startsWith("del:<title>"))); // and its old line is not struck a second time
});

test("adding a section does not swallow the title, details and paragraph changes into one change", () => {
  const base = parseRASH(`<html><body><section><h1>Intro</h1><p>Original body.</p></section></body></html>`);
  const N = schema.nodes, end = base.content.size; // the one section ends at `end`
  const tr = EditorState.create({ schema, doc: base }).tr; // bottom first, so positions hold
  tr.insert(end, N.section.create(null, [N.heading.create(null, schema.text("Added")), N.paragraph.create(null, schema.text("New."))]));
  tr.insert(end - 1, N.paragraph.create(null, schema.text("Second paragraph.")));
  tr.setNodeAttribute(headPos(base, HEAD.meta) - 1, "items", JSON.stringify([{ tag: "meta", attrs: { property: "prism:doi", content: "10.1/x" } }]));
  tr.insertText(" (draft)", headPos(base, HEAD.title) + base.child(HEAD.title).content.size);
  const out: Span[] = []; diffSpans(base, tr.doc, 0, 0, out);
  assert.equal(out.length, 4, `got ${out.length} span(s)`); // title, details, the added paragraph, the added section: not one span from the title to the end
  let s = EditorState.create({ schema, doc: tr.doc, plugins: [agentReview] });
  s = s.apply(compareTo(s.tr, base, "v0", "Restore v0"));
  s = s.apply(rejectReview(s));
  assert.ok(s.doc.eq(base)); // and Restore still brings back exactly the saved paper
});

test("the paper before its very first edit (no nodes yet) compares as all added", () => {
  const out: Span[] = []; diffSpans(schema.nodes.doc.create(null, []), parseRASH(sample), 0, 0, out);
  assert.ok(out.length >= 1 && out.every((x) => x.old.size === 0));
});

test("Enter in an empty last paragraph of a section moves it to the top of the next section", () => {
  const at = (html: string, i: number) => { const st = EditorState.create({ schema, doc: parseRASH(`<html><body>${html}</body></html>`) }); let q = -1, n = 0; st.doc.descendants((x, pos) => { if (x.type === schema.nodes.paragraph && !x.content.size && n++ === i) q = pos + 1; }); return st.apply(st.tr.setSelection(TextSelection.create(st.doc, q))); };
  const ab = '<section role="doc-abstract"><h1>Abstract</h1><p>text</p><p></p></section>';
  let s = apply(at(ab + "<section><h1>Intro</h1><p>body</p></section>", 0), leaveSection);
  assert.equal(s.doc.child(HEAD.keywords + 2).childCount, 2, "abstract lost the empty paragraph");
  assert.equal(s.selection.$from.node(-1).child(0).textContent, "Intro", "cursor is in the next section");
  assert.equal(s.selection.$from.parent.textContent, "", "in a new empty paragraph above 'body'");
  assert.equal(s.selection.$from.node(-1).childCount, 3);
  assert.equal(leaveSection(at('<section><h1>A</h1><p></p></section><section><h1>B</h1><p>x</p></section>', 0)), false, "a section's only paragraph stays");
  assert.equal(leaveSection(at("<section><h1>A</h1><p>x</p><p></p></section>", 0)), false, "a plain last section: normal Enter");
  s = apply(at(ab, 0), leaveSection); // the abstract alone: Enter starts a new section rather than adding empty paragraphs
  assert.equal(s.doc.childCount, HEAD.keywords + 4, "a section was added after the abstract");
  assert.equal(s.selection.$from.parent.type.name, "heading");
});
