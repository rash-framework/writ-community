// Sign in through another service (OAuth2): one IdentityProvider (strategy) per service, registered in PROVIDERS by its URL id (/login/<id>).
// A provider only says who someone is there and whether they may sign in; this file links them to the Writ account with the same
// verified email, starts the session, and lists who has signed in so papers can be shared with them by handle.
// Add a service: write an IdentityProvider next to discord.ts and add it to PROVIDERS, or register it from an extension (extensions.ts).
import { randomBytes } from "node:crypto";
import { HttpError, store } from "../papers.ts";
import { addUser, normEmail, startSession } from "./login.ts";
import { discord } from "./discord.ts";
import { github } from "./github.ts";
import { orcid } from "./orcid.ts";

/** Who someone is on another service. `email` must be one the service has verified.
 * `admitted`: true, they may sign in and get an account on their first visit; false, refused; undefined, only accounts already added with users.ts. */
export type Identity = { id: string; email: string; handle: string; name: string; admitted?: boolean };

export interface IdentityProvider {
  readonly label: string; // "Sign in with <label>"
  /** Where to send the browser: the service asks the person, then sends them to `redirect` with a code and this `state`. */
  authorizeUrl(redirect: string, state: string): string;
  /** Trade the code the browser brought back for who they are; throws HttpError when the service refuses. */
  identify(redirect: string, code: string): Promise<Identity>;
}

/** The configured providers (unset env: not listed). */
export const PROVIDERS = new Map<string, IdentityProvider>(Object.entries({ discord, github, orcid }).filter((e): e is [string, IdentityProvider] => !!e[1]));

/** A session for whoever `code` identifies at `provider`, else 403. */
export async function signIn(provider: string, redirect: string, code: string) {
  const p = PROVIDERS.get(provider);
  if (!p) throw new HttpError(404, "No such sign-in");
  const who = await p.identify(redirect, code), email = normEmail(who.email), name = who.name.slice(0, 80);
  if (who.admitted === false || (who.admitted === undefined && !store.account(email))) {
    store.removeLinkedAccount(provider, who.id); // e.g. left the Discord server: no longer offered to share with
    throw new HttpError(403, `This ${p.label} account can't sign in here`);
  }
  if (!store.account(email)) addUser(email, randomBytes(24).toString("base64url"), name); // a password nobody knows: users.ts passwd gives one
  store.setLinkedAccount(provider, who.id, email, who.handle, name);
  return startSession(email);
}

/** People who have signed in through a provider, for the Share dialog: never their email. */
export const people = (except: string) => store.linkedAccounts().filter((i) => i.email !== except).map(({ provider, handle, name }) => ({ provider, handle, name }));

/** The account email behind a handle (with or without @), else behind a name if only one person has it. */
export function emailOf(who: string) {
  const q = who.trim().replace(/^@/, "").toLowerCase(), all = store.linkedAccounts();
  const byHandle = all.filter((i) => i.handle.toLowerCase() === q);
  const hits = byHandle.length ? byHandle : all.filter((i) => i.name.toLowerCase() === q);
  return new Set(hits.map((i) => i.email)).size === 1 ? hits[0].email : undefined; // one person on two services is still one match
}
