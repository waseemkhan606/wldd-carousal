import { describe, it, expect, beforeEach } from "vitest";
import { makeAdminSession, validAdminSession, verifyAdminToken, adminRemoteEnabled } from "../lib/auth/admin";

describe("admin password on the live site", () => {
  beforeEach(() => { process.env.ADMIN_TOKEN = "correct-horse-battery-staple"; });
  it("is off unless a long enough token is configured", () => {
    delete process.env.ADMIN_TOKEN; expect(adminRemoteEnabled()).toBe(false); expect(verifyAdminToken("anything")).toBe(false); expect(validAdminSession(makeAdminSession())).toBe(false);
    process.env.ADMIN_TOKEN = "short"; expect(adminRemoteEnabled()).toBe(false);
  });
  it("accepts only the exact password", () => {
    expect(verifyAdminToken("correct-horse-battery-staple")).toBe(true); expect(verifyAdminToken("correct-horse-battery-stapl")).toBe(false); expect(verifyAdminToken("")).toBe(false);
  });
  it("a session is valid until it expires or the password changes, and cannot be forged", () => {
    const s = makeAdminSession(); expect(validAdminSession(s)).toBe(true);
    expect(validAdminSession(s.replace(/.$/, (c) => (c === "a" ? "b" : "a")))).toBe(false);
    expect(validAdminSession("1.abc")).toBe(false); expect(validAdminSession(undefined)).toBe(false);
    const [exp] = s.split("."); expect(validAdminSession(`${Number(exp) + 99999}.${s.split(".")[1]}`)).toBe(false);
    process.env.ADMIN_TOKEN = "a-completely-different-token"; expect(validAdminSession(s)).toBe(false);
  });
});
