import { test } from "node:test";
import assert from "node:assert/strict";
import { parseHTML } from "linkedom";
import { anonymize } from "./index.ts";

test("anonymize drops authors, their details, affiliations and acknowledgements, and keeps the rest", () => {
  const { document } = parseHTML(`<html><head><title>T</title><meta name="dc.creator" content="A"/><meta name="citation_author" content="A"/>
<meta about="#author_1" typeof="schema:Person" property="schema:name" name="dc.creator" content="A"/><meta about="#author_1" property="schema:email" content="a@x.org"/>
<link about="#author_1" property="schema:sameAs" href="https://orcid.org/0"/><meta about="#affiliation_1" typeof="schema:Organization" property="schema:name" content="U"/>
<meta about="#author-2" name="dc.creator" content="B2"/><meta about="#author-2" property="schema:email" content="b@y.org"/><meta about="#organization-1" property="schema:name" content="Org"/>
<meta property="prism:keyword" content="k"/></head><body><section><h1>S</h1><p>p</p></section><section role="doc-acknowledgements"><h1>Ack</h1><p>Thanks B</p></section></body></html>`);
  anonymize(document);
  const out = document.toString();
  assert.doesNotMatch(out, /"A"|a@x\.org|orcid|"U"|Thanks B|B2|b@y\.org|"Org"/);
  assert.match(out, /<title>T<\/title>.*prism:keyword.*<p>p<\/p>/s);
});
