// A paragraph break (Enter) or a new section started mid-paragraph (Ctrl+Enter): History must mark just that, not the whole text after it.
import assert from "node:assert/strict";
import { paper, drop, open, share } from "./setup.mjs";
const PAGE = `(() => { const c = document.querySelector('.ProseMirror').cloneNode(true); c.querySelectorAll('.ProseMirror-yjs-cursor, .ProseMirror-widget').forEach((e) => e.remove()); return c.textContent.replace(/\\u2060/g, ''); })()`; // the paper's text without cursors and widgets
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const key = async (x, k, code, vk, mods = 0) => { for (const type of ["keyDown", "keyUp"]) await x.send("Input.dispatchKeyEvent", { type, key: k, code, windowsVirtualKeyCode: vk, modifiers: mods, text: type === "keyDown" && !mods ? "\r" : undefined }); };
async function scenario(name, act, check) {
  const id = await paper(); let a, b;
  try {
    (await open("Bob", "none").catch(() => null))?.close(); await share(id);
    a = await open("Alice", id); b = await open("Bob", id);
    await a.ev(`(() => { const p = document.querySelectorAll('.ProseMirror section p')[1]; const t = [...p.childNodes].find((n) => n.nodeType === 3 && n.length > 40); const r = document.createRange(); r.setStart(t, 25); r.collapse(true); p.closest('.ProseMirror').focus(); const s = getSelection(); s.removeAllRanges(); s.addRange(r); })()`);
    await sleep(300);
    const html0 = await b.ev(PAGE);
    const before = await a.ev(`document.querySelectorAll('.ProseMirror p, .ProseMirror h1, .ProseMirror h2, .ProseMirror h3').length`);
    await act(a, b);
    assert.ok(await a.ev(`document.querySelectorAll('.ProseMirror p, .ProseMirror h1, .ProseMirror h2, .ProseMirror h3').length`) > before, "the paragraph was split"); await sleep(3000);
    await b.ev(`[...document.querySelectorAll('button')].find((x) => x.textContent.trim() === 'History').click()`);
    await b.until(`[...document.querySelectorAll('button[aria-pressed]')].some((x) => x.textContent.includes('Alice') && !x.textContent.includes('Created'))`);
    await b.ev(`[...document.querySelectorAll('button[aria-pressed]')].find((x) => x.textContent.includes('Alice') && !x.textContent.includes('Created')).click()`); await sleep(1500);
    const marks = await b.ev(`({ ins: [...document.querySelectorAll('.rv-ins')].map((e) => e.textContent), del: [...document.querySelectorAll('.rv-del')].map((e) => e.textContent) })`);
    await b.shot(`/tmp/${name}.png`);
    check(marks);
    assert.equal(await b.ev(`document.body.innerText.includes('rewritten since')`), false, "the row's own change is found, not 'everything since'");
    await b.ev(`[...document.querySelectorAll('button')].find((x) => x.textContent.trim() === 'Undo these edits').click()`); await sleep(2000);
    for (const x of [a, b]) assert.equal((await x.ev(PAGE)).replace(" LATER", ""), html0, "Undo these edits gives back the paper as it was (keeping later edits by others), on both sides");
    console.log(name, "ok", JSON.stringify(marks));
  } catch (e) { console.error(name, e.message); await b?.shot(`/tmp/${name}-fail.png`); process.exitCode = 1; }
  finally { a?.close(); b?.close(); await drop(id); }
}
await scenario("enter", (a) => key(a, "Enter", "Enter", 13), (m) => {
  assert.deepEqual(m, { ins: ["¶"], del: [] }, "only the paragraph break is marked");
});
await scenario("new-section", async (a) => { await key(a, "Enter", "Enter", 13); for (const t of ["#", " ", "SDASD"]) await a.send("Input.insertText", { text: t }); await key(a, "Enter", "Enter", 13); }, (m) => { // Enter mid-paragraph, "# SDASD" starts a section that takes the rest, Enter ends the heading
  assert.equal(m.del.join("").trim(), "", "nothing marked as removed");
  assert.match(m.ins.join("|"), /^(¶\|)?SDASD$/, "only the new heading is marked");

});
await scenario("enter-then-bob-edits", async (a, b) => { await key(a, "Enter", "Enter", 13); await sleep(1500);
  await b.ev(`(() => { const p = document.querySelectorAll('.ProseMirror section p')[4]; const r = document.createRange(); r.selectNodeContents(p); r.collapse(false); p.closest('.ProseMirror').focus(); const s = getSelection(); s.removeAllRanges(); s.addRange(r); })()`);
  await b.send("Input.insertText", { text: " LATER" }); }, (m) => { // Bob edits after Alice's Enter: Alice's row still marks only her break
  assert.deepEqual(m, { ins: ["¶"], del: [] }, "only Alice's paragraph break is marked");
});
