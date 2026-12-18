// Admin access on the live site: a second, separate password (ADMIN_TOKEN) on top of the normal sign-in.
// Locally (ADMIN_MODE=1) there is no password: that mode only runs on the admin's own machine, bound to 127.0.0.1.
import crypto from "node:crypto";

export const ADMIN_COOKIE = "cs_admin";
const TTL_S = 12 * 3600;
const token = () => { const t = process.env.ADMIN_TOKEN?.trim(); return t && t.length >= 16 ? t : null; };

export const adminLocal = () => process.env.ADMIN_MODE === "1";
export const adminRemoteEnabled = () => token() !== null;

const sign = (payload: string) => crypto.createHmac("sha256", token() ?? "").update(`admin.${payload}`).digest("base64url");

export function makeAdminSession(): string { const exp = String(Math.floor(Date.now() / 1000) + TTL_S); return `${exp}.${sign(exp)}`; }

export function validAdminSession(cookie: string | undefined | null): boolean {
  if (!cookie || !token()) return false;
  const [exp, sig] = cookie.split("."); if (!exp || !sig) return false;
  const a = Buffer.from(sig), b = Buffer.from(sign(exp));
  return a.length === b.length && crypto.timingSafeEqual(a, b) && Number(exp) > Date.now() / 1000;
}

export function verifyAdminToken(candidate: string): boolean {
  const t = token(); if (!t || typeof candidate !== "string" || !candidate || candidate.length > 512) return false;
  return crypto.timingSafeEqual(crypto.createHash("sha256").update(candidate).digest(), crypto.createHash("sha256").update(t).digest());
}

export const adminCookieOptions = (hostname: string) => ({ httpOnly: true, sameSite: "strict" as const, secure: !["localhost", "127.0.0.1", "::1", "[::1]"].includes(hostname), path: "/", maxAge: TTL_S });
