import { NextResponse } from "next/server";
import { appConfig } from "@/lib/github/app";
import { githubConfig } from "@/lib/server/config";
import { randomToken } from "@/lib/server/crypto";
import { rateLimited } from "@/lib/server/rateLimit";
import { oauthStateCookie } from "@/lib/server/session";

export const runtime = "nodejs";

// GET /api/auth/github/login → redirects to GitHub's consent screen
export async function GET(req: Request) {
  const cfg = githubConfig();
  if (!cfg.configured) return NextResponse.redirect(`${cfg.appUrl}/connect?error=not_configured`);

  // Sign-in must start on the public host: GitHub redirects back there, and the state cookie must match.
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  const publicHost = new URL(cfg.appUrl).host;
  if (host && host !== publicHost && cfg.appUrl.startsWith("https://")) return NextResponse.redirect(`${cfg.appUrl}/api/auth/github/login`);

  const limited = rateLimited(req, "signin", { redirectTo: `${cfg.appUrl}/signin` });
  if (limited) return limited;

  const state = randomToken(24);
  const url = new URL("https://github.com/login/oauth/authorize");
  url.searchParams.set("client_id", cfg.clientId);
  url.searchParams.set("redirect_uri", cfg.redirectUri);
  // A GitHub App's login has no scopes (the app's permissions apply); an OAuth App needs them.
  if (!appConfig().configured) url.searchParams.set("scope", cfg.scopes);
  url.searchParams.set("state", state);
  url.searchParams.set("allow_signup", "false");
  // Without this GitHub silently reuses whichever account is logged in on github.com, so logging out of
  // Release Steward and back in always returns the same person. The picker lets people choose or add an account.
  url.searchParams.set("prompt", "select_account");

  const res = NextResponse.redirect(url);
  res.cookies.set(oauthStateCookie(state));
  return res;
}
