// Personal keys, shown once and stored hashed. An agent key opens ONE paper (writes as an agent: suggestions and comments only); an editor key writes as the person (VS Code).
import { createHash, randomBytes } from "node:crypto";
import { store } from "../papers.ts";

const keyHash = (key: string) => createHash("sha256").update(key).digest("hex"); // keys are random, so a plain hash is enough
export const KEY_DAYS = 30;
const fresh = (prefix: string) => `${prefix}${randomBytes(24).toString("base64url")}`;

/** An agent key for one paper and one person: the agent opens that paper only, with that person's role. One per paper and person; a new one revokes the old. */
export function newAgentKey(paper: string, owner: string, name: string, now = Date.now()) {
  const key = fresh("writ_");
  store.replacePaperKey(paper, owner, keyHash(key), name.slice(0, 80), false, now + KEY_DAYS * 864e5);
  return key;
}
export function agentKeyOwner(key: string, now = Date.now()) {
  const r = key.startsWith("writ_") ? store.paperKeyByHash(keyHash(key)) : undefined;
  return r && r.expires >= now ? { paper: r.paper, owner: r.owner, name: r.name } : undefined;
}
/** A person's editor key: their own edits, attributed to them (VS Code). One per person; a new one revokes the old. */
export function newEditorKey(owner: string, name: string, now = Date.now()) {
  const key = fresh("wred_");
  store.replaceEditorKey(owner, keyHash(key), name.slice(0, 80), false, now + KEY_DAYS * 864e5);
  return key;
}
export function editorKeyOwner(key: string, now = Date.now()) {
  const r = key.startsWith("wred_") ? store.editorKeyByHash(keyHash(key)) : undefined;
  return r && r.expires >= now ? { owner: r.owner, name: r.name } : undefined;
}
