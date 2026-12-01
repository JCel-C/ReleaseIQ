import Link from "next/link";
import { cn } from "@/lib/format";
import type { LinkedWork, WorkNode } from "@/lib/workitems/tree";
import { Icon } from "../ui/Icon";
import { Card, CardHeader } from "../ui/primitives";

const LEVEL: Record<WorkNode["level"], string> = {
  epic: "bg-violet-50 text-violet-700 ring-violet-200",
  feature: "bg-azure-50 text-azure-700 ring-azure-200",
  story: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  bug: "bg-red-50 text-red-700 ring-red-200",
  task: "bg-slate-50 text-slate-600 ring-slate-200",
  other: "bg-slate-50 text-slate-600 ring-slate-200",
};
const STATUS: Record<WorkNode["statusCategory"], string> = { todo: "bg-slate-100 text-slate-600", doing: "bg-amber-50 text-amber-800", done: "bg-emerald-50 text-emerald-700" };
const TRACKER = { jira: "Jira", azure: "Azure DevOps" } as const;

/** Which epics, features, stories, tasks and bugs this change delivers, from Jira or Azure DevOps. */
export function LinkedWorkCard({ work, admin }: { work: LinkedWork; admin?: boolean }) {
  const w = work;
  const pct = w.totalPulls ? Math.round((w.linkedPulls / w.totalPulls) * 100) : null;
  const unlinked = w.pulls.filter((p) => !p.refs.length);
  return (
    <Card>
      <CardHeader
        icon="flag"
        title="Linked work"
        description={w.connectors.length ? `Stories, tasks and bugs from ${w.connectors.map((k) => TRACKER[k]).join(" and ")}` : "Work item references in pull requests and commits"}
        action={pct === null ? undefined : <span className={cn("inline-flex rounded-md px-2 py-0.5 text-[12px] font-medium ring-1 ring-inset", pct >= 80 ? "bg-emerald-50 text-emerald-700 ring-emerald-600/20" : pct >= 50 ? "bg-amber-50 text-amber-800 ring-amber-600/20" : "bg-red-50 text-red-700 ring-red-600/20")}>{w.linkedPulls} of {w.totalPulls} PRs linked</span>}
      />
      {w.tree.length > 0 ? (
        <ul className="px-3 pb-2">{w.tree.map((n) => <Node key={`${n.kind}:${n.key}`} n={n} depth={0} />)}</ul>
      ) : w.refs.length === 0 ? (
        <p className="px-5 pb-4 text-[13px] text-slate-600">
          No pull request or commit in this change names a work item. Put the key in the PR title, description or branch name: <code className="rounded bg-slate-100 px-1 font-mono text-[12px]">PAY-123</code> for Jira or <code className="rounded bg-slate-100 px-1 font-mono text-[12px]">AB#123</code> for Azure Boards.
        </p>
      ) : null}
      {w.unresolved.length > 0 && (
        <div className="border-t border-slate-100 px-5 py-3 text-[12.5px]">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Referenced, not looked up</div>
          <ul className="mt-1.5 flex flex-wrap gap-1.5">
            {w.unresolved.map((u) => (
              <li key={`${u.ref.kind}:${u.ref.key}`} className="rounded-md bg-slate-50 px-2 py-0.5 font-mono text-[11.5px] text-slate-700 ring-1 ring-inset ring-slate-200" title={u.reason}>
                {u.ref.kind === "azure" ? `AB#${u.ref.key}` : u.ref.key} <span className="font-sans text-slate-400">· {u.reason}</span>
              </li>
            ))}
          </ul>
          {w.unresolved.some((u) => u.reason === "no connector") && (
            <p className="mt-2 text-slate-500">{admin ? <><Link href="/connectors" className="font-medium text-azure-700 hover:underline">Connect Jira or Azure DevOps</Link> to see titles, types, statuses and the epic each item belongs to.</> : "A workspace admin can connect Jira or Azure DevOps to show titles and statuses."}</p>
          )}
        </div>
      )}
      {unlinked.length > 0 && (
        <div className="border-t border-slate-100 px-5 py-3 text-[12.5px]">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Not linked to any work item</div>
          <ul className="mt-1.5 space-y-1">
            {unlinked.slice(0, 6).map((p) => <li key={p.number} className="truncate text-slate-600"><span className="font-mono text-slate-400">#{p.number}</span> {p.title}</li>)}
            {unlinked.length > 6 && <li className="text-slate-400">and {unlinked.length - 6} more</li>}
          </ul>
        </div>
      )}
    </Card>
  );
}

function Node({ n, depth }: { n: WorkNode; depth: number }) {
  return (
    <li>
      <div className="flex items-start gap-2 rounded-md px-2 py-1.5 hover:bg-slate-50" style={{ paddingLeft: 8 + depth * 18 }}>
        {depth > 0 && <span className="mt-1 text-slate-300">└</span>}
        <span className={cn("mt-0.5 shrink-0 rounded px-1.5 py-px text-[10.5px] font-semibold uppercase tracking-wide ring-1 ring-inset", LEVEL[n.level])}>{n.type}</span>
        <div className="min-w-0 flex-1">
          <a href={n.url} target="_blank" rel="noopener noreferrer" className={cn("text-[13px] hover:underline", n.referenced ? "font-semibold text-slate-900" : "text-slate-700")}>
            <span className="font-mono text-[12px] text-azure-700">{n.kind === "azure" ? `#${n.key}` : n.key}</span> {n.title}
          </a>
        </div>
        <span className={cn("shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium", STATUS[n.statusCategory])}>{n.status}</span>
        <Icon name="external" className="mt-1 h-3 w-3 shrink-0 text-slate-300" />
      </div>
      {n.children.length > 0 && <ul>{n.children.map((c) => <Node key={`${c.kind}:${c.key}`} n={c} depth={depth + 1} />)}</ul>}
    </li>
  );
}
