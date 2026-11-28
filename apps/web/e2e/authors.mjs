// Two people press "+ Add author" at the same moment and type a name: each name must land in its own author.
import assert from "node:assert/strict";
import { paper, drop, open, share } from "./setup.mjs";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const names = (x) => x.ev(`[...document.querySelectorAll('[data-rash-author]')].map((e) => e.textContent.trim())`);
const form = (x) => x.ev(`[...document.querySelectorAll('[aria-label="Author details"] input')].slice(0, 1).map((i) => i.value)`);
const add = (x, name, wait = 0) => sleep(wait).then(() => x.ev(`[...document.querySelectorAll('.add-btn')].find((b) => b.textContent.includes('author')).click()`)
  .then(() => x.until(`!!document.querySelector('[aria-label="Author details"] input')`)).then(async () => { await x.send("Input.insertText", { text: name }); }));
const runs = Number(process.argv[2] ?? 5); let failed = 0;
(await open("Bob", "none").catch(() => null))?.close();
for (let i = 0; i < runs; i++) {
  const id = await paper(); let a, b;
  try {
    await share(id); a = await open("Alice", id); b = await open("Bob", id);
    b.close(); b = await open("Bob", id); // as in concurrency.mjs: Bob has just reloaded
    await Promise.all([add(a, "Ann Alice"), add(b, "Ben Bob", i % 2 ? 0 : (i * 37) % 150)]); // Bob a little later on even runs, so his typing meets Alice's update
    await sleep(2500);
    const na = await names(a), nb = await names(b);
    console.log(i, JSON.stringify(na), JSON.stringify(nb), "forms:", JSON.stringify(await form(a)), JSON.stringify(await form(b)));
    if (!nb.includes("Ben Bob")) console.log("  Ben Bob typed into the text?", await b.ev(`document.querySelector('.ProseMirror').textContent.includes('Ben Bob')`), "focus:", await b.ev(`document.activeElement?.tagName + ' ' + (document.activeElement?.getAttribute('aria-label') ?? '')`));
    if (![na, nb].every((n) => n.includes("Ben Bob") && n.includes("Ann Alice"))) { await sleep(8000); console.log("  after 8s more:", JSON.stringify(await names(a)), JSON.stringify(await names(b))); }
    for (const n of [na, nb]) assert.deepEqual([...n].sort(), ["Ann Alice", "Ben Bob", "Jane Doe"]);
  } catch (e) { failed++; console.error(" FAIL", e.message.split("\n")[0]); }
  finally { a?.close(); b?.close(); await drop(id); }
}
{ // "+ Add author" then Done with nothing typed leaves no blank author behind
  const id = await paper(); const a = await open("Alice", id);
  try {
    await a.ev(`[...document.querySelectorAll('.add-btn')].find((b) => b.textContent.includes('author')).click()`);
    await a.until(`!!document.querySelector('[aria-label="Author details"] input')`);
    await a.ev(`[...document.querySelectorAll('[aria-label="Author details"] button')].find((x) => x.textContent === 'Done').click()`); await sleep(800);
    assert.deepEqual(await names(a), ["Jane Doe"]); console.log("blank author dropped on Done");
  } catch (e) { failed++; console.error(" FAIL blank author", e.message.split("\n")[0]); }
  finally { a.close(); await drop(id); }
}
console.log(failed ? `${failed}/${runs} failed` : "ok"); process.exitCode = failed ? 1 : 0;
