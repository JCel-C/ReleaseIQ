import Link from "next/link";
import { getDb } from "@/lib/db";
import { appConfig } from "@/lib/github/app";
import { stoppedSyncs } from "@/lib/live/syncHealth";
import { orgState } from "@/lib/org";
import { currentViewer } from "@/lib/server/session";
import { Icon } from "../ui/Icon";

/** Shown above every page when repositories have stopped syncing, with the way to fix it. */
export async function SyncBanner() {
  const user = await currentViewer().catch(() => null);
  if (!user) return null;
  const db = getDb();
  if (orgState(db, user.id)?.state.readOnly) return null; // OrgBanner already says syncing is paused
  const stopped = stoppedSyncs(db, user.id);
  if (!stopped.length) return null;
  const access = stopped.filter((s) => s.kind === "access");
  const shown = access.length ? access : stopped;
  const what = shown.length === 1 ? shown[0].fullName : `${shown.length} repositories`;
  const since = new Date(shown.map((s) => s.since).sort()[0]).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  const link = "font-medium underline underline-offset-2";
  return (
    <div role="status" className="border-b border-amber-200 bg-amber-50 text-amber-900">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 text-[13px] sm:px-6">
        <Icon name="alert" className="h-4 w-4 shrink-0" />
        {access.length ? (
          <>
            <span>Syncing stopped for {what} on {since}: Release Steward can&apos;t read {shown.length === 1 ? "it" : "them"} on GitHub any more, so new changes aren&apos;t scored.</span>
            {user.admin && appConfig().configured && <Link href="/connect" className={link}>Add the GitHub App</Link>}
            {user.isOwner ? <a href="/api/auth/github/login" className={link}>Log in with GitHub again</a> : !user.admin && <span>Ask an admin to reconnect GitHub.</span>}
          </>
        ) : (
          <span>Syncing has been failing for {what} since {since}. We keep trying every few minutes, and new changes aren&apos;t scored until it works.</span>
        )}
      </div>
    </div>
  );
}
