import { NextResponse } from "next/server";
import { loginState } from "@/lib/server/session";

export const runtime = "nodejs";

// GET /api/auth/session → { status, reason? }. Polled by open pages; doesn't count as activity.
export async function GET() {
  const s = await loginState({ touch: false });
  return NextResponse.json({ status: s.status, reason: s.status === "expired" ? s.reason : null }, { headers: { "Cache-Control": "no-store" } });
}
