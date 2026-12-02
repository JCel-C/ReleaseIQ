import type { LiveItem } from "@/lib/live/views";
import { PageHeader } from "../shell/PageHeader";
import { Card, CardHeader } from "../ui/primitives";
import { SyncNowButton } from "./actions";
import { UpdatedAgo } from "./LiveProvider";
import { LiveTable } from "./parts";
import type { GateStatus } from "@/lib/governance/policies";

export function LiveReleases({ prs, releases, owner, repositoryIds, lastActivityAt, gates }: { prs: LiveItem[]; releases: LiveItem[]; owner: string; repositoryIds: number[]; lastActivityAt: string | null; gates: Record<string, GateStatus> }) {
  return (
    <>
      <PageHeader
        crumbs={[{ label: owner, href: "/dashboard" }, { label: "Releases" }]}
        icon="rocket"
        title="Releases"
        subtitle={<>{prs.length} open pull requests · {releases.length} releases · scored automatically · <UpdatedAgo at={lastActivityAt} /></>}
        actions={<SyncNowButton repositoryIds={repositoryIds} />}
      />
      <div className="mx-auto max-w-[1440px] space-y-5 px-6 py-5">
        <Card>
          <CardHeader title="Release candidates (open pull requests)" icon="git" />
          <LiveTable items={prs} gates={gates} empty="No open pull requests." />
        </Card>
        <Card>
          <CardHeader title="Releases" icon="rocket" />
          <LiveTable items={releases} gates={gates} empty="No releases imported yet. Publish a GitHub release on a connected repository." />
        </Card>
      </div>
    </>
  );
}
