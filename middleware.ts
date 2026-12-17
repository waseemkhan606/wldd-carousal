import { NextResponse, type NextRequest } from "next/server";
import { validSession, COOKIE } from "@/lib/auth/session";

export const config = {
  runtime: "nodejs",
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};

/** Ingestion and template editing are admin work done on the admin's own machine (ADMIN_MODE=1). Anywhere else they are closed, whoever is signed in. */
const adminOnly = (pathname: string, method: string) =>
  pathname === "/admin" || pathname.startsWith("/admin/") || pathname.startsWith("/api/admin/") ||
  (/^\/api\/(brands|lookbooks)(\/|$)/.test(pathname) && method !== "GET" && method !== "HEAD");

const PUBLIC = new Set(["/login", "/api/auth/login", "/api/health"]);

export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (PUBLIC.has(pathname)) return NextResponse.next();
  if (process.env.ADMIN_MODE !== "1" && adminOnly(pathname, req.method)) {
    return pathname.startsWith("/api/") ? NextResponse.json({ error: "This is admin-only. Brands are ingested and templates edited by the admin, not on this site." }, { status: 403 }) : NextResponse.redirect(new URL("/", req.url));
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
