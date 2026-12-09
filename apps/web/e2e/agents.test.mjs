// Agents over MCP (beta plan 1.9): a person's key for one paper gives an agent that person's role on that paper only; what the
// agent does is attributed to it, and the owner sees it live. The shared AGENT_TOKENS token is tested when AGENT_TOKEN is set.
import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import { paper, drop, open, member, api, stored, log, until, run, API } from "./setup.mjs";

let id, other;
before(async () => { id = await paper(); other = await paper(); await member(id, "Dave", "viewer"); log(`paper ${id}, other ${other}`); });
after(async () => { await drop(id); await drop(other); });
const keyFor = (who, paperId = id) => api(`/api/papers/${paperId}/key`, who, { method: "POST" }).then((r) => r.text());
async function mcp(token, method, params = {}, paperId = id) {
  const r = await fetch(`${API}/mcp/${paperId}`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream", "x-actor": "Smoke agent" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const body = await r.text();
  return { status: r.status, json: r.ok ? JSON.parse(body) : null, body };
}
const call = (token, name, args, paperId) => mcp(token, "tools/call", { name, arguments: args }, paperId);
const out = (r) => r.json?.result?.content?.map((c) => c.text).join("\n") ?? r.body;

test("an agent with the owner's key lists the tools and reads the paper", async () => {
  const key = await keyFor("Alice"); assert.match(key, /^writ_/);
  const tools = (await mcp(key, "tools/list")).json.result.tools.map((t) => t.name);
  for (const n of ["get_paper", "get_outline", "edit_text", "add_comment"]) assert.ok(tools.includes(n), `has ${n}`);
  const outline = out(await call(key, "get_outline", {}));
  assert.ok(outline.includes("Introduction") && outline.includes("Method"), "the outline names the sections"); log(`  ${tools.length} tools, outline read`);
});

run("an agent's suggestion and comment show live, attributed to the agent", async (t, b) => {
  const a = await open("Alice", id); b.push(a);
  const key = await keyFor("Alice");
  const s = await call(key, "edit_text", { key: "introduction", find: "beautiful", replace: "AGENTWORD" });
  assert.ok(!s.json.result.isError, out(s)); log(`  edit_text: ${out(s)}`);
  await until(a, "Alice does not see the agent's suggestion", `[...document.querySelectorAll('.ProseMirror ins[data-suggest]')].some((e) => e.textContent.includes('AGENTWORD'))`);
  const by = await a.ev(`document.querySelector('.ProseMirror ins[data-suggest]').dataset.by`);
  assert.match(by, /Smoke agent \(via Alice\)/, "named as the agent, via Alice"); log(`  shown as "${by}"`);
  const c = await call(key, "add_comment", { quote: "Search engines", text: "AGENTCOMMENT" });
  assert.ok(!c.json.result.isError, out(c));
  assert.ok((await stored(id)).includes("AGENTWORD"), "stored as a suggestion");
  const hist = await api(`/api/papers/${id}/history`, "Alice").then((r) => r.json());
  assert.ok(hist.some((h) => h.kind === "agent" && h.actor.includes("Smoke agent")), "History has the agent's row"); log("  History has the agent");
});

test("a key works on its own paper only", async () => {
  const key = await keyFor("Alice");
  assert.equal((await mcp(key, "tools/list", {}, other)).status, 401);
});

test("a viewer's agent cannot comment or suggest", async () => {
  const key = await keyFor("Dave");
  for (const [name, args] of [["add_comment", { quote: "Search engines", text: "x" }], ["edit_text", { key: "introduction", find: "Search engines", replace: "x" }]]) {
    const r = await call(key, name, args);
    assert.ok(r.status !== 200 || r.json.result?.isError || r.json.error, `${name} refused: ${out(r)}`); log(`  ${name}: ${out(r).slice(0, 100)}`);
  }
  log("  refused");
});

test("a stranger cannot get a key for the paper", async () => {
  await api("/api/papers", "Eve");
  assert.equal((await api(`/api/papers/${id}/key`, "Eve", { method: "POST" })).status, 404);
});

test("a wrong token is refused", async () => {
  assert.equal((await mcp("writ_not-a-real-key", "tools/list")).status, 401);
  assert.equal((await mcp("", "tools/list")).status, 401);
});

test("the shared agent token (AGENT_TOKENS) reads and comments", { skip: !process.env.AGENT_TOKEN && "set AGENT_TOKEN to a token in the server's AGENT_TOKENS" }, async () => {
  const r = await call(process.env.AGENT_TOKEN, "add_comment", { quote: "Search engines", text: "from the shared token" });
  assert.equal(r.status, 200); assert.ok(!r.json.result.isError, out(r));
});
