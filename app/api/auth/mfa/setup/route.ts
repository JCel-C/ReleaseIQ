import { NextResponse } from "next/server";
import QRCode from "qrcode";
import { getDb } from "@/lib/db";
import { beginEnrolment } from "@/lib/auth/sessions";
import { rateLimited } from "@/lib/server/rateLimit";
import { authError, pendingSessionId } from "../_shared";

export const runtime = "nodejs";

// POST /api/auth/mfa/setup → a new authenticator secret for this pending login, as a QR code (shown once)
export async function POST(req: Request) {
  const limited = rateLimited(req, "mfa");
  if (limited) return limited;
  const id = await pendingSessionId();
  if (typeof id !== "string") return id;
  try {
    const e = beginEnrolment(getDb(), id);
    const qr = await QRCode.toString(e.uri, { type: "svg", margin: 1, width: 196, errorCorrectionLevel: "M" });
    return NextResponse.json({ secret: e.secret, account: e.account, qr }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return authError(err);
  }
}
