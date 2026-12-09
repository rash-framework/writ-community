// Offline (beta plan 1.7, a gate): Bob loses the network and keeps typing while Alice types too; when he is back, both edits are
// on both screens and stored, nothing lost. A reload while offline-edited text is unsent is left to the manual tests.
import { before, after } from "node:test";
import assert from "node:assert/strict";
import { paper, drop, open, member, stored, log, sleep, type, caretIn, has, until, run } from "./setup.mjs";

let id;
before(async () => { id = await paper(); await member(id, "Bob", "editor"); log(`paper ${id}`); });
after(() => drop(id));
const net = (x, offline) => x.send("Network.emulateNetworkConditions", { offline, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });

run("edits made offline merge when the network comes back", async (t, b) => {
  const a = await open("Alice", id), x = await open("Bob", id); b.push(a, x);
  await net(x, true); log("  Bob is offline");
  await caretIn(x, "Method"); await type(x, " OFFLINEONE"); await sleep(3000);
  await caretIn(a, "Introduction"); await type(a, " ALICEMEANWHILE");
  await caretIn(x, "Abstract"); await type(x, " OFFLINETWO"); await sleep(3000);
  assert.ok(!(await a.ev(has(`pm.textContent.includes('OFFLINEONE')`))), "Alice cannot see Bob's offline typing yet (or the test is not offline)");
  log("  Bob typed twice offline; Alice typed meanwhile");
  await net(x, false); log("  Bob is back online");
  const all = has(`['OFFLINEONE', 'OFFLINETWO', 'ALICEMEANWHILE'].every((w) => pm.textContent.includes(w))`);
  await until(a, "Alice does not get Bob's offline edits", all, 30000); log("  Alice has both of Bob's edits");
  await until(x, "Bob does not get Alice's edit", all, 30000); log("  Bob has Alice's edit");
  await sleep(1500);
  const html = await stored(id);
  for (const w of ["OFFLINEONE", "OFFLINETWO", "ALICEMEANWHILE"]) assert.ok(html.includes(w), `${w} stored`);
  log("  all three stored");
});
