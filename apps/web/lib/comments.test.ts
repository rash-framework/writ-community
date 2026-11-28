// Comments: threads, click-to-card, panel order, role gating.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseHTML } from "linkedom";
import * as Y from "yjs";
import { EditorState, TextSelection, NodeSelection } from "prosemirror-state";
import { setDOM, schema as S, parseRASH } from "@writeditor/rash";
import { editComment, removeComment, filterCards, stepId, afterSettle, soleAuthor, sugKind, ago, draftRange, setDraftRange, addComment, reply, setStatus, cards, clickedId, rangeOf, caps, quoteOf, reviewFocus, activeId, setActive, type Ann } from "./comments.ts";

setDOM(parseHTML("<!doctype html><html><body></body></html>"));
const doc = parseRASH(`<html><head><title>T</title></head><body><section id="a"><h1>A</h1><p>hello world and more text</p></section></body></html>`);
const mk = () => EditorState.create({ doc, plugins: [reviewFocus] });
const at = (s: EditorState, t: string) => { let p = -1; s.doc.descendants((n, q) => { if (p < 0 && n.isText && n.text!.includes(t)) p = q + n.text!.indexOf(t); }); return p; };
const sel = (s: EditorState, t: string) => { const p = at(s, t); return s.apply(s.tr.setSelection(TextSelection.create(s.doc, p, p + t.length))); };
const mapOf = () => new Y.Doc().getMap<Ann>("annotations");

test("addComment marks the selection and writes the thread root", () => {
  const m = mapOf(); let s = sel(mk(), "world");
  assert.ok(addComment(m, "Ana", " check this ")(s, (tr) => (s = s.apply(tr))));
  const [a] = [...m.values()];
  assert.match(a.id, /^c-/); assert.equal(a.motivation, "commenting"); assert.equal(a.body.value, "check this");
  assert.deepEqual([a.creator.type, a.creator.name, a["writ:status"]], ["Person", "Ana", "open"]);
  assert.ok(!isNaN(Date.parse(a.created)));
  assert.equal(a.target.selector!.exact, "world"); assert.equal(a.target.selector!.prefix, "hello "); assert.ok(a.target.selector!.suffix!.startsWith(" and"));
  const r = rangeOf(s.doc, a.id)!; assert.equal(s.doc.textBetween(r.from, r.to), "world");
  assert.equal(addComment(m, "Ana", "x")(mk(), undefined), false); // empty selection
  assert.equal(quoteOf(doc, at(mk(), "hello"), at(mk(), "hello") + 5).exact, "hello");
});

test("threads: replies group under their parent, resolve hides, panel is in document order", () => {
  const m = mapOf(); let s = sel(mk(), "more");
  addComment(m, "Ana", "late")(s, (tr) => (s = s.apply(tr)));
  s = sel(s, "hello"); addComment(m, "Bo", "early")(s, (tr) => (s = s.apply(tr)));
  const [late, early] = [...m.values()];
  reply(m, "Cy", late.id, "ok"); reply(m, "Di", late.id, "  "); reply(m, "Cy", "s-zzz", "about a suggestion");
  const sug = s.apply(s.tr.insertText("X", at(s, "world") + 5).addMark(at(s, "world") + 5, at(s, "world") + 6, S.marks.suggest_ins.create({ id: "s-1", by: "Bot", agent: true })));
  const list = cards(sug.doc, Object.fromEntries(m));
  assert.deepEqual(list.map((c) => c.id), [early.id, "s-1", late.id]); // hello, world, more
  assert.equal(list[1].kind, "suggestion"); assert.equal(list[1].agent, true);
  assert.deepEqual(list[2].replies.map((r) => r.body.value), ["ok"]);
  assert.deepEqual(cards(sug.doc, Object.fromEntries(m)).filter((c) => c.id === "s-1")[0].replies, []);
  setStatus(m, late.id, "resolved");
  assert.equal(cards(sug.doc, Object.fromEntries(m)).filter((c) => !c.resolved).length, 2);
});

test("clickedId maps a clicked mark to its id", () => {
  const { document: d } = parseHTML(`<p><ins data-suggest="s-1">a<b id="in">b</b></ins><span data-comment="c-2" id="c">c</span><i id="x">x</i></p>`);
  assert.equal(clickedId(d.getElementById("in")), "s-1");
  assert.equal(clickedId(d.getElementById("c")), "c-2");
  assert.equal(clickedId(d.getElementById("x")), null);
  assert.equal(clickedId(null), null);
});

test("active focus state follows the meta", () => {
  let s = mk(); assert.equal(activeId(s), null);
  s = s.apply(setActive(s.tr, "c-1")); assert.equal(activeId(s), "c-1");
  s = s.apply(s.tr.insertText("x", 3)); assert.equal(activeId(s), "c-1");
});

test("role gating", () => {
  assert.deepEqual(caps("owner"), { edit: true, comment: true });
  assert.deepEqual(caps(), { edit: true, comment: true });
  assert.deepEqual(caps("commenter"), { edit: false, comment: true });
  assert.deepEqual(caps("viewer"), { edit: false, comment: false });
});

test("filters, stepping through open items, and the author helpers", () => {
  const c = (id: string, kind: "suggestion" | "comment", by: string, extra: object = {}) => ({ kind, id, pos: 0, by, at: "", agent: false, ins: "", del: "", quote: "", text: "", resolved: false, replies: [], ...extra }) as ReturnType<typeof cards>[number];
  const cs = [c("a", "suggestion", "ana", { ins: "x", del: "y" }), c("b", "comment", "bob"), c("c", "suggestion", "bot", { agent: true, del: "z" }), c("d", "comment", "ana", { resolved: true })];
  assert.deepEqual(filterCards(cs, "suggestions", "ana").map((x) => x.id), ["a", "c"]);
  assert.deepEqual(filterCards(cs, "comments", "ana").map((x) => x.id), ["b", "d"]);
  assert.deepEqual(filterCards(cs, "mine", "ana").map((x) => x.id), ["a", "d"]);
  assert.deepEqual(filterCards(cs, "agents", "ana").map((x) => x.id), ["c"]);
  assert.deepEqual(filterCards([...cs, c("e", "comment", "ana", { agent: true })], "mine", "ana").map((x) => x.id), ["a", "d"]); // an agent named like me is not mine
  assert.equal(stepId(cs, null, 1), "a"); assert.equal(stepId(cs, null, -1), "c");
  assert.equal(stepId(cs, "a", 1), "b"); assert.equal(stepId(cs, "c", 1), "a"); assert.equal(stepId(cs, "a", -1), "c"); // resolved d skipped, wraps
  assert.equal(afterSettle(cs, "a"), "b"); assert.equal(afterSettle(cs, "c"), "b"); assert.equal(afterSettle([cs[0]], "a"), null);
  assert.equal(soleAuthor(filterCards(cs, "mine", "ana")), "ana"); assert.equal(soleAuthor(cs), null);
  assert.deepEqual(cs.slice(0, 3).filter((x) => x.kind === "suggestion").map(sugKind), ["Replace", "Delete"]);
  assert.equal(ago("2026-01-01T00:00:00Z", Date.parse("2026-01-01T00:05:00Z")), "5 min ago");
});

test("a draft range follows edits and clears", () => {
  let s = sel(mk(), "world");
  const r = { from: s.selection.from, to: s.selection.to };
  s = s.apply(setDraftRange(s.tr, r)); assert.deepEqual(draftRange(s), r);
  s = s.apply(s.tr.insertText("XX", 1)); assert.deepEqual(draftRange(s), { from: r.from + 2, to: r.to + 2 });
  s = s.apply(setDraftRange(s.tr, null)); assert.equal(draftRange(s), null);
});

test("a comment can span paragraphs and the header: one id on every piece of text; a selection with no text cannot be commented", () => {
  const d = parseRASH(`<html><head><title>T</title></head><body><section id="a"><h1>Head</h1><p>first para</p><p>second para</p></section></body></html>`);
  let s = EditorState.create({ doc: d, plugins: [reviewFocus] });
  const from = (t: string) => { let p = -1; s.doc.descendants((n, q) => { if (p < 0 && n.isText && n.text!.includes(t)) p = q + n.text!.indexOf(t); }); return p; };
  const m = mapOf(), a = from("Head"), b = from("second") + 6;
  s = s.apply(s.tr.setSelection(TextSelection.create(s.doc, a, b)));
  assert.ok(addComment(m, "Ana", "across")(s, (tr) => (s = s.apply(tr))));
  const [id] = [...m.keys()], pieces: string[] = [];
  s.doc.descendants((n) => { if (n.isText && n.marks.some((k) => k.attrs.id === id)) pieces.push(n.text!); });
  assert.deepEqual(pieces, ["Head", "first para", "second"], "the same comment id sits on each paragraph's text");
  assert.equal(cards(s.doc, Object.fromEntries(m)).filter((c) => c.kind === "comment").length, 1, "still one thread");
  const code = parseRASH(`<html><head><title>T</title></head><body><section id="a"><h1>H</h1><figure id="fc"><pre><code>let x</code></pre><figcaption>c</figcaption></figure><figure><p><img src="a.png" alt=""/></p><figcaption>d</figcaption></figure></section></body></html>`);
  let c = EditorState.create({ doc: code, plugins: [reviewFocus] });
  let p = -1; c.doc.descendants((n, q) => { if (p < 0 && n.type.name === "code_block") p = q + 1; });
  c = c.apply(c.tr.setSelection(TextSelection.create(c.doc, p, p + 3)));
  const m2 = mapOf();
  assert.ok(addComment(m2, "Ana", "on the code")(c, (tr) => (c = c.apply(tr))), "a listing takes the comment on its figure");
  const [cid] = [...m2.keys()], fc = (() => { let f = c.doc; c.doc.descendants((n) => { if (n.type.name === "figure" && n.attrs.id === "fc") f = n; }); return f; })();
  assert.equal(fc.attrs.comment, cid); assert.deepEqual(m2.get(cid)!.target, { source: "#fc" }, "the stored comment points at the figure id");
  assert.ok(rangeOf(c.doc, cid) && cards(c.doc, Object.fromEntries(m2)).length === 1, "it is a card in the panel");
  let img = -1; c.doc.descendants((n, q) => { if (img < 0 && n.type.name === "figure" && n.firstChild!.type.name === "image") img = q; });
  c = c.apply(c.tr.setSelection(NodeSelection.create(c.doc, img)));
  assert.ok(addComment(m2, "Ana", "on the image")(c, (tr) => (c = c.apply(tr))), "an image too");
  assert.match(String(c.doc.nodeAt(img)!.attrs.id), /^fig-/, "a figure without an id gets one, so the comment has something to point at");
});

test("editComment rewrites the text; removeComment takes the highlight, the thread and its replies away", () => {
  const m = mapOf(); let s = sel(mk(), "world");
  addComment(m, "Ana", "first")(s, (tr) => (s = s.apply(tr)));
  const [a] = [...m.values()]; reply(m, "Bo", a.id, "re");
  editComment(m, a.id, " second "); editComment(m, a.id, "  ");
  assert.equal(m.get(a.id)!.body.value, "second");
  assert.ok(removeComment(m, a.id)(s, (tr) => (s = s.apply(tr))));
  assert.equal(m.size, 0); assert.equal(rangeOf(s.doc, a.id), null);
});
