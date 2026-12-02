process.env.DB_PATH = ":memory:";
Object.assign(process.env, { GITHUB_CLIENT_ID: "g", GITHUB_CLIENT_SECRET: "gs", ORCID_CLIENT_ID: "o", ORCID_CLIENT_SECRET: "os" });
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const { store } = await import("../papers.ts");
const { login, sessionOf } = await import("./login.ts");
const { PROVIDERS } = await import("./identity.ts");
const { loadExtensions } = await import("../extensions.ts");

// Each provider call answers from this table, by URL prefix.
let replies: [string, unknown][] = [];
globalThis.fetch = (async (url: string) => {
  const hit = replies.find(([p]) => String(url).startsWith(p));
  return new Response(JSON.stringify(hit?.[1] ?? {}), { status: hit ? 200 : 404 });
}) as typeof fetch;
const status = (p: Promise<unknown>) => p.then(() => 200, (e) => e.status);

test("GitHub gives only its primary verified email", async () => {
  const gh = PROVIDERS.get("github")!;
  replies = [["https://github.com/login/oauth/access_token", { access_token: "t" }], ["https://api.github.com/user/emails", [
    { email: "fake@x.test", primary: false, verified: true }, { email: "me@x.test", primary: true, verified: true }]],
  ["https://api.github.com/user", { id: 7, login: "me", name: "" }]];
  assert.deepEqual(await gh.identify("", "c"), { id: "7", email: "me@x.test", handle: "me", name: "me" });
  replies[1][1] = [{ email: "me@x.test", primary: true, verified: false }];
  assert.equal(await status(gh.identify("", "c")), 403);
  replies[0][1] = { error: "bad_verification_code" }; // GitHub refuses with a 200
  assert.equal(await status(gh.identify("", "c")), 401);
});

test("ORCID needs a verified public email, and a real iD", async () => {
  const o = PROVIDERS.get("orcid")!, id = "0000-0002-1825-009X";
  replies = [["https://orcid.org/oauth/token", { access_token: "t", orcid: id, name: "Ann Lee" }],
    [`https://pub.orcid.org/v3.0/${id}/email`, { email: [{ email: "u@x.test", verified: false, primary: true }, { email: "ann@x.test", verified: true, primary: false }] }]];
  assert.deepEqual(await o.identify("", "c"), { id, email: "ann@x.test", handle: id, name: "Ann Lee" });
  replies[1][1] = { email: [] };
  assert.equal(await status(o.identify("", "c")), 403);
  replies[0][1] = { access_token: "t", orcid: "../../x" };
  assert.equal(await status(o.identify("", "c")), 401);
});

test("an extension adds a provider and an imported hash, which becomes ours on the first right sign-in", async () => {
  const ext = join(tmpdir(), `writ-ext-${process.pid}.ts`);
  writeFileSync(ext, `export default (w) => {
    w.providers.set("plus", { label: "Plus", authorizeUrl: () => "", identify: async () => { throw new w.HttpError(403, "no") } });
    w.passwordChecks.push((pw, stored) => stored === "legacy$" + pw);
  };`);
  await loadExtensions(ext);
  assert.ok(PROVIDERS.has("plus"));
  store.setAccount("old@x.test", "Old", "legacy$an old key");
  assert.throws(() => login("old@x.test", "wrong key!"), { status: 401 });
  assert.equal(sessionOf(login("old@x.test", "an old key").token)?.email, "old@x.test");
  assert.match(store.account("old@x.test")!.pass, /^[0-9a-f]{32}:[0-9a-f]{64}$/); // rehashed with scrypt
  assert.equal(sessionOf(login("old@x.test", "an old key").token)?.email, "old@x.test");
  store.setAccount("sb@x.test", "Sb", (await import("bcryptjs")).default.hashSync("a supabase key", 4)); // built in: Supabase's bcrypt
  assert.throws(() => login("sb@x.test", "not the key"), { status: 401 });
  assert.equal(sessionOf(login("sb@x.test", "a supabase key").token)?.email, "sb@x.test");
  assert.match(store.account("sb@x.test")!.pass, /^[0-9a-f]{32}:/);
  store.setAccount("odd@x.test", "Odd", "$2a$unknown"); // no check knows it: closed
  assert.throws(() => login("odd@x.test", "$2a$unknown"), { status: 401 });
  writeFileSync(`${ext}.bad.ts`, "export const x = 1;");
  await assert.rejects(loadExtensions(`${ext}.bad.ts`), /default-export/);
  await assert.rejects(loadExtensions("/nope/missing.ts"));
});
