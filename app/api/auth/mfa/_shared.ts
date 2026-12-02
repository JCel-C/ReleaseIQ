import { NextResponse } from "next/server";
import { AuthError } from "@/lib/auth/sessions";
import { loginState } from "@/lib/server/session";

/** The pending login (MFA still to do) for this browser, or an error response. */
export async function pendingSessionId(): Promise<string | NextResponse> {
  const s = await loginState();
  if (s.status === "pending" && s.sessionId) return s.sessionId;
  return NextResponse.json({ error: s.status === "active" ? "You're already logged in" : "Your login has expired. Please log in again." }, { status: s.status === "active" ? 409 : 401 });
}

export function authError(e: unknown) {
  if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status });
  throw e;
}
