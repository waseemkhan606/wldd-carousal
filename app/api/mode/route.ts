import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { ADMIN_COOKIE, adminLocal, validAdminSession } from "@/lib/auth/admin";
export const dynamic = "force-dynamic";
/** Whether this browser may use the admin screens (on the admin's machine, or signed in with the admin password), and whether that is the local machine. */
export async function GET() {
  const local = adminLocal();
  return NextResponse.json({ admin: local || validAdminSession((await cookies()).get(ADMIN_COOKIE)?.value), local });
}
