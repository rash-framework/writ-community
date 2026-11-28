import { test } from "node:test";
import assert from "node:assert/strict";
import { parseHTML } from "linkedom";
import { setDOM, parseRASH, parseRASHWithSuggestions, serializeRASH, schema, count, visibleText, wordItems, totalWords, original } from "./index.ts";

setDOM(parseHTML("<!doctype html><html><body></body></html>"));

test("count: words, characters with and without spaces", () => {
  assert.deepEqual(count("Hello, world!"), { words: 2, chars: 13, charsNoSpace: 12 });
  assert.equal(count("state-of-the-art").words, 1); // hyphenated compounds stay one word
  assert.equal(count("e.g. 3.14 and don't").words, 4);
  assert.deepEqual(count(""), { words: 0, chars: 0, charsNoSpace: 0 });
  assert.equal(count("   \n ").words, 0);
  assert.ok(count("我喜欢研究论文").words >= 3, "scripts without spaces are segmented");
  assert.equal(count("🙂 ok").chars, 4); // a code point, not a UTF-16 unit
});

test("visibleText: suggested insertions count, suggested deletions do not", () => {
  const p = parseRASHWithSuggestions(`<html><head><title>T</title><script type="application/ld+json" id="annotations">${JSON.stringify({ "@graph": [{ id: "#sg-s1", type: "Annotation", motivation: "editing", creator: { type: "Person", name: "A" }, body: { type: "TextualBody", value: "big " }, target: { source: "#", selector: { type: "TextQuoteSelector", exact: "old ", prefix: "an ", suffix: "idea" } } }] })}</script></head><body><section><h1>S</h1><p>an old idea</p></section></body></html>`).doc;
  assert.equal(visibleText(p.lastChild!), "S\nan big idea");
});

const PAPER = `<!DOCTYPE html><html><head><title>My title</title><meta property="prism:keyword" content="one"/></head><body>
<section role="doc-abstract"><h1>Abstract</h1><p>one two three</p></section>
<section id="intro"><h1>Intro</h1><p>a b c d</p>
<figure id="f1"><table><tr><th>h1</th><td>c1 c2</td></tr></table><figcaption>cap one two</figcaption></figure><section><h1>Sub</h1><p>x y</p></section></section>
<section role="doc-appendix"><h1>Extra</h1><p>q</p></section>
<section role="doc-bibliography"><h1>References</h1><ul><li id="b1" role="doc-biblioentry"><p>Ref one two</p></li></ul></section></body></html>`;

test("wordItems: title, abstract and references are off by default; every part is a separate item", () => {
  const doc = parseRASH(PAPER), items = wordItems(doc), by = Object.fromEntries(items.map((i) => [i.key, i]));
  assert.equal(by.title.words, 2); assert.equal(by.title.off, true);
  assert.equal(by.abstract.words, 4); assert.equal(by.abstract.off, true); // heading + text
  assert.equal(by.references.off, true);
  assert.equal(by["sec:intro"].words, 5); // heading + paragraph, not the subsection
  assert.equal(by["sec:h:Sub"].words, 3);
  assert.equal(by.captions.words, 3); assert.equal(by.tables.words, 3);
  assert.equal(by.appendices.words, 2);
  assert.equal(totalWords(items), items.filter((i) => !i.off).reduce((t, i) => t + i.words, 0));
  const all = totalWords(wordItems(doc, new Set()));
  assert.equal(all - totalWords(items), by.title.words + by.abstract.words + by.references.words + by.keywords.words * 0);
  assert.equal(totalWords(wordItems(doc, new Set(["sec:intro"]))) < all, true); // a re-included part counts again, an excluded one does not
});

test("strikethrough: <s> round-trips as a plain mark, never as <del>", () => {
  const doc = parseRASH(`<html><head><title>T</title></head><body><section><h1>S</h1><p>keep <s>gone</s> <strike>old</strike></p></section></body></html>`);
  const out = serializeRASH(doc);
  assert.match(out, /<s>gone<\/s>/); assert.match(out, /<s>old<\/s>/); assert.doesNotMatch(out, /<del|<strike/);
  assert.ok(doc.lastChild!.textContent.includes("gone"));
  assert.ok(JSON.stringify(doc.toJSON()).includes('"type":"strike"'));
});

test("strikethrough and a suggestion mark together: the original keeps the strike, the suggestion still resolves", () => {
  const s = schema.marks;
  const text = schema.text("gone", [s.strike.create(), s.suggest_del.create({ id: "s-1", by: "A" })]);
  const doc = schema.nodes.paragraph.create(null, [text]);
  assert.equal(original(doc).firstChild!.marks.map((m) => m.type.name).join(), "strike");
});
