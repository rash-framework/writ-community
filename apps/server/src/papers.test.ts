process.env.DB_PATH = ":memory:";
process.env.MAX_PAPERS = "3";
import { test } from "node:test";
import assert from "node:assert/strict";
import { Hocuspocus } from "@hocuspocus/server";
import { parseHTML } from "linkedom";
import * as Y from "yjs";
import { setDOM, outline, byline, serializeRASH } from "@writeditor/rash";
import { Database } from "@hocuspocus/extension-database";
const { createPaper, edit, read, seedIfEmpty, migrateHeader, FIELD, logChange, history, loadState, storeState, claimPaper, hasPaper, store, canAccess, deletePaper, addMember, members, removeMember, setMeta, listPapers, ownerOf, primeNotes, notifyNotes } = await import("./papers.ts");
const { newAgentKey, agentKeyOwner } = await import("./auth/keys.ts");
const { addUser, login, sessionOf, logout, seedAdmin } = await import("./auth/login.ts");

const { ops } = await import("@writeditor/rash");
setDOM(parseHTML("<!doctype html><html><body></body></html>"));
const hp = new Hocuspocus({
  extensions: [new Database({ fetch: async ({ documentName }) => loadState(documentName), store: async ({ documentName, state }) => { storeState(documentName, state); } })],
  async afterLoadDocument({ document }) { seedIfEmpty(document); },
});
const agent = { actor: "test-agent", kind: "agent" as const };
const sections = async (name: string) => {
  const c = await hp.openDirectConnection(name, agent);
  try { return outline(read(c.document!)).map((i) => i.text); } finally { await c.disconnect(); }
};

test("agents edit sections by id; bad edits are rejected without touching the paper", async () => {
  await edit(hp, "p1", { actor: "Ann", kind: "human" }, ops.replaceSection("method", '<section id="method"><h1>Approach</h1><p>x</p></section>'));
  await edit(hp, "p1", { actor: "Ann", kind: "human" }, ops.insertSection('<section id="r"><h1>Results</h1></section>', "method"));
  const before = await sections("p1");
  assert.deepEqual(before.filter((t) => !t.startsWith("The HTML")), ["Abstract", "Introduction", "Contributions", "Approach", "Results", "References"]);
  await assert.rejects(edit(hp, "p1", agent, ops.replaceSection("nope", "<section><h1>x</h1></section>")), { status: 404 });
  await assert.rejects(edit(hp, "p1", agent, ops.replaceSection("method", "<p>not a section</p>")), { status: 422 });
  assert.deepEqual(await sections("p1"), before);
});

test("old papers get the new header: subtitle and keywords added, text bylines become author nodes", () => {
  const ydoc = new Y.Doc();
  seedIfEmpty(ydoc);
  const frag = ydoc.getXmlFragment(FIELD);
  frag.delete(3, 1); // the old header had no keywords...
  frag.delete(1, 1); // ...and no subtitle
  const authors = frag.get(1) as Y.XmlElement;
  authors.delete(0, authors.length);
  authors.insert(0, [new Y.XmlText("Jane Doe,  Li Wei")]);
  migrateHeader(ydoc);
  migrateHeader(ydoc); // already migrated: no-op
  assert.deepEqual(frag.toArray().slice(0, 5).map((n) => (n as Y.XmlElement).nodeName), ["title", "subtitle", "authors", "keywords", "headmeta"]);
  const doc = read(ydoc);
  doc.check();
  assert.deepEqual(byline(doc).authors.map((a) => a.name), ["Jane Doe", "Li Wei"]);
});

test("built-in login: valid emails, scrypt passwords, sessions that end", () => {
  assert.equal(store.accountCount(), 0); // a fresh database gets "admin" with a random password, once
  const pw = seedAdmin()!; assert.ok(pw.length >= 16); assert.equal(seedAdmin(), undefined);
  assert.throws(() => login("admin", "admin"), { status: 401 });
  assert.equal(sessionOf(login("Admin", pw).token)?.name, "Admin");
  addUser("admin", "a better password"); assert.throws(() => login("admin", "admin"), { status: 401 });
  assert.equal(store.account("admin")!.name, "Admin"); // a password change without a name keeps the name
  store.removeAccount("admin", ownerOf("admin"));
  assert.throws(() => seedAdmin("short"), { status: 400 }); // ADMIN_PASSWORD is checked like any password
  assert.equal(seedAdmin("preset password"), "preset password");
  assert.equal(sessionOf(login("admin", "preset password").token)?.name, "Admin");
  store.removeAccount("admin", ownerOf("admin"));
  for (const bad of ["", ".ana", "ana lima", "ana@lab", "a b@lab.org", `${"x".repeat(250)}@lab.org`, "<script>@x.io"])
    assert.throws(() => addUser(bad, "long enough"), { status: 400 }, bad);
  assert.throws(() => addUser("ana@lab.org", "short"), { status: 400 });
  addUser(" Ana@Lab.org ", "correct horse", "Ana Lima");
  assert.ok(!store.account("ana@lab.org")!.pass.includes("correct horse"));
  assert.throws(() => login("ana@lab.org", "wrong horse"), { status: 401 });
  assert.throws(() => login("nobody@lab.org", "correct horse"), { status: 401 }); // same answer as a wrong password
  const s = login("ANA@lab.org", "correct horse");
  assert.deepEqual({ ...sessionOf(s.token), exp: 0 }, { email: "ana@lab.org", name: "Ana Lima", exp: 0 });
  assert.equal(sessionOf(s.token, Date.now() + 31 * 864e5), undefined); // expired
  assert.equal(sessionOf(s.token.slice(0, -2) + "xx"), undefined);
  logout(s.token);
  assert.equal(sessionOf(s.token), undefined);
  const t = login("ana@lab.org", "correct horse").token;
  addUser("ana@lab.org", "new password"); // a password change signs everyone out
  assert.equal(sessionOf(t), undefined);
  for (let i = 0; i < 5; i++) assert.throws(() => login("ana@lab.org", "nope"), { status: 401 });
  assert.throws(() => login("ana@lab.org", "new password"), { status: 429 }); // locked after 5 misses, even with the right one
  addUser("bo@lab.org", "bo password");
  const b = login("bo@lab.org", "bo password").token;
  store.removeAccount("bo@lab.org", ownerOf("bo@lab.org"));
  assert.equal(sessionOf(b), undefined);
});

test("history folds consecutive edits per actor", () => {
  for (const a of ["ann", "ann", "bot", "ann"]) logChange("p2", { actor: a, kind: "human" }, new Uint8Array(1));
  assert.deepEqual(history("p2").map((h) => [h.actor, h.edits]), [["ann", 1], ["bot", 1], ["ann", 1], ["ann", 1]]); // the first edit (the paper's creation) is never folded into later ones
  for (const a of ["ann", "ann"]) logChange("p2", { actor: a, kind: "human" }, new Uint8Array(1));
  assert.deepEqual(history("p2").map((h) => h.edits), [3, 1, 1, 1]);
});

test("with MAX_PAPERS=3 each person owns at most 3 papers; others can't open or tag them", () => {
  for (const id of ["c1", "c2", "c3"]) claimPaper(id, "alice");
  claimPaper("c1", "alice"); // reopening is free
  assert.throws(() => claimPaper("c4", "alice"), { status: 403 });
  assert.throws(() => claimPaper("c1", "bob"), { status: 403 });
  assert.throws(() => setMeta("c1", "bob", { archived: true }), { status: 404 });
  assert.throws(() => setMeta("c1", "alice", { tags: ["a", "b", "c", "d", "e", "f"] }), { status: 400 });
  setMeta("c1", "alice", { tags: ["Journal", "Journal"], archived: true });
  storeState("c1", Y.encodeStateAsUpdate(new Y.Doc()));
  assert.deepEqual(listPapers("alice").map((p) => [p.id, p.tags, p.archived]), [["c1", ["Journal"], true]]);
  logChange("c1", { actor: "Ann", kind: "human" }, new Uint8Array(1));
  logChange("c1", { actor: "bot", kind: "agent" }, new Uint8Array(1));
  const c = listPapers("alice")[0];
  assert.deepEqual([c.edits, [...c.contributors].sort()], [2, ["Ann", "bot"]]);
  assert.deepEqual(c.authors, ["Ann"]); // people only, agents excluded
});

test("deleting a paper is owner-only and frees the slot", () => {
  assert.throws(() => deletePaper("c1", "bob"), { status: 404 });
  deletePaper("c1", "alice");
  assert.deepEqual(listPapers("alice"), []);
  claimPaper("c5", "alice"); // back under the cap
});

test("sharing by person: only the owner adds, members co-edit, removal and delete cut access", () => {
  claimPaper("s1", "dan");
  storeState("s1", Y.encodeStateAsUpdate(new Y.Doc()));
  assert.throws(() => claimPaper("s1", "bob"), { status: 403 });
  assert.throws(() => addMember("s1", "bob", "cy", "Cy"), { status: 404 }); // owner only
  assert.throws(() => addMember("s1", "dan", "dan", "Dan"), { status: 400 }); // not yourself
  addMember("s1", "dan", "bob", "Bob");
  addMember("s1", "dan", "cy", "Cy");
  addMember("s1", "dan", "bob", "Bob"); // adding twice is harmless
  assert.deepEqual(members("s1", "dan").map((m) => [m.id, m.name]), [["bob", "Bob"], ["cy", "Cy"]]);
  claimPaper("s1", "bob");
  assert.deepEqual(listPapers("bob").map((p) => [p.id, p.shared]), [["s1", true]]);
  assert.throws(() => setMeta("s1", "bob", { archived: true }), { status: 404 });
  assert.throws(() => deletePaper("s1", "bob"), { status: 404 });
  assert.throws(() => members("s1", "bob"), { status: 404 });
  removeMember("s1", "dan", "cy");
  assert.throws(() => claimPaper("s1", "cy"), { status: 403 }); // only Cy lost access
  claimPaper("s1", "bob");
  deletePaper("s1", "dan");
  storeState("s1", Y.encodeStateAsUpdate(new Y.Doc())); // a stale session writing back
  assert.deepEqual(listPapers("dan"), []);
  assert.equal(loadState("s1"), null);
});

test("concurrent edits from two people to different sections both survive", async () => {
  const [a, b] = await Promise.all([hp.openDirectConnection("conc", { actor: "Ann", kind: "human" }), hp.openDirectConnection("conc", { actor: "Bo", kind: "human" })]);
  await Promise.all([
    edit(hp, "conc", { actor: "Ann", kind: "human" }, ops.replaceSection("method", '<section id="method"><h1>Ann</h1><p>x</p></section>')),
    edit(hp, "conc", { actor: "Bo", kind: "human" }, ops.replaceSection("introduction", '<section id="introduction"><h1>Bo</h1><p>y</p></section>')),
  ]);
  const t = await sections("conc");
  assert.ok(t.includes("Ann") && t.includes("Bo"), t.join());
  await a.disconnect(); await b.disconnect();
});

test("a new paper's byline is its creator, not the template's placeholder", () => {
  const d = new Y.Doc();
  assert.equal(seedIfEmpty(d, 'Alice "A" <x>'), true);
  assert.equal(seedIfEmpty(d, "Bob"), false); // never reseeds
  assert.deepEqual(byline(read(d)).authors.map((a) => a.name), ['Alice "A" <x>']);
});

test("a deleted paper can't be re-claimed by a reconnecting tab; access is owner or member only", () => {
  claimPaper("g1", "erin");
  assert.ok(hasPaper("g1") && canAccess("g1", "erin") && !canAccess("g1", "fay") && !hasPaper("nope"));
  deletePaper("g1", "erin");
  assert.throws(() => claimPaper("g1", "erin"), { status: 404 });
  assert.equal(hasPaper("g1"), false);
});

test("edit_text changes one exact phrase and keeps the formatting around it", async () => {
  const ann = { actor: "Ann", kind: "human" as const }; // agents only suggest (see suggest.test.ts), so a person shows the direct path
  await edit(hp, "et", ann, ops.replaceSection("introduction", '<section id="introduction"><h1>Introduction</h1><p>We study <em>cats</em> and dogs. Cats win.</p></section>'));
  await edit(hp, "et", ann, ops.editText("introduction", "cats", "felines"));
  const c = await hp.openDirectConnection("et", agent);
  const html = serializeRASH(read(c.document!)); await c.disconnect();
  assert.match(html, /We study <em>felines<\/em> and dogs\. Cats win\./); // the em survived, "Cats" (capital) untouched
  await assert.rejects(edit(hp, "et", agent, ops.editText("introduction", "zebra", "x")), { status: 404 });
  await assert.rejects(edit(hp, "et", agent, ops.editText("introduction", "s", "x")), { status: 409 }); // ambiguous
});

test("an agent can't leave dangling links or duplicate ids; a person's edit isn't policed", async () => {
  const dangling = '<section id="introduction"><h1>Introduction</h1><p>See <a href="#fig-9">Figure 9</a>.</p></section>';
  await assert.rejects(edit(hp, "et", agent, ops.replaceSection("introduction", dangling)), { status: 422 });
  const dup = '<section id="introduction"><h1>Introduction</h1></section>';
  await assert.rejects(edit(hp, "et", agent, ops.insertSection(dup)), { status: 422 });
  await edit(hp, "et", { actor: "Ann", kind: "human" }, ops.replaceSection("introduction", dangling)); // humans can, the editor warns instead
});

test("an agent key belongs to one person and a new one revokes the old", () => {
  const k1 = newAgentKey("pa", "hal", "Hal");
  assert.deepEqual({ ...agentKeyOwner(k1) }, { paper: "pa", owner: "hal", name: "Hal" });
  assert.equal(agentKeyOwner("writ_nope"), undefined);
  const k2 = newAgentKey("pa", "hal", "Hal");
  assert.equal(agentKeyOwner(k1), undefined);
  assert.equal(agentKeyOwner(k2)?.owner, "hal");
});

test("edit_text refuses a match that crosses formatting instead of flattening it", async () => {
  await edit(hp, "mx", agent, ops.replaceSection("introduction", '<section id="introduction"><h1>Introduction</h1><p>We study <em>cats</em> and dogs.</p></section>'));
  await assert.rejects(edit(hp, "mx", agent, ops.editText("introduction", "cats and dogs", "pets")), { status: 409 });
  await edit(hp, "mx", agent, ops.editText("introduction", "and dogs", "and birds")); // inside one formatting run is fine
});

test("a deleted paper stays deleted across a restart (tombstone is stored)", () => {
  claimPaper("z1", "gus");
  deletePaper("z1", "gus");
  assert.ok(store.deletedIds().includes("z1"));
});

test("a person's id is random, stable, and unrelated to their code; old derived ids are migrated", async () => {
  const { createHash } = await import("node:crypto");
  const legacy = createHash("sha256").update("old-code").digest("hex").slice(0, 16);
  store.addPaper("legacy1", legacy); // written by the previous version
  store.addMember("legacy1", legacy, "Me");
  const id = ownerOf("old-code");
  assert.equal(ownerOf("old-code"), id); // stable
  assert.notEqual(id, ownerOf("other-code"));
  assert.notEqual(id, legacy);
  assert.ok(!createHash("sha256").update("old-code").digest("hex").startsWith(id)); // not derivable from the code
  assert.equal(store.owner("legacy1"), id); // the paper followed its owner to the new id
  assert.equal(store.members("legacy1")[0].id, id);
});

test("a blank paper has two dummy authors, keywords and one of each kind of block", async () => {
  const id = createPaper("owner", { actor: "Someone", kind: "human" });
  const c = await hp.openDirectConnection(id, agent);
  try {
    const doc = read(c.document!), html = serializeRASH(doc);
    assert.deepEqual(byline(doc).authors.map((a) => a.name), ["Ada Lovelace", "Alan Turing"]);
    assert.equal(doc.child(0).textContent, "HTML is all you need");
    for (const m of [/prism:keyword" content="More"/, /<figure id="fig-1">/, /<figure id="tab-1">\s*<table>/, /<ul>/, /<ol>/, /role="doc-biblioentry"/]) assert.match(html, m);
  } finally { await c.disconnect(); }
});

test("migrateHeader on a title-only fragment does not throw", () => {
  const d = new Y.Doc(), f = d.getXmlFragment(FIELD);
  f.insert(0, [new Y.XmlElement("title")]);
  migrateHeader(d);
  assert.ok(f.length >= 1);
});

test("agent keys: an expired key is refused", () => {
  const now = Date.now(), later = now + 31 * 864e5;
  const k = newAgentKey("pa", "exp1", "E", now);
  assert.equal(agentKeyOwner(k, now + 864e5)?.owner, "exp1");
  assert.equal(agentKeyOwner(k, later), undefined);
});

test("a websocket agent is always logged as (via <the person who connected>), whatever name it claims", async () => {
  const { agentName } = await import("./papers.ts");
  assert.equal(agentName("Claude", "Ana"), "Claude (via Ana)");
  assert.equal(agentName("Claude (via Bob)", "Ana"), "Claude (via Ana)");
  assert.equal(agentName("Claude (opus, via Bob)", "Ana"), "Claude (via Ana)");
  assert.equal(agentName("Bob\nforged log line", "Ana"), "Bob forged log line (via Ana)");
  assert.equal(agentName("", "Ana"), "Agent (via Ana)");
});

test("a new comment or reply notifies everyone else on the paper, once; comments already there notify nobody", () => {
  claimPaper("n1", "own"); addMember("n1", "own", "ed", "Ed"); addMember("n1", "own", "cm", "Cm", "commenter");
  const ydoc = new Y.Doc(), map = ydoc.getMap("annotations"), ann = (motivation: string, value: string) => ({ motivation, body: { value }, creator: { name: "forged" } });
  map.set("c-old", ann("commenting", "old"));
  primeNotes("n1", ydoc);
  const inbox = (m: string) => store.notes(m).filter((n) => n.paper === "n1" && n.kind !== "share").map((n) => `${n.kind}:${n.actor}:${n.notes}`);
  notifyNotes("n1", ydoc, { actor: "Ed", kind: "human", id: "ed" });
  assert.deepEqual(inbox("own"), [], "nothing new");
  map.set("c-1", ann("commenting", "fix this")); map.set("x-1", ann("other", "not a note"));
  notifyNotes("n1", ydoc, { actor: "Ed", kind: "human", id: "ed" });
  map.set("r-1", ann("replying", "done"));
  notifyNotes("n1", ydoc, { actor: "Cm", kind: "human", id: "cm" });
  notifyNotes("n1", ydoc, { actor: "Cm", kind: "human", id: "cm" }); // the same notes again: no repeat
  assert.deepEqual(inbox("own"), ["reply:Cm:done", "comment:Ed:fix this"], "the owner hears of both, named by who sent them, not the note's creator");
  assert.deepEqual(inbox("ed"), ["reply:Cm:done"], "not of their own comment");
  assert.deepEqual(inbox("cm"), ["comment:Ed:fix this"]);
});
