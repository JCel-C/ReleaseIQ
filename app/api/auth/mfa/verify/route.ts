import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { verifyMfa } from "@/lib/auth/sessions";
import { rateLimited } from "@/lib/server/rateLimit";
import { authError, pendingSessionId } from "../_shared";

export const runtime = "nodejs";

// POST /api/auth/mfa/verify { code } or { recoveryCode } → finish logging in
export async function POST(req: Request) {
  const limited = rateLimited(req, "mfa");
  if (limited) return limited;
  const id = await pendingSessionId();
  if (typeof id !== "string") return id;
  const body = (await req.json().catch(() => ({}))) as { code?: unknown; recoveryCode?: unknown };
  try {
    const r = verifyMfa(getDb(), id, { code: typeof body.code === "string" ? body.code : undefined, recoveryCode: typeof body.recoveryCode === "string" && body.recoveryCode.trim() ? body.recoveryCode : undefined });
    return NextResponse.json({ next: r.next ?? "/dashboard", recoveryCodesLeft: r.recoveryCodesLeft ?? null });
  } catch (err) {
    return authError(err);
  }
}
