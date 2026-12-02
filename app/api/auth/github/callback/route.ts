import { NextResponse, type NextRequest } from "next/server";
import { getDb } from "@/lib/db";
import { saveGithubToken, upsertUser } from "@/lib/db/queries";
import { githubConfig } from "@/lib/server/config";
import { encrypt } from "@/lib/server/crypto";
import { exchangeCodeForToken, GitHubClient } from "@/lib/server/github";
import { STATE_COOKIE, startSession } from "@/lib/server/session";
import { audit } from "@/lib/governance/audit";
import { orgOf } from "@/lib/org";
import { resolveViewer } from "@/lib/team";

export const runtime = "nodejs";

// GET /api/auth/github/callback?code=…&state=… (GitHub redirects here)
export async function GET(req: NextRequest) {
  const cfg = githubConfig();
  const back = (params: string) => {
    const res = NextResponse.redirect(`${cfg.appUrl}/connect?${params}`);
    res.cookies.delete(STATE_COOKIE);
    return res;
  };

  const code = req.nextUrl.searchParams.get("code");
  const state = req.nextUrl.searchParams.get("state");
  const ghError = req.nextUrl.searchParams.get("error");
  if (ghError) return back(`error=${encodeURIComponent(ghError === "access_denied" ? "access_denied" : ghError)}`);

  const expected = req.cookies.get(STATE_COOKIE)?.value;
  if (!code || !state || !expected || state !== expected) return back("error=invalid_state");

  try {
    const token = await exchangeCodeForToken({ clientId: cfg.clientId, clientSecret: cfg.clientSecret, code, redirectUri: cfg.redirectUri });
    const ghUser = await new GitHubClient(token.accessToken).user();
    const db = getDb();
    const user = upsertUser(db, ghUser);
    saveGithubToken(db, user.id, encrypt(token.accessToken), token.tokenType, token.scopes);
    // New here, not on anyone's team and no organisation yet: name it after logging in (self-service sign-up)
    const v = resolveViewer(db, user);
    const isNew = v.isOwner && !orgOf(db, user.id) && !db.prepare(`SELECT 1 FROM repositories WHERE user_id = ? LIMIT 1`).get(user.id);
    // GitHub doesn't tell us whether 2FA was used for this sign-in, so every GitHub login finishes with an authenticator code.
    await startSession(user.id, { method: "github", next: isNew ? "/onboarding" : "/dashboard" });
    audit(db, { userId: v.id, actor: user.login, action: "auth.github_verified", summary: `${user.login} signed in with GitHub; authenticator code next`, details: { githubId: user.github_id } });
    const res = NextResponse.redirect(`${cfg.appUrl}/signin/mfa`);
    res.cookies.delete(STATE_COOKIE);
    return res;
  } catch (e) {
    console.error("[releaseiq] OAuth callback failed", e);
    return back(`error=${encodeURIComponent(e instanceof Error ? e.message : "oauth_failed")}`);
  }
}
