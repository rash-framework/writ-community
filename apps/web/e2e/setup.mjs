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
  const b = await launch(cookie(CODES[who]), `${WEB}/editor/${id}`);
  await b.until(`!!document.querySelector('.ProseMirror') && document.body.innerText.includes('Saved')`);
  await new Promise((r) => setTimeout(r, 1500));
  return b;
}
export async function share(id) { // Bob must have signed in once to be findable
  const r = await fetch(`${API}/api/papers/${id}/members`, { method: "POST", headers: H(CODES.Alice), body: JSON.stringify({ user: "Bob", role: "editor" }) });
  if (!r.ok) throw new Error("share " + r.status + await r.text());
}
