// Comments and suggestions in the UI (beta plan 1.7): a commenter comments on a selection, the owner sees it live and is notified;
// suggestions show as tracked changes, the owner accepts or rejects them from the popover; an editor in Suggesting mode makes one.
import { before, after } from "node:test";
import assert from "node:assert/strict";
import { paper, drop, open, member, api, stored, log, sleep, key, type, click, caretIn, has, drag, until, run } from "./setup.mjs";

let id;
before(async () => { id = await paper(); await member(id, "Carol", "commenter"); await member(id, "Bob", "editor"); log(`paper ${id}`); });
after(() => drop(id));
const suggest = (quote, replacement) => api(`/api/papers/${id}/suggestions`, "Carol", { method: "POST", body: JSON.stringify({ quote, replacement }) }).then((r) => r.json()).then((j) => j.id);
const pick = (x, sid, button) => x.ev(`document.querySelector('.ProseMirror ins[data-suggest="${sid}"]').click()`)
  .then(() => x.until(`!!document.querySelector('[role=dialog][aria-label=Suggestion]')`, 5000)).then(() => click(x, "[aria-label=Suggestion] button", button));

run("a commenter comments on a selection and the owner sees it live", async (t, b) => {
  const a = await open("Alice", id), c = await open("Carol", id); b.push(a, c);
  await click(a, "button", "Comments"); // Alice keeps the Comments panel open
  await drag(c, "LaTeX produces beautiful PDFs");
  await until(c, "no Comment button over Carol's selection", `!!document.querySelector('[data-selection-bar]')`, 3000);
  await click(c, "[data-selection-bar] button", "Comment");
  await until(c, "no comment box", `document.activeElement?.getAttribute('aria-label') === 'Comment'`, 3000);
  await type(c, "Carol says: cite a source here"); await key(c, "Enter", "Enter", 13, 2); log("  Carol commented (Ctrl+Enter)");
  await until(a, "Alice does not see Carol's comment", `document.body.innerText.includes('Carol says: cite a source here')`); log("  Alice sees it");
});

// Both ways a comment arrives: a commenter's through the API, an editor's straight into the document over the WebSocket.
run("the owner is notified of new comments, from a commenter and from an editor", async (t, b) => {
  const inbox = () => api("/api/notifications", "Alice").then((r) => r.json()).then((l) => l.filter((n) => n.paper === id && n.kind === "comment"));
  const before = (await inbox()).length;
  await api(`/api/papers/${id}/comments`, "Carol", { method: "POST", body: JSON.stringify({ quote: "Search engines", text: "NOTIFY FROM CAROL" }) });
  const x = await open("Bob", id); b.push(x);
  await drag(x, "reviewers and AI agents");
  await until(x, "no Comment button over Bob's selection", `!!document.querySelector('[data-selection-bar]')`, 3000);
  await click(x, "[data-selection-bar] button", "Comment"); await sleep(300);
  await type(x, "NOTIFY FROM BOB"); await key(x, "Enter", "Enter", 13, 2); await sleep(1500);
  const got = (await inbox()).slice(0, (await inbox()).length - before).map((n) => `${n.actor}: ${n.notes}`);
  log(`  Alice's inbox: ${got.join(" | ")}`);
  assert.ok(got.includes("Carol: NOTIFY FROM CAROL"), "from Carol, through the API");
  assert.ok(got.includes("Bob: NOTIFY FROM BOB"), "from Bob, through the editor");
});

run("the owner accepts a suggestion from its popover; the commenter sees the result", async (t, b) => {
  const sid = await suggest("beautiful", "pretty");
  const a = await open("Alice", id), c = await open("Carol", id); b.push(a, c);
  await until(a, "Alice does not see the suggestion", `!!document.querySelector('.ProseMirror ins[data-suggest="${sid}"]')`); log("  suggestion shown as a tracked change");
  await pick(a, sid, "Accept"); log("  Alice accepted");
  await until(a, "the suggestion is still there", `!document.querySelector('[data-suggest="${sid}"]')`, 5000);
  await until(c, "Carol does not see it accepted", has(`pm.textContent.includes('produces pretty PDFs') && !pm.querySelector('[data-suggest="${sid}"]')`)); log("  Carol sees the accepted text");
  await sleep(1500); assert.ok((await stored(id)).includes("produces pretty PDFs"));
});

run("the owner rejects a suggestion: the text stays as it was", async (t, b) => {
  const sid = await suggest("structure goes to die", "structure is fine");
  const a = await open("Alice", id); b.push(a);
  await until(a, "no suggestion shown", `!!document.querySelector('.ProseMirror ins[data-suggest="${sid}"]')`);
  await pick(a, sid, "Reject"); log("  Alice rejected");
  await until(a, "the suggestion is still there", `!document.querySelector('[data-suggest="${sid}"]')`, 5000);
  await sleep(1500); const html = await stored(id);
  assert.ok(html.includes("structure goes to die") && !html.includes("structure is fine"), "the original text stays");
});

run("an editor in Suggesting mode types a suggestion, not a change", async (t, b) => {
  const x = await open("Bob", id), a = await open("Alice", id); b.push(x, a);
  await x.ev(`document.querySelector('button[aria-pressed]:is([title^="Suggest changes"])').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))`); // it toggles on mousedown
  await until(x, "Suggesting mode did not turn on", `document.querySelector('button[title^="Suggest changes"]').getAttribute('aria-pressed') === 'true'`, 3000);
  await caretIn(x, "Introduction"); await type(x, " BOBSUGGESTS"); log("  Bob typed in Suggesting mode");
  await until(a, "Alice does not see Bob's suggestion", `[...document.querySelectorAll('.ProseMirror ins[data-suggest]')].some((e) => e.textContent.includes('BOBSUGGESTS') && e.dataset.by === 'Bob')`); log("  Alice sees it as Bob's suggestion");
});
