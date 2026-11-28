// Suggesting mode: typing, deleting, replacing, accept/reject, refusals, remote edits.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseHTML } from "linkedom";
import { EditorState, TextSelection, type Transaction } from "prosemirror-state";
import { Slice, Fragment } from "prosemirror-model";
import { setDOM, schema as S, parseRASH } from "@writeditor/rash";
import { ySyncPluginKey } from "y-prosemirror";
import { suggestDeletion, suggestMode, setSuggest, suggestReplace, suggestionList, acceptSuggestion, rejectSuggestion, acceptAll, rejectAll, suggestState } from "./suggest.ts";
import { agentReview } from "./editor.ts";

setDOM(parseHTML("<!doctype html><html><body></body></html>"));
const doc = (b: string) => parseRASH(`<html><head><title>T</title></head><body><section id="a"><h1>A</h1>${b}</section></body></html>`);
const mk = (b = "<p>hello world</p>", on = true) => {
  const s = EditorState.create({ doc: doc(b), plugins: [suggestMode, agentReview] });
  return s.apply(setSuggest(s.tr, on, "Ana"));
};
const at = (s: EditorState, t: string, off = 0) => { let p = -1; s.doc.descendants((n, q) => { if (p < 0 && n.isText && n.text!.includes(t)) p = q + n.text!.indexOf(t) + off; }); return p; };
const cur = (s: EditorState, p: number, q = p) => s.apply(s.tr.setSelection(TextSelection.create(s.doc, p, q)));
const type = (s: EditorState, t: string) => [...t].reduce((x, c) => x.apply(x.tr.insertText(c)), s);
const back = (s: EditorState) => s.apply(s.tr.delete(s.selection.from - 1, s.selection.from));
/** body paragraph as "text" with ins as [+x+] and del as [-x-] */
const show = (s: EditorState) => { let o = ""; s.doc.child(5).child(1).forEach((n) => { const k = n.marks.find((m) => m.type.name.startsWith("suggest")); o += k ? (k.type.name === "suggest_ins" ? `[+${n.text}+]` : `[-${n.text}-]`) : n.text; }); return o; };
const plain = (s: EditorState) => s.doc.child(5).child(1).textContent;

test("typing a char is an insertion; a word typed letter by letter is one suggestion", () => {
  let s = cur(mk(), at(mk(), "hello", 5));
  s = type(s, "X"); assert.equal(show(s), "hello[+X+] world");
  s = type(cur(mk(), at(mk(), "hello", 5)), " big"); assert.equal(show(s), "hello[+ big+] world"); // one node: same id and date
  const l = suggestionList(s.doc); assert.equal(l.length, 1); assert.equal(l[0].by, "Ana"); assert.equal(l[0].ins, " big"); assert.ok(!isNaN(Date.parse(l[0].at)));
});

test("backspace over plain text keeps it, marked deleted, cursor before it; again extends the same id", () => {
  let s = cur(mk(), at(mk(), "hello", 5));
  s = back(s); assert.equal(show(s), "hell[-o-] world"); assert.equal(s.selection.from, at(s, "hell", 4));
  s = back(s); assert.equal(suggestionList(s.doc).length, 1); assert.equal(suggestionList(s.doc)[0].del, "lo");
});

test("forward delete steps over the kept run", () => {
  let s = cur(mk(), at(mk(), "hello", 1));
  s = s.apply(s.tr.delete(s.selection.from, s.selection.from + 1)); assert.equal(show(s), "h[-e-]llo world");
  s = s.apply(s.tr.delete(s.selection.from, s.selection.from + 1)); assert.equal(suggestionList(s.doc)[0].del, "el"); assert.equal(suggestionList(s.doc).length, 1);
});

test("backspace over your own insertion really deletes it", () => {
  let s = type(cur(mk(), at(mk(), "hello", 5)), "XY");
  s = back(s); assert.equal(show(s), "hello[+X+] world");
  s = back(s); assert.equal(show(s), "hello world"); assert.equal(suggestionList(s.doc).length, 0);
});

test("select and type: deletion plus insertion share one id", () => {
  let s = mk(); s = cur(s, at(s, "world"), at(s, "world", 5));
  s = s.apply(s.tr.insertText("there")); assert.equal(show(s), "hello [-world-][+there+]");
  const l = suggestionList(s.doc); assert.equal(l.length, 1); assert.deepEqual([l[0].del, l[0].ins], ["world", "there"]);
});

test("paste of inline text is an insertion; of blocks is refused", () => {
  let s = cur(mk(), at(mk(), "hello", 5));
  s = s.apply(s.tr.replaceSelection(new Slice(Fragment.from(S.text("PP")), 0, 0))); assert.equal(show(s), "hello[+PP+] world");
  const before = s.doc, p = S.nodes.paragraph.create(null, S.text("q"));
  const bad = s.apply(s.tr.replaceSelection(new Slice(Fragment.from([p, p]), 1, 1)));
  assert.ok(bad.doc.eq(before));
});

test("suggestReplace works with the mode off", () => {
  let s = mk("<p>hello world</p>", false); s = cur(s, at(s, "world"), at(s, "world", 5));
  let o = s; assert.ok(suggestReplace("there")(s, (tr) => { o = s.apply(tr); }));
  assert.equal(show(o), "hello [-world-][+there+]");
});

test("accept and reject restore exactly", () => {
  let s = mk(); s = cur(s, at(s, "world"), at(s, "world", 5)); s = s.apply(s.tr.insertText("there"));
  s = cur(s, at(s, "hello", 5)); s = type(s, "!");
  const [a, b] = suggestionList(s.doc);
  const run = (st: EditorState, c: any) => { let o = st; c(st, (tr: any) => { o = st.apply(tr); }); return o; };
  assert.equal(plain(run(s, acceptSuggestion(a.id))), "hello! worldthere"); // a = the "!" typed after hello
  const rej = run(run(s, rejectSuggestion(a.id)), rejectSuggestion(b.id)); assert.ok(rej.doc.eq(doc("<p>hello world</p>")));
  const all = run(s, acceptAll); assert.equal(plain(all), "hello! there"); assert.equal(suggestionList(all.doc).length, 0);
  const none = run(s, rejectAll); assert.ok(none.doc.eq(doc("<p>hello world</p>")));
});

test("structure is refused: Enter, joining blocks", () => {
  let s = cur(mk("<p>one</p><p>two</p>"), at(mk("<p>one</p><p>two</p>"), "one", 1)); const d = s.doc;
  s = s.apply(s.tr.split(s.selection.from)); assert.ok(s.doc.eq(d));
  const two = at(s, "two"); s = s.apply(s.tr.delete(two - 2, two)); assert.ok(s.doc.eq(d), "join refused");
});

test("off mode and the header are not rewritten", () => {
  let s = type(cur(mk("<p>hello world</p>", false), at(mk(), "hello", 5)), "X");
  assert.equal(suggestState(s).on, false); assert.equal(suggestionList(s.doc).length, 0);
  const on = mk(); const h = on.apply(on.tr.insertText("Z", 1)); assert.equal(suggestionList(h.doc).length, 0); // title text
});

test("remote and undo/redo transactions are untouched", () => {
  const s = cur(mk(), at(mk(), "hello", 5));
  for (const meta of [{ isChangeOrigin: true }, { isChangeOrigin: true, isUndoRedoOperation: true }]) {
    const o = s.apply(s.tr.insertText("R").setMeta(ySyncPluginKey, meta));
    assert.equal(show(o), "helloR world"); assert.equal(suggestionList(o.doc).length, 0);
  }
});

test("a remote suggestion mark arrives as a normal remote edit (agentReview treats it like any co-author text)", () => {
  const s = cur(mk("<p>hello world</p>", false), at(mk(), "hello", 5));
  const mark = S.marks.suggest_ins.create({ id: "r1", by: "Bo", at: "2026-01-01T00:00:00.000Z" });
  const o = s.apply(s.tr.insert(s.selection.from, S.text("R", [mark])).setMeta(ySyncPluginKey, { isChangeOrigin: true }));
  assert.equal(show(o), "hello[+R+] world"); assert.equal(suggestionList(o.doc)[0].by, "Bo");
});

test("new suggestion ids are s- prefixed", () => {
  const s = type(cur(mk(), at(mk(), "hello", 5)), "X");
  assert.match(suggestionList(s.doc)[0].id, /^s-/);
  assert.equal(suggestionList(s.doc)[0].agent, false);
});

test("a remote edit that only adds suggestion or comment marks, or suggested text, is not an agent review", async () => {
  const { markSynced, getReview, markRemoteEdit, remoteHighlights } = await import("./editor.ts");
  const remote = (s: EditorState, f: (t: Transaction) => unknown) => { const t = s.tr.setMeta(ySyncPluginKey, { isChangeOrigin: true }); f(t); const n = s.apply(t); return n.apply(markRemoteEdit(n.tr, "Bot", true)); };
  const base = () => { const s = EditorState.create({ doc: doc("<p>hello world</p>"), plugins: [remoteHighlights, agentReview] }); return s.apply(markSynced(s.tr)); };
  const p = at(base(), "hello", 5);
  let s = remote(base(), (t) => t.insert(p, S.text(" big", [S.marks.suggest_ins.create({ id: "s-a", by: "Bot", agent: true })])));
  assert.equal(getReview(s), null);
  s = remote(base(), (t) => t.addMark(p - 5, p, S.marks.comment.create({ id: "c-1" })));
  assert.equal(getReview(s), null);
  s = remote(base(), (t) => t.insertText(" big", p)); // plain text: still reviewed
  assert.ok(getReview(s));
});

const sg = (id: string, t: string, k = "ins") => `<${k} data-suggest="${id}" data-by="Bot">${t}</${k}>`;
const full = (body: string) => { const s = EditorState.create({ doc: parseRASH(`<html><head><title>T</title></head><body>${body}</body></html>`), plugins: [suggestMode] }); return s; };
const run = (s: EditorState, c: (st: EditorState, d?: (t: any) => void) => boolean) => { let o = s; c(s, (t) => (o = s.apply(t))); return o; };
const paras = (s: EditorState) => { const o: string[] = []; s.doc.descendants((n) => { if (n.type.name === "paragraph") o.push(n.textContent); }); return o.filter(Boolean); };
const count = (s: EditorState, name: string) => { let c = 0; s.doc.descendants((n) => { if (n.type.name === name) c++; }); return c; };

test("reject an inserted paragraph removes the block; accept a deleted paragraph removes it", () => {
  const body = `<section id="a"><h1>A</h1><p>keep</p><p>${sg("s-1", "new para")}</p><p>${sg("s-2", "old para", "del")}</p></section>`;
  const before = count(full(body), "paragraph");
  let s = run(full(body), rejectSuggestion("s-1"));
  assert.equal(count(s, "paragraph"), before - 1); assert.deepEqual(paras(s), ["keep", "old para"]);
  s = run(full(body), acceptSuggestion("s-2"));
  assert.equal(count(s, "paragraph"), before - 1); assert.deepEqual(paras(s), ["keep", "new para"]);
});

test("reject an inserted section removes the section; Accept all / Reject all settle everything in one step", () => {
  const body = `<section id="a"><h1>A</h1><p>keep</p></section><section id="b"><h1>${sg("s-3", "Sec")}</h1><p>${sg("s-3", "body")}</p></section>`;
  const s0 = full(body), n = count(s0, "section");
  assert.equal(count(run(s0, rejectSuggestion("s-3")), "section"), n - 1);
  assert.equal(count(run(s0, rejectAll), "section"), n - 1);
  const acc = run(s0, acceptAll); assert.equal(count(acc, "section"), n); assert.equal(suggestionList(acc.doc).length, 0);
});

test("suggestDeletion marks the selection as a suggested deletion, text stays", () => {
  const s0 = mk("<p>hello world</p>", false), s = run(cur(s0, at(s0, "world"), at(s0, "world") + 5), suggestDeletion);
  assert.equal(show(s), "hello [-world-]"); assert.equal(suggestionList(s.doc)[0].ins, "");
  assert.equal(suggestDeletion(s0, undefined), false); // empty selection
});
