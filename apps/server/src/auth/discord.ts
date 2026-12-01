// Sign in with Discord (OAuth2). Discord Developer Portal > your application > OAuth2: set DISCORD_CLIENT_ID and DISCORD_CLIENT_SECRET,
// and add the redirect <first WEB_ORIGIN>/login/discord: the web app's route, which reaches these functions through /api/login/discord.
// A Discord account signs in to the Writ account with its verified email. With DISCORD_GUILD_ID, only members of that Discord server
// sign in with Discord, and their account is created the first time; without it, only accounts already added with users.ts.
// Once someone has signed in with Discord, papers can be shared with them by Discord name (the Share dialog lists them).
import { randomBytes } from "node:crypto";
import { HttpError, store } from "../papers.ts";
import { addUser, normEmail } from "./login.ts";

const ID = process.env.DISCORD_CLIENT_ID ?? "", SECRET = process.env.DISCORD_CLIENT_SECRET ?? "", GUILD = process.env.DISCORD_GUILD_ID ?? "";
const API = "https://discord.com/api/v10";
export const DISCORD = !!(ID && SECRET);

/** Where to send the browser: Discord asks the person, then sends them to `redirect` with a code and this `state`. */
export const discordUrl = (redirect: string, state: string) => `https://discord.com/oauth2/authorize?${new URLSearchParams({ client_id: ID, redirect_uri: redirect, response_type: "code", scope: GUILD ? "identify email guilds.members.read" : "identify email", state })}`;

/** The account (email) a Discord code signs in to, else 401/403. */
export async function discordAccount(redirect: string, code: string) {
  const call = (path: string, init?: RequestInit) => fetch(`${API}${path}`, { ...init, signal: AbortSignal.timeout(10_000) });
  const t = await call("/oauth2/token", { method: "POST", body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: redirect, client_id: ID, client_secret: SECRET }) });
  if (!t.ok) throw new HttpError(401, "Discord did not accept the sign-in");
  const auth = { headers: { Authorization: `Bearer ${(await t.json() as { access_token: string }).access_token}` } };
  const me = await (await call("/users/@me", auth)).json() as { id: string; email?: string; verified?: boolean; username: string; global_name?: string };
  if (!me.email || !me.verified) throw new HttpError(403, "This Discord account has no verified email");
  const email = normEmail(me.email), name = (me.global_name || me.username).slice(0, 80);
  if (GUILD ? !(await call(`/users/@me/guilds/${GUILD}/member`, auth)).ok : !store.account(email)) {
    store.removeDiscordUser(me.id); // left the Discord server: no longer offered to share with
    throw new HttpError(403, "This Discord account can't sign in here");
  }
  if (!store.account(email)) addUser(email, randomBytes(24).toString("base64url"), name); // a password nobody knows: users.ts passwd gives one
  store.setDiscordUser(me.id, email, me.username, name);
  return email;
}

/** Discord members who have signed in, for the Share dialog: Discord id, username and name, never their email. */
export const discordMembers = (except: string) => store.discordUsers().filter((d) => d.email !== except).map(({ id, username, name }) => ({ id, username, name }));

/** The account email of a Discord member who has signed in: by Discord username (with or without @), else by name if only one has it. */
export function discordEmail(who: string) {
  const q = who.trim().replace(/^@/, "").toLowerCase(), all = store.discordUsers();
  const hits = all.some((d) => d.username === q) ? all.filter((d) => d.username === q) : all.filter((d) => d.name.toLowerCase() === q);
  return hits.length === 1 ? hits[0].email : undefined;
}
