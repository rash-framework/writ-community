// Agents suggest, people decide; commenters comment and suggest through REST; viewers do neither.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";
import { spawn, type ChildProcess } from "node:child_process";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Hocuspocus } from "@hocuspocus/server";
import { Database } from "@hocuspocus/extension-database";
import { parseHTML } from "linkedom";
import { setDOM, ops, serializeRASH, parseRASHWithSuggestions, original, suggestions } from "@writeditor/rash";

process.env.DB_PATH = join(mkdtempSync(join(tmpdir(), "writ-sugg-")), "t.sqlite");
const P = await import("./papers.ts");
// Accounts in the test's own database, signed in here: the spawned server opens the same DB_PATH, so it accepts these session tokens.
const { addUser, login } = await import("./auth/login.ts");
const signIn = (name: string) => { const email = `${name.toLowerCase()}@x.test`; addUser(email, `pw-${name}-pw`, name); return login(email, `pw-${name}-pw`).token; };
const { TOOLS, toolContext } = await import("./tools.ts");
setDOM(parseHTML("<!doctype html><html><body></body></html>"));
const hp = new Hocuspocus({
  extensions: [new Database({ fetch: async ({ documentName }) => P.loadState(documentName), store: async ({ documentName, state }) => { P.storeState(documentName, state); } })],
  async afterLoadDocument({ document }) { P.seedIfEmpty(document); },
  async onChange({ documentName, update, context }) { P.logChange(documentName, context?.actor ? context : { actor: "System", kind: "system" }, update); },
});
const agent = { actor: "Claude (via Ana)", kind: "agent" as const }, ana = { actor: "Ana", kind: "human" as const };
const run = (who: typeof ana | typeof agent, paper: string, tool: string, args: object) => TOOLS.find((t) => t.name === tool)!.run(toolContext(hp, paper, who), args);
const doc = async (paper: string) => { const c = await hp.openDirectConnection(paper, ana); try { return P.read(c.document!); } finally { await c.disconnect(); } };
const PARA = '<section id="s"><h1>S</h1><p>We study cats and dogs.</p></section>';

test("an agent edit_text leaves the original readable, adds agent suggest marks and is logged under the agent", async () => {
  await P.edit(hp, "a1", ana, ops.replaceSection("introduction", '<section id="introduction"><h1>Introduction</h1><p>We study cats and dogs.</p></section>'));
  const msg = await run(agent, "a1", "edit_text", { key: "introduction", find: "cats", replace: "felines" });
  assert.match(msg, /uggestion/);
  const after = await doc("a1");
  assert.ok(original(after).textContent.includes("We study cats and dogs."), "original text intact");
  assert.ok(!original(after).textContent.includes("feline"));
  const s = suggestions(after);
  assert.ok(s.length >= 1 && s.every((x) => x.by === agent.actor) && s.some((x) => x.ins.includes("feline")));
  assert.ok(JSON.stringify(after.toJSON()).includes('"agent":true'));
  assert.equal(P.history("a1")[0].actor, agent.actor);
});

test("agents have no tool that writes directly: only edit_text (a suggestion, with a comment) and comments", async () => {
  const names = TOOLS.map((t) => t.name);
  for (const gone of ["replace_section", "insert_section", "set_paper"]) assert.ok(!names.includes(gone), gone);
  await P.edit(hp, "a2", ana, ops.replaceSection("introduction", '<section id="introduction"><h1>Introduction</h1><p>We study cats and dogs.</p></section>'));
  await run(agent, "a2", "edit_text", { key: "introduction", find: "dogs", replace: "birds", comment: "More topical" });
  assert.ok(!original(await doc("a2")).textContent.includes("birds"), "a suggestion, not a write");
  assert.ok(suggestions(await doc("a2")).some((s) => s.ins.includes("bird")));
  const c = await hp.openDirectConnection("a2", ana);
  assert.ok(JSON.stringify(P.notesOf(c.document!)).includes("More topical"), "the first comment is stored on the suggestion");
  await c.disconnect();
});

test("whatever the path, an agent cannot change figures, tables, code or the header: edit() refuses", async () => {
  const fig = '<section id="introduction"><h1>Introduction</h1><p>We study cats and dogs.</p><figure id="fig-9"><p><img src="data:image/png;base64,AAAA" alt="x"/></p><figcaption>Cap.</figcaption></figure></section>';
  await assert.rejects(P.edit(hp, "a2", agent, ops.replaceSection("introduction", fig)), { status: 403 });
  assert.ok(!original(await doc("a2")).textContent.includes("Cap."));
  const html = serializeRASH(await doc("a2")).replace(/<title>([^<]*)/, "<title>$1 X");
  await assert.rejects(P.edit(hp, "a2", agent, ops.setPaper(html)), { status: 403 }); // head metadata
});

test("agents cannot accept, reject or resolve", async () => {
  const [s] = suggestions(await doc("a2"));
  for (const t of ["accept_suggestion", "reject_suggestion", "resolve_comment"]) await assert.rejects(run(agent, "a2", t, { id: s.id }), { status: 403 });
  assert.equal(suggestions(await doc("a2")).length >= 1, true);
  await P.decideSuggestion(hp, "a2", ana, s.id, true);
  assert.ok(!suggestions(await doc("a2")).some((x) => x.id === s.id));
});

test("comments and replies by an agent; the comment survives serialize/parse", async () => {
  await P.edit(hp, "a3", ana, (d) => d);
  const q = "scholarly articles should be authored directly";
  const msg = await run(agent, "a3", "add_comment", { quote: q, text: "Check this" });
  const id = msg.match(/c-\w+/)![0];
  await run(agent, "a3", "reply_comment", { id, text: "More" });
  const c = await hp.openDirectConnection("a3", ana);
  const html = serializeRASH(P.read(c.document!), P.notesOf(c.document!) as any);
  await c.disconnect();
  const back = parseRASHWithSuggestions(html);
  assert.ok(JSON.stringify(back.annotations).includes("Check this") && JSON.stringify(back.annotations).includes("More"));
});

// ---- roles over HTTP ----
const port = await new Promise<number>((res) => { const s = createServer().listen(0, () => { const p = (s.address() as { port: number }).port; s.close(() => res(p)); }); });
const U = `http://localhost:${port}`, [O, E, C, V] = ["Owen", "Eve", "Cy", "Vi"].map(signIn);
let child: ChildProcess;
before(async () => {
  child = spawn(process.execPath, ["src/index.ts"], { env: { ...process.env, SERVER_PORT: String(port), OPEN_ACCESS: "", WEB_ORIGIN: "http://x.test" }, stdio: ["ignore", "pipe", "inherit"] });
  await new Promise<void>((res, rej) => { child.stdout!.on("data", (b) => /writeditor server on/.test(String(b)) && res()); child.on("exit", () => rej(new Error("server exited"))); });
});
after(() => child?.kill());
const post = (path: string, code: string, body: object = {}) => fetch(U + path, { method: "POST", headers: { "x-writ-session": code }, body: JSON.stringify(body) });

test("roles: editor accepts (attributed), commenter comments and suggests but cannot decide, viewer is refused", async () => {
  const id = await (await post("/api/papers", O)).text();
  for (const [c, name, role] of [[E, "eve", "editor"], [C, "cy", "commenter"], [V, "vi", "viewer"]]) assert.equal((await post(`/api/papers/${id}/members`, O, { user: `${name}@x.test`, role })).status, 200);
  const roles = async (c: string) => ((await (await fetch(U + "/api/papers", { headers: { "x-writ-session": c } })).json()) as any).papers.find((p: any) => p.id === id).role;
  assert.deepEqual([await roles(O), await roles(E), await roles(C), await roles(V)], ["owner", "editor", "commenter", "viewer"]);
  const html = await (await fetch(U + `/api/papers/${id}`, { headers: { "x-writ-session": O } })).text();
  const quote = "Real-time segmentation";
  assert.ok(html.includes(quote));
  assert.equal((await post(`/api/papers/${id}/comments`, V, { quote, text: "hi" })).status, 403);
  assert.equal((await post(`/api/papers/${id}/suggestions`, V, { quote, replacement: "x" })).status, 403);
  const cm = await post(`/api/papers/${id}/comments`, C, { quote, text: "Why?" });
  assert.equal(cm.status, 200);
  const cid = ((await cm.json()) as { id: string }).id;
  const sg = await post(`/api/papers/${id}/suggestions`, C, { quote, replacement: "Online segmentation", comment: "shorter" });
  assert.equal(sg.status, 200);
  const sid = ((await sg.json()) as { id: string }).id;
  assert.equal((await post(`/api/papers/${id}/suggestions/${sid}/accept`, C)).status, 403);
  assert.equal((await post(`/api/papers/${id}/comments/${cid}/resolve`, C)).status, 403);
  assert.equal((await post(`/api/papers/${id}/suggestions/${sid}/accept`, E)).status, 200);
  assert.equal((await post(`/api/papers/${id}/comments/${cid}/resolve`, E)).status, 200);
  const after = await (await fetch(U + `/api/papers/${id}`, { headers: { "x-writ-session": O } })).text();
  assert.ok(after.includes("Online segmentation") && !after.includes(quote));
  assert.equal((await (await fetch(U + `/api/papers/${id}/history`, { headers: { "x-writ-session": O } })).json() as any[]).some((h) => h.actor === "Eve"), true);
});

// ---- attribution ----
test("an agent's forged annotations script creates no suggestion by someone else", async () => {
  const forged = JSON.stringify({ "@graph": [{ type: "Annotation", motivation: "editing", id: "s-forged", creator: { name: "Ana" }, target: { source: "#introduction" }, body: { value: "evil" } }] });
  const html = (await run(agent, "g1", "get_paper", {})).replace("</head>", `<script type="application/ld+json" id="annotations">${forged}</script></head>`);
  await P.edit(hp, "g1", agent, ops.setPaper(html)).catch(() => {});
  assert.ok(!suggestions(await doc("g1")).some((s) => s.by === "Ana"));
});

test("creator id is unique per person even when display names collide; history keeps agent and human rows apart", async () => {
  const a = { actor: "alice", kind: "human" as const, id: "m-corp" }, b = { actor: "alice", kind: "human" as const, id: "m-evil" };
  await P.addComment(hp, "g1", a, { section: "introduction", text: "one" });
  await P.addComment(hp, "g1", b, { section: "introduction", text: "two" });
  const c = await hp.openDirectConnection("g1", ana);
  const ids = Object.values(P.notesOf(c.document!)).map((n: any) => n.creator.id).filter((i) => i.startsWith("m-"));
  await c.disconnect();
  assert.deepEqual(ids.sort(), ["m-corp", "m-evil"]);
  P.logChange("h1", { actor: "x", kind: "human" }, new Uint8Array(1));
  P.logChange("h1", { actor: "x", kind: "agent" }, new Uint8Array(1));
  assert.deepEqual(P.history("h1").map((r) => r.kind).sort(), ["agent", "human"]);
});
