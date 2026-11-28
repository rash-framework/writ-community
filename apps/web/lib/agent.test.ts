import { test } from "node:test";
import assert from "node:assert/strict";
import { safeBase, splitReply, ask, DEFAULTS } from "./agent.ts";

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
