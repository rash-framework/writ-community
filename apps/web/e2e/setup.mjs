import { readFileSync } from "node:fs";
import { launch } from "./cdp.mjs";
// Run against `pnpm dev` (OPEN_ACCESS: the name is the session); ports from the root .env, as the dev servers use them.
export const API = process.env.PUBLIC_API_URL ?? process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8544", WEB = `http://localhost:${process.env.WEB_PORT ?? 8543}`;
export const CODES = { Alice: "Alice", Bob: "Bob" };
const H = (c) => ({ "x-writ-session": c, "content-type": "text/html" });
export const sample = () => readFileSync(new URL(import.meta.resolve("@writeditor/rash/sample.html")), "utf8");
export async function paper(html = sample()) {
  const r = await fetch(`${API}/api/papers?from=html`, { method: "POST", headers: H(CODES.Alice), body: html });
  const id = (await r.text()).trim(); if (!r.ok) throw new Error("create failed " + r.status);
  return id;
}
export const drop = (id) => fetch(`${API}/api/papers/${id}`, { method: "DELETE", headers: { "x-writ-session": CODES.Alice } });
const cookie = (c) => [{ name: "writ_session", value: c, url: WEB }];
export async function open(who, id) {
  const b = await launch(cookie(CODES[who] ?? who), `${WEB}/editor/${id}`);
  await b.until(`!!document.querySelector('.ProseMirror') && document.body.innerText.includes('Saved')`).catch((e) => { b.close(); throw e; }); // a Chrome left running keeps the test file from exiting
  await new Promise((r) => setTimeout(r, 1500));
  return b;
}
export async function share(id) { // Bob must have signed in once to be findable
  const r = await fetch(`${API}/api/papers/${id}/members`, { method: "POST", headers: H(CODES.Alice), body: JSON.stringify({ user: "Bob", role: "editor" }) });
  if (!r.ok) throw new Error("share " + r.status + await r.text());
}

// For the *.test.mjs files (node --test, see e2e/run.sh): a log line with the time since the file started, typing helpers, and `run`,
// a test that closes its browsers and leaves a screenshot of each in e2e/output when it fails.
const t0 = Date.now();
export const log = (msg) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1).padStart(5)}s] ${msg}`);
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const SHOTS = new URL("output/", import.meta.url).pathname;
export const as = (who) => ({ "x-writ-session": CODES[who] ?? who });
export const api = (path, who, init = {}) => fetch(`${API}${path}`, { ...init, headers: { ...(who ? as(who) : {}), "content-type": "application/json", ...init.headers } });
export async function member(id, who, role) { // `who` signs in once (OPEN_ACCESS: the name is the session), then Alice shares the paper with that role
  await api("/api/papers", who);
  const r = await api(`/api/papers/${id}/members`, "Alice", { method: "POST", body: JSON.stringify({ user: who, role }) });
  if (!r.ok) throw new Error(`share with ${who} as ${role}: ${r.status} ${await r.text()}`);
}
export const key = async (x, k, code, vk, modifiers = 0) => { for (const type of ["keyDown", "keyUp"]) await x.send("Input.dispatchKeyEvent", { type, key: k, code, windowsVirtualKeyCode: vk, modifiers, text: type === "keyDown" && k === "Enter" && !modifiers ? "\r" : undefined }); await sleep(150); };
export const enter = (x) => key(x, "Enter", "Enter", 13);
export const type = async (x, text) => { await x.send("Input.insertText", { text }); await sleep(150); };
export const slash = async (x, item) => { await type(x, "/"); await type(x, item); await enter(x); await sleep(300); }; // the "/" menu in a body paragraph
export const click = (x, sel, text) => x.ev(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => e.textContent.trim() === ${JSON.stringify(text)}); if (!b) throw new Error(${JSON.stringify(`no ${sel} "${text}"`)}); b.click(); })()`);
// the caret at the end of the last paragraph of the section with that heading
export const caretIn = (x, heading) => x.ev(`(() => { const p = [...[...document.querySelectorAll('.ProseMirror section')].find((s) => s.querySelector(':scope > h1, :scope > h2')?.textContent.startsWith(${JSON.stringify(heading)})).querySelectorAll(':scope > p')].at(-1); const r = document.createRange(); r.selectNodeContents(p); r.collapse(false); const s = getSelection(); s.removeAllRanges(); s.addRange(r); p.closest('.ProseMirror').focus(); })()`);
export const select = (x, text) => x.ev(`(() => { const w = document.createTreeWalker(document.querySelector('.ProseMirror'), NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) { const i = n.data.indexOf(${JSON.stringify(text)}); if (i >= 0) { const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + ${text.length}); n.parentElement.closest('.ProseMirror').focus(); const s = getSelection(); s.removeAllRanges(); s.addRange(r); return; } } throw new Error(${JSON.stringify(`no text "${text}"`)}); })()`);
export const has = (expr) => `(() => { const pm = document.querySelector('.ProseMirror'); return ${expr}; })()`;
export const text = (x) => x.ev(has(`pm.textContent`));
export const stored = (id) => api(`/api/papers/${id}`, "Alice").then((r) => r.text()); // the paper as the server keeps it (RASH)
export async function until(x, what, expr, ms = 10000) { await x.until(expr, ms).catch(() => { throw new Error(what); }); }

const { mkdirSync } = await import("node:fs");
const { test } = await import("node:test");
/** A browser test: `fn(t, b)` gets `b`, a list to push every browser into; they are closed after the test, and screenshotted first if it failed. */
export function run(name, fn, opts) {
  return test(name, opts ?? {}, async (t) => {
    const b = [];
    try { log(name); await fn(t, b); }
    catch (e) {
      mkdirSync(SHOTS, { recursive: true });
      for (const [i, x] of b.entries()) { const f = `${SHOTS}${name.replace(/\W+/g, "-")}-${i}.png`; await x.shot(f).catch(() => {}); log(`  screenshot ${f}`); }
      throw e;
    } finally { for (const x of b) x.close(); }
  });
}
/** Selects `text` with the mouse, as a person does (press, drag, release): the comment pill only shows for a settled mouse selection. */
export async function drag(x, text) {
  const r = await x.ev(`(() => { const w = document.createTreeWalker(document.querySelector('.ProseMirror'), NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) { const i = n.data.indexOf(${JSON.stringify(text)}); if (i >= 0) { n.parentElement.scrollIntoView({ block: 'center' }); const g = document.createRange(); g.setStart(n, i); g.setEnd(n, i + ${text.length}); const rs = g.getClientRects(), a = rs[0], z = rs[rs.length - 1]; return { x1: a.left + 1, y1: (a.top + a.bottom) / 2, x2: z.right - 1, y2: (z.top + z.bottom) / 2 }; } } return null; })()`);
  if (!r) throw new Error(`no text "${text}"`);
  const m = (type, x_, y, buttons) => x.send("Input.dispatchMouseEvent", { type, x: x_, y, button: "left", buttons, clickCount: 1 });
  await m("mousePressed", r.x1, r.y1, 1); await m("mouseMoved", (r.x1 + r.x2) / 2, r.y2, 1); await m("mouseMoved", r.x2, r.y2, 1); await m("mouseReleased", r.x2, r.y2, 0);
  await sleep(600); // the pill waits for the selection to settle
}
