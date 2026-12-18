import { NextResponse, type NextRequest } from "next/server";
import { ADMIN_COOKIE, adminCookieOptions, adminRemoteEnabled, makeAdminSession, verifyAdminToken } from "@/lib/auth/admin";
import { checkLimit, recordFailure, recordSuccess, clientIp } from "@/lib/auth/ratelimit";
export const dynamic = "force-dynamic";

/** Separate admin password for the live site. Shares the sign-in rate limit: repeated wrong guesses lock the address out for a while. */
export async function POST(req: NextRequest) {
  if (!adminRemoteEnabled()) return NextResponse.json({ error: "Admin is not enabled on this server." }, { status: 404 });
  const ip = "admin:" + clientIp(req.headers), lim = checkLimit(ip);
  if (!lim.ok) return NextResponse.json({ error: `Too many failed attempts. Try again in ~${Math.ceil(lim.retryAfterS / 60)} min.` }, { status: 429, headers: { "Retry-After": String(lim.retryAfterS) } });
  const pw = String((await req.json().catch(() => ({}))).password ?? "");
  if (!verifyAdminToken(pw)) { recordFailure(ip); return NextResponse.json({ error: "Wrong admin password." }, { status: 401 }); }
  recordSuccess(ip);
  const res = NextResponse.json({ ok: true });
  res.cookies.set(ADMIN_COOKIE, makeAdminSession(), adminCookieOptions(req.nextUrl.hostname));
  return res;
}

/** Leave admin (the normal sign-in stays). */
export async function DELETE(req: NextRequest) {
  const res = NextResponse.json({ ok: true });
  res.cookies.set(ADMIN_COOKIE, "", { ...adminCookieOptions(req.nextUrl.hostname), maxAge: 0 });
  return res;
}
