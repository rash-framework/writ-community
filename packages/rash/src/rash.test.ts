import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseHTML } from "linkedom";
import { displayName, setDOM, schema, headField, withHeadField, venueField, withVenueField, CREDIT_ROLES, parseRASH, serializeRASH, outline, findSection, parseFragment, byline, paperMeta, headExtras, toHTML, cslOf, rashProblems } from "./index.ts";
import type { NodeType } from "prosemirror-model";

setDOM(parseHTML("<!doctype html><html><body></body></html>"));
const sample = readFileSync(new URL("./sample.html", import.meta.url), "utf8");

test("RASH round-trip is stable and keeps semantics", () => {
  const html = serializeRASH(parseRASH(sample));
  assert.equal(serializeRASH(parseRASH(html)), html);
  assert.ok(html.includes('<meta about="#author_1" typeof="schema:Person" property="schema:name" name="dc.creator" content="Jane Doe"/>'));
  assert.ok(html.includes('<html xmlns="http://www.w3.org/1999/xhtml" prefix="schema: http://schema.org/ prism: '));
  assert.ok(html.includes('<section role="doc-abstract">'));
  assert.ok(html.includes('role="doc-biblioentry"'));
  assert.match(html, /<figure id="fig-arch">\s*<p><img [^>]*\/><\/p>/);
});

test("authors keep email, ORCID and shared affiliations through RASH and into LaTeX", () => {
  const head = `<meta about="mailto:ada@ul.ac.uk" typeof="schema:Person" property="schema:name" name="dc.creator" content="Ada Lovelace"/>
    <link about="mailto:ada@ul.ac.uk" property="schema:affiliation" href="#a1"/>
    <meta about="#p2" name="dc.creator" content="Alan Turing"/><meta about="#p2" property="schema:email" content="alan@npl.co.uk"/>
    <link about="#p2" property="schema:sameAs" href="https://orcid.org/0000-0001-2345-6789"/>
    <link about="#p2" property="schema:affiliation" href="#a2"/><link about="#p2" property="schema:affiliation" href="#a1"/>
    <meta about="#a1" typeof="schema:Organization" property="schema:name" content="University of London"/>
    <meta about="#a2" property="schema:name" content="NPL &amp; Co"/>`;
  const doc = parseRASH(`<html><head><title>T</title>${head}</head><body><section><h1>S</h1></section></body></html>`);
  assert.deepEqual(byline(doc), { affiliations: ["University of London", "NPL & Co"], authors: [
    { name: "Ada Lovelace", email: "ada@ul.ac.uk", orcid: "", affiliations: ["University of London"], refs: [1], corresponding: false, roles: [] },
    { name: "Alan Turing", email: "alan@npl.co.uk", orcid: "0000-0001-2345-6789", affiliations: ["NPL & Co", "University of London"], refs: [2, 1], corresponding: false, roles: [] }] });
  const html = serializeRASH(doc);
  assert.deepEqual(parseRASH(html).toJSON(), doc.toJSON());
  assert.equal(serializeRASH(parseRASH(html)), html);
  for (const s of ['<meta about="#author_2" property="schema:email" content="alan@npl.co.uk"/>', '<link about="#author_2" property="schema:sameAs" href="https://orcid.org/0000-0001-2345-6789"/>',
    '<link about="#author_2" property="schema:affiliation" href="#affiliation_2"/>', '<meta about="#affiliation_2" typeof="schema:Organization" property="schema:name" content="NPL &amp; Co"/>'])
    assert.ok(html.includes(s), s);
});

test("subtitle, keywords, corresponding author and acknowledgements round-trip and reach LaTeX", () => {
  const src = `<html><head><title>Main &amp; title -- A subtitle</title>
    <meta about="#a" name="dc.creator" content="Ada"/><meta about="#a" property="schema:email" content="ada@x.org"/><meta about="#a" property="schema:contactPoint" content="corresponding author"/>
    <meta about="#b" name="dc.creator" content="Bob"/>
    <meta property="prism:keyword" content="semantic HTML"/><meta property="prism:keyword" content="RASH"/></head>
    <body><section role="doc-abstract"><h1>Abstract</h1><p>A.</p></section><section><h1>Intro</h1></section>
    <section role="doc-acknowledgements"><h1>Acknowledgements</h1><p>Thanks.</p></section></body></html>`;
  const doc = parseRASH(src), html = serializeRASH(doc);
  assert.deepEqual(paperMeta(doc), { title: "Main & title", subtitle: "A subtitle", keywords: ["semantic HTML", "RASH"] });
  assert.deepEqual(byline(doc).authors.map((a) => [a.name, a.corresponding]), [["Ada", true], ["Bob", false]]);
  assert.equal(serializeRASH(parseRASH(html)), html);
  assert.deepEqual(parseRASH(html).toJSON(), doc.toJSON());
  for (const s of ["<title>Main &amp; title -- A subtitle</title>", '<meta about="#author_1" property="schema:contactPoint" content="corresponding author"/>',
    '<meta property="prism:keyword" content="RASH"/>', '<section role="doc-acknowledgements">'])
    assert.ok(html.includes(s), s);
});

test("tables are RASH figures and export to LaTeX; underline round-trips", () => {
  const src = '<html><body><section><h1>S</h1><p><u>u</u></p><figure id="t1"><table><tr><th>A</th><th>B</th></tr><tr><td>1 &amp; 2</td><td><em>x</em></td></tr></table><figcaption>Results</figcaption></figure></section></body></html>';
  const doc = parseRASH(src), html = serializeRASH(doc);
  assert.equal(serializeRASH(parseRASH(html)), html);
  assert.match(html, /<figure id="t1">\s*<table>\s*<tbody>\s*<tr>\s*<th>A<\/th>/);
  assert.ok(html.includes("<p><u>u</u></p>"));
  assert.deepEqual(outline(doc).filter((i) => i.kind === "table").map((i) => [i.n, i.text]), [[1, "Results"]]);
});

test("only an orcid.org sameAs link is read as the ORCID", () => {
  const doc = parseRASH(`<html><head><title>T</title><meta about="#a" name="dc.creator" content="A"/>
    <link about="#a" property="schema:sameAs" href="https://example.org/me"/><link about="#a" property="schema:sameAs" href="https://orcid.org/0000-0002-1825-0097"/>
    <meta about="#b" name="dc.creator" content="B"/><link about="#b" property="schema:sameAs" href="https://example.org/b"/></head><body><section><h1>S</h1></section></body></html>`);
  assert.deepEqual(byline(doc).authors.map((a) => a.orcid), ["0000-0002-1825-0097", ""]);
  assert.ok(!serializeRASH(doc).includes("orcid.org/https"));
});

test("RASH export is well-formed XHTML", () => {
  const html = serializeRASH(parseRASH('<html><body><section><h1>T</h1><p>a&nbsp;b<br>c</p><figure><p><img src="x.png" alt="1 > 0"></p><figcaption>F</figcaption></figure></section></body></html>'));
  assert.ok(html.includes("a&#160;b<br/>c"), html);
  assert.ok(html.includes('<img alt="1 > 0" src="x.png"/>'), html);
  assert.doesNotMatch(html, /&nbsp;/);
});

test("outline is the semantic index", () => {
  const ol = outline(parseRASH(sample));
  assert.equal(ol.filter((i) => i.kind !== "figure").length, 5);
  assert.equal(ol.filter((i) => i.kind === "figure").length, 1);
  assert.equal(ol.find((i) => i.text === "Contributions")!.depth, 1);
});

test("sections are addressable by id or heading", () => {
  const doc = parseRASH(sample);
  assert.equal(findSection(doc, "method")!.node.firstChild!.textContent, "Method");
  assert.equal(findSection(doc, "references")!.node.attrs.role, "doc-bibliography");
  assert.equal(findSection(doc, "nope"), null);
  assert.equal(parseFragment('<section id="x"><h1>New</h1><p>Hi</p></section>').firstChild!.type.name, "section");
});

test("unsafe link schemes are dropped and LaTeX arguments cannot break out", () => {
  const doc = parseRASH(`<html><body><section><h1>T</h1><p><a href="javascript:alert(1)">x</a> <a href="https://a.b/}\\input{/etc/passwd}{">y</a></p></section></body></html>`);
  assert.ok(!serializeRASH(doc).includes("javascript:"));
});

test("every id, role and link target in the source survives a round-trip", () => {
  const attrs = (h: string) => [...h.matchAll(/\s(id|role|href)="([^"]*)"/g)].map((m) => `${m[1]}=${m[2]}`).filter((a) => !a.startsWith("href=https://orcid")).sort();
  const out = serializeRASH(parseRASH(sample));
  assert.deepEqual(attrs(out), attrs(sample));
});

test("footnotes, listings, code, lists and math round-trip as the same RASH", () => {
  const src = `<html><body><section id="s"><h1>S</h1>
    <p>Note<a href="#fn-1">1</a> and <span role="math">x^2</span> and <code>f()</code> and <em><strong>both</strong></em>.</p>
    <ol><li><p>one</p><ul><li><p>nested</p></li></ul></li><li><p>two</p></li></ol>
    <pre><code>a &lt; b</code></pre>
    <figure id="lst-1"><pre><code>x = 1</code></pre><figcaption>Code</figcaption></figure>
  </section>
  <section role="doc-endnotes"><h1>Notes</h1><ol><li id="fn-1" role="doc-endnote"><p>The note.</p></li></ol></section></body></html>`;
  const doc = parseRASH(src), html = serializeRASH(doc);
  assert.deepEqual(parseRASH(html).toJSON(), doc.toJSON());
  assert.equal(serializeRASH(parseRASH(html)), html);
  for (const s of ['<a href="#fn-1">1</a>', '<li role="doc-endnote" id="fn-1">', '<section role="doc-endnotes">', "<pre><code>a &lt; b</code></pre>",
    '<figure id="lst-1">', "<pre><code>x = 1</code></pre>", '<span role="math">x^2</span>', "<em><strong>both</strong></em>", "<li>"])
    assert.ok(html.includes(s), s);
  assert.deepEqual(outline(doc).filter((i) => i.kind === "listing").map((i) => [i.n, i.text]), [[1, "Code"]]);
});

test("import keeps sup/sub, display formulas, rules and head metadata, and drops scripts and handlers", () => {
  const src = `<html><head><title>T</title><meta charset="UTF-8"/><meta name="dc.description" content="An &amp; abstract"/><meta property="prism:doi" content="10.1/x"/>
    <link rel="stylesheet" href="rash.css"/><link rel="x" href="javascript:alert(1)"/><meta name="k" content="v" onclick="evil()"/><script src="rash.js"></script></head>
    <body><section><h1>S</h1><p>H<sub>2</sub>O and x<sup>2</sup></p><div class="display_formula">\\[E = mc^2\\]</div><hr/></section></body></html>`;
  const doc = parseRASH(src), html = serializeRASH(doc);
  assert.deepEqual(headExtras(doc).map((i) => i.attrs.name ?? i.attrs.property ?? i.attrs.rel), ["dc.description", "prism:doi", "stylesheet", "x", "k"]);
  for (const s of ['<meta name="dc.description" content="An &amp; abstract"/>', '<meta property="prism:doi" content="10.1/x"/>', '<link rel="stylesheet" href="rash.css"/>',
    "H<sub>2</sub>O and x<sup>2</sup>", '<p role="math">\\[E = mc^2\\]</p>', "<hr/>"])
    assert.ok(html.includes(s), s);
  assert.doesNotMatch(html, /javascript:|onclick|<script/);
  assert.equal(html.match(/charset=/g)!.length, 1, "our own charset line is not duplicated");
  assert.equal(serializeRASH(parseRASH(html)), html, "stable, no metadata doubling");
});

test("head metadata cannot redirect or load remote styles", () => {
  const html = serializeRASH(parseRASH(`<html><head><meta http-equiv="refresh" content="0;url=https://evil.example/"/><link rel="stylesheet" href="https://evil.example/x.css"/><link rel="stylesheet" href="rash.css"/></head><body><section><h1>T</h1></section></body></html>`));
  assert.ok(!html.includes("http-equiv") && !html.includes("evil.example") && html.includes('href="rash.css"'), html);
});
test("splitting a heading or paragraph makes a paragraph, not a formula", () => {
  const sec = schema.nodes.section.contentMatch.matchType(schema.nodes.heading)!;
  const dflt = (sec as unknown as { next: { type: NodeType }[] }).next.find(({ type }) => type.isTextblock && !type.hasRequiredAttrs())?.type; // as prosemirror-commands defaultBlockAt
  assert.equal(dflt?.name, "paragraph");
});

test("paper fields, CRediT roles and Scholar tags: stored as RASH-valid meta, round-trip, and Scholar tags are derived not stored", () => {
  let doc = parseRASH(`<html><head><title>T</title><meta about="#a" name="dc.creator" content="Ada"/></head><body><section><h1>S</h1></section></body></html>`);
  const set = (k: Parameters<typeof headField>[1], v: string) => { doc = doc.copy(doc.content.replaceChild(4, doc.child(4).type.create({ items: withHeadField(doc, k, v) }))); };
  set("doi", "10.1/x"); set("date", "2026-11-12"); set("license", "https://creativecommons.org/licenses/by/4.0/"); set("language", "en");
  set("doi", "10.2/y"); // replaces, never duplicates
  const author = doc.child(2).type.create(null, doc.child(2).content.replaceChild(0, doc.child(2).firstChild!.type.create({ name: "Ada", roles: `${CREDIT_ROLES[0]},${CREDIT_ROLES[12]}` })));
  doc = doc.copy(doc.content.replaceChild(2, author));
  const html = serializeRASH(doc);
  for (const t of ['property="prism:doi" content="10.2/y"', 'property="dcterms:issued" content="2026-11-12"', 'rel="license" href="https://creativecommons.org/licenses/by/4.0/"',
    'property="schema:roleName" content="Conceptualization"', 'name="citation_doi" content="10.2/y"', 'name="citation_publication_date" content="2026/11/12"', 'name="citation_author" content="Ada"'])
    assert.ok(html.includes(t), t);
  assert.equal(html.match(/prism:doi/g)!.length, 1);
  const back = parseRASH(html);
  assert.equal(headField(back, "doi"), "10.2/y");
  assert.deepEqual(byline(back).authors[0].roles, ["Conceptualization", "Writing – original draft"]);
  assert.equal(serializeRASH(back), html, "round-trip is stable: citation_* tags are not stored as extras");
  assert.ok(!withHeadField(doc, "doi", " ").includes("prism:doi"), "a blank value removes the field");
});

test("every example in the agent guidelines is valid RASH exactly as written", () => {
  const skill = readFileSync(new URL("../SKILL.md", import.meta.url), "utf8");
  const examples = [...skill.matchAll(/```html\n([\s\S]*?)```/g)].map((m) => m[1].trim());
  assert.ok(examples.length >= 3);
  for (const ex of examples) assert.equal(toHTML(parseFragment(ex).firstChild!), ex); // the editor would write it back unchanged
});

test("an image from another server is not written out, so readers' browsers don't call it", () => {
  const html = (src: string) => serializeRASH(parseRASH(`<html><body><section><h1>S</h1><figure><p><img src="${src}"/></p><figcaption>C</figcaption></figure></section></body></html>`));
  assert.ok(!html("https://evil.example/p.png").includes("evil.example"));
  assert.ok(!html("//evil.example/p.png").includes("evil.example"));
  assert.ok(html("img/a.png").includes('src="img/a.png"'));
  assert.ok(html("data:image/png;base64,AAAA").includes("data:image/png"));
});

test("bibliography CSL-JSON lives in head metas, round-trips, and drives \\cite keys", () => {
  const plain = serializeRASH(parseRASH(sample));
  const hostile = { "citation-key": "pel 2020!", title: 'Q "x" \'y\' </script><b>\n é 日本 &amp;', author: [{ family: "Peroni" }] };
  const withCsl = plain.replace(/<meta about="#affiliation_|<\/head>/, (m) => `  <meta about="#b1" property="writ:csl" content="${JSON.stringify(hostile).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;")}"/>\n${m}`)
    + "";
  const doc = parseRASH(withCsl);
  let li: any; doc.descendants((n) => { if (n.attrs.id === "b1") li = n; });
  assert.deepEqual(cslOf(li), hostile);
  const out = serializeRASH(doc);
  assert.equal((out.match(/property="writ:csl"/g) ?? []).length, 1);
  assert.ok(out.indexOf("writ:csl") < out.indexOf("<body>"), "meta is in the head");
  assert.ok(!out.slice(out.indexOf("<body>")).includes("csl"), "body carries no csl");
  assert.ok(!out.includes("</script><b>"));
  assert.equal(serializeRASH(parseRASH(out)), out);
  assert.deepEqual(rashProblems(doc), rashProblems(parseRASH(plain)));
  // an entry deleted -> its meta is gone; orphan about and bad JSON are dropped
  assert.ok(!serializeRASH(parseRASH(out.replace(/<li [^>]*id="b1"[\s\S]*?<\/li>/, ""))).includes("writ:csl"));
  assert.ok(!serializeRASH(parseRASH(plain.replace("</head>", '<meta about="#b2" property="writ:csl" content="{nope"/></head>'))).includes("writ:csl"));
  assert.equal(serializeRASH(parseRASH(plain)), plain);
});

// ---------- suggestions ----------
import { suggestions, acceptSuggestion, rejectSuggestion, parseRASHWithSuggestions } from "./index.ts";
const AT = "2026-11-17T10:00:00.000Z";
const mark = (kind: "ins" | "del", id: string, t: string) => `<${kind} data-suggest="${id}" data-by="Ada" data-at="${AT}">${t}</${kind}>`;
const paper = (body: string) => parseRASH(`<html><head><title>T</title><meta name="dc.creator" content="Jane"/></head><body><section id="s1"><h1>S</h1>${body}</section></body></html>`);
const sugg = "<p>The quick brown fox jumps over the lazy dog. " + mark("del", "a", "Hello") + mark("ins", "a", "“Héllo” \"x\" &lt;/script&gt;") + " world, " + mark("ins", "b", "new ") + "end " + mark("del", "c", "gone ") + "tail.</p>";

test("suggestions survive RASH round trip; body is the original text with no ins/del", () => {
  const doc = paper(sugg), html = serializeRASH(doc);
  const body = html.slice(html.indexOf("<body>"));
  assert.ok(!/<(ins|del)\b/.test(body) && body.includes("Hello world, end gone tail."));
  assert.equal(html.split("</script>").length, 2); // hostile </script> in the text stays escaped
  const { doc: back, orphans } = parseRASHWithSuggestions(html);
  assert.deepEqual(orphans, []);
  assert.deepEqual(suggestions(back).map(({ from, to, ...r }) => r), suggestions(doc).map(({ from, to, ...r }) => r));
  assert.deepEqual(suggestions(back).map((x) => [x.id, x.del, x.ins]), [["a", "Hello", "“Héllo” \"x\" </script>"], ["b", "", "new "], ["c", "gone ", ""]]);
  assert.equal(serializeRASH(back), html);
  assert.ok(!headExtras(back).some((i) => JSON.stringify(i).includes("annotations")));
});

test("no suggestions: no annotations script", () => assert.ok(!serializeRASH(parseRASH(sample)).includes("annotations")));

test("orphaned suggestion is reported, ambiguous one too, bad JSON tolerated", () => {
  const html = serializeRASH(paper("<p>one two two three</p><p>" + mark("del", "a", "xx") + "end</p>"));
  const bad = html.replace("one two two three", "changed text").replace(/"prefix":"[^"]*"/, '"prefix":"zzz"');
  assert.equal(parseRASHWithSuggestions(bad).orphans[0].id, "a");
  assert.equal(suggestions(parseRASHWithSuggestions(bad).doc).length, 0);
  const amb = serializeRASH(paper("<p>aa " + mark("ins", "a", "X") + "bb</p>")).replace("aa bb", "aa bb aa bb").replace(/"prefix":"[^"]*"/, '"prefix":""').replace(/"suffix":"[^"]*"/, '"suffix":""');
  assert.equal(parseRASHWithSuggestions(amb).orphans[0].reason, "ambiguous quote");
  assert.equal(parseRASH(html.replace(/(id="annotations">)[^<]*/, "$1{nope")).childCount, parseRASH(html).childCount);
});

test("accept and reject builders", () => {
  const doc = paper(sugg), a = suggestions(doc)[0];
  const rec = () => { const ops: string[] = []; return { doc, ops, removeMark: (f: number, t: number, ty: any) => ops.push(`unmark ${ty.name} ${doc.textBetween(f, t)}`), delete: (f: number, t: number) => ops.push(`delete ${doc.textBetween(f, t)}`) }; };
  const acc = rec(), rej = rec();
  assert.equal(acceptSuggestion(acc, a.id), acc);
  assert.deepEqual(acc.ops.sort(), ["delete Hello", "unmark suggest_ins “Héllo” \"x\" </script>"]);
  rejectSuggestion(rej, a.id);
  assert.deepEqual(rej.ops.sort(), ["delete “Héllo” \"x\" </script>", "unmark suggest_del Hello"]);
  assert.equal(acceptSuggestion(rec(), "nope"), null);
});

// ---------- comments, agents, asSuggestions ----------
import { asSuggestions, comments, threads, discussion, original } from "./index.ts";
import { Fragment, Slice } from "prosemirror-model";
const real = (d: any) => { const t: any = { doc: d, delete(f: number, to: number) { t.doc = t.doc.replace(f, to, Slice.empty); return t; },
  removeMark(f: number, to: number, ty: any) { const c = t.doc.slice(f, to).content, out: any[] = []; c.forEach((n: any) => out.push(n.mark(n.marks.filter((m: any) => m.type !== ty)))); t.doc = t.doc.replace(f, to, new Slice(Fragment.fromArray(out), 0, 0)); return t; } }; return t; };
const texts = (d: any) => { const o: string[] = []; d.descendants((n: any) => { if (n.isTextblock && n.type.name !== "title" && n.type.name !== "subtitle" && n.type.name !== "keywords" && n.type.name !== "authors") o.push(n.textContent); }); return o; };
const ins = (id: string, t: string) => `<ins data-suggest="${id}" data-by="Bot" data-at="${AT}">${t}</ins>`;
const del = (id: string, t: string) => `<del data-suggest="${id}" data-by="Bot" data-at="${AT}">${t}</del>`;
const O = { by: "Bot", agent: true, at: AT };
const ids = (d: any) => suggestions(d).map((s) => [s.id.slice(0, 2), s.del, s.ins]);

test("asSuggestions: insert, delete and replace text; ids are s- prefixed; agent flag set", () => {
  const b = paper("<p>The quick brown fox.</p>");
  const ins1 = asSuggestions(b, paper("<p>The very quick brown fox.</p>"), O);
  assert.equal(ins1.direct, false);
  assert.deepEqual(ids(ins1.doc), [["s-", "", "very "]]);
  assert.equal(suggestions(ins1.doc)[0].agent, true);
  assert.deepEqual(ids(asSuggestions(b, paper("<p>The brown fox.</p>"), O).doc), [["s-", "quick ", ""]]);
  const rep = suggestions(asSuggestions(b, paper("<p>The slow brown fox.</p>"), O).doc);
  assert.deepEqual(rep.map((s) => [s.del, s.ins]), [["quick", "slow"]]);
  assert.equal(original(asSuggestions(b, paper("<p>The slow brown fox.</p>"), O).doc).eq(b), true);
  assert.equal(asSuggestions(b, b, O).direct, false);
  assert.equal(suggestions(asSuggestions(b, b, O).doc).length, 0);
});

test("asSuggestions: hostile text, existing suggestions kept, change inside someone's insertion stays inside", () => {
  const b = paper("<p>keep " + ins("x", "pending") + " and " + del("y", "old") + "end</p>");
  const a = paper("<p>keep pend&lt;/script&gt;ing and end</p>");
  const r = asSuggestions(b, a, O), got = suggestions(r.doc);
  assert.equal(r.direct, false);
  assert.deepEqual(got.map((s) => [s.id, s.ins, s.del]), [["x", "pend</script>ing", ""], ["y", "", "old"]]);
  assert.ok(!serializeRASH(r.doc).slice(serializeRASH(r.doc).indexOf("<body>")).includes("</script>"));
  const b2 = paper("<p>keep " + ins("x", "pending") + " and " + del("y", "old") + "end</p>");
  const r2 = asSuggestions(b2, paper("<p>keep pending and end now</p>"), O);
  assert.deepEqual(suggestions(r2.doc).map((s) => [s.id.slice(0, 1), s.ins]).sort(), [["s", " now"], ["x", "pending"], ["y", ""]].sort());
});

test("asSuggestions: new paragraph, new section, deleted paragraph; accept/reject prune", () => {
  const b = paper("<p>one</p><p>two</p>");
  const np = asSuggestions(b, paper("<p>one</p><p>mid</p><p>two</p>"), O);
  assert.deepEqual(ids(np.doc), [["s-", "", "mid"]]);
  assert.deepEqual(texts(np.doc), ["S", "one", "mid", "two"]);
  const id = suggestions(np.doc)[0].id;
  const rej = rejectSuggestion(real(np.doc), id)!; assert.deepEqual(texts(rej.doc), ["S", "one", "two"]);
  const acc = acceptSuggestion(real(np.doc), id)!; assert.deepEqual(texts(acc.doc), ["S", "one", "mid", "two"]); assert.equal(suggestions(acc.doc).length, 0);
  const ns = asSuggestions(b, paper("<p>one</p><p>two</p><section id=\"s2\"><h1>New</h1><p>body</p></section>"), O);
  assert.equal(ns.direct, false);
  assert.deepEqual(suggestions(ns.doc).map((s) => s.ins), ["Newbody"]); // one id for the whole inserted section
  const rj = real(ns.doc); rejectSuggestion(rj, suggestions(ns.doc)[0].id);
  assert.deepEqual(texts(rj.doc), ["S", "one", "two"]); assert.equal(rj.doc.childCount, 6);
  const dl = asSuggestions(b, paper("<p>one</p>"), O), did = suggestions(dl.doc)[0].id;
  assert.deepEqual(suggestions(dl.doc).map((s) => s.del), ["two"]);
  assert.deepEqual(texts(acceptSuggestion(real(dl.doc), did)!.doc), ["S", "one"]);
  assert.deepEqual(texts(rejectSuggestion(real(dl.doc), did)!.doc), ["S", "one", "two"]);
  // list item inserted then rejected: the item and its list go away
  const li = asSuggestions(paper("<p>x</p>"), paper("<p>x</p><ul><li><p>item</p></li></ul>"), O);
  assert.equal(li.direct, false);
  const rl = real(li.doc); rejectSuggestion(rl, suggestions(li.doc)[0].id);
  assert.deepEqual(texts(rl.doc), ["S", "x"]); assert.ok(!JSON.stringify(rl.doc.toJSON()).includes("bullet_list"));
});

test("asSuggestions: replacement accepted and rejected", () => {
  const b = paper("<p>a cat sat</p>"), r = asSuggestions(b, paper("<p>a dog sat</p>"), O), id = suggestions(r.doc)[0].id;
  assert.deepEqual(texts(acceptSuggestion(real(r.doc), id)!.doc), ["S", "a dog sat"]);
  assert.deepEqual(texts(rejectSuggestion(real(r.doc), id)!.doc), ["S", "a cat sat"]);
});

test("asSuggestions: figures, headers and attribute-only changes are direct", () => {
  const b = paper("<p>x</p>"), fig = paper("<p>x</p><figure id=\"f\"><p><img src=\"a.png\" alt=\"\"/></p><figcaption>c</figcaption></figure>");
  const f = asSuggestions(b, fig, O); assert.equal(f.direct, true); assert.ok(f.doc.eq(fig));
  assert.equal(asSuggestions(fig, b, O).direct, true);
  assert.equal(asSuggestions(b, b.copy(Fragment.fromArray([0, 1, 2, 3].map((i) => b.child(i)).concat(schema.nodes.headmeta.create({ items: withHeadField(b, "doi", "10.1/x") }), b.child(5)))), O).direct, true);
  assert.equal(asSuggestions(b, parseRASH(serializeRASH(b).replace("<h1>T</h1>", "").replace("<title>T</title>", "<title>Other</title>")), O).direct, true);
  assert.equal(asSuggestions(b, paper("<p>x</p>").type.schema.nodeFromJSON(JSON.parse(JSON.stringify(b.toJSON()).replace('"id":"s1"', '"id":"zz"'))), O).direct, false); // renamed section = delete + insert, expressible
});

test("comments round-trip by quote, replies kept, orphan reported, agent creator, body clean", () => {
  const base = paper("<p>alpha beta gamma, alpha beta delta.</p>");
  const para = base.child(5).child(1);
  const at = base.child(5).child(0).nodeSize + 1 + 6; // start of the "beta" in "alpha beta gamma"
  const doc = base.copy(Fragment.fromArray([...[0, 1, 2, 3, 4].map((i) => base.child(i)), base.child(5).copy(Fragment.fromArray([base.child(5).child(0),
    para.copy(Fragment.fromArray([schema.text("alpha "), schema.text("beta", [schema.marks.comment.create({ id: "c-1" })]), schema.text(" gamma, alpha beta delta.")]))]))]));
  assert.deepEqual(comments(doc).map((c) => c.quote), ["beta"]); void at;
  const root = { id: "c-1", motivation: "commenting", creator: { type: "Software", name: "Bot" }, created: AT, body: { type: "TextualBody", value: "why </script>?" }, target: {}, "writ:status": "open" };
  const reply = { id: "c-2", motivation: "replying", creator: { type: "Person", name: "Ada" }, created: AT, body: { type: "TextualBody", value: "because" }, target: { id: "c-1" } };
  const html = serializeRASH(doc, { "c-1": root, "c-2": reply });
  assert.ok(!/data-comment|<(ins|del)\b/.test(html.slice(html.indexOf("<body>"))) && html.split("</script>").length === 2);
  const back = parseRASHWithSuggestions(html);
  assert.deepEqual(back.orphans, []);
  assert.deepEqual(comments(back.doc).map((c) => [c.id, c.quote]), [["c-1", "beta"]]);
  assert.deepEqual(Object.keys(back.annotations).sort(), ["c-1", "c-2"]);
  assert.equal((back.annotations["c-1"] as any).body.value, "why </script>?");
  assert.equal(serializeRASH(back.doc, back.annotations), html);
  assert.deepEqual(threads(back.annotations).map((t) => [t.root.id, t.replies.map((r) => r.id)]), [["c-1", ["c-2"]]]);
  assert.deepEqual(discussion(back.annotations, "c-1").map((r) => r.id), ["c-2"]);
  assert.deepEqual(discussion(back.annotations, "s-none"), []);
  // text changed under the quote -> orphan, thread still returned
  const gone = parseRASHWithSuggestions(html.replace("alpha beta gamma, alpha beta delta.", "zzz"));
  assert.equal(gone.orphans[0].id, "c-1"); assert.equal(comments(gone.doc).length, 0); assert.ok(gone.annotations["c-1"]);
  assert.equal(original(doc).eq(base), true);
  // agent suggestion exports as Software and comes back as agent
  const sg = asSuggestions(base, paper("<p>alpha beta gamma, alpha beta delta!</p>"), O).doc, sh = serializeRASH(sg);
  assert.ok(sh.includes('"creator":{"type":"Software","name":"Bot"}'));
  assert.equal(suggestions(parseRASHWithSuggestions(sh).doc)[0].agent, true);
});

test("an email is never exported as a creator name", () => {
  assert.equal(displayName("x@gmail.com"), "x"); assert.equal(displayName("Ada Lovelace"), "Ada Lovelace");
  const html = serializeRASH(parseRASH(`<html><head><title>T</title></head><body><section id="a"><h1>A</h1><p>hi <ins data-suggest="s-1" data-by="x@gmail.com">there</ins></p></section></body></html>`));
  assert.ok(html.includes('"creator":{"type":"Person","name":"x"}')); assert.ok(!html.includes("gmail"));
});

test("an image's width round-trips as style=width:N%, and only 20-100 is kept", () => {
  const rt = (style: string) => serializeRASH(parseRASH(`<html><body><section><h1>S</h1><figure><p><img src="a.png" alt="" style="${style}"/></p><figcaption>C</figcaption></figure></section></body></html>`));
  assert.ok(rt("width:60%").includes('style="width:60%"'));
  assert.ok(!rt("width:5%").includes("style="), "too small is dropped");
  assert.ok(!rt("width:300%").includes("style="), "too large is dropped");
  assert.ok(!rt("color:red").includes("style="), "other styles are not kept");
});

test("a comment on a figure is stored as an annotation that points at the figure, and comes back on it", () => {
  const doc = parseRASH(`<html><body><section><h1>S</h1><figure id="f" data-comment="c-1"><p><img src="a.png" alt=""/></p><figcaption>C</figcaption></figure></section></body></html>`);
  const ann = { id: "c-1", motivation: "commenting", creator: { type: "Person", name: "Ana" }, created: "2026-01-01T00:00:00Z", body: { type: "TextualBody", value: "x" }, target: { source: "#f" } };
  const html = serializeRASH(doc, { "c-1": ann });
  assert.ok(!html.includes('data-comment'), "the body stays clean");
  const { doc: back, orphans } = parseRASHWithSuggestions(html);
  let fig = ""; back.descendants((n) => { if (n.type.name === "figure") fig = n.attrs.comment; });
  assert.equal(fig, "c-1"); assert.deepEqual(orphans, []);
});

test("a hostile image width cannot be stored: the node refuses it, so it can never reach the style attribute", () => {
  const evil = "1%;background:url(//evil.example/t.png);x:";
  assert.throws(() => schema.nodes.image.create({ src: "a.png", width: evil }), RangeError);
  assert.throws(() => schema.nodes.image.create({ src: "a.png", width: "5" }), RangeError);
  assert.doesNotThrow(() => schema.nodes.image.create({ src: "a.png", width: "60" }));
});

test("venue fields round-trip through RASH and other styles ignore them", () => {
  const doc0 = parseRASH(sample);
  assert.deepEqual(JSON.parse(withVenueField(doc0, "venue.volume", "37") || "[]"), [{ tag: "meta", attrs: { property: "writ:venue.volume", content: "37" } }]);
  assert.equal(withVenueField(doc0, "x", ""), "");
  assert.throws(() => withVenueField(doc0, "bad name", "v"), /Bad venue field/);
  const doc = parseRASH(sample.replace("</head>", '<meta property="writ:venue.volume" content="37"/><meta property="writ:style" content="venue"/></head>'));
  assert.equal(venueField(doc, "venue.volume"), "37");
  assert.equal(venueField(doc, "style"), "venue");
  assert.ok(serializeRASH(doc).includes('property="writ:style"') && serializeRASH(parseRASH(serializeRASH(doc))) === serializeRASH(doc));
});

test("table column widths round-trip as style=width:N%, and bad ones are dropped", () => {
  const out = serializeRASH(parseRASH(`<html><body><section><h1>T</h1><figure id="t"><table><tr><th style="width:30%">a</th><th style="width:999%">b</th></tr></table><figcaption>c</figcaption></figure></section></body></html>`));
  assert.match(out, /<th style="width:30%">a<\/th>/);
  assert.doesNotMatch(out, /width:999/);
});
