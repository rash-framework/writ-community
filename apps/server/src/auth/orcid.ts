// Sign in with ORCID: an IdentityProvider (auth/identity.ts). orcid.org > Developer tools: set ORCID_CLIENT_ID and ORCID_CLIENT_SECRET, with the
// redirect <first WEB_ORIGIN>/login/orcid (ORCID_URL=https://sandbox.orcid.org for a test server). It signs in only accounts that already exist.
// ORCID shares no email by default: only an email the person made visible to everyone, and ORCID verified, links their account.
import { HttpError } from "../papers.ts";
import type { IdentityProvider } from "./identity.ts";

const ID = process.env.ORCID_CLIENT_ID ?? "", SECRET = process.env.ORCID_CLIENT_SECRET ?? "";
const BASE = (process.env.ORCID_URL ?? "https://orcid.org").replace(/\/$/, ""), PUB = BASE.replace("://", "://pub.");
const call = (url: string, init?: RequestInit) => fetch(url, { ...init, headers: { Accept: "application/json", ...init?.headers }, signal: AbortSignal.timeout(10_000) });

export const orcid: IdentityProvider | undefined = ID && SECRET ? {
  label: "ORCID",
  authorizeUrl: (redirect, state) => `${BASE}/oauth/authorize?${new URLSearchParams({ client_id: ID, redirect_uri: redirect, response_type: "code", scope: "/authenticate", state })}`,
  async identify(redirect, code) {
    const t = await call(`${BASE}/oauth/token`, { method: "POST", body: new URLSearchParams({ client_id: ID, client_secret: SECRET, grant_type: "authorization_code", code, redirect_uri: redirect }) });
    if (!t.ok) throw new HttpError(401, "ORCID did not accept the sign-in");
    const { access_token, orcid: id, name } = await t.json() as { access_token: string; orcid: string; name?: string };
    if (!/^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/.test(id ?? "")) throw new HttpError(401, "ORCID did not say who you are");
    const r = await call(`${PUB}/v3.0/${id}/email`, { headers: { Authorization: `Bearer ${access_token}` } });
    const list = r.ok ? (await r.json() as { email?: { email: string; verified: boolean; primary: boolean }[] }).email ?? [] : [];
    const ok = list.filter((e) => e.verified), email = (ok.find((e) => e.primary) ?? ok[0])?.email;
    if (!email) throw new HttpError(403, "Make your email visible to everyone on your ORCID record, then sign in again");
    return { id, email, handle: id, name: name?.trim() || id };
  },
} : undefined;
