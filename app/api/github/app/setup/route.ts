import { NextResponse, type NextRequest } from "next/server";
import { getDb } from "@/lib/db";
import { appConfig, clientForUser, listInstallations } from "@/lib/github/app";
import { completeInstallation, INSTALL_STATE_COOKIE, InstallError } from "@/lib/github/install";
import { captureError } from "@/lib/monitoring/capture";
import { githubConfig } from "@/lib/server/config";
import { GitHubError } from "@/lib/server/github";
import { currentViewer } from "@/lib/server/session";

export const runtime = "nodejs";

// GET /api/github/app/setup?installation_id=…&setup_action=install|update|request&state=…
// The GitHub App's "Setup URL": GitHub sends the person here after they install or change the app.
export async function GET(req: NextRequest) {
  const base = githubConfig().appUrl;
  const back = (q: string) => {
    const res = NextResponse.redirect(`${base}/connect?${q}`);
    res.cookies.delete(INSTALL_STATE_COOKIE);
    return res;
  };
  if (!appConfig().configured) return back("error=app_not_configured");
  const viewer = await currentViewer();
  if (!viewer) return NextResponse.redirect(`${base}/signin`);
  const p = req.nextUrl.searchParams;
  // An organisation member asked their GitHub admins to approve the app: nothing to add yet.
  if (p.get("setup_action") === "request") return back("app=requested");
  if (!viewer.admin) return back("error=app_admin_only");
  const id = Number(p.get("installation_id"));
  if (!Number.isSafeInteger(id) || id <= 0) return back("error=app_failed");

  // Started here: the state must match. Changed on GitHub ("Redirect on update"): there's no state, so
  // only refresh an installation this workspace already has.
  const state = p.get("state");
  const expected = req.cookies.get(INSTALL_STATE_COOKIE)?.value;
  const db = getDb();
  if (state ? state !== expected : !listInstallations(db, viewer.id).some((i) => i.installation_id === id)) return back("error=invalid_state");

  try {
    // An expired login can't confirm the installation: ask them to log in again.
    const person = await clientForUser(db, viewer.personId).catch((e) => {
      if (e instanceof GitHubError && e.status === 401) return null;
      throw e;
    });
    const r = await completeInstallation(db, viewer, id, person);
    return back(`app=installed&account=${encodeURIComponent(r.installation.account?.login ?? "")}&moved=${r.moved.length}`);
  } catch (e) {
    if (e instanceof InstallError) return back(`error=${e.code === "not_yours" ? "app_not_yours" : e.code === "relogin" ? "app_relogin" : "app_failed"}`);
    captureError(e, { source: "server", route: "/api/github/app/setup" });
    return back("error=app_failed");
  }
}
