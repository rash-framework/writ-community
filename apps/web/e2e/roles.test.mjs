// Sharing and roles (beta plan 1.5): for an editor, a commenter, a viewer, a stranger and a signed-out visitor, each action through
// the REST API is allowed or refused as caps() says; then the editor page for each of them.
import { describe, before, after, test } from "node:test";
import assert from "node:assert/strict";
import { paper, drop, open, member, api, stored, log, sleep, type, caretIn, has, until, run, WEB } from "./setup.mjs";
import { launch } from "./cdp.mjs";

const PEOPLE = { editor: "Bob", commenter: "Carol", viewer: "Dave", stranger: "Eve", "signed out": null };
const QUOTE = "LaTeX produces beautiful PDFs";
let id;
before(async () => {
  id = await paper();
  for (const role of ["editor", "commenter", "viewer"]) await member(id, PEOPLE[role], role);
  await api("/api/papers", "Eve"); // Eve exists, but nobody shared the paper with her
  log(`paper ${id}: Bob editor, Carol commenter, Dave viewer, Eve not shared`);
});
after(() => drop(id));

// what each role gets: the status code, in the order editor, commenter, viewer, stranger, signed out
const post = (path, body) => (who) => api(`/api/papers/${id}${path}`, who, { method: "POST", body: JSON.stringify(body) });
const ACTIONS = {
  "read the paper": [[200, 200, 200, 404, 401], (who) => api(`/api/papers/${id}`, who)],
  "read its history": [[200, 200, 200, 404, 401], (who) => api(`/api/papers/${id}/history`, who)],
  "comment": [[200, 200, 403, 404, 401], post("/comments", { quote: QUOTE, text: "a comment" })],
  "suggest a change": [[200, 200, 403, 404, 401], post("/suggestions", { quote: "beautiful", replacement: "pretty" })],
  "save a named version": [[201, 403, 403, 404, 401], post("/versions", { label: "v1" })],
  "share the paper": [[404, 404, 404, 404, 401], post("/members", { user: "Eve", role: "editor" })],
  "list its members (owner only)": [[404, 404, 404, 404, 401], (who) => api(`/api/papers/${id}/members`, who)],
  "delete the paper": [[404, 404, 404, 404, 401], (who) => api(`/api/papers/${id}`, who, { method: "DELETE" })],
};
describe("REST: each role can do only what it should", () => {
  for (const [action, [codes, call]] of Object.entries(ACTIONS)) {
    test(action, async () => {
      const got = [];
      for (const who of Object.values(PEOPLE)) got.push((await call(who)).status);
      log(`  ${action}: ${Object.keys(PEOPLE).map((r, i) => `${r} ${got[i]}`).join(", ")}`);
      assert.deepEqual(got, codes);
    });
  }
  test("accept a suggestion: only the owner and editors", async () => {
    const sid = JSON.parse(await (await post("/suggestions", { quote: "structure goes to die", replacement: "structure is lost" })("Carol")).text()).id;
    const got = [];
    for (const role of ["signed out", "stranger", "viewer", "commenter", "editor"]) got.push((await api(`/api/papers/${id}/suggestions/${sid}/accept`, PEOPLE[role], { method: "POST" })).status);
    log(`  accept: signed out ${got[0]}, stranger ${got[1]}, viewer ${got[2]}, commenter ${got[3]}, editor ${got[4]}`);
    assert.deepEqual(got, [401, 404, 403, 403, 200]);
    assert.ok((await stored(id)).includes("structure is lost"), "the editor's accept applied it");
  });
  test("MCP without a token is refused", async () => {
    const r = await api(`/mcp/${id}`, "Bob", { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
    assert.equal(r.status, 401);
  });
});

describe("the editor page for each role", () => {
  run("an editor types and it is saved", async (t, b) => {
    const x = await open("Bob", id); b.push(x);
    await caretIn(x, "Introduction"); await type(x, " EDITORWORD"); await sleep(2000);
    assert.ok((await stored(id)).includes("EDITORWORD")); log("  saved");
  });
  run("an open tab keeps saving after the owner shares the paper", async (t, b) => { // sharing closes every socket on the paper; the tab must ask again
    const x = await open("Alice", id); b.push(x);
    await member(id, "Frank", "viewer"); await sleep(1500); log("  shared with Frank while Alice has it open");
    await caretIn(x, "Introduction"); await type(x, " AFTERSHARE"); await sleep(2000);
    assert.ok((await stored(id)).includes("AFTERSHARE")); log("  saved");
  });
  for (const [role, who, banner] of [["commenter", "Carol", "Commenting"], ["viewer", "Dave", null]]) {
    run(`a ${role} cannot change the text`, async (t, b) => {
      const x = await open(who, id); b.push(x);
      assert.equal(await x.ev(`document.querySelector('.ProseMirror').contentEditable`), "false", "the text is not editable");
      if (banner) assert.ok(await x.ev(`document.body.innerText.includes(${JSON.stringify(banner)})`), `the "${banner}" notice shows`);
      await caretIn(x, "Introduction"); await type(x, " SHOULDNOTSAVE"); await sleep(1500);
      assert.ok(!(await stored(id)).includes("SHOULDNOTSAVE"), "typing changed nothing"); log("  read-only");
    });
  }
  run("a stranger is sent to their own papers, without this one", async (t, b) => {
    const x = await launch([{ name: "writ_session", value: "Eve", url: WEB }], `${WEB}/editor/${id}`); b.push(x);
    await until(x, "Eve was not sent away", `!location.pathname.startsWith('/editor')`);
    await until(x, "no notice that the paper is not shared", `document.body.innerText.includes('not shared with you')`, 5000);
    assert.ok(!(await x.ev(`document.body.innerText.includes('HTML Is All You Need')`)), "no title of the paper"); log(`  at ${await x.ev("location.href")}, told it is not shared`);
  });
  run("a signed-out visitor gets the sign-in page", async (t, b) => {
    const x = await launch([], `${WEB}/editor/${id}`); b.push(x);
    await until(x, "no sign-in page", `document.body.innerText.includes('Sign in')`);
    assert.ok(!(await x.ev(`document.body.innerText.includes('HTML Is All You Need')`))); log("  sign-in page");
  });
});
