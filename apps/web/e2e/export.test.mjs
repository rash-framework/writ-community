// Export (beta plan 1.8): RASH, LaTeX, the LaTeX zip and the PDF (rocs at ROCS_URL), every style that compiles here, Blind review
// with no trace of the author anywhere, and the Export dialog downloading a file.
import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import { inflateRawSync } from "node:zlib";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { paper, drop, open, api, sample, log, sleep, click, until, run } from "./setup.mjs";

// The sample paper, with an author who has an email, an ORCID and an affiliation, and acknowledgements that name someone.
const AUTHOR = ["Zelda Quixote", "zelda.q@anonville.example", "0000-0002-1825-0097", "University of Anonville", "Ruben Ackers"];
const html = sample().replace('<meta name="dc.creator" content="Jane Doe"/>', `<meta about="#author_1" typeof="schema:Person" property="schema:name" name="dc.creator" content="${AUTHOR[0]}"/>
  <meta about="#author_1" property="schema:email" content="${AUTHOR[1]}"/>
  <link about="#author_1" property="schema:sameAs" href="https://orcid.org/${AUTHOR[2]}"/>
  <link about="#author_1" property="schema:affiliation" href="#affiliation_1"/>
  <meta about="#affiliation_1" typeof="schema:Organization" property="schema:name" content="${AUTHOR[3]}"/>`)
  .replace('<section role="doc-bibliography">', `<section role="doc-acknowledgements"><h1>Acknowledgements</h1><p>We thank ${AUTHOR[4]}.</p></section>\n<section role="doc-bibliography">`);
let id;
before(async () => { id = await paper(html); log(`paper ${id}`); });
after(() => drop(id));
const get = async (q) => { const r = await api(`/api/papers/${id}${q ? "/" + q : ""}`, "Alice"); assert.equal(r.status, 200, `${q}: ${r.status} ${r.ok ? "" : await r.text()}`); return { r, buf: Buffer.from(await r.arrayBuffer()) }; };
const traces = (text) => AUTHOR.filter((s) => text.includes(s));
/** The entries of a zip: name and text. shortcut: stored or deflated entries with sizes in the local header, as Writ and rocs write them. */
function unzip(buf) {
  const out = []; let o = 0;
  while (buf.readUInt32LE(o) === 0x04034b50) {
    const method = buf.readUInt16LE(o + 8), size = buf.readUInt32LE(o + 18), n = buf.readUInt16LE(o + 26), x = buf.readUInt16LE(o + 28);
    const name = buf.subarray(o + 30, o + 30 + n).toString(), data = buf.subarray(o + 30 + n + x, o + 30 + n + x + size);
    out.push({ name, text: (method === 8 ? inflateRawSync(data) : data).toString("latin1") });
    o += 30 + n + x + size;
  }
  assert.ok(out.length, "a zip with entries");
  return out;
}

test("RASH: the stored paper is the RASH HTML, with its author", async () => {
  const { buf } = await get(""); const s = buf.toString();
  assert.match(s, /<section[\s\S]*<h1>Introduction<\/h1>/); assert.ok(s.includes(AUTHOR[0]), "the author is in the RASH");
});

test("LaTeX: a document with the sections, the figure and the references", async () => {
  const s = (await get("latex")).buf.toString();
  for (const re of [/\\documentclass/, /\\section\{Introduction\}/, /\\begin\{figure\}/, /\\cite|\\bibitem|thebibliography/]) assert.match(s, re);
  assert.ok(s.includes(AUTHOR[0]), "the author is in the LaTeX (so the Blind review test below means something)"); log(`  ${s.length} characters of LaTeX`);
});

test("LaTeX zip: main.tex inside, and whether rocs compiled its PDF", async () => {
  const { r, buf } = await get("latex?zip=1");
  const names = unzip(buf).map((e) => e.name);
  assert.ok(names.includes("main.tex"), `entries: ${names}`); assert.match(r.headers.get("x-rocs-pdf") ?? "", /^[01]$/);
  log(`  ${names.join(", ")}; PDF compiled: ${r.headers.get("x-rocs-pdf") === "1" ? "yes" : "no (no TeX Live on this rocs)"}`);
});

test("PDF: the RASH style, and every style rocs says it can compile", async () => {
  const styles = await api("/api/styles", "Alice").then((r) => r.json());
  const ok = ["rash", ...styles.filter((s) => s.pdf && s.id !== "rash").map((s) => s.id)];
  for (const style of ok) {
    const { buf } = await get(`pdf?style=${style}`);
    assert.equal(buf.subarray(0, 5).toString(), "%PDF-", `${style}: a PDF`); log(`  ${style}: PDF, ${(buf.length / 1024).toFixed(0)} KB`);
  }
  const no = styles.filter((s) => !s.pdf && s.id !== "rash").map((s) => `${s.id} (missing ${s.missing?.join(", ")})`);
  if (no.length) log(`  not compiled here: ${no.join("; ")}`);
});

test("Blind review: no author, email, ORCID, affiliation or acknowledged name in the LaTeX, the zip or the PDF", async () => {
  assert.deepEqual(traces((await get("latex?anon=1")).buf.toString()), [], "LaTeX");
  for (const e of unzip((await get("latex?zip=1&anon=1")).buf)) assert.deepEqual(traces(e.name + "\n" + e.text), [], `zip entry ${e.name}`);
  const pdf = (await get("pdf?anon=1")).buf.toString("latin1");
  assert.deepEqual(traces(pdf), [], "PDF metadata and uncompressed text");
  log("  no trace in LaTeX, zip or PDF");
});

run("the Export dialog downloads the PDF", async (t, b) => {
  const a = await open("Alice", id); b.push(a);
  const dir = mkdtempSync(tmpdir() + "/export-");
  await a.send("Page.setDownloadBehavior", { behavior: "allow", downloadPath: dir });
  await click(a, "button", "Export…");
  await until(a, "no Export dialog", `!!document.querySelector('[role=dialog][aria-labelledby=export-title]')`, 5000);
  const pressed = await a.ev(`[...document.querySelectorAll('[aria-label=Formats] button[aria-pressed=true]')].map((x) => x.textContent)`); log(`  formats on: ${pressed.join(", ")}`);
  await click(a, "[role=dialog] footer button", "Export");
  for (let i = 0; i < 120 && !readdirSync(dir).some((f) => !f.endsWith(".crdownload")); i++) await sleep(500);
  const files = readdirSync(dir).filter((f) => !f.endsWith(".crdownload"));
  assert.ok(files.length, "a file was downloaded"); log(`  downloaded ${files.join(", ")}`);
  assert.ok(files.every((f) => f.startsWith("html-is-all-you-need")), `named after the title: ${files}`);
  const pdf = files.find((f) => f.endsWith(".pdf"));
  if (pdf) assert.equal(readFileSync(`${dir}/${pdf}`).subarray(0, 5).toString(), "%PDF-");
});
