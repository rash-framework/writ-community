// A1: every way HTML reaches a stored paper is cleaned, one malicious payload each: HTML import, DOCX, LaTeX, BibTeX fields, a hostile Yjs write, an old stored paper.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import * as Y from "yjs";
import { prosemirrorToYXmlFragment } from "y-prosemirror";
import { parseHTML } from "linkedom";
import { setDOM, parseRASH, serializeRASH, schema, FIELD } from "@writeditor/rash";

process.env.DB_PATH = join(mkdtempSync(join(tmpdir(), "writ-sec-")), "t.sqlite");
setDOM(parseHTML("<!doctype html><html><body></body></html>"));
const P = await import("./papers.ts");
const { flatToRash } = await import("./import/docx.ts");
const { latexToRash } = await import("./import/tex.ts");
const BAD = /<script|<iframe|<object|\son\w+\s*=|javascript:|srcdoc|data:text|<svg/i;
const stored = (id: string) => { const d = new Y.Doc(); Y.applyUpdate(d, P.loadState(id)!); return serializeRASH(P.read(d)); };

test("import of a RASH file: createPaper stores no script, handler or unsafe URL", () => {
  const id = P.createPaper("owner-1", { actor: "x", kind: "human" }, `<!DOCTYPE html><html><head><title>T</title><meta http-equiv="refresh" content="0;url=//evil"/></head><body><section><h1>S</h1><script>alert(1)</script><p onmouseover="x()">a <a href="javascript:alert(1)">b</a><img src="javascript:1"/></p></section></body></html>`);
  const out = stored(id);
  assert.doesNotMatch(out, BAD); assert.doesNotMatch(out, /http-equiv/);
});

test("DOCX: hostile flat HTML from Word becomes clean RASH", () => {
  const out = serializeRASH(parseRASH(flatToRash(`<h1>T</h1><p>Hi <a href="javascript:alert(1)">x</a><img src="javascript:alert(1)" /> <script>alert(1)</script></p><h2>Intro</h2><p onclick="x()">Body</p>`, "x")));
  assert.doesNotMatch(out, BAD);
});

test("LaTeX: \\href with a script URL and hostile text become clean RASH", () => {
  const files = new Map([["m.tex", Buffer.from(String.raw`\documentclass{article}\title{<script>alert(1)</script>}\begin{document}\section{<img src=x onerror=alert(1)>}\href{javascript:alert(1)}{click} \url{javascript:alert(2)} <iframe srcdoc="x"> \end{document}`)]]);
  const { document } = parseHTML(serializeRASH(parseRASH(latexToRash(files, "x")))); // text that merely mentions a script is fine, an element or attribute is not
  assert.equal(document.querySelectorAll("script,iframe,object,svg,img[onerror],[onerror],[onclick]").length, 0);
  assert.equal([...document.querySelectorAll("a[href]")].filter((a) => /^\s*javascript:/i.test(a.getAttribute("href")!)).length, 0);
});

test("a client writing the Y.Doc directly (websocket): scrub removes unsafe links, images and head items", () => {
  const d = new Y.Doc();
  const doc = parseRASH(`<html><head><title>T</title></head><body><section><h1>S</h1><p>a <a href="https://ok.example">ok</a></p><figure><p><img src="data:image/png;base64,AAAA" alt="x"/></p><figcaption>c</figcaption></figure></section></body></html>`);
  const hostile = schema.nodeFromJSON(JSON.parse(JSON.stringify(doc.toJSON()).replace("https://ok.example", "javascript:alert(1)").replace("data:image/png;base64,AAAA", "javascript:alert(2)").replace(/("type":"headmeta","attrs":\{"items":)""/, `$1${JSON.stringify(JSON.stringify([{ tag: "meta", attrs: { "http-equiv": "refresh", content: "0;url=//evil" } }]))}`)));
  prosemirrorToYXmlFragment(hostile, d.getXmlFragment(FIELD));
  assert.match(JSON.stringify(P.read(d).toJSON()), /javascript:/); // what the hostile client wrote
  assert.equal(P.scrub(d), true);
  assert.doesNotMatch(JSON.stringify(P.read(d).toJSON()), /javascript:|http-equiv/);
  assert.equal(P.scrub(d), false); // nothing left to do
});

test("opening a paper stored before 0.3 cleans it (scrub on load)", () => {
  const d = new Y.Doc();
  prosemirrorToYXmlFragment(schema.nodeFromJSON(JSON.parse(JSON.stringify(parseRASH(`<html><head><title>T</title></head><body><section><h1>S</h1><p><a href="https://a.b">x</a></p></section></body></html>`).toJSON()).replace("https://a.b", "javascript:alert(1)"))), d.getXmlFragment(FIELD));
  const id = "old-paper";
  P.storeState(id, Y.encodeStateAsUpdate(d));
  const loaded = new Y.Doc(); Y.applyUpdate(loaded, P.loadState(id)!);
  P.scrub(loaded);
  assert.doesNotMatch(serializeRASH(P.read(loaded)), /javascript:/);
});

test("untrusted bibliographic text (a DOI or Zotero title) stays text on export", () => {
  const out = serializeRASH(parseRASH(`<html><head><title>T</title></head><body><section><h1>S</h1><p>See</p></section><section role="doc-bibliography"><h1>References</h1><ul><li id="b1" role="doc-biblioentry"><p>&lt;img src=x onerror=alert(1)&gt; <a href="javascript:alert(1)">doi</a></p></li></ul></section></body></html>`));
  assert.doesNotMatch(out, /<img src="x"|javascript:/);
});
