// Add-ons without a fork: WRIT_EXTENSIONS lists modules (paths, comma separated), loaded once before the server starts. Each
// default-exports a function that gets `writ` and registers what it adds. A module that is missing or throws stops the server, so a
// deployment never runs without the sign-ins or rules it was configured with. Writ knows nothing of what an extension does: it only
// checks who is asking and what they may open, then hands over.
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { PROVIDERS } from "./auth/identity.ts";
import { PASSWORD_CHECKS } from "./auth/login.ts";
import { HttpError, history } from "./papers.ts";

/** Who is asking: the member id their papers point at, their name, and their account email. */
export type Person = { member: string; name: string; email: string };
/** A call to an extension's route, made by a signed-in person who may open `paper`. `body` is the parsed JSON (at most 1 MB): check it yourself. */
export type RouteCall = { who: Person; paper: string; html(): Promise<string>; body: unknown };
/** One turn of the sidebar chat, and what a model answers: a few sentences, then at most one replacement <section>, applied as a suggestion. */
export type ChatAsk = { paper: string; section: string; instruction: string; history: { role: "user" | "assistant"; text: string }[] };
/** `offered`: who sees it (unset: everyone signed in); to anyone else it does not exist, so the UI never shows what they can't use. */
export type ChatModel = { label: string; offered?(who: Person): boolean; ask(who: Person, a: ChatAsk): Promise<{ raw: string; model: string }> };
export type HistoryRow = ReturnType<typeof history>[number];

/** What an extension may extend. Throw an HttpError to refuse (its status and message reach the person). */
export const writ = {
  HttpError,
  /** Sign-in services: id → IdentityProvider, served at /login/<id>. */
  providers: PROVIDERS,
  /** Password hashes imported from another service: (password, stored) → matches. */
  passwordChecks: PASSWORD_CHECKS,
  /** Routes on a paper: name → handler, served at POST /api/papers/<id>/x/<name>; what it returns is sent as JSON. */
  routes: new Map<string, (c: RouteCall) => unknown>(),
  /** Chat models run by the server: id → model, offered by label in the sidebar next to the bring-your-own-key ones. */
  models: new Map<string, ChatModel>(),
  /** Each narrows the history rows (newest first) a person sees; the shared agent token always sees all of them. */
  historyFilters: [] as ((who: Person, rows: HistoryRow[]) => HistoryRow[])[],
};
export type Extension = (w: typeof writ) => void | Promise<void>;

export async function loadExtensions(list = process.env.WRIT_EXTENSIONS ?? "") {
  for (const path of list.split(",").map((p) => p.trim()).filter(Boolean)) {
    const mod = await import(pathToFileURL(resolve(path)).href) as { default?: unknown };
    if (typeof mod.default !== "function") throw new Error(`WRIT_EXTENSIONS: ${path} must default-export a function`);
    await (mod.default as Extension)(writ);
    console.log(`extension: ${path}`);
  }
  for (const id of PROVIDERS.keys()) if (!/^[a-z]+$/.test(id)) throw new Error(`sign-in id "${id}" must be lowercase letters (it is the /login/<id> path)`);
  for (const name of [...writ.routes.keys(), ...writ.models.keys()]) if (!/^[a-z][a-z0-9-]{0,31}$/.test(name)) throw new Error(`extension name "${name}" must be lowercase letters, digits and dashes`);
}
