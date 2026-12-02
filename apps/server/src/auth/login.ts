// Built-in login: accounts live in the server's own database (added with `node src/auth/users.ts add`), passwords hashed with scrypt.
// A sign-in returns a random session token, stored hashed, that the browser keeps in an httpOnly cookie.
import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import bcrypt from "bcryptjs";
import { HttpError, store } from "../papers.ts";

export const SESSION_DAYS = 30;
const EMAIL = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]{2,}$/;
const USERNAME = /^[a-z0-9][a-z0-9._-]{0,63}$/; // a plain sign-in name, such as the default "admin"
const tokenHash = (t: string) => createHash("sha256").update(t).digest("hex"); // tokens are random, so a plain hash is enough
const scrypt = (pass: string, salt: string) => scryptSync(pass, salt, 32).toString("hex");
const DUMMY = `${"0".repeat(32)}:${scrypt("", "0".repeat(32))}`; // an unknown email costs the same scrypt as a wrong password

export const normEmail = (email: string) => email.trim().toLowerCase();
const OURS = /^[0-9a-f]{32}:[0-9a-f]{64}$/; // salt:scrypt
/** Password hashes imported from another service: true when `password` matches `stored`. bcrypt (Supabase, most others) is built in;
 * extensions may add more. Writ never writes these: a matching sign-in replaces the hash with its own. Unknown hashes open nothing. */
export const PASSWORD_CHECKS: ((password: string, stored: string) => boolean)[] = [
  (password, stored) => /^\$2[aby]\$\d\d\$/.test(stored) && bcrypt.compareSync(password, stored),
];

/** Create or update an account; updating it signs out its open sessions. No name keeps the current one. */
export function addUser(email: string, password: string, name = "") {
  const e = normEmail(email);
  if (e.length > 254 || !(EMAIL.test(e) || USERNAME.test(e))) throw new HttpError(400, "Please enter a valid email address or username.");
  if (password.length < 8) throw new HttpError(400, "The password must be at least 8 characters.");
  const salt = randomBytes(16).toString("hex");
  store.setAccount(e, name.trim().slice(0, 80) || store.account(e)?.name || e, `${salt}:${scrypt(password, salt)}`);
}

/** A fresh install gets one account, "admin": with `preset` (ADMIN_PASSWORD) as its password, else a random one. Returns the password, or undefined (accounts exist). */
export function seedAdmin(preset?: string) {
  if (store.accountCount() > 0) return undefined;
  const password = preset || randomBytes(12).toString("base64url"); // never a well-known default: a server reachable before setup would be open
  addUser("admin", password, "Admin");
  return password;
}

// shortcut: failed attempts are counted per email in this process only (reset on restart); per-IP limits belong in the reverse proxy.
const failures = new Map<string, number[]>();
/** A session token for a right email and password, else 401 (the same for an unknown email). */
export function login(email: string, password: string, now = Date.now()) {
  const e = normEmail(email);
  const recent = (failures.get(e) ?? []).filter((t) => now - t < 15 * 60_000);
  if (recent.length >= 5) throw new HttpError(429, "Too many attempts. Try again in 15 minutes.");
  const a = store.account(e), imported = !!a && !OURS.test(a.pass);
  const [salt, hash] = (imported ? DUMMY : a?.pass ?? DUMMY).split(":");
  const scryptOk = timingSafeEqual(Buffer.from(scrypt(password, salt), "hex"), Buffer.from(hash, "hex"));
  const ok = imported ? PASSWORD_CHECKS.some((check) => check(password, a!.pass)) : !!a && scryptOk;
  if (!ok || !a) {
    failures.set(e, [...recent, now]);
    throw new HttpError(401, "Wrong username or password.");
  }
  failures.delete(e);
  if (imported && password.length >= 8) addUser(e, password); // now ours; one under 8 characters keeps the imported hash
  return { ...startSession(e, now), name: a.name };
}

/** A new session for an account (password, or another service through auth/identity.ts): a random token, stored hashed. */
export function startSession(email: string, now = Date.now()) {
  const token = `wses_${randomBytes(24).toString("base64url")}`, expires = now + SESSION_DAYS * 864e5;
  store.addSession(tokenHash(token), email, expires);
  return { token, expires_in: Math.floor((expires - now) / 1000) };
}

/** Who a session token belongs to, or undefined (unknown, expired, or the account was removed). */
export function sessionOf(token: string, now = Date.now()) {
  const s = token.startsWith("wses_") ? store.session(tokenHash(token), now) : undefined;
  return s && { email: s.email, name: s.name, exp: Math.floor(s.expires / 1000) };
}
export const logout = (token: string) => store.removeSession(tokenHash(token));
