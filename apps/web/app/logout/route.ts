import { NextResponse, type NextRequest } from "next/server";
import { API, COOKIE, sameSite } from "@/lib/auth";

/** Sign out: end the session on the server and forget it in this browser. POST only, so a stray link can't log you out. */
export async function POST(req: NextRequest) {
  if (!sameSite(req)) return new NextResponse(null, { status: 403 });
  const token = req.cookies.get(COOKIE)?.value;
  if (token) await fetch(`${API}/api/logout`, { method: "POST", headers: { "x-writ-session": token } }).catch(() => {});
  const res = new NextResponse(null, { status: 303, headers: { Location: "/" } });
  res.cookies.delete(COOKIE);
  return res;
}
