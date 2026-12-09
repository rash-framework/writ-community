// Release smoke run: Alice writes a section, a reference, a formula and a figure in the UI; Bob sees each one live and types back;
// the PDF export (rocs at ROCS_URL) is a PDF and the stored paper has it all, with History naming both of them.
import assert from "node:assert/strict";
import { writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { paper, drop, open, member, api, stored, log, sleep, enter, type, slash, click, caretIn, has, until, run } from "./setup.mjs";

const PNG = mkdtempSync(tmpdir() + "/smoke-") + "/smoke-figure.png";
writeFileSync(PNG, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"));
const SEEN = {
  section: has(`[...pm.querySelectorAll('h1, h2')].some((h) => h.textContent.includes('Smoke section'))`),
  text: has(`pm.textContent.includes('Smoke paragraph')`),
  formula: has(`[...pm.querySelectorAll('[role=math]')].some((m) => m.textContent.includes('mc^2'))`),
  figure: has(`[...pm.querySelectorAll('figure img')].some((i) => i.src.startsWith('data:image/png'))`),
  reference: has(`pm.textContent.includes('Smokesworth')`),
};

run("two people write a paper together, then export it", async (t, open_) => {
  const id = await paper(); log(`  paper ${id}`);
  t.after(() => drop(id));
  await member(id, "Bob", "editor"); log("  shared with Bob");
  const a = await open("Alice", id); open_.push(a); log("  Alice has the editor open");
  const b = await open("Bob", id); open_.push(b); log("  Bob has the editor open");

  await caretIn(a, "Method"); await enter(a);
  await slash(a, "section"); await type(a, "Smoke section"); await enter(a);
  await type(a, "Smoke paragraph, cited here: ");
  await until(a, "no section typed", SEEN.section, 5000); log("  Alice: section and paragraph typed");

  // the reference: References panel > Import > Full text > Read fields > Add & cite, at the cursor
  await click(a, "button", "References"); await sleep(300);
  await click(a, "button", "Import"); await sleep(300);
  await a.ev(`document.querySelector('[aria-label="Reference full text"]').focus()`);
  await type(a, "Smokesworth, A. (2024). Testing a paper editor before beta. Journal of Smoke, 1(2), 3–4.");
  await click(a, "button", "Read fields"); await sleep(300);
  await click(a, "button", "Add & cite"); await sleep(500); log("  Alice: reference added and cited");

  await caretIn(a, "Smoke section"); await enter(a);
  await slash(a, "equation"); await type(a, "E = mc^2"); log("  Alice: formula typed");
  await caretIn(a, "Smoke section"); await enter(a);
  const { root } = await a.send("DOM.getDocument");
  const { nodeId } = await a.send("DOM.querySelector", { nodeId: root.nodeId, selector: 'input[aria-label="Image file"]' });
  await a.send("DOM.setFileInputFiles", { nodeId, files: [PNG] }); log("  Alice: figure uploaded");

  for (const [what, expr] of Object.entries(SEEN)) {
    await until(a, `Alice has no ${what}`, expr, 5000);
    await until(b, `Bob does not see Alice's ${what}`, expr); log(`  Bob sees the ${what}`);
  }
  await caretIn(b, "Smoke section"); await type(b, " BOBWORD");
  await until(a, "Alice does not see Bob's typing", has(`pm.textContent.includes('BOBWORD')`)); log("  Alice sees Bob's typing");
  await sleep(2000); // the server stores the update

  const html = await stored(id);
  for (const s of ["Smoke section", "mc^2", "data:image/png", "Smokesworth", "BOBWORD"]) assert.ok(html.includes(s), `the stored paper has ${s}`);
  log("  the stored paper has all five");
  const who = new Set((await api(`/api/papers/${id}/history`, "Alice").then((r) => r.json())).map((h) => h.actor));
  assert.ok(who.has("Alice") && who.has("Bob"), `History names Alice and Bob: ${[...who]}`); log(`  History: ${[...who].join(", ")}`);

  log("  exporting the PDF through rocs…");
  const r = await api(`/api/papers/${id}/pdf`, "Alice");
  assert.equal(r.status, 200, `PDF export: ${r.status} ${r.ok ? "" : await r.text()}`);
  const pdf = Buffer.from(await r.arrayBuffer());
  assert.equal(pdf.subarray(0, 5).toString(), "%PDF-", "the export is a PDF"); log(`  PDF ok, ${(pdf.length / 1024).toFixed(0)} KB`);
});
