// History panel and table cursor rules: what a package of changes reports, and that the cursor never sits between the cells of a row.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseHTML } from "linkedom";
import { EditorState, TextSelection } from "prosemirror-state";
import { GapCursor } from "prosemirror-gapcursor";
import { setDOM, schema, parseRASH } from "@writeditor/rash";
import { summarize, noGapInRow, insertTable } from "./editor.ts";

setDOM(parseHTML("<!doctype html><html><body></body></html>"));
const sample = readFileSync(new URL(import.meta.resolve("@writeditor/rash/sample.html")), "utf8");
const doc = () => parseRASH(sample);
/** The paper with the first paragraph's text replaced. */
const edited = (d: ReturnType<typeof doc>, text: string) => {
  let at = -1, size = 0;
  d.descendants((n, p) => { if (at < 0 && n.type === schema.nodes.paragraph && n.textContent) { at = p + 1; size = n.content.size; } });
  return EditorState.create({ schema, doc: d }).apply(EditorState.create({ schema, doc: d }).tr.replaceWith(at, at + size, schema.text(text))).doc;
};

test("summarize: a package that rewrote a passage reports one change, the words, and where", () => {
  const before = doc(), after = edited(before, "one two three");
  const m = summarize(before, after);
  assert.equal(m.n, 1);
  assert.equal(m.add, 3);
  assert.ok(m.del > 0);
  assert.ok(Array.isArray(m.secs));
});

test("summarize: no difference is zero changes; an empty before is the paper's creation", () => {
  assert.equal(summarize(doc(), doc()).n, 0);
  assert.equal(summarize(schema.nodes.doc.createAndFill()!.copy(), doc()).n, -1);
});

test("a gap cursor between the cells of a row moves into a cell, so typing cannot add a cell", () => {
  const base = EditorState.create({ schema, doc: doc() });
  let tablePos = -1;
  const withTable = (() => { let s = base; let p = -1; s.doc.descendants((n, q) => { if (p < 0 && n.isTextblock && n.textContent === "Introduction") p = q + 1; }); s = s.apply(s.tr.setSelection(TextSelection.create(s.doc, p))); insertTable(s, (tr) => { s = s.apply(tr); }); return s; })();
  let s = EditorState.create({ schema, doc: withTable.doc, plugins: [noGapInRow] });
  let between = -1;
  s.doc.descendants((n, p) => { if (n.type === schema.nodes.table_row && tablePos < 0) { tablePos = p; between = p + 1 + n.firstChild!.nodeSize; } });
  s = s.apply(s.tr.setSelection(new GapCursor(s.doc.resolve(between))));
  assert.ok(!(s.selection instanceof GapCursor));
  assert.equal(s.selection.$from.parent.type.name, "table_cell");
});
