import { NextResponse, type NextRequest } from "next/server";
import { API, COOKIE, cookieOptions, sameSite } from "@/lib/auth";

/** Email + password sign-in, checked by the server (built-in accounts). The server limits failed attempts. */
export async function POST(req: NextRequest) {
  if (!sameSite(req)) return new NextResponse(null, { status: 403 });
  const form = await req.formData();
  const email = String(form.get("email") ?? "").trim(), password = String(form.get("password") ?? "");
  const r = email ? await fetch(`${API}/api/login`, { method: "POST", body: JSON.stringify({ email, password }), cache: "no-store" }).catch(() => null) : null;
  const s = r?.ok ? await r.json() as { token: string; expires_in: number } : null;
  // Relative Location: behind a proxy, req.url carries the internal host, not the public one.
  const to = (path: string) => new NextResponse(null, { status: 303, headers: { Location: path } });
  if (!s?.token) return to(r?.status === 429 ? "/?login=locked" : "/?login=invalid");
  const res = to("/");
  res.cookies.set(COOKIE, s.token, cookieOptions(s.expires_in));
  return res;
}
