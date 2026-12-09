// Editor features (beta plan 1.6), each from the "/" menu in a body paragraph: it shows on the page and is stored in the RASH;
// then undo and redo, and a reload keeping everything.
import { before, after } from "node:test";
import assert from "node:assert/strict";
import { paper, drop, open, stored, log, sleep, key, enter, type, slash, caretIn, has, until, run } from "./setup.mjs";

let id, a;
before(async () => { id = await paper(); a = await open("Alice", id); log(`paper ${id}`); });
after(async () => { a?.close(); await drop(id); });

// [the "/" item, what to type into it, what must be on the page, what must be stored]
const ITEMS = [
  ["Bullet list", "BULLETITEM", `[...pm.querySelectorAll('ul li')].some((e) => e.textContent.includes('BULLETITEM'))`, /<ul>[\s\S]*BULLETITEM[\s\S]*<\/ul>/],
  ["Numbered list", "NUMBERITEM", `[...pm.querySelectorAll('ol li')].some((e) => e.textContent.includes('NUMBERITEM'))`, /<ol>[\s\S]*NUMBERITEM[\s\S]*<\/ol>/],
  ["Quote", "QUOTETEXT", `[...pm.querySelectorAll('blockquote')].some((e) => e.textContent.includes('QUOTETEXT'))`, /<blockquote>[\s\S]*QUOTETEXT/],
  ["Code block", "let codeText = 1;", `[...pm.querySelectorAll('pre')].some((e) => e.textContent.includes('codeText'))`, /<pre>[\s\S]*codeText/],
  ["Footnote", "FOOTNOTETEXT", `pm.textContent.includes('FOOTNOTETEXT') || document.body.innerText.includes('FOOTNOTETEXT')`, /doc-(foot|end)note[\s\S]*FOOTNOTETEXT|FOOTNOTETEXT[\s\S]*doc-(foot|end)note/],
  ["Table", "CELLTEXT", `[...pm.querySelectorAll('table td, table th')].some((e) => e.textContent.includes('CELLTEXT'))`, /<table>[\s\S]*CELLTEXT/],
];
for (const [item, text, onPage, inRash] of ITEMS) {
  run(`insert: ${item}`, async () => {
    await caretIn(a, "Method"); await enter(a);
    await slash(a, item.split(" ")[0].toLowerCase()); await type(a, text); // the menu filters on one word
    await until(a, `no ${item} on the page`, has(onPage), 5000); log(`  ${item} on the page`);
    await sleep(1500);
    assert.match(await stored(id), inRash, `${item} stored in the RASH`); log(`  ${item} stored`);
  });
}

run("undo and redo", async () => {
  await caretIn(a, "Introduction"); await type(a, " UNDOME"); await sleep(800);
  await until(a, "not typed", has(`pm.textContent.includes('UNDOME')`), 3000);
  await key(a, "z", "KeyZ", 90, 2); // Ctrl+Z
  await until(a, "undo did not remove it", has(`!pm.textContent.includes('UNDOME')`), 3000); log("  undone");
  await key(a, "z", "KeyZ", 90, 2 | 8); // Ctrl+Shift+Z
  await until(a, "redo did not bring it back", has(`pm.textContent.includes('UNDOME')`), 3000); log("  redone");
});

run("a reload shows everything that was typed", async (t, b) => {
  await sleep(1500); const x = await (await import("./setup.mjs")).open("Alice", id); b.push(x);
  for (const [item, , onPage] of ITEMS) assert.ok(await x.ev(has(onPage)), `${item} after a reload`);
  assert.ok(await x.ev(has(`pm.textContent.includes('UNDOME')`)), "the redone text after a reload"); log("  all there after a reload");
});
