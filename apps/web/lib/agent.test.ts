import { test } from "node:test";
import assert from "node:assert/strict";
import { safeBase, splitReply, ask, askServer, DEFAULTS } from "./agent.ts";

test("the key only goes to https, or to a model on this machine", () => {
  assert.equal(safeBase("https://api.openai.com/v1/"), "https://api.openai.com/v1");
  assert.equal(safeBase("http://localhost:11434/v1"), "http://localhost:11434/v1");
  for (const bad of ["http://api.openai.com/v1", "http://evil.test/v1", "ftp://x", "javascript:alert(1)", "not a url", ""]) assert.equal(safeBase(bad), null, bad);
});

test("a reply is split into what to say and the replacement section", () => {
  assert.deepEqual(splitReply("Tightened it.\n```html\n<section id=\"a\"><h1>A</h1><p>x</p></section>\n```"), { say: "Tightened it.", html: '<section id="a"><h1>A</h1><p>x</p></section>' });
  assert.deepEqual(splitReply("Nothing to change."), { say: "Nothing to change.", html: null });
});

test("OpenAI-compatible call: key in the Authorization header only, to the chosen address; errors never echo the key", async () => {
  const seen: { url: string; init: RequestInit }[] = [];
  const f = (async (url: string, init: RequestInit) => { seen.push({ url, init }); return new Response(JSON.stringify({ model: "m1", choices: [{ message: { content: "hi" } }] })); }) as unknown as typeof fetch;
  const r = await ask({ ...DEFAULTS.openai, baseUrl: "https://example.test/v1" }, "sk-secret", [{ role: "user", text: "before" }], { paper: "P", section: "S", instruction: "do" }, undefined, f);
  assert.deepEqual(r, { raw: "hi", model: "m1" });
  assert.equal(seen[0].url, "https://example.test/v1/chat/completions");
  assert.equal((seen[0].init.headers as Record<string, string>).Authorization, "Bearer sk-secret");
  assert.ok(!String(seen[0].init.body).includes("sk-secret"));
  const bad = (async () => new Response("nope sk-secret", { status: 401 })) as unknown as typeof fetch;
  await assert.rejects(ask({ ...DEFAULTS.openai, baseUrl: "https://example.test/v1" }, "sk-secret", [], { paper: "", section: "", instruction: "" }, undefined, bad), (e: Error) => !e.message.includes("sk-secret") && /401/.test(e.message));
  await assert.rejects(ask({ ...DEFAULTS.openai, baseUrl: "http://evil.test/v1" }, "sk-secret", [], { paper: "", section: "", instruction: "" }, undefined, f), /https/);
  assert.equal(seen.length, 1, "nothing was sent to the insecure address");
});

test("a server model is asked through the Writ server with the session, never a key, and shows its refusal", async () => {
  let sent: [string, RequestInit] | undefined;
  const ok = (async (u: string, init: RequestInit) => { sent = [u, init]; return new Response(JSON.stringify({ raw: "Hi", model: "m" })); }) as unknown as typeof fetch;
  assert.deepEqual(await askServer("p1", "house", "wses_x", [{ role: "user", text: "a" }], { section: "<section/>", instruction: "go" }, undefined, ok), { raw: "Hi", model: "m" });
  assert.match(sent![0], /\/api\/papers\/p1\/models\/house$/);
  assert.equal((sent![1].headers as Record<string, string>)["X-Writ-Session"], "wses_x");
  assert.deepEqual(JSON.parse(String(sent![1].body)), { section: "<section/>", instruction: "go", history: [{ role: "user", text: "a" }] });
  const no = (async () => new Response("Not in your plan", { status: 402 })) as unknown as typeof fetch;
  await assert.rejects(askServer("p1", "house", "s", [], { section: "", instruction: "" }, undefined, no), /your plan/);
});
