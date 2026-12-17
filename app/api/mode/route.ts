import { NextResponse } from "next/server";
export const dynamic = "force-dynamic";
/** Tells the UI whether it runs in admin mode (the admin's own machine) so it can show or hide admin tools. */
export const GET = () => NextResponse.json({ admin: process.env.ADMIN_MODE === "1" });
