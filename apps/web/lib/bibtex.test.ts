import test from "node:test";
import assert from "node:assert/strict";
import { parseBibtex, parseCitation, doiLookup, cslText } from "./bibtex.ts";

test("BibTeX to CSL: accents, @string, corporate names, editors, type, pages, untitled misc", () => {
  const out = parseBibtex(`@comment{x}
@string{jdh = "J. Digital Hist."}
@article{pel20, author = {Pel{\\'a}ez, Jos{\\'e} and {Open Data Institute}}, title = {A {Nested} title}, journal = jdh, year = 2020, volume = 3, number = {2}, pages = {1--10}, doi = {10.1/x} }
@book(b2, editor={Doe, J.}, title={Only title}, publisher={Press}, year={1999})
@misc{m, howpublished={\\url{http://x.org}}, note={A note}}
@misc{none, year=2000}`);
  assert.deepEqual(out.map((o) => o.key), ["pel20", "b2", "m"]);
  assert.equal(out[0].text, "Peláez, José; Open Data Institute (2020). A Nested title. J. Digital Hist., 3(2), 1–10. https://doi.org/10.1/x");
  assert.deepEqual(out[0].csl.author, [{ family: "Peláez", given: "José" }, { literal: "Open Data Institute" }]);
  assert.equal(out[0].csl.type, "article-journal");
  assert.equal(out[1].text, "(1999). Only title. Press."); // editors are not authors
  assert.deepEqual(out[1].csl.editor, [{ family: "Doe", given: "J." }]);
  assert.equal(out[2].csl.title, "http://x.org");
});

test("doiLookup validates the DOI and reads CSL-JSON through an injected fetch", async () => {
  let seen: { url: string; accept: string } | undefined;
  const f = (async (url: string, init: RequestInit) => { seen = { url, accept: (init.headers as Record<string, string>).Accept }; return new Response(JSON.stringify({ id: "x", type: "article-journal", title: "T <i>x</i>", author: [{ family: "Orr", given: "A" }], issued: { "date-parts": [[2024]] }, "container-title": "J", DOI: "10.1234/abc" })); }) as unknown as typeof fetch;
  const r = await doiLookup("https://doi.org/10.1234/abc", f);
  assert.equal(seen!.url, "https://doi.org/10.1234/abc");
  assert.equal(seen!.accept, "application/vnd.citationstyles.csl+json");
  assert.equal(r.text, "Orr, A (2024). T x. J. https://doi.org/10.1234/abc");
  assert.equal(r.csl.id, undefined);
  await assert.rejects(doiLookup("not a doi", f), /Not a DOI/);
  assert.equal(seen!.url, "https://doi.org/10.1234/abc"); // no second fetch
  assert.equal(cslText({ title: "T" }), "T.");
});

test("parseCitation reads an APA-like line into fields", () => {
  const c = parseCitation("Rivera, A., & Chen, W. (2024). A study of things. Journal of Stuff, 12(3), 45-67. https://doi.org/10.1234/abc.");
  assert.deepEqual(c.author, [{ family: "Rivera", given: "A." }, { family: "Chen", given: "W." }]);
  assert.deepEqual(c.issued, { "date-parts": [[2024]] });
  assert.equal(c.title, "A study of things");
  assert.equal(c["container-title"], "Journal of Stuff");
  assert.deepEqual([c.volume, c.issue, c.page, c.DOI], ["12", "3", "45–67", "10.1234/abc"]);
});
