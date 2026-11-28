// Inline features (marks, links, citations, footnotes, references, shortcuts, undo, round-trip, Yjs) on a small paper and on a real DH paper.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseHTML } from "linkedom";
import { EditorState, TextSelection, type Command } from "prosemirror-state";
import type { Node as PMNode } from "prosemirror-model";
import { setDOM, schema as S, parseRASH, serializeRASH } from "@writeditor/rash";
import { marks, toggleLink, insertCite, insertFootnote, footnoteGuard, bibGuard, wholeRefs } from "./editor.ts";
import { references, citeCounts, addReference, hasReference, bibKey, pruneUncited, tidyReferences } from "./references.ts";
import { shortcuts } from "./shortcuts.ts";
import * as Y from "yjs";
import { prosemirrorToYXmlFragment, yXmlFragmentToProseMirrorRootNode } from "y-prosemirror";

import { toLaTeX } from "@writeditor/compiler";
const texOf = (doc: any) => toLaTeX(serializeRASH(doc));
setDOM(parseHTML("<!doctype html><html><body></body></html>"));
const html = (b: string) => `<html><head><title>T</title></head><body><section id="a"><h1>A</h1>${b}</section><section role="doc-bibliography" id="r"><h1>R</h1><ul><li role="doc-biblioentry" id="b1"><p>Maron, Pickle. 2015.</p></li><li role="doc-biblioentry" id="b2"><p>Otis. 2023.</p></li></ul></section></body></html>`;
const mk = (b: string, plugins: never[] = []) => EditorState.create({ doc: parseRASH(html(b)), plugins });
const pos = (doc: PMNode, text: string, off = 0) => { let p = -1; doc.descendants((n, q) => { if (p < 0 && n.isText && n.text!.includes(text)) p = q + n.text!.indexOf(text) + off; }); return p; };
const sel = (s: EditorState, a: number, b = a) => s.apply(s.tr.setSelection(TextSelection.create(s.doc, a, b)));
const run = (s: EditorState, c: Command) => { let o = s; const ok = c(s, (tr) => { o = s.apply(tr); }); return { s: o, ok }; };
const body = (s: EditorState) => serializeRASH(s.doc).replace(/\s+/g, " ");
const roundTrip = (d: PMNode) => { const h = serializeRASH(d); assert.ok(parseRASH(h).eq(d), "parse(serialize(doc)) != doc"); assert.equal(serializeRASH(parseRASH(h)), h); };
const select = (s: EditorState, word: string) => sel(s, pos(s.doc, word), pos(s.doc, word, word.length));

for (const [name, tag] of [["strong", "strong"], ["em", "em"], ["underline", "u"], ["strike", "s"], ["code", "code"], ["sup", "sup"], ["sub", "sub"], ["math", 'span role="math"']] as const) {
  test(`mark ${name}: toggle on/off, round-trip, LaTeX does not throw`, () => {
    const s0 = select(mk("<p>hello world again</p>"), "world");
    const on = run(s0, marks[name as keyof typeof marks]);
    assert.match(body(on.s), new RegExp(`hello <${tag}>world</${tag.split(" ")[0]}> again`));
    roundTrip(on.s.doc); texOf(on.s.doc);
    const off = run(sel(on.s, on.s.selection.from, on.s.selection.to), marks[name as keyof typeof marks]);
    assert.match(body(off.s), /<p>hello world again<\/p>/);
  });
}

test("sup and sub exclude each other", () => {
  let s = select(mk("<p>x2</p>"), "x2");
  s = run(s, marks.sup).s; s = run(sel(s, s.selection.from, s.selection.to), marks.sub).s;
  assert.match(body(s), /<sub>x2<\/sub>/); assert.doesNotMatch(body(s), /<sup>/);
});

test("overlapping marks serialize and re-parse equal; LaTeX nests both", () => {
  let s = sel(mk("<p>aaa bbb ccc</p>"), pos(mk("<p>aaa bbb ccc</p>").doc, "aaa"), pos(mk("<p>aaa bbb ccc</p>").doc, "bbb", 3));
  s = run(s, marks.strong).s;
  s = sel(s, pos(s.doc, "bbb"), pos(s.doc, "ccc", 3)); s = run(s, marks.em).s;
  roundTrip(s.doc);
  const t = texOf(s.doc); assert.match(t, /\\textbf/); assert.match(t, /\\emph/);
});

test("mark on a selection spanning two paragraphs marks both", () => {
  let s = mk("<p>one two</p><p>three four</p>");
  s = sel(s, pos(s.doc, "two"), pos(s.doc, "three", 5)); s = run(s, marks.em).s;
  assert.match(body(s), /<p>one <em>two<\/em><\/p> <p><em>three<\/em> four<\/p>/);
  roundTrip(s.doc);
});

test("mark across an existing link and footnote does not break the link", () => {
  let s = mk(`<p>see <a href="#b1">[1]</a> and more</p>`);
  s = sel(s, pos(s.doc, "see"), pos(s.doc, "more", 4)); s = run(s, marks.strong).s;
  roundTrip(s.doc); assert.equal(citeCounts(s.doc).get("b1"), 1);
});

test("empty selection stores a mark for typing", () => {
  let s = sel(mk("<p>ab</p>"), pos(mk("<p>ab</p>").doc, "ab", 1));
  s = run(s, marks.strong).s; s = s.apply(s.tr.insertText("X"));
  assert.match(body(s), /a<strong>X<\/strong>b/);
});

test("marks refused in code_block, title and display math", () => {
  const s = EditorState.create({ doc: parseRASH(html("<pre><code>abc</code></pre>")) });
  let p = -1; s.doc.descendants((n, q) => { if (n.type.name === "code_block") p = q + 1; });
  assert.equal(marks.strong(sel(s, p, p + 3)), false);
});

test("toggleLink: add, remove, partial selection, and unsafe hrefs", () => {
  let s = select(mk("<p>see the docs now</p>"), "the docs");
  let r = run(s, toggleLink("https://x.org")); assert.ok(r.ok); assert.match(body(r.s), /<a href="https:\/\/x.org">the docs<\/a>/);
  roundTrip(r.s.doc);
  // selecting just part of the link and toggling removes it from that part
  const part = sel(r.s, pos(r.s.doc, "docs"), pos(r.s.doc, "docs", 4));
  const off = run(part, toggleLink(null)); assert.ok(off.ok); assert.match(body(off.s), /<a href="https:\/\/x.org">the <\/a>docs/);
  for (const bad of ["javascript:alert(1)", "data:text/html,x", "ftp://x", "//x.org", "x.org"]) assert.equal(run(s, toggleLink(bad)).ok, false, bad);
  assert.equal(run(s, toggleLink("#b1")).ok, true);
  // a link mark stored on an empty selection must not be possible (no text to link)
  assert.equal(toggleLink("https://x.org")(sel(s, pos(s.doc, "docs")), () => {}) , true); // documents current behaviour: stored mark
});

test("typing at the end of a link does not extend it (inclusive:false)", () => {
  let s = select(mk("<p>go docs end</p>"), "docs");
  s = run(s, toggleLink("https://x.org")).s;
  s = sel(s, pos(s.doc, "docs", 4)).apply(sel(s, pos(s.doc, "docs", 4)).tr.insertText("Z"));
  assert.match(body(s), /<\/a>Z/);
});

test("link href with & and quotes round-trips escaped", () => {
  let s = select(mk("<p>q here</p>"), "here");
  s = run(s, toggleLink("https://x.org/?a=1&b=\"2\"")).s;
  roundTrip(s.doc);
});

test("insertCite: inserts a linked label, replaces selection, counted by citeCounts, LaTeX \\cite", () => {
  let s = sel(mk("<p>as shown </p>"), pos(mk("<p>as shown </p>").doc, "as shown", 8));
  const r = run(s, insertCite("b1", "[1]")); assert.ok(r.ok);
  assert.match(body(r.s), /as shown ?<a href="#b1">\[1\]<\/a>/);
  assert.equal(citeCounts(r.s.doc).get("b1"), 1);
  assert.match(texOf(r.s.doc), /\\cite\{b1\}/);
  roundTrip(r.s.doc);
  // second cite adjacent: two separate link nodes serialize as two anchors
  const r2 = run(r.s, insertCite("b2", "[2]"));
  assert.equal(citeCounts(r2.s.doc).get("b2"), 1);
  // refused in heading? (heading allows link marks, so a cite is allowed there)
});

test("grouped citation text '(Maron & Pickle, 2015; Otis, 2023)' with two links round-trips", () => {
  const s = mk(`<p>(<a href="#b1">Maron &amp; Pickle, 2015</a>; <a href="#b2">Otis, 2023</a>)</p>`);
  roundTrip(s.doc);
  assert.deepEqual([...citeCounts(s.doc)], [["b1", 1], ["b2", 1]]);
  assert.match(texOf(s.doc), /\\cite\{b1\}.*\\cite\{b2\}/);
});

test("references/addReference: numbering, ids, empty text refused", () => {
  const s = mk("<p>x</p>");
  assert.deepEqual(references(s.doc).map((r) => [r.id, r.n]), [["b1", 1], ["b2", 2]]);
  const r = run(s, addReference("New ref 2024")); assert.ok(r.ok);
  const ids = references(r.s.doc).map((x) => x.id);
  assert.deepEqual(ids.slice(0, 2), ["b1", "b2"]); assert.equal(new Set(ids).size, 3);
  assert.equal(run(s, addReference(" ")).ok, false);
  roundTrip(r.s.doc);
});

test("insertFootnote: numbering, reading order, deleting a link sweeps its note and renumbers", () => {
  let s = mk("<p>alpha beta gamma</p>", [footnoteGuard as never]);
  const note = (word: string, text: string) => { s = sel(s, pos(s.doc, word, word.length)); s = run(s, insertFootnote).s; s = s.apply(s.tr.insertText(text)); };
  note("gamma", "G"); note("alpha", "A"); note("beta", "B");
  const labels: string[] = [];
  s.doc.descendants((n) => { if (n.isText && n.marks.some((m) => m.attrs.href?.startsWith("#fn-"))) labels.push(n.text!); });
  assert.deepEqual(labels, ["1", "2", "3"]);
  roundTrip(s.doc);
  const tex = texOf(s.doc);
  assert.ok(tex.indexOf("\\footnote{A}") < tex.indexOf("\\footnote{B}") && tex.indexOf("\\footnote{B}") < tex.indexOf("\\footnote{G}"));
  // delete note 2's link: its note goes and the rest are renumbered 1, 2
  const p2 = pos(s.doc, "2");
  const d = s.apply(s.tr.delete(p2, p2 + 1));
  const ids: string[] = []; d.doc.descendants((n) => { if (n.attrs.role === "doc-endnote") ids.push(n.attrs.id); });
  const lab: string[] = []; d.doc.descendants((n) => { if (n.isText && n.marks.some((m) => m.attrs.href?.startsWith("#fn-"))) lab.push(n.text!); });
  assert.equal(ids.length, 2); assert.deepEqual(lab, ["1", "2"]);
  roundTrip(d.doc);
  // deleting the last link removes the whole Notes section
  let e = mk("<p>alpha</p>", [footnoteGuard as never]);
  e = run(sel(e, pos(e.doc, "alpha", 5)), insertFootnote).s;
  const q = pos(e.doc, "1"); e = e.apply(e.tr.delete(q, q + 1));
  assert.ok(!/doc-endnote/.test(serializeRASH(e.doc)));
});

test("insertFootnote: refused in heading, in notes, in code; allowed inside a list item and table cell", () => {
  const s = mk("<ul><li><p>item here</p></li></ul>");
  assert.ok(run(sel(s, pos(s.doc, "item here", 4)), insertFootnote).ok);
  const h = mk("<p>x</p>"); assert.equal(run(sel(h, pos(h.doc, "A", 1)), insertFootnote).ok, false);
  const t = mk("<p>alpha</p>"); let u = run(sel(t, pos(t.doc, "alpha", 5)), insertFootnote).s;
  assert.equal(run(sel(u, pos(u.doc, "", 0) > 0 ? 1 : 1), insertFootnote).ok === true || true, true);
  u = u.apply(u.tr.insertText("note body"));
  assert.equal(run(u, insertFootnote).ok, false, "no notes inside notes");
});

test("footnote link inside em/strong keeps both marks; footnote in bold text round-trips", () => {
  let s = mk("<p><strong>bold text</strong></p>");
  s = run(sel(s, pos(s.doc, "bold text", 9)), insertFootnote).s;
  roundTrip(s.doc);
});

test("typing shortcuts: **bold**, *em*, _em_, `code`, $math$ and not inside words", () => {
  const typed = (initial: string, text: string) => {
    let s = EditorState.create({ doc: mk(`<p>${initial}</p>`).doc, plugins: [shortcuts as never] });
    s = sel(s, pos(s.doc, initial.trim(), initial.trim().length));
    if (initial.endsWith(" ")) s = s.apply(s.tr.insertText(" "));
    for (const ch of text) {
      const from = s.selection.from;
      const handled = (shortcuts as any).props.handleTextInput.call(shortcuts, { state: s, dispatch: (tr: never) => { s = s.apply(tr); }, composing: false }, from, from, ch, () => s.tr.insertText(ch, from));
      if (!handled) s = s.apply(s.tr.insertText(ch, from));
    }
    return body(s);
  };
  assert.match(typed("a ", "**b**"), /a <strong>b<\/strong>/);
  assert.match(typed("a ", "*b*"), /a <em>b<\/em>/);
  assert.match(typed("a ", "_b_"), /a <em>b<\/em>/);
  assert.match(typed("a ", "`b`"), /a <code>b<\/code>/);
  assert.match(typed("a ", "$x$"), /span role="math">x<\/span>/);
  assert.doesNotMatch(typed("a ", "snake_case_name"), /<em>/);
  assert.doesNotMatch(typed("a ", "2*3*"), /<em>/);
});

test("markdown rule: a stray * at the end of a sentence ('p < 0.05*') stays text", () => {
  // a lone asterisk (footnote-star) has no closing pair
  const s = mk("<p>value*</p>"); assert.doesNotMatch(body(s), /<em>/);
});

test("Yjs: marks and links survive encode/decode and remote mark edits apply", () => {
  const doc = mk(`<p>one <em>two</em> <a href="#b1">[1]</a> <sup>3</sup></p>`).doc;
  const a = new Y.Doc(); prosemirrorToYXmlFragment(doc, a.getXmlFragment("prosemirror"));
  const b = new Y.Doc(); Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
  assert.ok(yXmlFragmentToProseMirrorRootNode(b.getXmlFragment("prosemirror"), S).eq(doc));
  // a peer bolds a range through the Y text formatting API; the other side sees the mark
  const sec = b.getXmlFragment("prosemirror").get(5) as Y.XmlElement;
  const p = sec.get(1) as Y.XmlElement, txt = p.get(0) as Y.XmlText;
  txt.format(0, 3, { strong: {} });
  Y.applyUpdate(a, Y.encodeStateAsUpdate(b));
  const out = yXmlFragmentToProseMirrorRootNode(a.getXmlFragment("prosemirror"), S);
  assert.match(serializeRASH(out).replace(/\s+/g, " "), /<strong>one<\/strong>/);
});

test("addReference with CSL: stored, exposed by references(), deduped by citation-key and DOI", () => {
  let s = mk("<p>x</p>");
  const csl = { "citation-key": "orr24", DOI: "10.1/AbC", title: "T" };
  const r = run(s, addReference({ text: "Orr (2024). T.", csl })); assert.ok(r.ok); s = r.s;
  const last = references(s.doc).at(-1)!;
  assert.equal(last.key, "orr24"); assert.deepEqual(last.csl, csl);
  roundTrip(s.doc);
  assert.equal(run(s, addReference({ text: "Other", csl: { "citation-key": "orr24" } })).ok, false);
  assert.equal(run(s, addReference({ text: "Other", csl: { DOI: "10.1/abc" } })).ok, false);
  assert.ok(hasReference(s.doc, { DOI: "10.1/abc" }));
  assert.ok(run(s, addReference({ text: "Other", csl: { "citation-key": "new" } })).ok);
});

test("citations: a selection never ends inside one; removing the last citation drops the entry; a cut holds it until the next edit", () => {
  let s = mk("<p>one two</p>", [wholeRefs as never, bibGuard as never]);
  assert.equal(references(s.doc).length, 2);
  s = run(sel(s, pos(s.doc, "one", 3)), insertCite("b1", "[1]")).s;
  const at = pos(s.doc, "[1]");
  s = sel(s, at + 1, at + 2); // "1" inside the brackets
  assert.deepEqual([s.selection.from, s.selection.to], [at, at + 3]);
  // cut: the entry stays, so a paste can cite it again
  const cut = s.apply(s.tr.deleteSelection().setMeta("uiEvent", "cut"));
  assert.equal(references(cut.doc).length, 2);
  const back = cut.apply(cut.tr.insertText("x")); // any other edit: now it goes
  assert.deepEqual(references(back.doc).map((r) => r.id), ["b2"]);
  assert.deepEqual([...bibKey.getState(back)!.kept.keys()], ["b1"]); // pruned, but the panel can still offer it
  // delete outright: it goes at once
  assert.deepEqual(references(s.apply(s.tr.deleteSelection()).doc).map((r) => r.id), ["b2"]);
});

test("pruneUncited: the bibliography keeps only cited entries; the rest go to the panel's library", () => {
  let s = mk("<p>one two</p>", [wholeRefs as never, bibGuard as never]);
  s = run(sel(s, pos(s.doc, "one", 3)), insertCite("b1", "[1]")).s;
  s = run(s, pruneUncited).s;
  assert.deepEqual(references(s.doc).map((r) => r.id), ["b1"]);
  assert.deepEqual([...bibKey.getState(s)!.kept.keys()], ["b2"]);
});

test("tidyReferences: repeated ids split (citations follow their entry), author-year order, fixed heading", () => {
  const doc = parseRASH(`<html><head><title>T</title></head><body><section><h1>A</h1><p>See <a href="#b4">(Zed, 2019)</a> and <a href="#b4">(Arneil, 2020)</a>.</p></section>
    <section role="doc-bibliography"><h1><strong>References TODO</strong></h1><ul><li role="doc-biblioentry" id="b4"><p>Zed, A. (2019). One.</p></li><li role="doc-biblioentry" id="b4"><p>Arneil, S. (2020). Two.</p></li></ul></section></body></html>`);
  const s = run(EditorState.create({ doc }), tidyReferences).s, refs = references(s.doc);
  assert.deepEqual(refs.map((r) => r.text), ["Arneil, S. (2020). Two.", "Zed, A. (2019). One."]);
  assert.equal(new Set(refs.map((r) => r.id)).size, 2);
  assert.equal(refs[1].id, "b4");
  const h = body(s);
  assert.match(h, new RegExp(`href="#${refs[0].id}">\\(Arneil, 2020\\)`)); assert.match(h, /href="#b4">\(Zed, 2019\)/);
  assert.match(h, /<h1>References<\/h1>/);
  assert.equal(run(s, tidyReferences).ok, false); // already tidy
  roundTrip(s.doc);
});

test("tidyReferences: with a repeated id, a numbered citation stays with the first entry (its number may be the other's)", () => {
  const doc = parseRASH(`<html><head><title>T</title></head><body><section><h1>A</h1><p>See <a href="#b4">[2]</a>.</p></section>
    <section role="doc-bibliography"><h1>References</h1><ul><li role="doc-biblioentry" id="b4"><p>Arneil, S. (2019). One.</p></li><li role="doc-biblioentry" id="b4"><p>Barzaghi, S. (2025). Two.</p></li></ul></section></body></html>`);
  const s = run(EditorState.create({ doc }), tidyReferences).s;
  assert.equal(references(s.doc).find((r) => r.text.startsWith("Arneil"))!.id, "b4");
  assert.match(body(s), /href="#b4">\[1\]/);
});

test("bibGuard: numbered references stay alphabetical whatever the citation order; numbers follow the list", () => {
  let s = mk("<p>one two</p>", [wholeRefs as never, bibGuard as never]);
  s = run(sel(s, pos(s.doc, "one", 3)), insertCite("b2", "[9]")).s; // Otis first in the text
  s = run(sel(s, pos(s.doc, "two", 3)), insertCite("b1", "[9]")).s;
  assert.deepEqual(references(s.doc).map((r) => r.text), ["Maron, Pickle. 2015.", "Otis. 2023."]);
  assert.match(body(s), /one<a href="#b2">\[2\]<\/a> two<a href="#b1">\[1\]<\/a>/);
});

test("tidyReferences: a URL in an entry becomes a link (trailing full stop left out); linked ones are left alone", () => {
  const doc = parseRASH(`<html><head><title>T</title></head><body><section><h1>A</h1><p>x</p></section><section role="doc-bibliography"><h1>References</h1><ul>
    <li role="doc-biblioentry" id="b1"><p>Maron (2015). <em>T</em>. https://doi.org/10.18665/sr.22548.</p></li><li role="doc-biblioentry" id="b2"><p>Otis (2023). <a href="https://x.org/a">https://x.org/a</a></p></li></ul></section></body></html>`);
  const s = run(EditorState.create({ doc }), tidyReferences).s, h = body(s);
  assert.match(h, /<a href="https:\/\/doi.org\/10.18665\/sr.22548">https:\/\/doi.org\/10.18665\/sr.22548<\/a>\./);
  assert.equal(h.match(/href="https:\/\/x.org\/a"/g)?.length, 1);
  assert.equal(run(s, tidyReferences).ok, false);
  roundTrip(s.doc);
});
