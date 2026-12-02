import { NextResponse, type NextRequest } from "next/server";
import { getDb } from "@/lib/db";
import { EntraError } from "@/lib/entra/graph";
import { completeMicrosoftSignIn } from "@/lib/entra/store";
import { githubConfig } from "@/lib/server/config";
import { MS_STATE_COOKIE, startSession } from "@/lib/server/session";
import { TeamError } from "@/lib/team";

export const runtime = "nodejs";

// GET /api/auth/microsoft/callback?code=…&state=… (Microsoft redirects here)
export async function GET(req: NextRequest) {
  const { appUrl } = githubConfig();
  const fail = (msg: string) => {
    const res = NextResponse.redirect(`${appUrl}/signin?error=${encodeURIComponent(msg)}`);
    res.cookies.delete(MS_STATE_COOKIE);
    return res;
  };
  const p = req.nextUrl.searchParams;
  if (p.get("error")) return fail(p.get("error") === "access_denied" ? "Sign-in was cancelled." : (p.get("error_description") ?? "Microsoft sign-in failed.").split(/\r?\n/)[0]);
  try {
    const r = await completeMicrosoftSignIn(getDb(), { code: p.get("code") ?? "", state: p.get("state") ?? "", cookie: req.cookies.get(MS_STATE_COOKIE)?.value }, appUrl);
    await startSession(r.userId, { method: "microsoft", providerMfa: r.providerMfa, next: "/dashboard" });
    // Microsoft confirmed MFA: done. Otherwise finish with an authenticator code.
    const res = NextResponse.redirect(`${appUrl}${r.providerMfa ? "/dashboard" : "/signin/mfa"}`);
    res.cookies.delete(MS_STATE_COOKIE);
    return res;
  } catch (e) {
    if (e instanceof TeamError || e instanceof EntraError) return fail(e.message);
    console.error("[releaseiq] Microsoft sign-in failed", e);
    return fail("Microsoft sign-in failed. Please try again.");
  }
}
