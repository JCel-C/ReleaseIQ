import { NextResponse, type NextRequest } from "next/server";
import { getDb } from "@/lib/db";
import { beginMicrosoftSignIn } from "@/lib/entra/store";
import { githubConfig } from "@/lib/server/config";
import { rateLimited } from "@/lib/server/rateLimit";
import { MS_STATE_COOKIE, msStateCookie } from "@/lib/server/session";
import { TeamError } from "@/lib/team";

export const runtime = "nodejs";

// GET /api/auth/microsoft/start?email=…&ws=… → redirect to the workspace's Microsoft sign-in page
export async function GET(req: NextRequest) {
  const { appUrl } = githubConfig();
  const email = req.nextUrl.searchParams.get("email") ?? "";
  const ws = Number(req.nextUrl.searchParams.get("ws")) || null;
  // Start on the public host: Microsoft redirects back there and the state cookie must match.
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  if (host && host !== new URL(appUrl).host && appUrl.startsWith("https://")) return NextResponse.redirect(`${appUrl}/api/auth/microsoft/start${req.nextUrl.search}`);
  if (!email) return NextResponse.redirect(`${appUrl}/signin`);
  const limited = rateLimited(req, "signin", { redirectTo: `${appUrl}/signin?email=${encodeURIComponent(email)}` });
  if (limited) return limited;
  try {
    const { url, cookie } = beginMicrosoftSignIn(getDb(), { email, ws }, appUrl);
    const res = NextResponse.redirect(url);
    res.cookies.set(msStateCookie(cookie));
    return res;
  } catch (e) {
    const msg = e instanceof TeamError ? e.message : "Microsoft sign-in isn't available right now.";
    const res = NextResponse.redirect(`${appUrl}/signin?email=${encodeURIComponent(email)}&error=${encodeURIComponent(msg)}`);
    res.cookies.delete(MS_STATE_COOKIE);
    return res;
  }
}
