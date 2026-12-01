import { NextResponse, type NextRequest } from "next/server";
import { API, COOKIE, cookieOptions } from "@/lib/auth";

const STATE = "writ_discord_state";
// Relative Location: behind a proxy, req.url carries the internal host, not the public one.
const to = (path: string) => new NextResponse(null, { status: 303, headers: { Location: path } });

/** Sign in with Discord; the server holds the Discord app's keys and decides who may sign in (apps/server/src/auth/discord.ts).
 * Without a state: send the browser to Discord. With one (Discord sends the browser back here): trade the code for a session. */
export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  if (!q.has("state")) {
    const state = crypto.randomUUID(); // ties Discord's answer to this browser, so another site can't sign you in to its account
    const r = await fetch(`${API}/api/login/discord?state=${state}`, { cache: "no-store" }).catch(() => null);
    if (!r?.ok) return to("/?login=discord");
    const res = to(await r.text());
    res.cookies.set(STATE, state, cookieOptions(600));
    return res;
  }
  const code = q.get("code"), state = req.cookies.get(STATE)?.value;
  const r = code && state && q.get("state") === state ? await fetch(`${API}/api/login/discord`, { method: "POST", body: JSON.stringify({ code }), cache: "no-store" }).catch(() => null) : null;
  const s = r?.ok ? await r.json() as { token: string; expires_in: number } : null;
  const res = to(s?.token || q.get("error") === "access_denied" ? "/" : r?.status === 403 ? "/?login=denied" : "/?login=discord");
  res.cookies.delete(STATE);
  if (s?.token) res.cookies.set(COOKIE, s.token, cookieOptions(s.expires_in));
  return res;
}
