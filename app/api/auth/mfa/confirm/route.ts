import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { confirmEnrolment } from "@/lib/auth/sessions";
import { rateLimited } from "@/lib/server/rateLimit";
import { authError, pendingSessionId } from "../_shared";

export const runtime = "nodejs";

// POST /api/auth/mfa/confirm { code } → finish setting up the authenticator app; returns the recovery codes once
export async function POST(req: Request) {
  const limited = rateLimited(req, "mfa");
  if (limited) return limited;
  const id = await pendingSessionId();
  if (typeof id !== "string") return id;
  const body = (await req.json().catch(() => ({}))) as { code?: unknown };
  try {
    const r = confirmEnrolment(getDb(), id, typeof body.code === "string" ? body.code : "");
    return NextResponse.json({ recoveryCodes: r.recoveryCodes, next: r.next ?? "/dashboard" }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return authError(err);
  }
}
