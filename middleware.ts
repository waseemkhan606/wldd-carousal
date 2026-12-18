import { NextResponse, type NextRequest } from "next/server";
import { validSession, COOKIE } from "@/lib/auth/session";
import { ADMIN_COOKIE, adminLocal, adminRemoteEnabled, validAdminSession } from "@/lib/auth/admin";

export const config = {
  runtime: "nodejs",
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};

/** Brand and template changes are admin-only: on the admin's own machine (ADMIN_MODE=1, no password) or, on the live site, with the separate admin password (ADMIN_TOKEN). Everyone else is closed out, signed in or not. */
const adminOnly = (pathname: string, method: string) =>
  pathname !== "/admin/login" && pathname !== "/api/admin/login" && (pathname === "/admin" || pathname.startsWith("/admin/") || pathname.startsWith("/api/admin/") ||
  (/^\/api\/(brands|lookbooks)(\/|$)/.test(pathname) && method !== "GET" && method !== "HEAD"));

const PUBLIC = new Set(["/login", "/api/auth/login", "/api/health"]);

export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (PUBLIC.has(pathname)) return NextResponse.next();
  if (!adminLocal() && adminOnly(pathname, req.method) && !validAdminSession(req.cookies.get(ADMIN_COOKIE)?.value)) {
    if (pathname.startsWith("/api/")) return NextResponse.json({ error: "This is admin-only." }, { status: 403 });
    return NextResponse.redirect(new URL(pathname.startsWith("/admin") && adminRemoteEnabled() ? "/admin/login" : "/", req.url));
  }
  if (process.env.ADMIN_MODE === "1" || validSession(req.cookies.get(COOKIE)?.value)) return NextResponse.next(); // admin mode runs on the admin's own machine only (bound to 127.0.0.1): no login needed
  if (pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const url = req.nextUrl.clone();
  url.pathname = "/login";
  url.search = "";
  return NextResponse.redirect(url);
}
