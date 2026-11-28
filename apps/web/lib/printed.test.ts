import { test } from "node:test";
import assert from "node:assert/strict";
import { parseHTML } from "linkedom";
import { EditorState } from "prosemirror-state";
import type { DecorationSet } from "prosemirror-view";
import { setDOM, parseRASH } from "@writeditor/rash";
import { printed, setPrinted } from "./printed.ts";

setDOM(parseHTML("<!doctype html><html><body></body></html>"));
const paper = `<html><head><title>Small caps here</title></head><body><section role="doc-abstract"><h1>Abstract</h1><p>x</p></section>
<section><h1>One</h1><p>See <a href="#s2">Section 2</a>, <a href="#b1">[1]</a>, <a href="http://x.org">x.org</a> and <span role="math">x^2</span>.</p><p role="math">a+b</p></section>
<section role="doc-bibliography"><h1>R</h1><ul><li id="b1" role="doc-biblioentry"><p>One.</p></li></ul></section></body></html>`;

test("printed text: small caps in the title and abstract heading, link kinds, formulas; nothing until it is switched on", () => {
  const doc = parseRASH(paper);
  const off = EditorState.create({ doc, plugins: [printed] }), deco = (s: EditorState) => (printed.props.decorations!.call(printed, s) as DecorationSet).find();
  assert.equal(deco(off).length, 0);
  const on = off.apply(setPrinted(off.tr, true)), classes = deco(on).map((d) => (d as unknown as { type: { attrs?: { class?: string } } }).type.attrs?.class);
  assert.deepEqual(classes.filter((c) => c === "p-sc").length, 4); // "mall", "caps", "here" and "bstract" (the capitals stay)
  for (const k of ["p-ref", "p-cite", "p-url"]) assert.equal(classes.filter((c) => c === k).length, 1, k);
  assert.equal(classes.filter((c) => c === "tex-src").length, 2); // the inline and the display formula
});
