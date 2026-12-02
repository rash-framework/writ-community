import { test } from "node:test";
import assert from "node:assert/strict";
import { parseHTML } from "linkedom";
import { packageFiles, blind } from "./package.ts";

globalThis.DOMParser = parseHTML("").DOMParser as any; // the browser's, in the editor

test("a package moves inline figures to img/ and loads RASH's viewer from beside the page", () => {
  const rash = '<!DOCTYPE html><html><head><title>T</title></head><body><img src="data:image/png;base64,iVBORw=="/><img src="data:image/svg+xml;charset=utf-8,%3Csvg%2F%3E"/><img src="https://x.org/a.png"/></body></html>';
  const files = packageFiles(rash, [{ name: "js/rash.js", data: new Uint8Array([1]) }]);
  const html = new TextDecoder().decode(files[0].data);
  assert.deepEqual(files.map((f) => f.name), ["index.html", "js/rash.js", "img/figure-1.png", "img/figure-2.svg"]);
  assert.match(html, /src="img\/figure-1.png".*src="img\/figure-2.svg".*src="https:\/\/x.org\/a.png"/);
  assert.match(html, /^<!DOCTYPE html><html><head><meta charset="utf-8"\/>.*href="css\/rash.css"\/><style>footer.footer .btn-group,aside#annotations\{display:none\}<\/style>.*<script src="js\/rash.js"><\/script>.*<title>T<\/title>/);
  assert.deepEqual([...files[2].data.slice(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
  assert.equal(new TextDecoder().decode(files[3].data), "<svg/>");
});

test("a blind package keeps the paper and drops its authors", () => {
  const out = blind('<!DOCTYPE html><html><head><title>T</title><meta name="dc.creator" content="Ann"/></head><body><p>text</p></body></html>');
  assert.match(out, /^<!DOCTYPE html><html><head><title>T<\/title><\/head><body><p>text<\/p>/);
  assert.doesNotMatch(out, /Ann/);
});
