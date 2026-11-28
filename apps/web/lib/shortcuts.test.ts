import { test } from "node:test";
import assert from "node:assert/strict";
import { EditorState } from "prosemirror-state";
import type { Node as PMNode } from "prosemirror-model";
import { schema as S } from "@writeditor/rash";
import { makeSection } from "./shortcuts.ts";

const p = (t = "") => S.nodes.paragraph.create(null, t ? S.text(t) : null);
const sec = (h: string, ...c: PMNode[]) => S.nodes.section.create(null, [S.nodes.heading.create(null, S.text(h)), ...c]);
// Compact tree: sections as Name[...], paragraphs as their text.
const dump = (n: PMNode): string => {
  const kids: string[] = [];
  n.forEach((c) => { if (c.type === S.nodes.section) kids.push(dump(c)); else if (c.type === S.nodes.paragraph) kids.push(c.textContent); });
  return `${n.type === S.nodes.doc ? "doc" : n.firstChild!.textContent || "_"}[${kids.join(",")}]`;
};
const docWith = (marker: string, nested = false) => S.nodes.doc.create(null, [
  S.nodes.title.create(), S.nodes.subtitle.create(), S.nodes.authors.create(), S.nodes.keywords.create(), S.nodes.headmeta.create(),
  nested ? sec("A", p("a"), sec("A1", p(marker), p("x")), sec("A2")) : sec("A", p("a"), p(marker), p("b"), sec("A1", p("c"))),
  sec("B"),
]);
// Position of the start of the paragraph holding `text`.
const at = (doc: PMNode, text: string) => { let pos = -1; doc.descendants((n, q) => { if (pos < 0 && n.type === S.nodes.paragraph && n.textContent === text) pos = q + 1; }); return pos; };
const run = (doc: PMNode, marker: string, level: number) => {
  const tr = makeSection(EditorState.create({ doc }), at(doc, marker), marker.match(/^#*/)![0].length, level)!;
  tr.doc.check();
  return dump(tr.doc);
};

test("# closes the current section and starts a sibling that takes the rest", () => {
  assert.equal(run(docWith("#Intro"), "#Intro", 1), "doc[A[a],Intro[b,A1[c]],B[]]");
});

test("## inside a top section nests a subsection", () => {
  assert.equal(run(docWith("##"), "##", 2), "doc[A[a,_[b,A1[c]]],B[]]");
});

test("### can only go one level deeper than the cursor", () => {
  assert.equal(run(docWith("###"), "###", 3), "doc[A[a,_[b,A1[c]]],B[]]");
});

test("# from a subsection closes every enclosing section and carries later siblings", () => {
  assert.equal(run(docWith("#", true), "#", 1), "doc[A[a,A1[]],_[x,A2[]],B[]]");
});

test("only fires in a paragraph directly inside a section", () => {
  const doc = docWith("#");
  assert.equal(makeSection(EditorState.create({ doc }), 1, 1, 1), null); // the title
});
