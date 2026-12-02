// Sign in with Discord: an IdentityProvider (auth/identity.ts). Discord Developer Portal > your application > OAuth2: set DISCORD_CLIENT_ID and
// DISCORD_CLIENT_SECRET, and add the redirect <first WEB_ORIGIN>/login/discord. With DISCORD_GUILD_ID, only members of that Discord server
// sign in, and their account is created the first time; without it, only accounts already added with users.ts.
import { HttpError } from "../papers.ts";
import type { IdentityProvider } from "./identity.ts";

const ID = process.env.DISCORD_CLIENT_ID ?? "", SECRET = process.env.DISCORD_CLIENT_SECRET ?? "", GUILD = process.env.DISCORD_GUILD_ID ?? "";
const call = (path: string, init?: RequestInit) => fetch(`https://discord.com/api/v10${path}`, { ...init, signal: AbortSignal.timeout(10_000) });

export const discord: IdentityProvider | undefined = ID && SECRET ? {
  label: "Discord",
  authorizeUrl: (redirect, state) => `https://discord.com/oauth2/authorize?${new URLSearchParams({ client_id: ID, redirect_uri: redirect, response_type: "code", scope: GUILD ? "identify email guilds.members.read" : "identify email", state })}`,
  async identify(redirect, code) {
    const t = await call("/oauth2/token", { method: "POST", body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: redirect, client_id: ID, client_secret: SECRET }) });
    if (!t.ok) throw new HttpError(401, "Discord did not accept the sign-in");
    const auth = { headers: { Authorization: `Bearer ${(await t.json() as { access_token: string }).access_token}` } };
    const me = await (await call("/users/@me", auth)).json() as { id: string; email?: string; verified?: boolean; username: string; global_name?: string };
    if (!me.email || !me.verified) throw new HttpError(403, "This Discord account has no verified email");
    return { id: me.id, email: me.email, handle: me.username, name: me.global_name || me.username, admitted: GUILD ? (await call(`/users/@me/guilds/${GUILD}/member`, auth)).ok : undefined };
  },
} : undefined;
