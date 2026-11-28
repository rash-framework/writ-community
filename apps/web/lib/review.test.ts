// Exhaustive review checks: diff, plugin lifecycle, reject/accept round trips, marked copies.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseHTML } from "linkedom";
import { EditorState, TextSelection, type Transaction } from "prosemirror-state";
import { setDOM, schema, parseRASH, serializeRASH } from "@writeditor/rash";
import { ySyncPluginKey, prosemirrorToYXmlFragment } from "y-prosemirror";
import * as Y from "yjs";
import { plain, markChanges, markHead, markupHtml, markRuns, versionDoc, remoteHighlights, markSynced, markRemoteEdit, agentReview, compareTo, getReview, rejectReview, acceptReview, diffSpans, changeCount, summarize, rejectChange, insertSection, type Span } from "./editor.ts";

setDOM(parseHTML("<!doctype html><html><body></body></html>"));
const sample = readFileSync(new URL(import.meta.resolve("@writeditor/rash/sample.html")), "utf8");
const P = (body: string) => parseRASH(`<html><body>${body}</body></html>`);
const spans = (a: any, b: any) => { const o: Span[] = []; diffSpans(a, b, 0, 0, o); return o; };
const pairs = (a: any, b: any) => spans(a, b).map((x) => [plain(x.old.content), plain(b.slice(x.from, x.to).content)]);
/** reject-all on b against a must give back a exactly */
const roundTrip = (a: any, b: any) => {
  const s = EditorState.create({ schema, doc: b, plugins: [agentReview] }).apply(compareTo(EditorState.create({ schema, doc: b }).tr, a, "v", "r"));
  const r = s.apply(rejectReview(s)); r.doc.check();
  return r.doc;
};
const remoteTr = (tr: Transaction, undo = false) => tr.setMeta(ySyncPluginKey, { isChangeOrigin: true, isUndoRedoOperation: undo });
const live = (doc: any) => EditorState.create({ schema, doc, plugins: [remoteHighlights, agentReview] }).apply(markSynced(EditorState.create({ schema, doc }).tr));
const withLive = (doc: any) => { let s = EditorState.create({ schema, doc, plugins: [remoteHighlights, agentReview] }); return s.apply(markSynced(s.tr)); };
const base = () => parseRASH(sample);
const find = (doc: any, re: RegExp) => { let at = -1; doc.descendants((n: any, p: number) => { if (at < 0 && n.isText && re.test(n.text)) at = p + n.text.search(re); }); return at; };

test("insert / delete / replace / empty / identical", () => {
  const a = P("<section><h1>A</h1><p>one two</p></section>");
  assert.deepEqual(pairs(a, P("<section><h1>A</h1><p>one two three</p></section>")), [["", " three"]]);
  assert.deepEqual(pairs(P("<section><h1>A</h1><p>one two three</p></section>"), a), [[" three", ""]]);
  assert.deepEqual(pairs(a, P("<section><h1>A</h1><p>one 2</p></section>")), [["two", "2"]]);
  assert.deepEqual(spans(a, a), []);
  assert.deepEqual(spans(base(), base()), []);
  const empty = schema.nodes.doc.create(null, []);
  assert.deepEqual(spans(empty, empty), []);
  roundTrip(empty, base()).check(); // required header nodes stay (the UI refuses to compare with the paper's creation)
  assert.ok(roundTrip(base(), empty).eq(base()), "reject a full deletion");
  const st = EditorState.create({ schema, doc: a, plugins: [agentReview] }); // no base: no review
  assert.equal(getReview(st), null);
  assert.equal(changeCount({ spans: [1, 2] } as any), "2 changes");
});

test("mark-only change (bold added) is a change and rejects cleanly", () => {
  const a = P("<section><h1>A</h1><p>plain word here</p></section>"), b = P("<section><h1>A</h1><p>plain <strong>word</strong> here</p></section>");
  assert.equal(spans(a, b).length, 1);
  assert.ok(roundTrip(a, b).eq(a));
  assert.ok(roundTrip(b, a).eq(b));
});

test("attribute-only changes (section id/role, heading level, figure id) are visible and rejectable", () => {
  const cases: [string, string][] = [
    ['<section id="x"><h1>A</h1><p>t</p></section>', '<section id="y"><h1>A</h1><p>t</p></section>'],
    ['<section id="x"><h1>A</h1><p>t</p></section>', '<section id="x" role="doc-abstract"><h1>A</h1><p>t</p></section>'],
    ['<section><h1>A</h1><section><h1>B</h1><p>t</p></section></section>', '<section><h1>A</h1></section><section><h1>B</h1><p>t</p></section>'],
    ['<section><h1>A</h1><figure id="f1"><p><img src="a.png" alt="x"/></p><figcaption>c</figcaption></figure></section>', '<section><h1>A</h1><figure id="f2"><p><img src="a.png" alt="x"/></p><figcaption>c</figcaption></figure></section>'],
    ['<section><h1>A</h1><p>see <a href="#a">x</a></p></section>', '<section><h1>A</h1><p>see <a href="#b">x</a></p></section>'],
  ];
  for (const [x, y] of cases) {
    const a = P(x), b = P(y);
    assert.ok(!a.eq(b), "fixture differs");
    assert.ok(spans(a, b).length >= 1, `invisible change: ${x} -> ${y}`);
    assert.ok(roundTrip(a, b).eq(a), `reject does not restore: ${x} -> ${y}`);
  }
});

test("changes inside table cell, figure caption, footnote, bibliography", () => {
  const h = serializeRASH(base());
  for (const [from, to] of [["Sample table title", "Other table title"], ["Sample figure caption", "Other figure caption"]]) {
    if (!h.includes(from)) continue;
    const b = parseRASH(h.replace(from, to));
    assert.ok(!b.eq(base()), from);
    assert.equal(spans(base(), b).length, 1, from);
    assert.ok(roundTrip(base(), b).eq(base()), from);
  }
  const t = P('<section><h1>A</h1><figure id="t"><table><tr><th>H</th><th>I</th></tr><tr><td>old</td><td>x</td></tr></table><figcaption>c</figcaption></figure></section>');
  const t2 = P('<section><h1>A</h1><figure id="t"><table><tr><th>H</th><th>I</th></tr><tr><td>new cell</td><td>x</td></tr></table><figcaption>c</figcaption></figure></section>');
  assert.equal(spans(t, t2).length, 1); assert.ok(roundTrip(t, t2).eq(t));
  const t3 = P('<section><h1>A</h1><figure id="t"><table><tr><th>H</th><th>I</th></tr><tr><td>old</td><td>x</td></tr><tr><td>row</td><td>y</td></tr></table><figcaption>c</figcaption></figure></section>');
  assert.ok(roundTrip(t, t3).eq(t), "added table row rejects"); assert.ok(roundTrip(t3, t).eq(t3), "removed row rejects");
  const bib = (x: string) => P(`<section role="doc-bibliography"><h1>Refs</h1><ul><li id="b1" role="doc-biblioentry"><p>${x}</p></li></ul></section><section role="doc-endnotes"><h1>Notes</h1><ol><li id="fn-1" role="doc-endnote"><p>${x}</p></li></ol></section>`);
  assert.equal(spans(bib("Doe 2020."), bib("Doe 2021.")).length, 2); assert.ok(roundTrip(bib("Doe 2020."), bib("Doe 2021.")).eq(bib("Doe 2020.")));
});

test("section delete, insert and move reject back exactly", () => {
  const s = (id: string, t: string) => `<section id="${id}"><h1>${t}</h1><p>text ${t}</p></section>`;
  const abc = P(s("a", "A") + s("b", "B") + s("c", "C")), bc = P(s("b", "B") + s("c", "C")), acb = P(s("a", "A") + s("c", "C") + s("b", "B")), cab = P(s("c", "C") + s("a", "A") + s("b", "B"));
  for (const [x, y] of [[abc, bc], [bc, abc], [abc, acb], [abc, cab], [acb, cab]]) {
    assert.ok(spans(x, y).length >= 1);
    assert.ok(roundTrip(x, y).eq(x), "round trip");
  }
});

test("text edit in many places and unicode / curly quotes / emoji", () => {
  const a = P("<section><h1>É</h1><p>“Café” naïve — 😀 x, 日本語 text</p></section>");
  for (const t of ["“Café” naïve — 😁 x, 日本語 text", "“Cafe” naïve — 😀 x, 日本語 text", "“Café” naïve — 😀 x, 日本 text", "‘Café’ naïve — 😀 x, 日本語 text", "“Café” naïve — 😀😀 x, 日本語 text"]) {
    const b = P(`<section><h1>É</h1><p>${t}</p></section>`);
    assert.ok(spans(a, b).length === 1, t);
    const r = roundTrip(a, b); assert.ok(r.eq(a), t);
    for (const sp of spans(a, b)) { const txt = b.textBetween(sp.from, sp.to); assert.ok(!/[\ud800-\udbff]$/.test(txt) && !/^[\udc00-\udfff]/.test(txt), "surrogate split " + t); }
  }
});

test("fuzz: reject-all always restores the base exactly (random edits over the sample)", () => {
  let seed = 7; const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
  const a = base();
  for (let k = 0; k < 150; k++) {
    const st = EditorState.create({ schema, doc: a }); const tr = st.tr;
    for (let e = 0, n = 1 + rnd(4); e < n; e++) {
      const size = tr.doc.content.size, p = 1 + rnd(size - 2);
      try {
        const $p = tr.doc.resolve(p);
        const op = rnd(4);
        if (op === 0 && $p.parent.inlineContent) tr.insertText(" ZZ ", p);
        else if (op === 1 && $p.parent.inlineContent && p + 3 <= $p.end()) tr.delete(p, p + 3);
        else if (op === 2 && $p.parent.inlineContent && p + 4 <= $p.end()) tr.addMark(p, p + 4, schema.marks.strong.create());
        else if (op === 3 && $p.depth > 1) { const d = 1 + rnd($p.depth); if (d >= 2 || tr.doc.childCount > 6) tr.delete($p.before(d), $p.after(d)); }
      } catch { /* invalid edit: skipped */ }
    }
    let ok: boolean; try { tr.doc.check(); ok = true; } catch { ok = false; }
    if (!ok || tr.doc.eq(a)) continue;
    const r = roundTrip(a, tr.doc);
    assert.ok(r.eq(a), `fuzz ${k}: reject did not restore`);
  }
});

test("huge diff performance: 3000 changed paragraphs diff + reject + mark in reasonable time", () => {
  const N = 3000, mk = (suf: string) => P("<section><h1>S</h1>" + Array.from({ length: N }, (_, i) => `<p>paragraph number ${i} lorem ipsum${suf && i % 2 ? " " + suf : ""}</p>`).join("") + "</section>");
  const a = mk(""), b = mk("CHANGED");
  let t = Date.now(); const sp = spans(a, b); const dt = Date.now() - t;
  assert.equal(sp.length, N / 2); assert.ok(dt < 3000, `diff ${dt}ms`);
  t = Date.now(); assert.ok(roundTrip(a, b).eq(a)); const dr = Date.now() - t; assert.ok(dr < 10000, `reject ${dr}ms`);
  t = Date.now(); markChanges(EditorState.create({ schema, doc: b }), sp); const dm = Date.now() - t; assert.ok(dm < 10000, `markChanges ${dm}ms`);
});

test("plugin: remote edit notice builds one review; a local keystroke must not silently accept it", () => {
  let s = withLive(base());
  const at = find(s.doc, /beautiful/);
  s = s.apply(remoteTr(s.tr.insertText("very ", at)));
  assert.equal(getReview(s), null, "no actor yet");
  s = s.apply(markRemoteEdit(s.tr, "Claude (via Ana)", true));
  const r = getReview(s)!; assert.equal(r.agent, true); assert.equal(r.spans.length, 1);
  // another agent edit on top: still one review, names accumulate
  s = s.apply(remoteTr(s.tr.insertText("X", find(s.doc, /addressable/)))); s = s.apply(markRemoteEdit(s.tr, "Bob", true));
  assert.equal(getReview(s)!.actor, "Claude (via Ana), Bob"); assert.equal(getReview(s)!.spans.length, 2);
  // the human types somewhere else while the agent's review is pending
  const s2 = s.apply(s.tr.insertText("my ", find(s.doc, /Writ|PDF/)));
  assert.ok(getReview(s2) !== null, "REVIEW LOST: a local keystroke elsewhere silently accepted the agent's edits");
  assert.equal(getReview(s2)!.spans.length, 2);
});

const pending = () => { // agent edits "beautiful" and "addressable"; returns the state and the pre-agent doc
  let s = withLive(base()); const orig = s.doc;
  s = s.apply(remoteTr(s.tr.insertText("QQQ ", find(s.doc, /beautiful/)))); s = s.apply(remoteTr(s.tr.insertText("XX", find(s.doc, /addressable/))));
  return { s: s.apply(markRemoteEdit(s.tr, "Claude", true)), orig };
};

test("plugin: typing inside an agent span drops only that span", () => {
  const { s } = pending();
  const s2 = s.apply(s.tr.insertText("Z", find(s.doc, /QQQ /) + 2));
  assert.equal(getReview(s2)!.spans.length, 1);
  assert.equal(getReview(s2)!.actor, "Claude");
});

test("plugin: reject after typing elsewhere restores agent spans only and keeps your edit", () => {
  const { s, orig } = pending();
  const s2 = s.apply(s.tr.insertText("my ", find(s.doc, /PDF/)));
  const rej = s2.apply(rejectReview(s2)); rej.doc.check();
  assert.equal(getReview(rej), null);
  assert.ok(!rej.doc.textContent.includes("QQQ ") && !rej.doc.textContent.includes("XX"), "agent text gone");
  assert.ok(rej.doc.textContent.includes("my "), "local edit kept");
  assert.equal(rej.doc.textContent, orig.textContent.replace("PDF", "my PDF"));
});

test("plugin: accept after a local edit clears the review; undo flagged edits keep it", () => {
  const { s } = pending();
  const s2 = s.apply(s.tr.insertText("my ", find(s.doc, /PDF/)));
  assert.equal(getReview(s2.apply(acceptReview(s2))), null);
  const u = s2.apply(remoteTr(s2.tr.insertText("u", find(s2.doc, /Writ/)), true)); // your own undo
  assert.equal(getReview(u)!.spans.length, 2);
});

test("plugin: notice before update, own-name, system notices, version comparison ignores remote edits", () => {
  let s = withLive(base());
  s = s.apply(markRemoteEdit(s.tr, "Bob", true)); assert.equal(getReview(s), null);
  s = s.apply(remoteTr(s.tr.insertText("Q", find(s.doc, /beautiful/)))); assert.equal(getReview(s)!.actor, "Bob");
  s = s.apply(acceptReview(s)); assert.equal(getReview(s), null);
  // before sync (ready=false) nothing is reviewed
  let c = EditorState.create({ schema, doc: base(), plugins: [remoteHighlights, agentReview] });
  c = c.apply(remoteTr(c.tr.insertText("Q", 5))); c = c.apply(markRemoteEdit(c.tr, "Bob", true)); assert.equal(getReview(c), null, "initial load is not a review");
});

test("accept then undo / reject then undo: undo is not a co-author's edit (isUndoRedoOperation)", () => {
  let s = withLive(base());
  const orig = s.doc;
  s = s.apply(remoteTr(s.tr.insertText("AGENT ", find(s.doc, /beautiful/)))); s = s.apply(markRemoteEdit(s.tr, "Claude", true));
  const pending = s.doc;
  const rej = s.apply(rejectReview(s)); assert.ok(rej.doc.eq(orig)); assert.equal(getReview(rej), null);
  // Ctrl+Z of the reject: Yjs undo brings the agent text back as a change-origin transaction flagged as undo
  const un = rej.apply(remoteTr(rej.tr.replaceWith(0, rej.doc.content.size, pending.content), true));
  assert.ok(un.doc.eq(pending));
  const unRev = getReview(un);
  // after undoing the reject a notice for "Claude" is not sent (own edit): base must not be silently re-anchored to the post-undo doc
  let later = un.apply(remoteTr(un.tr.insertText("B", find(un.doc, /addressable/)))); later = later.apply(markRemoteEdit(later.tr, "Bob", true));
  assert.equal(getReview(later)!.spans.length, 1, `Bob's review must hold only Bob's edit, got ${getReview(later)!.spans.length} (undo leaked in)`);
  void unRev;
  // accept then undo of own edit
  let a = withLive(base()); a = a.apply(remoteTr(a.tr.insertText("Z", find(a.doc, /beautiful/)))); a = a.apply(markRemoteEdit(a.tr, "Bob", true)); a = a.apply(acceptReview(a));
  const a2 = a.apply(remoteTr(a.tr.insertText("Y", find(a.doc, /addressable/)), true)); // undo of my own edit, flagged
  let a3 = a2.apply(remoteTr(a2.tr.insertText("W", find(a2.doc, /PDF/)))); a3 = a3.apply(markRemoteEdit(a3.tr, "Cy", true));
  assert.equal(getReview(a3)!.spans.length, 1, "Cy's review includes my undo");
});

test("reject with stale base: base slice no longer fits after humans delete the area", () => {
  const a = P("<section><h1>A</h1><p>alpha beta gamma</p><p>delta</p></section>");
  let s = withLive(a);
  s = s.apply(remoteTr(s.tr.insertText(" NEW", find(s.doc, /gamma/) + 5))); s = s.apply(markRemoteEdit(s.tr, "Claude", true));
  const pend = getReview(s)!; assert.equal(pend.spans.length, 1);
  // a co-author (remote, not noticed yet) deletes the whole paragraph the agent touched
  const p0 = find(s.doc, /alpha/) - 1; const para = s.doc.resolve(p0).parent; void para;
  const t = s.apply(remoteTr(s.tr.delete(p0, p0 + s.doc.nodeAt(p0)!.nodeSize)));
  const r = getReview(t)!; assert.ok(r.spans.length >= 1);
  const rj = t.apply(rejectReview(t)); rj.doc.check();
  assert.ok(rj.doc.eq(a), "reject-all must restore the base, got " + serializeRASH(rj.doc).slice(-200));
});

test("two reviews in a row: after accept the next review starts from the accepted text", () => {
  let s = withLive(base());
  s = s.apply(remoteTr(s.tr.insertText("1", find(s.doc, /beautiful/)))); s = s.apply(markRemoteEdit(s.tr, "A", true)); s = s.apply(acceptReview(s));
  const d1 = s.doc;
  s = s.apply(remoteTr(s.tr.insertText("2", find(s.doc, /addressable/)))); s = s.apply(markRemoteEdit(s.tr, "B", true));
  const r = getReview(s)!; assert.equal(r.actor, "B"); assert.equal(r.spans.length, 1);
  assert.ok(r.base.eq(d1)); const rj = s.apply(rejectReview(s)); assert.ok(rj.doc.eq(d1));
});

test("version compare: identical docs, restore, remote edits ignored by the base, Close", () => {
  const saved = base();
  let s = EditorState.create({ schema, doc: saved, plugins: [agentReview, remoteHighlights] });
  s = s.apply(compareTo(s.tr, saved, "v1", "Restore v1")); assert.equal(getReview(s), null, "identical: no changes");
  s = s.apply(remoteTr(s.tr.insertText("Q", 5))); s = s.apply(markRemoteEdit(s.tr, "Bob", true));
  assert.equal(getReview(s)!.actor, "v1", "remote notice does not rename the comparison"); assert.ok(getReview(s)!.version);
  const rj = s.apply(rejectReview(s)); assert.ok(rj.doc.eq(saved));
  // reject is a local edit: ySync origin absent => attribution is the restorer (server logs it as them)
  assert.equal(rj.tr.getMeta(ySyncPluginKey), undefined);
});

test("markChanges / markHead / markupHtml / markRuns: marked copy, hostile text", () => {
  const a = P("<section><h1>A</h1><p>x &lt;b&gt; &amp; “q”</p></section>"), b = P("<section><h1>A</h1><p>x &lt;i&gt; &amp; “q” <em>new</em></p></section>");
  const st = EditorState.create({ schema, doc: b }), sp = spans(a, b);
  const html = serializeRASH(markChanges(st, sp)), m = markupHtml(html);
  assert.ok(!/[-]/.test(m)); assert.ok(/<ins class="rv-ins">/.test(m)); assert.ok(m.includes("&lt;"), "escaped angle brackets stay escaped");
  assert.ok(markRuns(html).some(([k]) => k === "ins"));
  assert.ok(markRuns("plain").every(([k]) => k === ""));
  // text that already contains private-use chars does not break structure
  const weird = P("<section><h1>A</h1><p>a  b</p></section>");
  markRuns(serializeRASH(weird)); markupHtml(serializeRASH(weird));
  // empty / whole-doc: marking an added whole section does not throw and leaves the doc valid
  const e = schema.nodes.doc.create(null, []);
  markChanges(EditorState.create({ schema, doc: base() }), spans(e, base())).check();
  markChanges(EditorState.create({ schema, doc: e }), spans(base(), e)).check();
  assert.equal(typeof markHead(serializeRASH(base()), "", serializeRASH(base())), "string");
});

test("versionDoc: garbage bytes throw (caller must catch)", () => {
  assert.throws(() => versionDoc(new Uint8Array([1, 2, 3])));
  const y = new Y.Doc(); prosemirrorToYXmlFragment(base(), y.getXmlFragment("prosemirror"));
  assert.ok(versionDoc(Y.encodeStateAsUpdate(y)).eq(base()));
  const e = versionDoc(Y.encodeStateAsUpdate(new Y.Doc())); assert.equal(e.childCount, 0);
});

test("remoteHighlights: undo of own edit is not highlighted as someone else's", () => {
  let s = withLive(base()); const p = find(s.doc, /beautiful/);
  s = s.apply(remoteTr(s.tr.insertText("Q", p), true));
  // @ts-ignore plugin state
  const set = remoteHighlights.getState(s)!.set; assert.equal(set.find().length, 0, "undo shown as a co-author's change");
});

test("plugin: a co-author's edit after you typed is still reviewed; reject keeps your text", () => {
  let s = withLive(base()); const orig = s.doc;
  s = s.apply(s.tr.insertText("my ", find(s.doc, /PDF/))); // 1. you type (no review yet)
  s = s.apply(remoteTr(s.tr.insertText("QQQ ", find(s.doc, /beautiful/)))); s = s.apply(markRemoteEdit(s.tr, "Claude", true)); // 2. agent edit
  assert.equal(getReview(s)!.spans.length, 1);
  s = s.apply(s.tr.insertText("mine ", find(s.doc, /Writ/))); // 3. you type elsewhere
  assert.equal(getReview(s)!.spans.length, 1);
  s = s.apply(remoteTr(s.tr.insertText("XX", find(s.doc, /addressable/)))); s = s.apply(markRemoteEdit(s.tr, "Claude", true)); // 4. agent again
  assert.equal(getReview(s)!.spans.length, 2);
  const rej = s.apply(rejectReview(s)); rej.doc.check();
  assert.ok(!rej.doc.textContent.includes("QQQ ") && !rej.doc.textContent.includes("XX"));
  assert.ok(rej.doc.textContent.includes("my ") && rej.doc.textContent.includes("mine "));
  assert.equal(rej.doc.textContent.length, orig.textContent.length + "my ".length + "mine ".length);
});

test("plugin: an equal-length replacement over an agent span counts as your edit", () => {
  const { s } = pending(); const at = find(s.doc, /QQQ /);
  const s2 = s.apply(s.tr.insertText("ZZZZ", at, at + 4));
  assert.equal(getReview(s2)!.spans.length, 1);
});

// y-prosemirror applies every remote update as one replace of the whole doc; pending spans must not swell to cover it.
const yRemote = (s: EditorState, edit: (t: Transaction) => Transaction, who: string, agent = true) => { // what ySyncPlugin does: rebuild the doc, replace it all
  const next = edit(s.tr).doc;
  s = s.apply(remoteTr(s.tr.replaceWith(0, s.doc.content.size, next.content)));
  return s.apply(markRemoteEdit(s.tr, who, agent));
};
test("concurrency: a pending review stays tight when you type and another co-author's whole-doc update lands", () => {
  let s = withLive(base());
  s = yRemote(s, (t) => t.insertText("BOBWORD ", find(s.doc, /beautiful/)), "Bob"); // Bob's edit is pending review
  s = s.apply(s.tr.insertText("mine ", find(s.doc, /Writ/))); // you type elsewhere
  s = yRemote(s, (t) => t.insertText("CYWORD ", find(s.doc, /addressable/)), "Cy"); // Cy's whole-doc update lands
  const r = getReview(s)!, size = r.spans.reduce((n, x) => n + (x.to - x.from), 0);
  assert.equal(r.spans.length, 2);
  assert.ok(size < 40, "spans cover " + size + " of " + s.doc.content.size);
});

test("a human co-author's edits are never marked in the page (they are in History); an agent's still are", () => {
  let s = withLive(base());
  s = s.apply(remoteTr(s.tr.insertText("Q", find(s.doc, /beautiful/)))); s = s.apply(markRemoteEdit(s.tr, "Bob", false));
  assert.equal(getReview(s), null);
  s = yRemote(s, (t) => t.insertText("Z", find(s.doc, /PDF/)), "Cy", false); // whole-doc replace, human
  assert.equal(getReview(s), null);
});

test("pressing Enter or Backspace at a paragraph break is one small change, and rejecting it puts the paragraphs back", () => {
  const one = P("<section><h1>A</h1><p>Each indicator addresses effort and the table explains it.</p><p>next</p></section>");
  const two = P("<section><h1>A</h1><p>Each indicator addresses eff</p><p>ort and the table explains it.</p><p>next</p></section>");
  for (const [a, b] of [[one, two], [two, one]]) {
    const sp = spans(a, b); assert.equal(sp.length, 1);
    assert.ok(sp[0].to - sp[0].from <= 2 && sp[0].old.size <= 2, "only the break: " + JSON.stringify([sp[0].from, sp[0].to, sp[0].old.size]));
    assert.ok(roundTrip(a, b).eq(a), "reject restores the old paragraphs");
  }
  // a break plus other edits still falls back to the text diff
  assert.ok(spans(one, P("<section><h1>A</h1><p>Each indicator</p><p>addresses EFFORT and the table explains it.</p><p>next</p></section>")).length >= 1);
});

test("starting a new section in the middle of a paragraph marks the new heading and the cut, not everything after it", () => {
  const a = P(`<section id="d"><h1>Data</h1><p>preserving the software, making it inseparable.</p><p>Data preservation one.</p><p>Data volume two.</p></section><section id="z"><h1>Next</h1><p>z</p></section>`);
  const b = P(`<section id="d"><h1>Data</h1><p>preserving th</p></section><section id="s-new"><h1>SDASD</h1><p>e software, making it inseparable.</p><p>Data preservation one.</p><p>Data volume two.</p></section><section id="z"><h1>Next</h1><p>z</p></section>`);
  const sp = spans(a, b);
  assert.equal(sp.length, 1);
  assert.equal(plain(b.slice(sp[0].from, sp[0].to).content).trim(), "SDASD");
  assert.equal(sp[0].old.size, 0, "nothing was removed");
  assert.ok(roundTrip(a, b).eq(a), "reject joins the sections back");
  assert.ok(roundTrip(b, a).eq(b), "and the other way round");
});

test("fuzz: structural edits (split, join, new section mid-paragraph, cross-block delete) through every consumer of the spans", () => {
  let seed = 11; const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
  const a = base(), M = /[\ue000-\ue003]/g;
  const textPos = (d: any) => { const ps: number[] = []; d.descendants((n: any, q: number) => { if (n.isTextblock && n.type.name === "paragraph") for (let i = 1; i < n.content.size; i++) ps.push(q + 1 + i); }); return ps; };
  let tried = 0;
  for (let k = 0; k < 300; k++) {
    let st = EditorState.create({ schema, doc: a });
    for (let e = 0, n = 1 + rnd(3); e < n; e++) {
      const ps = textPos(st.doc); if (!ps.length) break;
      const p = ps[rnd(ps.length)], op = rnd(5);
      try {
        if (op === 0) st = st.apply(st.tr.split(p)); // Enter
        else if (op === 1) { const $p = st.doc.resolve(p), end = $p.end(), nx = st.doc.resolve(end + 1).nodeAfter; if (nx?.isTextblock) st = st.apply(st.tr.delete(end, end + 2)); } // Backspace at a paragraph start
        else if (op === 2) { const s2 = st.apply(st.tr.setSelection(TextSelection.create(st.doc, p))); insertSection(rnd(2) === 0)(s2, (tr) => { st = s2.apply(tr.insertText("SDASD")); }); } // "# " / Ctrl+Enter mid-paragraph
        else if (op === 3) { const q = ps[rnd(ps.length)]; st = st.apply(st.tr.delete(Math.min(p, q), Math.max(p, q))); } // select across blocks and delete
        else st = st.apply(st.tr.insertText(" ZZ ", p));
      } catch { /* invalid edit: skipped */ }
    }
    const b = st.doc;
    try { b.check(); } catch { continue; }
    if (b.eq(a)) continue;
    tried++;
    const t = `fuzz ${k}`, sp = spans(a, b);
    assert.ok(sp.length > 0, t + ": a change with no spans");
    for (let i = 1; i < sp.length; i++) assert.ok(sp[i - 1].to <= sp[i].from, t + ": spans overlap or are out of order");
    assert.ok(roundTrip(a, b).eq(a), t + ": reject all did not restore");
    // the page: review state, decorations, each single Reject
    let rs = EditorState.create({ schema, doc: b, plugins: [agentReview] }); rs = rs.apply(compareTo(rs.tr, a, "v", "r"));
    assert.equal(getReview(rs)!.spans.length, sp.length, t);
    (agentReview.props.decorations as any).call(agentReview, rs);
    for (let i = 0; i < sp.length; i++) { const one = rs.apply(rejectChange(rs, i)); one.doc.check(); }
    // Split: the marked copy is valid RASH, every mark opens before it closes, and nothing but marks was added
    const marked = markChanges(rs, sp); marked.check();
    const html = serializeRASH(marked), body = html.slice(html.indexOf("<body"));
    let open = ""; for (const c of body.match(M) ?? []) { if (c === "\ue000" || c === "\ue002") { assert.equal(open, "", t + ": nested mark"); open = c; } else { assert.ok(open, t + ": mark closed before it opened"); open = ""; } }
    assert.equal(open, "", t + ": mark left open");
    markRuns(markHead(html, serializeRASH(a), serializeRASH(b))); markupHtml(html);
    const sm = summarize(a, b); assert.ok(sm.n === sp.length && sm.add >= 0 && sm.del >= 0, t);
  }
  assert.ok(tried > 150, "fuzz exercised " + tried);
});

test("the page shows a paragraph break as ¶, and two deleted paragraphs as their struck text, not as ¶", () => {
  const two = P("<section><h1>A</h1><p>one</p><p>two</p><p>three</p></section>"), joined = P("<section><h1>A</h1><p>onetwo</p><p>three</p></section>"), gone = P("<section><h1>A</h1><p>three</p></section>");
  (globalThis as any).document ??= parseHTML("<!doctype html><html><body></body></html>").document; // the widgets build DOM
  const shown = (a: any, b: any) => { let s = EditorState.create({ schema, doc: b, plugins: [agentReview] }); s = s.apply(compareTo(s.tr, a, "v", "r"));
    const host = document.createElement("div"); for (const d of (agentReview.props.decorations as any).call(agentReview, s).find()) { const w = d.type.toDOM; if (typeof w === "function") host.append(w()); } return host.textContent; };
  assert.equal(shown(two, joined), "¶");
  assert.match(shown(two, gone), /one.*two/);
});

test("a paragraph split plus an edit further down are two small changes, not everything in between", () => {
  const a = P("<section><h1>A</h1><p>Each indicator addresses effort.</p><p>Middle stays.</p><p>Last one.</p></section>");
  const b = P("<section><h1>A</h1><p>Each indicator ad</p><p>dresses effort.</p><p>Middle stays.</p><p>Last one. LATER</p></section>");
  const sp = spans(a, b);
  assert.deepEqual(sp.map((x) => [plain(x.old.content).trim(), plain(b.slice(x.from, x.to).content).trim()]), [["", ""], ["", "LATER"]]);
  assert.ok(roundTrip(a, b).eq(a));
});
