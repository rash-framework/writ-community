import { test } from "node:test";
import assert from "node:assert/strict";
import { parseHTML } from "linkedom";
import { setDOM, parseRASH, byline, paperMeta, rashProblems, serializeRASH } from "@writeditor/rash";
import { flatToRash } from "./docx.ts";

setDOM(parseHTML("<!doctype html><html><body></body></html>"));

test("Word-style flat HTML becomes a RASH paper with byline, abstract, keywords and references", () => {
  const doc = parseRASH(flatToRash(`<h1>T</h1><p><strong>Ann A</strong> ¹ · <strong>Bo B</strong> ²</p><p>¹ Uni One<br />² Uni Two</p>
    <p>ORCID iDs: Ann A 0000-0001-2345-6789<br />Corresponding author: Ann A, <a href="mailto:a@x.org">a@x.org</a></p>
    <h2>Abstract</h2><p>Short.</p><p><strong>Keywords:</strong> one; two</p><h2>1 Intro</h2><p>Hi (Ref, 2020; Doe and Roe, 2021, p. 3; Nobody, 2000) and Doe and Roe (2021).</p><p><strong>Table 1.</strong> The caption.</p><table><thead><tr><th><p>H</p></th></tr><tr><th><p>v</p></th></tr></thead></table><p><img src="x.png"/></p><p>Figure 2: Pic.</p><h2>References</h2><p>Ref, A. (2020). One.</p><p>Doe, J. and Roe, K. (2021). Two.</p>`, "Up"));
  assert.deepEqual(rashProblems(doc), []);
  const { authors, affiliations } = byline(doc);
  assert.deepEqual(authors.map((a) => [a.name, a.orcid, a.email, a.corresponding, a.refs]), [["Ann A", "0000-0001-2345-6789", "a@x.org", true, [1]], ["Bo B", "", "", false, [2]]]);
  assert.deepEqual(affiliations, ["Uni One", "Uni Two"]);
  assert.deepEqual(paperMeta(doc).keywords, ["one", "two"]);
  const html = serializeRASH(doc);
  assert.match(html, /role="doc-abstract"/);
  assert.equal(html.match(/doc-biblioentry/g)?.length, 2);
  assert.equal(html.match(/href="#b1"/g)?.length, 1);
  assert.equal(html.match(/href="#b2"/g)?.length, 2); // parenthetical and narrative
  assert.match(html, /Nobody, 2000/); // unknown reference stays text
  assert.match(html.replace(/\s+/g, ""), /<figure><table><tbody><tr><th>H<\/th><\/tr><tr><td>v<\/td><\/tr>/); // only the first row is a header
  assert.match(html, /<figcaption>The caption\.<\/figcaption>/);
  assert.match(html, /<figcaption>Pic\.<\/figcaption>/);
  assert.doesNotMatch(html, /Front matter/);
});

test("an oversized embedded image is dropped, a small one kept", () => {
  const html = serializeRASH(parseRASH(flatToRash(`<h1>T</h1><h2>A</h2><p><img src="data:image/png;base64,AAAA"/></p><p>Figure 2: Small.</p><p>mid</p><p><img src="data:image/png;base64,${"B".repeat(300_001)}"/></p><p>after</p>`, "Up")));
  assert.doesNotMatch(html, /BBBBBBBB/);
  assert.match(html, /<figcaption>Small\.<\/figcaption>/);
});

test("a tiny zip that unpacks to far more than the cap is refused before mammoth sees it", async () => {
  const { deflateRawSync } = await import("node:zlib");
  const { assertZipBounded } = await import("./docx.ts");
  const zip = (raw: Buffer) => {
    const data = deflateRawSync(raw), name = Buffer.from("a.xml");
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(raw.length, 22); local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46); central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(8, 10); central.writeUInt32LE(data.length, 20); central.writeUInt32LE(raw.length, 24); central.writeUInt16LE(name.length, 28);
    const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10); end.writeUInt32LE(46 + name.length, 12); end.writeUInt32LE(30 + name.length + data.length, 16);
    return Buffer.concat([local, name, data, central, name, end]);
  };
  assert.doesNotThrow(() => assertZipBounded(zip(Buffer.alloc(1024))));
  const bomb = zip(Buffer.alloc(150 * 1024 * 1024));
  assert.ok(bomb.length < 1024 * 1024);
  assert.throws(() => assertZipBounded(bomb), /too large/);
  assert.throws(() => assertZipBounded(Buffer.from("not a zip")), /invalid/);
});

test("Word export quirks: bookmarks, empty headings, br in headings, loose References heading, reference lines styled as headings", () => {
  const html = serializeRASH(parseRASH(flatToRash(`<h1><a id="_a"></a><strong>Title</strong></h1><h1><a id="_a"></a></h1><h1><a id="_a"></a></h1><h2><a id="_b"></a>Abstract</h2><p>Short.</p><p>&nbsp;</p>
    <h2><a id="_c"></a>Intro</h2><p>See (Ref, 2020).</p><h3>Sub</h3><p>l1<br>l2</p><h3>Plan<br><br>placeholder text</h3>
    <h2><a id="_d"></a><strong>References TODO refresh</strong></h2><h2>Ref, A. (2020). One.</h2><p>Doe, J. (2021). Two.</p>`, "Up")));
  assert.doesNotMatch(html, /<a id=/);
  assert.match(html, /<title>Title<\/title>/);
  assert.equal(html.match(/<section/g)?.length, 5); // Abstract, Intro (+Sub, Plan), References
  assert.match(html.replace(/>\s+</g, "><"), /<h1>Plan<\/h1><p>placeholder text<\/p>/);
  assert.match(html, /l1<br\/?>l2/); // body line breaks stay
  assert.equal(html.match(/doc-biblioentry/g)?.length, 2);
  assert.equal(html.match(/href="#b1"/g)?.length, 1);
  assert.match(html.replace(/>\s+</g, "><"), /role="doc-bibliography"[^>]*><h1>References<\/h1>/); // the Word heading's note is dropped
  assert.doesNotMatch(html, /TODO refresh/);
  assert.equal(new Set(html.match(/id="b\d+"/g)).size, 2); // one id per entry, even across the two lists
});

test("citations link across '&', accents and organisation authors, and never when ambiguous", () => {
  const html = flatToRash(`<h1>T</h1><h2>Intro</h2><p>A (Maron &amp; Pickle, 2015; Muñoz et al., 2020) B (International Organization for Standardization, 2012) C (Twin, 2019) and Edmond &amp; Morselli (2021).</p><h2>References</h2><p>Maron, N. L., &amp; Pickle, S. (2015). One.</p><p>Munoz, A. (2020). Two.</p><p>International Organization for Standardization. (2012). Three.</p><p>Twin, A. (2019). Four.</p><p>Twin, B. (2019). Five.</p><p>Edmond, J., &amp; Morselli, F. (2021). Six.</p>`, "U");
  for (const id of ["b1", "b2", "b3", "b6"]) assert.match(html, new RegExp(`href="#${id}"`));
  assert.doesNotMatch(html, /href="#b[45]"/); // two "Twin, 2019" entries: leave text
});

test("assertZipBounded does not trust the end-of-central-directory entry count", async () => {
  const { deflateRawSync } = await import("node:zlib");
  const { assertZipBounded } = await import("./docx.ts");
  const zip = (raws: Buffer[], declared = raws.length) => {
    const parts: Buffer[] = [], cds: Buffer[] = [], name = Buffer.from("a.xml");
    let off = 0;
    for (const raw of raws) {
      const data = deflateRawSync(raw);
      const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(raw.length, 22); local.writeUInt16LE(name.length, 26);
      const cd = Buffer.alloc(46); cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(8, 10); cd.writeUInt32LE(data.length, 20); cd.writeUInt32LE(raw.length, 24); cd.writeUInt16LE(name.length, 28); cd.writeUInt32LE(off, 42);
      parts.push(local, name, data); cds.push(cd, name); off += 30 + name.length + data.length;
    }
    const cdir = Buffer.concat(cds);
    const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(declared, 8); end.writeUInt16LE(declared, 10); end.writeUInt32LE(cdir.length, 12); end.writeUInt32LE(off, 16);
    return Buffer.concat([...parts, cdir, end]);
  };
  const small = Buffer.alloc(1024), big = Buffer.alloc(200 * 1024 * 1024);
  assert.doesNotThrow(() => assertZipBounded(zip([small, small])));
  assert.throws(() => assertZipBounded(zip([small, big])), /too large/); // honest count
  assert.throws(() => assertZipBounded(zip([small, big], 1)), /too large/); // EOCD says 1, jszip would still read the second
  assert.throws(() => assertZipBounded(zip([small, small], 1)), /invalid/); // count mismatch
});

test("a heading followed by thousands of <br /> converts in linear time", () => {
  const out = (n: number) => flatToRash(`<h2>A<br />first${"<br />".repeat(n)}</h2>`, "U");
  const t = Date.now(), many = out(20_000);
  assert.ok(Date.now() - t < 500);
  assert.equal(many, out(2));
});
