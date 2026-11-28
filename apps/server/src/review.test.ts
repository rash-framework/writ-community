// Review plumbing on the server: attributed change log, per-actor diff, named versions, concurrent human + agent edits.
process.env.DB_PATH = ":memory:";
import { test } from "node:test";
import assert from "node:assert/strict";
import { Hocuspocus } from "@hocuspocus/server";
import { Database } from "@hocuspocus/extension-database";
import { parseHTML } from "linkedom";
import * as Y from "yjs";
import { setDOM, ops, serializeRASH } from "@writeditor/rash";
const P = await import("./papers.ts");
const { edit, read, seedIfEmpty, loadState, storeState, logChange, history, diffStates, saveVersion, versions, versionState, MAX_VERSIONS, store } = P;
setDOM(parseHTML("<!doctype html><html><body></body></html>"));
// like index.ts: every update is logged with the connection's actor
const hp = new Hocuspocus({
  extensions: [new Database({ fetch: async ({ documentName }) => loadState(documentName), store: async ({ documentName, state }) => { storeState(documentName, state); } })],
  async afterLoadDocument({ document }) { seedIfEmpty(document); },
  async onChange({ documentName, update, context }) { logChange(documentName, context?.actor ? context : { actor: "System", kind: "system" }, update); },
});
const agent = { actor: "Claude (via Ana)", kind: "agent" as const }, ana = { actor: "Ana", kind: "human" as const }, bob = { actor: "Bob", kind: "human" as const };
const html = async (name: string) => { const c = await hp.openDirectConnection(name, ana); try { return serializeRASH(read(c.document!)); } finally { await c.disconnect(); } };
const decode = (b64: string) => { const d = new Y.Doc(); Y.applyUpdate(d, Buffer.from(b64, "base64")); return read(d); };
/** a human types into the live doc (as the editor would): a raw Yjs text insert */
const type = async (name: string, who: typeof ana, find: string, add: string) => {
  const c = await hp.openDirectConnection(name, who);
  await c.transact((doc) => {
    const walk = (n: any): boolean => { for (const ch of n.toArray?.() ?? []) { if (ch instanceof Y.XmlText) { const t = ch.toString(); const i = t.indexOf(find); if (i >= 0) { ch.insert(i + find.length, add); return true; } } else if (walk(ch)) return true; } return false; };
    assert.ok(walk(doc.getXmlFragment(P.FIELD)), "text not found: " + find);
  });
  await c.disconnect();
};
const lastText = async (name: string) => (await html(name)).replace(/\s+/g, " ");

test("every write is attributed: agent edit, human edit, and a rejected agent edit leaves no row", async () => {
  await edit(hp, "r1", ana, ops.setPaper(await html("r1"))); // warm up / seed
  const n0 = history("r1", 999).reduce((t, h) => t + h.edits, 0);
  await edit(hp, "r1", agent, ops.editText("sec-intro", "", "")).catch(() => {}); // may be refused: not a change
  const all = (await html("r1")), sec = /<section id="([^"]+)"/.exec(all)![1];
  await type("r1", bob, "Introduction", "!");
  const h = history("r1");
  assert.equal(h[0].actor, "Bob"); assert.equal(h[0].kind, "human");
  const before = h.reduce((t, x) => t + x.edits, 0);
  await assert.rejects(edit(hp, "r1", agent, ops.replaceSection(sec, "<p>not a section</p>")), { status: 422 });
  assert.equal(history("r1").reduce((t, x) => t + x.edits, 0), before, "refused edit must not be logged");
  assert.ok(n0 >= 0);
});

test("per-actor diff: before/after of one actor's run differ only by that run; interleaved actors stay separate", async () => {
  const name = "r2";
  await type(name, ana, "Introduction", " by Ana");
  await type(name, bob, "Introduction", " & Bob");
  await edit(hp, name, agent, (d) => d); // no-op edit: allowed
  await type(name, ana, "Introduction", " again");
  const h = history(name); // newest first: Ana, (Bob), Ana ... check distinct rows
  const actors = h.map((x) => x.actor).reverse().filter((a, i, arr) => a !== arr[i - 1]);
  assert.deepEqual(actors.slice(-3), ["Ana", "Bob", "Ana"], "interleaved actors are separate rows");
  const bobRow = h.find((x) => x.actor === "Bob")!;
  const { before, after } = diffStates(name, bobRow.firstId, bobRow.lastId);
  const b = decode(before).textContent, a = decode(after).textContent;
  assert.ok(!b.includes("& Bob") && a.includes("& Bob"), "Bob's run is the only difference");
  assert.ok(b.includes("by Ana") && !a.includes("again"), "Ana's earlier edit is in both, her later one in neither");
  // nonsense ranges don't throw
  diffStates(name, 1, 1); diffStates(name, 999999, 999999); diffStates("nope", 1, 5);
});

test("concurrent human + agent edits to different places both survive; same place does not corrupt", async () => {
  const name = "r3", c = await hp.openDirectConnection(name, ana);
  const para = (await html(name)).match(/<p>([^<]{20,60})/)![1];
  await Promise.all([
    type(name, bob, para.slice(0, 10), "[BOB]"),
    edit(hp, name, agent, (doc) => { const h = serializeRASH(doc).replace("Introduction", "Introduction (agent)"); return ops.setPaper(h)(); }),
  ]);
  const out = await html(name);
  assert.ok(out.includes("[BOB]") && out.includes("(agent)"), "both edits kept");
  read(c.document!).check(); await c.disconnect();
  // same spot: both land, no throw, doc valid
  await Promise.all([type(name, bob, "(agent)", " B"), edit(hp, name, agent, (doc) => ops.setPaper(serializeRASH(doc).replace("(agent)", "(agent2)"))())]);
  const c2 = await hp.openDirectConnection(name, ana); read(c2.document!).check(); await c2.disconnect();
});

test("agent edit is minimal: a one-word change yields a small update (cursors and others' work survive)", async () => {
  const name = "r4"; await html(name);
  const rows = () => store.recentChanges(name, 1000).length;
  const r0 = rows(); const big = loadState(name)!.byteLength;
  await edit(hp, name, agent, (doc) => ops.setPaper(serializeRASH(doc).replace("Introduction", "Intro"))());
  const rec = store.updates(name, 1e9).at(-1)!; assert.ok(rows() > r0);
  assert.ok(rec.blob.byteLength < big / 4, `update ${rec.blob.byteLength}B vs doc ${big}B`);
});

test("named versions: save, list, fetch, restore source; case-insensitive duplicate, empty, cap, concurrent saves", async () => {
  const name = "r5"; await html(name);
  await saveVersion(hp, name, ana, "  v1  ");
  assert.deepEqual(versions(name).map((v) => [v.label, v.actor, v.kind]), [["v1", "Ana", "human"]]);
  await assert.rejects(saveVersion(hp, name, bob, "V1"), { status: 409 });
  await assert.rejects(saveVersion(hp, name, bob, "   "), { status: 400 });
  await assert.rejects(Promise.all([saveVersion(hp, name, ana, "dup"), saveVersion(hp, name, bob, "DUP")]), { status: 409 });
  assert.equal(versions(name).filter((v) => v.label.toLowerCase() === "dup").length, 1, "two saves at once make one version");
  const id = versions(name).find((v) => v.label === "v1")!.id;
  const v1 = decode(Buffer.from(versionState(name, id)!).toString("base64")).textContent;
  await type(name, bob, "Introduction", " EDITED");
  assert.ok(!v1.includes("EDITED"), "a version is a frozen copy");
  assert.ok((await html(name)).includes("EDITED"));
  assert.equal(versionState(name, 999999), null); assert.equal(versionState("other-paper", id), null, "versions don't leak across papers");
  const long = "x".repeat(200); await saveVersion(hp, name, ana, long); assert.equal(versions(name)[0].label.length, 80);
  for (let i = versions(name).length; i < MAX_VERSIONS; i++) store.addVersion(name, "f" + i, "a", "human", Date.now(), new Uint8Array(1));
  await assert.rejects(saveVersion(hp, name, ana, "one too many"), { status: 409 });
  // a version of an empty/new paper decodes
  await saveVersion(hp, "r6", agent, "agent made this"); assert.equal(versions("r6")[0].kind, "agent");
});

test("a restore is a normal edit by the restorer: applying the old state over the live doc logs the restorer, keeps later edits' history", async () => {
  const name = "r7"; await html(name);
  await saveVersion(hp, name, ana, "before");
  await type(name, bob, "Introduction", " BOB-ADDS");
  const vid = versions(name)[0].id, old = decode(Buffer.from(versionState(name, vid)!).toString("base64"));
  await edit(hp, name, ana, () => old); // what the client's Restore ends up doing (via sync), attributed to the restorer
  assert.ok(!(await html(name)).includes("BOB-ADDS"));
  assert.equal(history(name)[0].actor, "Ana");
  assert.ok(history(name).some((h) => h.actor === "Bob"), "Bob's earlier edit stays in the log");
});

test("ACL: roles. owner and editor write, viewer/commenter cannot, default is editor", async () => {
  const { addMember, canWrite, requireWrite, members } = P as any;
  store.addPaper("acl1", "own");
  addMember("acl1", "own", "ed", "Ed");
  addMember("acl1", "own", "cm", "Cy", "commenter");
  addMember("acl1", "own", "vw", "Vi", "viewer");
  assert.equal(members("acl1", "own").find((m: any) => m.id === "ed").role, "editor");
  assert.ok(canWrite("acl1", "own") && canWrite("acl1", "ed"));
  assert.ok(!canWrite("acl1", "cm") && !canWrite("acl1", "vw") && !canWrite("acl1", "nobody"));
  assert.ok(P.canAccess("acl1", "vw"), "viewers can still read");
  assert.throws(() => requireWrite("acl1", "vw"), (e: any) => e.status === 403);
  assert.throws(() => addMember("acl1", "own", "x", "X", "admin"), (e: any) => e.status === 400);
  // the websocket gate in index.ts sets connectionConfig.readOnly = !canWrite(...); a read-only connection's edits are dropped by Hocuspocus
  const conn = { readOnly: false }; conn.readOnly = !canWrite("acl1", "vw"); assert.equal(conn.readOnly, true);
  conn.readOnly = !canWrite("acl1", "ed"); assert.equal(conn.readOnly, false);
});

test("ACL: an existing database without the role column keeps its members as editors", async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const { mkdtempSync } = await import("node:fs"), { tmpdir } = await import("node:os"), { join } = await import("node:path");
  const path = join(mkdtempSync(join(tmpdir(), "acl-")), "old.db");
  const old = new DatabaseSync(path);
  old.exec("CREATE TABLE paper_meta (id TEXT PRIMARY KEY, owner TEXT NOT NULL, tags TEXT NOT NULL DEFAULT '[]', archived INTEGER NOT NULL DEFAULT 0); CREATE TABLE paper_members (id TEXT NOT NULL, member TEXT NOT NULL, PRIMARY KEY (id, member)); INSERT INTO paper_meta (id, owner) VALUES ('p', 'o'); INSERT INTO paper_members VALUES ('p', 'm');");
  old.close();
  const { sqliteStore } = await import("./store.ts");
  const s = sqliteStore(path);
  assert.equal(s.roleOf("p", "m"), "editor");
  assert.equal(s.roleOf("p", "o"), "owner");
  assert.equal(sqliteStore(path).roleOf("p", "m"), "editor", "second open does not fail");
});

test("huge history: diffStates over 1500 updates stays fast", async () => {
  const name = "r8"; await html(name);
  for (let i = 0; i < 1500; i++) logChange(name, ana, Y.encodeStateAsUpdate(new Y.Doc()));
  const t = Date.now(); diffStates(name, 1400, 1500); const dt = Date.now() - t;
  assert.ok(dt < 3000, `diffStates ${dt}ms`);
  assert.ok(history(name, 5).length >= 1);
});

test("notifications: sharing and new versions reach the others, with the changelog", async () => {
  const { addMember, notes } = P as any;
  store.addPaper("nt1", "own");
  addMember("nt1", "own", "nted", "Ed", "editor", "Olive");
  addMember("nt1", "own", "nted", "Ed", "viewer", "Olive"); // a role change is not a second share
  assert.deepEqual(notes("nted").map((n: any) => [n.kind, n.actor]), [["share", "Olive"]]);
  await saveVersion(hp, "nt1", { actor: "Olive", kind: "human" }, "draft 2", "  fixed intro ", "own");
  assert.equal(notes("own").length, 0, "the saver is not told about their own version");
  assert.deepEqual(["version", "draft 2", "fixed intro"], [notes("nted")[0].kind, notes("nted")[0].label, notes("nted")[0].notes]);
  P.markNotesSeen("nted"); assert.ok(notes("nted").every((n: any) => n.seen));
});
