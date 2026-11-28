// Malicious payloads through every way HTML enters a paper: the result must carry nothing that runs or calls out.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseHTML } from "linkedom";
import { setDOM, parseRASH, parseFragment, toHTML, serializeRASH, sanitizeDoc, schema, ops, headExtras } from "./index.ts";

setDOM(parseHTML("<!doctype html><html><body></body></html>"));
const BAD = /<script|<iframe|<object|<embed|<style|\son\w+\s*=|javascript:|vbscript:|srcdoc|data:text|data:image\/svg|<svg/i;
const EVIL = `<script>alert(1)</script><p onclick="x()">hi <a href="javascript:alert(1)">l1</a> <a href=" JaVaScRiPt:alert(1)">l2</a> <a href="data:text/html,<script>1</script>">l3</a>
<img src=x onerror=alert(1)><iframe srcdoc="<script>1</script>"></iframe><object data="x"></object><svg onload=alert(1)><script>1</script></svg><style>*{}</style></p>
<figure><p><img src="javascript:alert(1)" alt="a"/></p><figcaption>c</figcaption></figure>
<figure><p><img src="data:image/svg+xml;base64,PHN2Zz4=" alt="a"/></p><figcaption>c</figcaption></figure>
<figure><p><img src="https://tracker.example/x.png" alt="a"/></p><figcaption>c</figcaption></figure>`;
const paper = (body: string, head = "") => `<!DOCTYPE html><html><head><title>T</title>${head}</head><body><section><h1>S</h1>${body}</section></body></html>`;

test("setPaper / HTML pane / import: parseRASH keeps no script, handler or unsafe URL", () => {
  const out = serializeRASH(parseRASH(paper(EVIL)));
  assert.doesNotMatch(out, BAD);
  assert.doesNotMatch(out, /tracker\.example/); // an http image would make every reader call out
  assert.match(out, /hi/);
});

test("fragments (paste, and the HTML a person sets) are parsed inertly and cleaned", () => {
  const html = toHTML(schema.nodes.section.create(null, [schema.nodes.heading.create(null, schema.text("x")), ...parseFragment(EVIL).content as any]));
  assert.doesNotMatch(html, BAD);
});

test("parseFragment never touches the live document (no innerHTML on it)", () => {
  const w = parseHTML("<!doctype html><html><body></body></html>");
  let touched = false;
  const orig = w.document.createElement.bind(w.document);
  (w.document as any).createElement = (t: string) => { touched = true; return orig(t); };
  setDOM(w);
  parseFragment('<img src=x onerror=alert(1)><p>a</p>');
  setDOM(parseHTML("<!doctype html><html><body></body></html>"));
  assert.equal(touched, false);
});

test("a stored or Yjs-delivered doc with unsafe marks, images and head items is cleaned (sanitizeDoc); a clean doc is returned as is", () => {
  const clean = parseRASH(paper("<p>ok <a href='https://a.b'>l</a></p>"));
  assert.equal(sanitizeDoc(clean), clean);
  const bad = schema.nodeFromJSON(JSON.parse(JSON.stringify(clean.toJSON()).replace("https://a.b", "javascript:alert(1)").replace(/("type":"headmeta","attrs":\{"items":)""/, `$1${JSON.stringify(JSON.stringify([{ tag: "meta", attrs: { "http-equiv": "refresh", content: "0;url=//evil" } }, { tag: "meta", attrs: { onload: "x()", name: "ok", content: "javascript:1" } }]))}`)));
  const out = sanitizeDoc(bad);
  assert.doesNotMatch(JSON.stringify(out.toJSON()), /javascript:|http-equiv|onload/);
  assert.deepEqual(headExtras(out), [{ tag: "meta", attrs: { name: "ok" } }]); // handler and script-like URL removed, the harmless attribute kept
  const img = schema.nodes.image.create({ src: "javascript:alert(1)", alt: "x" });
  assert.equal(sanitizeDoc(schema.nodes.figure.create(null, [img, schema.nodes.figcaption.create()])).firstChild!.attrs.src, "");
});

test("head <meta>/<link> from a file: no refresh redirect, no handler, no remote stylesheet", () => {
  const out = serializeRASH(parseRASH(paper("<p>a</p>", `<meta http-equiv="refresh" content="0;url=https://evil"/><meta name="x" onload="y()" content="ok"/><link rel="stylesheet" href="https://evil/x.css"/><link rel="preconnect" href="https://evil2"/><link rel="dns-prefetch" href="//evil3"/><meta name="d" content="javascript:alert(1)"/>`)));
  assert.doesNotMatch(out, /http-equiv|onload|evil|javascript:/);
});

test("ops used by REST, MCP and the in-app agent go through the same cleaning", () => {
  const doc = parseRASH(paper("<p>a</p>"));
  const body = `<p onclick="x()">a <a href="javascript:1">l</a><img src=x onerror=1></p><script>1</script><iframe srcdoc="x"></iframe>`;
  for (const next of [ops.replaceSection("S", `<section><h1>S</h1>${body}</section>`)(doc), ops.insertSection(`<section><h1>N</h1>${body}</section>`)(doc), ops.setPaper(paper(EVIL))()])
    assert.doesNotMatch(serializeRASH(next), BAD);
});
