// The page and the preview point at the same paragraph by its text: the cursor's block names itself, and selecting that name lands back on it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseHTML } from "linkedom";
import { EditorState, TextSelection } from "prosemirror-state";
import { setDOM, schema, parseRASH } from "@writeditor/rash";
import { blockAt, bodyBlocks, selectBlock } from "./link.ts";

setDOM(parseHTML("<!doctype html><html><body></body></html>"));
const sample = readFileSync(new URL(import.meta.resolve("@writeditor/rash/sample.html")), "utf8");
const state = EditorState.create({ schema, doc: parseRASH(sample) });

test("every body block round-trips through its key", () => {
  const all = bodyBlocks(state.doc);
  assert.ok(all.length > 3);
  for (const b of all) {
    const s = state.apply(state.tr.setSelection(TextSelection.near(state.doc.resolve(b.pos + 1))));
    const k = blockAt(s)!;
    assert.equal(k.text, b.text);
    assert.equal(selectBlock(state, k)!.pos, b.pos);
  }
});

test("identical paragraphs are told apart by their order, and a missing one is not found", () => {
  const same = EditorState.create({ schema, doc: parseRASH("<html><body><section><h1>A</h1><p>Same.</p><p>Same.</p></section></body></html>") });
  const [, second] = bodyBlocks(same.doc).filter((b) => b.text === "Same.");
  assert.equal(selectBlock(same, { text: "Same.", nth: 1 })!.pos, second.pos);
  assert.equal(selectBlock(same, { text: "Same.", nth: 2 }), null);
});
