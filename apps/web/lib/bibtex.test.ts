import test from "node:test";
import assert from "node:assert/strict";
import { parseBibtex, parseCitation, doiLookup, doiSourceNames, normalizeDoi, cslText } from "./bibtex.ts";
import { doiSourceOrder } from "./doi-sources.ts";

// DOI lookup asks three services over fetch; this fake answers by URL prefix (anything else: 404) and records what was asked.
const OC = "https://api.opencitations.net/", OA = "https://api.openalex.org/", DO = "https://doi.org/";
const json = (o: unknown, status = 200) => () => new Response(JSON.stringify(o), { status });
const fake = (answers: Record<string, () => Response>, seen: { url: string; accept: string }[] = []) => (async (url: string, init: RequestInit) => {
  seen.push({ url, accept: (init.headers as Record<string, string>).Accept });
  const k = Object.keys(answers).find((p) => url.startsWith(p));
  return k ? answers[k]() : new Response("", { status: 404 });
}) as unknown as typeof fetch;
// What OpenCitations Meta answered for the four DOIs of the bug report (trimmed to the fields Writ reads).
const MCS = "Springer Science And Business Media Llc [crossref:297 omid:ra/0610116006]", NATURE = "Nature [issn:0028-0836 issn:1476-4687 omid:br/0626016512]", SHOTTON = "Shotton, D M [orcid:0000-0001-5506-523X omid:ra/0621010775619]";
const OC_RECORDS: [string, Record<string, string>, string][] = [
  ["10.1162/qss_a_00023", { title: "OpenCitations, An Infrastructure Organization For Open Scholarship", author: `Peroni, Silvio [orcid:0000-0003-0530-4305 omid:ra/0614010840729]; ${SHOTTON}`, pub_date: "2020-02", issue: "1", volume: "1", venue: "Quantitative Science Studies [issn:2641-3337 openalex:S4210195326 omid:br/062501778099]", page: "428-444", type: "journal article", publisher: "Mit Press [crossref:281 omid:ra/0610116105]", editor: "" },
    "Peroni, Silvio; Shotton, D M (2020). OpenCitations, An Infrastructure Organization For Open Scholarship. Quantitative Science Studies, 1(1), 428-444. https://doi.org/10.1162/qss_a_00023"],
  ["10.1038/502295a", { title: "Publishing: Open Citations", author: SHOTTON, pub_date: "2013-10", issue: "7471", volume: "502", venue: NATURE, page: "295-297", type: "journal article", publisher: MCS, editor: "" },
    "Shotton, D M (2013). Publishing: Open Citations. Nature, 502(7471), 295-297. https://doi.org/10.1038/502295a"],
  ["10.1038/d41586-018-00104-7", { title: "Funders Should Mandate Open Citations", author: SHOTTON, pub_date: "2018-01", issue: "7687", volume: "553", venue: NATURE, page: "129", type: "journal article", publisher: MCS, editor: "" },
    "Shotton, D M (2018). Funders Should Mandate Open Citations. Nature, 553(7687), 129. https://doi.org/10.1038/d41586-018-00104-7"],
  ["10.1007/s11192-019-03217-6", { title: "Software Review: COCI, The OpenCitations Index Of Crossref Open DOI-to-DOI Citations", author: `Heibi, Ivan [orcid:0000-0001-5366-5194 omid:ra/063011864088]; Peroni, Silvio [orcid:0000-0003-0530-4305 omid:ra/0614010840729]; ${SHOTTON}`, pub_date: "2019-09-14", issue: "2", volume: "121", venue: "Scientometrics [issn:0138-9130 issn:1588-2861 openalex:S148561398 omid:br/0626055628]", page: "1213-1228", type: "journal article", publisher: MCS, editor: "" },
    "Heibi, Ivan; Peroni, Silvio; Shotton, D M (2019). Software Review: COCI, The OpenCitations Index Of Crossref Open DOI-to-DOI Citations. Scientometrics, 121(2), 1213-1228. https://doi.org/10.1007/s11192-019-03217-6"],
];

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

test("doiLookup asks OpenCitations, then OpenAlex, then doi.org, and the first that knows the DOI wins", async () => {
  const seen: { url: string; accept: string }[] = [];
  const csl = { id: "x", type: "article-journal", title: "T <i>x</i>", author: [{ family: "Orr", given: "A" }], issued: { "date-parts": [[2024]] }, "container-title": "J", DOI: "10.1234/abc" };
  const r = await doiLookup("https://doi.org/10.1234/abc", fake({ [OC]: json([]), [OA]: json({ error: "Not Found" }, 404), [DO]: json(csl) }, seen));
  assert.deepEqual(seen.map((s) => s.url.split("?")[0]), ["https://api.opencitations.net/meta/v1/metadata/doi:10.1234/abc", "https://api.openalex.org/works/doi:10.1234/abc", "https://doi.org/10.1234/abc"]);
  assert.equal(seen[2].accept, "application/vnd.citationstyles.csl+json");
  assert.equal(r.source, "doi.org");
  assert.equal(r.text, "Orr, A (2024). T x. J. https://doi.org/10.1234/abc");
  assert.equal(r.csl.id, undefined);
  await assert.rejects(doiLookup("not a doi", fake({}, seen)), /Not a DOI/);
  assert.equal(seen.length, 3); // nothing is asked about something that is not a DOI
  assert.equal(cslText({ title: "T" }), "T.");
});

test("doiLookup: OpenCitations records become references (the four DOIs of the bug report), with one request each", async () => {
  for (const [doi, record, text] of OC_RECORDS) {
    const seen: { url: string; accept: string }[] = [];
    const r = await doiLookup(doi, fake({ [OC]: json([record]) }, seen));
    assert.equal(r.source, "OpenCitations");
    assert.equal(seen.length, 1);
    assert.equal(r.text, text);
  }
  const r = await doiLookup("10.1007/s11192-019-03217-6", fake({ [OC]: json([OC_RECORDS[3][1]]) }));
  assert.deepEqual(r.csl.author, [{ family: "Heibi", given: "Ivan" }, { family: "Peroni", given: "Silvio" }, { family: "Shotton", given: "D M" }]);
  assert.deepEqual([r.csl.type, r.csl.publisher, r.csl.issued], ["article-journal", "Springer Science And Business Media Llc", { "date-parts": [[2019, 9, 14]] }]);
});

test("doiLookup: an OpenAlex work becomes a reference when OpenCitations does not know the DOI", async () => {
  const work = { title: "OpenCitations, an infrastructure organization for open scholarship", type: "article", publication_date: "2020-01-23", authorships: [{ author: { display_name: "Silvio Peroni" } }, { author: { display_name: "David M. Shotton" } }], primary_location: { source: { display_name: "Quantitative Science Studies" } }, biblio: { volume: "1", issue: "1", first_page: "428", last_page: "444" } };
  const r = await doiLookup("10.1162/qss_a_00023", fake({ [OC]: json([]), [OA]: json(work) }));
  assert.equal(r.source, "OpenAlex");
  assert.equal(r.text, "Peroni, Silvio; Shotton, David M. (2020). OpenCitations, an infrastructure organization for open scholarship. Quantitative Science Studies, 1(1), 428-444. https://doi.org/10.1162/qss_a_00023");
  assert.deepEqual(r.csl.issued, { "date-parts": [[2020, 1, 23]] });
});

test("doiLookup: when no service knows the DOI, the error says what each one answered", async () => {
  const offline = () => { throw new TypeError("Failed to fetch"); }, slow = () => { throw Object.assign(new Error("timed out"), { name: "TimeoutError" }); };
  await assert.rejects(doiLookup("10.9999/nope", fake({ [OC]: json([]), [OA]: json({}, 404), [DO]: json({}, 404) })), { message: "DOI not found (OpenCitations: not found · OpenAlex: 404 · doi.org: 404)" });
  await assert.rejects(doiLookup("10.9999/nope", fake({ [OC]: offline, [OA]: slow, [DO]: json({}, 503) })), { message: "DOI not found (OpenCitations: unreachable · OpenAlex: no answer · doi.org: 503)" });
});

test("DOI_SOURCES picks the services and their order; unknown names are skipped, nothing known means all three", () => {
  assert.deepEqual(doiSourceOrder("openalex, doi.org"), ["openalex", "doi.org"]);
  assert.deepEqual(doiSourceOrder(" DOI.ORG,openalex,openalex "), ["doi.org", "openalex"]);
  assert.deepEqual(doiSourceOrder("doi.org,crossref"), ["doi.org"]);
  for (const s of ["", "crossref, scopus", undefined]) assert.deepEqual(doiSourceOrder(s), ["opencitations", "openalex", "doi.org"], String(s));
  assert.deepEqual(doiSourceNames(["openalex", "doi.org"]), ["OpenAlex", "doi.org"]);
});

test("doiLookup asks only the configured services, in the configured order", async () => {
  const csl = { type: "article-journal", title: "T", DOI: "10.1234/abc" }, seen: { url: string; accept: string }[] = [];
  await assert.rejects(doiLookup("10.1234/abc", fake({ [OA]: json({}, 404), [DO]: json({}, 404) }, seen), ["openalex", "doi.org"]), { message: "DOI not found (OpenAlex: 404 · doi.org: 404)" });
  assert.deepEqual(seen.map((s) => new URL(s.url).host), ["api.openalex.org", "doi.org"]); // OpenCitations not asked
  seen.length = 0;
  assert.equal((await doiLookup("10.1234/abc", fake({ [OC]: json([{ title: "From OC" }]), [DO]: json(csl) }, seen), ["doi.org", "opencitations"])).source, "doi.org");
  assert.deepEqual(seen.map((s) => new URL(s.url).host), ["doi.org"]); // the first in the order answered
  const was = process.env.DOI_SOURCES;
  try { // without an explicit order, the server's DOI_SOURCES
    process.env.DOI_SOURCES = "doi.org";
    seen.length = 0;
    assert.equal((await doiLookup("10.1234/abc", fake({ [OC]: json([{ title: "From OC" }]), [DO]: json(csl) }, seen))).source, "doi.org");
    assert.equal(seen.length, 1);
  } finally { if (was === undefined) delete process.env.DOI_SOURCES; else process.env.DOI_SOURCES = was; }
});

test("normalizeDoi takes a DOI the way people paste it; the request escapes what would break the URL", async () => {
  for (const s of ["10.1038/502295a", " https://doi.org/10.1038/502295a ", "http://dx.doi.org/10.1038/502295a", "doi.org/10.1038/502295a", "doi:10.1038/502295a", "DOI: 10.1038/502295a", "10.1038%2F502295a", "10.1038/502295a."]) assert.equal(normalizeDoi(s), "10.1038/502295a", s);
  assert.throws(() => normalizeDoi("502295a"), /Not a DOI/);
  const seen: { url: string; accept: string }[] = [];
  await doiLookup("10.1002/(SICI)1097-4571(199806)49:8<693::AID-ASI4>3.0.CO;2-0", fake({ [DO]: json({ title: "Old" }) }, seen));
  assert.equal(seen[2].url, "https://doi.org/10.1002/(SICI)1097-4571(199806)49%3A8%3C693%3A%3AAID-ASI4%3E3.0.CO%3B2-0");
});

test("parseCitation reads an APA-like line into fields", () => {
  const c = parseCitation("Rivera, A., & Chen, W. (2024). A study of things. Journal of Stuff, 12(3), 45-67. https://doi.org/10.1234/abc.");
  assert.deepEqual(c.author, [{ family: "Rivera", given: "A." }, { family: "Chen", given: "W." }]);
  assert.deepEqual(c.issued, { "date-parts": [[2024]] });
  assert.equal(c.title, "A study of things");
  assert.equal(c["container-title"], "Journal of Stuff");
  assert.deepEqual([c.volume, c.issue, c.page, c.DOI], ["12", "3", "45–67", "10.1234/abc"]);
});
