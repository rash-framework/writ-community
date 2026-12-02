process.env.DB_PATH = ":memory:";
import { test } from "node:test";
import assert from "node:assert/strict";
const { store } = await import("../papers.ts");
const { addUser, sessionOf } = await import("./login.ts");
const { PROVIDERS, signIn, people, emailOf } = await import("./identity.ts");
import type { Identity } from "./identity.ts";

// A fake service: the code is the identity, so each rule is one call.
const as = (who: Identity) => JSON.stringify(who);
PROVIDERS.set("fake", { label: "Fake", authorizeUrl: (r, s) => `https://fake.test/?r=${r}&s=${s}`, identify: async (_r, code) => JSON.parse(code) });
const status = (p: Promise<unknown>) => p.then(() => 200, (e) => e.status);

test("an identity signs in to the account with its email; only admitted ones create it", async () => {
  addUser("old@x.test", "pw-old-pw-old", "Old");
  assert.equal(sessionOf((await signIn("fake", "", as({ id: "1", email: "OLD@x.test", handle: "old", name: "Old" }))).token)?.email, "old@x.test");
  assert.equal(await status(signIn("fake", "", as({ id: "2", email: "new@x.test", handle: "new", name: "New" }))), 403); // no rule, no account: refused
  assert.equal(store.account("new@x.test"), undefined);
  assert.equal(sessionOf((await signIn("fake", "", as({ id: "2", email: "new@x.test", handle: "new", name: "New", admitted: true }))).token)?.email, "new@x.test");
  assert.equal(await status(signIn("nope", "", "{}")), 404);
});

test("refused identities drop off the share list; handles and unique names find the account, never shown as emails", async () => {
  addUser("ann@x.test", "pw-ann-pw-ann", "Ann");
  await signIn("fake", "", as({ id: "3", email: "ann@x.test", handle: "Ann_1", name: "Ann", admitted: true }));
  assert.equal(emailOf("@ann_1"), "ann@x.test");
  assert.equal(emailOf("ann"), "ann@x.test");
  assert.ok(!JSON.stringify(people("old@x.test")).includes("@x.test"));
  assert.ok(!people("ann@x.test").some((p) => p.handle === "Ann_1")); // not offered to yourself
  await signIn("fake", "", as({ id: "4", email: "new@x.test", handle: "ann2", name: "Ann", admitted: true }));
  assert.equal(emailOf("ann"), undefined); // two people called Ann: ambiguous
  assert.equal(await status(signIn("fake", "", as({ id: "3", email: "ann@x.test", handle: "Ann_1", name: "Ann", admitted: false }))), 403);
  assert.equal(emailOf("@ann_1"), undefined);
});

test("removing an account unlinks it, so a new account with that email starts unlinked", async () => {
  addUser("gone@x.test", "pw-gone-pw-gone", "Gone");
  await signIn("fake", "", as({ id: "5", email: "gone@x.test", handle: "gone", name: "Gone" }));
  store.removeAccount("gone@x.test", "m-gone");
  addUser("gone@x.test", "pw-gone-pw-gone", "Gone");
  assert.equal(emailOf("@gone"), undefined);
});
