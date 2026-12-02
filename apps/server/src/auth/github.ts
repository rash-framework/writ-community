// Sign in with GitHub: an IdentityProvider (auth/identity.ts). GitHub > Settings > Developer settings > OAuth Apps: set GITHUB_CLIENT_ID and
// GITHUB_CLIENT_SECRET, with the callback URL <first WEB_ORIGIN>/login/github. It signs in only accounts that already exist (users.ts, or imported).
import { HttpError } from "../papers.ts";
import type { IdentityProvider } from "./identity.ts";

const ID = process.env.GITHUB_CLIENT_ID ?? "", SECRET = process.env.GITHUB_CLIENT_SECRET ?? "";
const call = (url: string, init?: RequestInit) => fetch(url, { ...init, headers: { Accept: "application/json", "User-Agent": "writ", ...init?.headers }, signal: AbortSignal.timeout(10_000) });

export const github: IdentityProvider | undefined = ID && SECRET ? {
  label: "GitHub",
  authorizeUrl: (redirect, state) => `https://github.com/login/oauth/authorize?${new URLSearchParams({ client_id: ID, redirect_uri: redirect, scope: "read:user user:email", state, allow_signup: "false" })}`,
  async identify(redirect, code) {
    const t = await call("https://github.com/login/oauth/access_token", { method: "POST", body: new URLSearchParams({ client_id: ID, client_secret: SECRET, code, redirect_uri: redirect }) });
    const token = t.ok ? (await t.json() as { access_token?: string }).access_token : undefined; // a refused code is 200 with an error body
    if (!token) throw new HttpError(401, "GitHub did not accept the sign-in");
    const auth = { headers: { Authorization: `Bearer ${token}` } };
    const me = await (await call("https://api.github.com/user", auth)).json() as { id: number; login: string; name?: string };
    const emails = await (await call("https://api.github.com/user/emails", auth)).json() as { email: string; primary: boolean; verified: boolean }[];
    const email = emails.find((e) => e.primary && e.verified)?.email; // the profile email is unverified; only this list says which are
    if (!email) throw new HttpError(403, "This GitHub account has no verified primary email");
    return { id: String(me.id), email, handle: me.login, name: me.name || me.login };
  },
} : undefined;
