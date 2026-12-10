import { NextResponse } from "next/server";
import { appConfig, installUrl } from "@/lib/github/app";
import { INSTALL_STATE_COOKIE } from "@/lib/github/install";
import { githubConfig } from "@/lib/server/config";
import { randomToken } from "@/lib/server/crypto";
import { currentViewer, oauthStateCookie } from "@/lib/server/session";

export const runtime = "nodejs";

// GET /api/github/app/install → GitHub's "Install Release Steward" page (workspace admins). GitHub sends the
// person back to /api/github/app/setup with the installation id and this state.
export async function GET() {
  const base = githubConfig().appUrl;
  if (!appConfig().configured) return NextResponse.redirect(`${base}/connect?error=app_not_configured`);
  const viewer = await currentViewer();
  if (!viewer) return NextResponse.redirect(`${base}/signin`);
  if (!viewer.admin) return NextResponse.redirect(`${base}/connect?error=app_admin_only`);
  const state = randomToken(24);
  const res = NextResponse.redirect(installUrl(state));
  res.cookies.set(oauthStateCookie(state, INSTALL_STATE_COOKIE));
  return res;
}
