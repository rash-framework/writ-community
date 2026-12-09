// Two real editors on one paper in headless Chromium: concurrent edits must only mark what the other person typed.
import assert from "node:assert/strict";
import { paper, drop, open, share, CODES } from "./setup.mjs";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const type = async (b, nth, text) => { // caret at the end of the nth body paragraph, then type
  await b.ev(`(() => { const p = document.querySelectorAll('.ProseMirror section p')[${nth}]; const r = document.createRange(); r.selectNodeContents(p); r.collapse(false); const s = getSelection(); s.removeAllRanges(); s.addRange(r); p.closest('.ProseMirror').focus(); })()`);
  await b.send("Input.insertText", { text });
};
const marked = (b) => b.ev(`[...document.querySelectorAll('.rv-ins')].map(e => e.textContent)`);
const id = await paper(); let a, b;
try {
  (await open("Bob", "none").catch(() => null))?.close(); await share(id);
  a = await open("Alice", id); b = await open("Bob", id);

  // 1. both type at the same moment, in different paragraphs
  await Promise.all([type(a, 0, " ALICEWORD"), type(b, 1, " BOBWORD")]); await sleep(3000);
  assert.deepEqual(await marked(a), [], "Alice sees nothing of Bob's marked");
  assert.ok(!(await a.ev(`document.body.innerText`)).includes("edited 1 change"), "no review toast for a human co-author");
  assert.deepEqual(await marked(b), [], "Bob sees nothing of Alice's marked");
  assert.ok((await a.ev(`document.querySelectorAll('.ProseMirror section p')[0].textContent`)).includes("ALICEWORD") && (await a.ev(`document.querySelectorAll('.ProseMirror section p')[1].textContent`)).includes("BOBWORD"), "both edits are in the text");

  // 2. both type in the SAME paragraph
  await Promise.all([type(a, 2, " AAA"), type(b, 2, " BBB")]); await sleep(3000);
  for (const x of [a, b]) { const m = (await marked(x)).join(""); assert.equal(m, "", "nothing marked, got: " + m.slice(0, 80)); }
  const text = (x) => x.ev(`(() => { const c = document.querySelectorAll('.ProseMirror section p')[2].cloneNode(true); c.querySelectorAll('.rv-del, .ProseMirror-yjs-cursor, .ProseMirror-widget').forEach((e) => e.remove()); return c.textContent.replace(/\\u2060/g, ''); })()`);
  assert.equal(await text(a), await text(b), "same text on both sides");

  // 3. Bob reloads while Alice types: nothing but Alice's words may be marked after the reload
  b.close(); await Promise.all([type(a, 3, " WHILEAWAY"), sleep(500)]); b = await open("Bob", id); await sleep(2000);
  const mb = await marked(b); assert.deepEqual(mb, [], "a reload marks nothing");

  // 4. both add an author at the same time and type a name: both authors exist, on both sides, with their own names
  const names = (x) => x.ev(`[...document.querySelectorAll('[data-rash-author]')].map((e) => e.textContent.trim())`);
  const addAuthor = (x, name) => x.ev(`[...document.querySelectorAll('.add-btn')].find((b) => b.textContent.includes('author')).click()`).then(() => x.until(`!!document.querySelector('[aria-label="Author details"] input')`)).then(() => x.send("Input.insertText", { text: name }));
  await Promise.all([addAuthor(a, "Ann Alice"), addAuthor(b, "Ben Bob")]);
  const all3 = `(() => { const n = [...document.querySelectorAll('[data-rash-author]')].map((e) => e.textContent.trim()); return n.includes('Ann Alice') && n.includes('Ben Bob'); })()`;
  await Promise.all([a.until(all3, 10000), b.until(all3, 10000)]).catch(() => {}); // sync takes a moment; a name still missing after 10 s is lost
  for (const x of [a, b]) assert.deepEqual((await names(x)).sort(), ["Ann Alice", "Ben Bob", "Jane Doe"], "both new authors survive: " + (await names(x)));
  assert.deepEqual(await names(a), await names(b), "same order on both sides");

  // 5. both edit the same author at once, different fields (name / email): neither edit is lost
  const field = (x, label, text) => x.ev(`(async () => { const row = [...document.querySelectorAll('[aria-expanded]')].find((b) => b.textContent.includes('Jane')); if (row.getAttribute('aria-expanded') !== 'true') row.click(); await new Promise((r) => setTimeout(r, 300)); const i = [...document.querySelectorAll('[aria-label="Author details"] label')].find((l) => l.textContent.startsWith('${label}')).querySelector('input'); i.focus(); })()`).then(() => x.send("Input.insertText", { text }));
  await Promise.all([field(a, "Name", " Jr"), field(b, "Email", "jane@x.org")]); await sleep(3000);
  for (const x of [a, b]) {
    const v = await x.ev(`(() => { const row = [...document.querySelectorAll('[aria-expanded]')].find((b) => b.textContent.includes('Jane')); if (row.getAttribute('aria-expanded') !== 'true') row.click(); return new Promise((r) => setTimeout(() => r([...document.querySelectorAll('[aria-label="Author details"] input')].slice(0, 2).map((i) => i.value)), 400)); })()`);
    assert.deepEqual(v, ["Jane Doe Jr", "jane@x.org"], "both fields kept: " + v);
  }

  // 6. Alice types in one author while Bob removes a different one above it, and Alice's form must stay on her author
  const openRow = (x, who) => x.ev(`(async () => { const row = [...document.querySelectorAll('[aria-expanded]')].find((b) => b.textContent.includes('${who}')); if (row.getAttribute('aria-expanded') !== 'true') row.click(); await new Promise((r) => setTimeout(r, 400)); })()`);
  await openRow(a, "Ben"); await openRow(b, "Jane");
  await Promise.all([
    a.ev(`document.querySelector('[aria-label="Author details"] input').focus()`).then(() => a.send("Input.insertText", { text: " Sr" })),
    b.ev(`[...document.querySelectorAll('[aria-label="Author details"] button')].find((x) => x.textContent === 'Remove').click()`),
  ]); await sleep(3000);
  for (const x of [a, b]) assert.deepEqual((await names(x)).sort(), ["Ann Alice", "Ben Bob Sr"], "removal and edit both applied, nothing else touched: " + (await names(x)));
  await a.ev(`document.querySelector('[aria-label="Author details"] input').focus()`).catch(() => {});
  assert.equal(await a.ev(`!!document.querySelector('form[aria-label="Author details"]')`), true, "Alice's author form stays open after Bob's removal");
  console.log("ok");
} catch (e) { console.error(e.message); await a?.shot("/tmp/fail-a.png"); await b?.shot("/tmp/fail-b.png"); process.exitCode = 1; }
finally { a?.close(); b?.close(); await drop(id); }
