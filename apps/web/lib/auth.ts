import { cookies } from "next/headers";

// Built-in login: the cookie holds a session token from the server's /api/login (accounts are added with apps/server/src/auth/users.ts).
export const COOKIE = "writ_session";
import { API_URL } from "./urls.ts";
// The web server's own route to the API; differs from the browser's address when both run behind a proxy or in containers.
export const API = process.env.INTERNAL_API_URL ?? API_URL;

/** The visitor's session token, if any. Only the server can say whether it is still valid (lib/papers.ts asks it). */
export const session = async () => (await cookies()).get(COOKIE)?.value || null;

/** A browser marks a cross-site form post with Sec-Fetch-Site; refuse it so another site can't sign you in or out. */
export const sameSite = (req: Request) => req.headers.get("sec-fetch-site") !== "cross-site";
/** Always Secure in production (not taken from a forwarded header). shortcut: Safari drops it on plain http://localhost; use Chrome/Firefox for a local production build. */
export const cookieOptions = (maxAge: number) => ({ httpOnly: true, sameSite: "lax" as const, secure: process.env.NODE_ENV === "production", maxAge, path: "/" });
