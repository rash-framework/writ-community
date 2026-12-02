// The access rules live in the HTTP routes, so test them through a real server process.
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";
import { spawn, type ChildProcess } from "node:child_process";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { parseHTML } from "linkedom";
import * as Y from "yjs";
import { setDOM } from "@writeditor/rash";

const dir = mkdtempSync(join(tmpdir(), "writ-routes-"));
process.env.DB_PATH = join(dir, "t.sqlite");
const { claimPaper, storeState, seedIfEmpty, ownerOf, logChange, history } = await import("./papers.ts");
setDOM(parseHTML("<!doctype html><html><body></body></html>"));

// Accounts in the test's own database, signed in here: the spawned server opens the same DB_PATH, so it accepts these session tokens.
const { addUser, login } = await import("./auth/login.ts");
const signIn = (name: string) => { const email = `${name.toLowerCase()}@x.test`; addUser(email, `pw-${name}-pw`, name); return login(email, `pw-${name}-pw`).token; };
const [A, B, C] = ["Alice", "Bob", "Cy"].map(signIn), AGENT = "test-agent-token-0123456789abcdef-0123456789";
const port = await new Promise<number>((res) => { const s = createServer().listen(0, () => { const p = (s.address() as { port: number }).port; s.close(() => res(p)); }); });
const U = `http://localhost:${port}`;
// A fake extension (extensions.ts) using every hook, so the routes around them are tested without any extension logic.
const EXT = join(dir, "ext.ts");
writeFileSync(EXT, `export default (w) => {
  w.routes.set("echo", async (c) => c.body.fail === 402 ? Promise.reject(new w.HttpError(402, "Not in your plan"))
    : c.body.fail === 500 ? Promise.reject(new Error("down")) : { who: c.who.email, member: c.who.member, body: c.body, hasPaper: (await c.html()).includes("<section") });
  w.models.set("staff", { label: "Staff only", offered: (who) => who.email === "cy@x.test", ask: async () => ({ raw: "", model: "s" }) });
  w.models.set("house", { label: "House model", ask: async (who, a) => ({ raw: who.email + "|" + a.paper.includes("<section") + "|" + a.instruction + "|" + a.history.length, model: "m1" }) });
  w.historyFilters.push((who, rows) => who.email === "bob@x.test" ? [] : rows);
};`);
let child: ChildProcess;
before(async () => {
  // Alice owns p1 (a real seeded paper) and nobody else may touch it.
  claimPaper("p1", ownerOf("alice@x.test"));
  const d = new Y.Doc(); seedIfEmpty(d, "Alice"); storeState("p1", Y.encodeStateAsUpdate(d));
  child = spawn(process.execPath, ["src/index.ts"], { env: { ...process.env, SERVER_PORT: String(port), DB_PATH: process.env.DB_PATH!, AGENT_TOKENS: `Claude:${AGENT}`, OPEN_ACCESS: "", WEB_ORIGIN: "http://x.test", WRIT_EXTENSIONS: EXT }, stdio: ["ignore", "pipe", "inherit"] });
  await new Promise<void>((res, rej) => { child.stdout!.on("data", (b) => /writeditor server on/.test(String(b)) && res()); child.on("exit", () => rej(new Error("server exited"))); });
});
after(() => child?.kill());

const api = (path: string, code?: string, init: RequestInit = {}) => fetch(U + path, { ...init, headers: { ...(code ? { "x-writ-session": code } : {}), ...(init.headers as object) } });
const status = async (path: string, code?: string, init?: RequestInit) => (await api(path, code, init)).status;
const post = (path: string, code: string, body: object) => api(path, code, { method: "POST", body: JSON.stringify(body) });
const mcp = async (path: string, key: string, name: string, args: object = {}) => {
  const r = await fetch(U + path, { method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) });
  return { status: r.status, body: r.status === 200 ? await r.json() as { result: { isError?: boolean; content: { text: string }[] } } : null };
};

test("reading a paper needs a code, and the code must own it or have it shared", async () => {
  assert.equal(await status("/api/papers/p1"), 401);
  assert.equal(await status("/api/papers/p1", "wrong"), 401);
  assert.equal(await status("/api/papers/p1", B), 404); // a stranger can't tell it exists
  assert.equal(await status("/api/papers/p1", A), 200);
  assert.equal(await status("/api/papers/p1/history", B), 404);
  assert.equal(await status("/api/papers/p1", undefined, { headers: { authorization: `Bearer ${AGENT}` } }), 200); // shared agent token
  assert.equal(await status("/api/papers/ghost", undefined, { headers: { authorization: `Bearer ${AGENT}` } }), 404); // agents can't conjure papers
});

test("the PDF export needs access to the paper; with rocs running it prints the paper, anonymized on request", { timeout: 120_000 }, async (t) => {
  assert.equal(await status("/api/papers/p1/pdf"), 401);
  assert.equal(await status("/api/papers/p1/pdf", B), 404);
  if (!process.env.ROCS_URL) return t.skip("no rocs service: set ROCS_URL to print");
  for (const q of ["", "?anon=1"]) {
    const r = await api(`/api/papers/p1/pdf${q}`, A);
    assert.equal(r.status, 200, q);
    assert.equal(Buffer.from(await r.arrayBuffer()).subarray(0, 5).toString(), "%PDF-", q);
  }
});

test("only the owner lists members, adds by username, tags and removes", async () => {
  assert.equal(await status("/api/papers/p1/members", B), 404);
  assert.equal((await post("/api/papers/p1/members", B, { user: "cy@x.test" })).status, 404);
  assert.equal((await post("/api/papers/p1/members", A, { user: "nobody@x.test" })).status, 404);
  assert.equal((await post("/api/papers/p1/members", A, { user: "alice@x.test" })).status, 400); // not yourself
  assert.equal((await post("/api/papers/p1/members", A, { user: "BOB@x.test" })).status, 200); // emails are case-insensitive
  const members = await (await api("/api/papers/p1/members", A)).json() as { id: string; name: string }[];
  assert.deepEqual(members.map((m) => m.name), ["Bob"]);
  assert.equal(await status("/api/papers/p1", B), 200); // now shared
  assert.equal(await status("/api/papers/p1", C), 404);
  assert.equal(await status("/api/papers/p1", B, { method: "PATCH", body: JSON.stringify({ archived: true }) }), 404); // members can't archive
  assert.equal(await status("/api/papers/p1", A, { method: "PATCH", body: JSON.stringify({ tags: ["x"] }) }), 200);
  assert.equal(await status(`/api/papers/p1/members/${members[0].id}`, B, { method: "DELETE" }), 404);
  assert.equal(await status(`/api/papers/p1/members/${members[0].id}`, A, { method: "DELETE" }), 200);
  assert.equal(await status("/api/papers/p1", B), 404); // access gone
});

test("demoting a member closes the socket they opened as an editor", async () => {
  const { HocuspocusProvider } = await import("../../web/node_modules/@hocuspocus/provider/dist/hocuspocus-provider.esm.js");
  assert.equal((await post("/api/papers/p1/members", A, { user: "bob@x.test", role: "editor" })).status, 200);
  const doc = new Y.Doc();
  const p = new HocuspocusProvider({ url: `ws://localhost:${port}`, name: "p1", document: doc, token: JSON.stringify({ code: B }), WebSocketPolyfill: WebSocket as any });
  await new Promise<void>((res, rej) => { p.on("synced", () => res()); p.on("authenticationFailed", rej); setTimeout(() => rej(new Error("no sync")), 5000); });
  const closed = new Promise<void>((res) => p.on("close", () => res()));
  assert.equal((await post("/api/papers/p1/members", A, { user: "bob@x.test", role: "viewer" })).status, 200);
  await Promise.race([closed, new Promise((_, rej) => setTimeout(() => rej(new Error("socket stayed open")), 3000))]);
  p.destroy();
  assert.equal((await api(`/api/papers/p1/members/${(await (await api("/api/papers/p1/members", A)).json() as { id: string }[])[0].id}`, A, { method: "DELETE" })).status, 200); // leave p1 as it was
});

test("the paper list shows only your own and shared papers", async () => {
  const mine = (await (await api("/api/papers", A)).json() as { papers: { id: string }[] }).papers.map((p) => p.id);
  const theirs = (await (await api("/api/papers", C)).json() as { papers: { id: string }[] }).papers;
  assert.deepEqual(mine, ["p1"]);
  assert.deepEqual(theirs, []);
  assert.equal(await status("/api/papers"), 401);
});

test("the shared agent token cannot write: the REST write routes are gone", async () => {
  const hdr = { authorization: `Bearer ${AGENT}` };
  for (const [method, path] of [["PUT", "/api/papers/p1"], ["PUT", "/api/papers/p1/sections/introduction"], ["POST", "/api/papers/p1/sections"]]) assert.equal(await status(path, undefined, { method, headers: hdr, body: "<section><h1>x</h1></section>" }), 405, method + path);
  assert.equal(await status("/api/papers/p1/sections/introduction", undefined, { method: "PUT", body: "x" }), 401); // no token
});

test("MCP: one paper with the shared token, all your papers with your own key", async () => {
  assert.equal((await mcp("/mcp/p1", AGENT, "get_outline")).status, 200);
  assert.equal((await mcp("/mcp/ghost", AGENT, "get_outline")).status, 404);
  for (const p of ["p1", "ghost"]) assert.equal((await fetch(`${U}/mcp/${p}`)).status, 401); // anonymous GET reveals nothing
  assert.equal((await mcp("/mcp/p1", "wrong", "get_outline")).status, 401);
  const key = (paper: string, code?: string) => api(`/api/papers/${paper}/key`, code, { method: "POST" });
  assert.equal((await key("p1")).status, 401);
  assert.equal((await key("p1", B)).status, 404); // a stranger can't tell the paper exists
  const keyA = await (await key("p1", A)).text();
  assert.equal((await mcp("/mcp/p1", keyA, "get_outline")).body!.result.isError, undefined);
  assert.equal((await mcp("/mcp/p1", keyA, "get_outline", { paper: "other" })).body!.result.isError, undefined); // a paper argument changes nothing: the paper is the key's
  assert.equal((await mcp("/mcp/ghost", keyA, "get_outline")).status, 401); // a key opens its own paper only
  await key("p1", A); // a new key revokes the old one
  assert.equal((await mcp("/mcp/p1", keyA, "get_outline")).status, 401);
});

test("every tool is one operation: listed with a schema, run through one endpoint with checked input", async () => {
  const list = await (await api("/api/ops")).json() as { name: string; input: { properties: object } }[];
  assert.ok(["get_paper", "edit_text", "add_comment"].every((n) => list.some((t) => t.name === n)));
  assert.ok("key" in list.find((t) => t.name === "edit_text")!.input.properties);

  const agent = { authorization: `Bearer ${AGENT}` };
  const run = (paper: string, name: string, args: object, headers: object = agent) => api(`/api/papers/${paper}/ops/${name}`, undefined, { method: "POST", headers: headers as HeadersInit, body: JSON.stringify(args) });
  assert.equal((await run("p1", "get_outline", {}, {})).status, 401); // needs the agent token
  assert.equal((await run("ghost", "get_outline", {})).status, 404);
  assert.equal((await run("p1", "nope", {})).status, 404);
  const bad = await run("p1", "edit_text", { key: "introduction" }); // find/replace missing
  assert.equal(bad.status, 400);
  assert.match(await bad.text(), /find/);
  assert.equal((await run("p1", "edit_text", { key: "introduction", find: "zzzz-no-such-text", replace: "x" })).status, 404);
  const outline = await run("p1", "get_outline", {});
  assert.equal(outline.status, 200);
  assert.ok(JSON.parse(await outline.text()).length > 0);
});

test("new paper: blank for the caller, refused without a code, bad .docx rejected without using a slot", async () => {
  assert.equal(await status("/api/papers", undefined, { method: "POST" }), 401);
  assert.equal(await status("/api/papers?from=docx", C, { method: "POST", body: "not a zip" }), 400);
  const imported = await api("/api/papers?from=html", C, { method: "POST", body: "<html><head><title>Imported one</title></head><body><section><h1>S</h1><p>Hi</p></section></body></html>" });
  assert.equal(imported.status, 200);
  const importedId = await imported.text();
  assert.ok((await (await api(`/api/papers/${importedId}`, C)).text()).includes("Imported one"));
  assert.equal((await api(`/api/papers/${importedId}`, C, { method: "DELETE" })).status, 200);
  const r = await api("/api/papers", C, { method: "POST" });
  assert.equal(r.status, 200);
  const id = await r.text();
  assert.deepEqual((await (await api("/api/papers", C)).json() as { papers: { id: string }[] }).papers.map((p) => p.id), [id]);
  assert.equal(await status(`/api/papers/${id}`, A), 404); // someone else's
});

test("an email and password sign a person in, and others can share a paper with them by email", async () => {
  const signin = (email: string, password: string) => fetch(U + "/api/login", { method: "POST", body: JSON.stringify({ email, password }) });
  assert.equal((await signin("dana@example.org", "wrong")).status, 401); // no such account
  addUser("dana@example.org", "dana-password", "Dana");
  assert.equal((await signin("dana@example.org", "wrong")).status, 401);
  const r = await signin("Dana@Example.org", "dana-password");
  assert.equal(r.status, 200);
  const { token, name } = await r.json() as { token: string; name: string };
  assert.equal(name, "Dana");
  assert.equal(await status("/api/papers", "wses_forged"), 401);
  assert.equal((await (await api("/api/papers", token)).json() as { name: string }).name, "Dana");
  assert.equal(await status("/api/papers/p1", token), 404); // signed in, but not shared yet
  assert.equal((await post("/api/papers/p1/members", A, { user: "DANA@example.org" })).status, 200); // case-insensitive email
  assert.equal(await status("/api/papers/p1", token), 200);
  assert.equal((await api("/api/logout", token, { method: "POST" })).status, 200);
  assert.equal(await status("/api/papers", token), 401); // signed out
});

test("named versions: saved with who and when, readable by people with access, restorable as Yjs state", async () => {
  assert.equal((await post("/api/papers/p1/versions", B, { label: "x" })).status, 404); // a stranger can't tell it exists
  assert.equal((await post("/api/papers/p1/versions", A, { label: "  " })).status, 400);
  assert.equal(await status("/api/papers/p1/versions"), 401);
  assert.equal((await post("/api/papers/p1/versions", A, { label: "First draft" })).status, 201);
  const list = await (await api("/api/papers/p1/versions", A)).json() as { id: number; label: string; actor: string; kind: string; at: number }[];
  assert.equal(list.length, 1);
  assert.deepEqual([list[0].label, list[0].actor, list[0].kind], ["First draft", "Alice", "human"]);
  assert.ok(Math.abs(list[0].at - Date.now()) < 60_000);
  assert.equal(await status(`/api/papers/p1/versions/${list[0].id}`, B), 404);
  const bytes = new Uint8Array(await (await api(`/api/papers/p1/versions/${list[0].id}`, A)).arrayBuffer());
  const d = new Y.Doc(); Y.applyUpdate(d, bytes);
  assert.ok(d.getXmlFragment("prosemirror").length > 0); // a real copy of the paper
  assert.equal(await status("/api/papers/p1/versions/99999", A), 404);
});

test("a history row opens into the paper before its first change and after its last", async () => {
  claimPaper("p2", ownerOf("alice@x.test"));
  const e = new Y.Doc(), who = { actor: "Bob", kind: "human" as const };
  e.on("update", (u: Uint8Array) => logChange("p2", who, u));
  e.transact(() => seedIfEmpty(e, "Bob"));
  const n = e.getXmlFragment("prosemirror").length;
  const [r0] = history("p2");
  e.transact(() => { e.getXmlFragment("prosemirror").push([new Y.XmlElement("section")]); }); // Bob's later edit
  const row = history("p2")[0];
  assert.ok(row.lastId > r0.lastId);
  const get = async (code: string, from: number, to: number) => api(`/api/papers/p2/diff?from=${from}&to=${to}`, code);
  assert.equal((await get(B, row.lastId, row.lastId)).status, 404);
  assert.equal((await get(A, 0, 1)).status, 400);
  const d = await (await get(A, row.lastId, row.lastId)).json() as { before: string; after: string };
  const len = (b64: string) => { const y = new Y.Doc(); Y.applyUpdate(y, Buffer.from(b64, "base64")); return y.getXmlFragment("prosemirror").length; };
  assert.deepEqual([len(d.before), len(d.after)], [n, n + 1]);
});

test("a version name can't be reused on the same paper", async () => {
  assert.equal((await post("/api/papers/p1/versions", A, { label: "Dup" })).status, 201);
  assert.equal((await post("/api/papers/p1/versions", A, { label: "dup" })).status, 409);
});

test("saving the same version name at once keeps exactly one", async () => {
  const rs = await Promise.all(Array.from({ length: 6 }, () => post("/api/papers/p1/versions", A, { label: "Racer" })));
  assert.deepEqual(rs.map((r) => r.status).sort(), [201, 409, 409, 409, 409, 409]);
});

test("import preview converts a zipped LaTeX project without creating a paper, and needs a sign-in", async () => {
  const { zip } = await import("../../web/lib/zip.ts");
  const body = zip([{ name: "p/m.tex", data: new TextEncoder().encode("\\documentclass{article}\\title{Hi}\\begin{document}\\section{A}Text.\\end{document}") }]);
  const send = (code?: string, from = "latex") => fetch(`${U}/api/import-preview?from=${from}`, { method: "POST", headers: code ? { "X-Writ-Session": code } : {}, body });
  assert.equal((await send()).status, 401);
  assert.equal((await send(A, "nope")).status, 400);
  const r = await send(A);
  assert.equal(r.status, 200);
  const j = await r.json() as { html: string; source: { kind: string; body: string } };
  assert.match(j.html, /<title>Hi<\/title>/);
  assert.equal(j.source.kind, "text");
  assert.match(j.source.body, /\\begin\{document\}/);
});

test("extension routes and models run only for people who may open the paper, on the stored paper", async () => {
  assert.deepEqual(await (await api("/api/models")).json(), []); // not signed in
  assert.deepEqual(await (await api("/api/models", A)).json(), [{ id: "house", label: "House model" }]); // "Staff only" is not offered to Alice
  assert.equal((await post("/api/papers/p1/models/staff", A, { instruction: "hi" })).status, 404); // and does not exist for her
  assert.equal((await post("/api/papers/p1/x/echo", "", {})).status, 401);
  assert.equal((await post("/api/papers/p1/x/echo", B, {})).status, 404); // not shared with Bob
  assert.equal((await post("/api/papers/p1/x/nope", A, {})).status, 404);
  assert.deepEqual(await (await post("/api/papers/p1/x/echo", A, { a: 1 })).json(), { who: "alice@x.test", member: ownerOf("alice@x.test"), body: { a: 1 }, hasPaper: true });
  assert.equal((await post("/api/papers/p1/x/echo", A, { fail: 402 })).status, 402);
  assert.equal((await post("/api/papers/p1/x/echo", A, { fail: 500 })).status, 500);
  assert.equal((await api("/api/papers/p1/x/echo", A, { method: "POST", body: "{" })).status, 400);
  assert.equal((await api("/api/papers/p1/x/echo", A, { method: "POST", body: "x".repeat((1 << 20) + 1) })).status, 413);
  assert.deepEqual(await (await post("/api/papers/p1/models/house", A, { instruction: "hi", history: [{ role: "user", text: "a" }] })).json(), { raw: "alice@x.test|true|hi|1", model: "m1" });
  assert.equal((await post("/api/papers/p1/models/house", A, { instruction: "hi", history: [{ role: "system", text: "x" }] })).status, 400);
  assert.equal((await post("/api/papers/p1/models/house", A, {})).status, 400); // no instruction
});

test("history filters narrow what a person sees", async () => {
  logChange("p1", { actor: "Alice", kind: "human" }, new Uint8Array([0, 0]));
  assert.ok(((await (await api("/api/papers/p1/history", A)).json()) as unknown[]).length > 0);
  assert.equal((await post("/api/papers/p1/members", A, { user: "bob@x.test", role: "viewer" })).status, 200);
  assert.deepEqual(await (await api("/api/papers/p1/history", B)).json(), []); // the filter hides it all from Bob
  const [m] = await (await api("/api/papers/p1/members", A)).json() as { id: string }[];
  assert.equal(await status(`/api/papers/p1/members/${m.id}`, A, { method: "DELETE" }), 200);
});
