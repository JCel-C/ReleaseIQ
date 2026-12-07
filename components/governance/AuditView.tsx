import Link from "next/link";
import { cn } from "@/lib/format";
import { AUDIT_CATEGORIES, type AuditRow, type ChainVerification } from "@/lib/governance/audit";
import { PageHeader } from "../shell/PageHeader";
import { Icon } from "../ui/Icon";
import { Button, Card } from "../ui/primitives";

const tone = (action: string) =>
  action.startsWith("approval.rejected") || action.endsWith("failed") ? "bg-red-50 text-red-700" : action.startsWith("approval.approved") ? "bg-emerald-50 text-emerald-700" : action.startsWith("policy") ? "bg-violet-50 text-violet-700" : action.startsWith("webhook") ? "bg-azure-50 text-azure-700" : action.startsWith("assessment") ? "bg-iq-50 text-iq-700" : "bg-slate-100 text-slate-600";

export function AuditView({ events, verification, owner, filter }: { events: AuditRow[]; verification: ChainVerification; owner: string; filter: { action?: string; q?: string } }) {
  const qs = (o: Record<string, string | undefined>) => {
    const p = new URLSearchParams(Object.entries({ ...filter, ...o }).filter(([, v]) => v) as [string, string][]);
    return p.toString() ? `?${p}` : "";
  };
  return (
    <>
      <PageHeader
        crumbs={[{ label: owner, href: "/dashboard" }, { label: "Governance" }, { label: "Audit log" }]}
        icon="history"
        title="Audit log"
        subtitle="Append-only record of every sign-in, import, webhook, assessment, policy change, approval and document download"
        actions={<a href={`/api/governance/audit${qs({ format: "csv" })}`}><Button icon="download">Export CSV</Button></a>}
      />
      <div className="mx-auto max-w-[1440px] space-y-5 px-6 py-5">
        <div className={cn("flex items-start gap-3 rounded-lg px-4 py-3 text-[13px] ring-1 ring-inset", verification.ok ? "bg-emerald-50 text-emerald-900 ring-emerald-200" : "bg-red-50 text-red-900 ring-red-200")}>
          <Icon name={verification.ok ? "shield" : "alert"} className={cn("mt-0.5 h-4 w-4", verification.ok ? "text-emerald-600" : "text-red-600")} />
          <div className="flex-1">
            <strong>{verification.ok ? "Integrity verified." : "Integrity check failed."}</strong>{" "}
            {verification.ok
              ? `All ${verification.checked} events are hash-chained and unaltered. Each entry's SHA-256 covers its content and the previous entry, so any edit or deletion is detectable.${verification.erased ? ` ${verification.erased} event${verification.erased === 1 ? " was" : "s were"} removed when an organisation was deleted; their links are kept and sealed, so the chain still verifies.` : ""}`
              : `Event #${verification.brokenAt}: ${verification.reason} Treat entries from this point as untrusted.`}
            {verification.head && <div className="mt-1 font-mono text-[11px] opacity-70">Chain head: {verification.head}</div>}
          </div>
          <Link href={`/audit${qs({})}`}><Button icon="refresh">Verify again</Button></Link>
        </div>

        <Card>
          <form className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-5 py-3" action="/audit">
            <Link href={`/audit${qs({ action: undefined })}`} className={cn("rounded-full px-2.5 py-1 text-[12px]", !filter.action ? "bg-azure-600 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200")}>All</Link>
            {AUDIT_CATEGORIES.map((c) => (
              <Link key={c.prefix} href={`/audit${qs({ action: c.prefix })}`} className={cn("rounded-full px-2.5 py-1 text-[12px]", filter.action === c.prefix ? "bg-azure-600 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200")}>{c.label}</Link>
            ))}
            {filter.action && <input type="hidden" name="action" value={filter.action} />}
            <input name="q" defaultValue={filter.q ?? ""} placeholder="Search actor, subject, summary" className="ml-auto w-64 rounded-md border border-slate-300 px-2.5 py-1 text-[13px] outline-none focus:border-azure-500" />
          </form>
          {events.length ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[13px]">
                <thead><tr className="border-b border-slate-100 text-[11px] uppercase tracking-wide text-slate-400"><th className="px-5 py-2 font-medium">When (UTC)</th><th className="px-3 py-2 font-medium">Actor</th><th className="px-3 py-2 font-medium">Action</th><th className="px-3 py-2 font-medium">Subject</th><th className="px-3 py-2 font-medium">What happened</th><th className="px-5 py-2 font-medium">Hash</th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {events.map((e) => (
                    <tr key={e.id} className="align-top">
                      <td className="whitespace-nowrap px-5 py-2.5 font-mono text-[12px] text-slate-500">{e.at.replace("T", " ").slice(0, 19)}</td>
                      <td className="whitespace-nowrap px-3 py-2.5 font-mono text-[12px] text-slate-700">{e.actor}</td>
                      <td className="px-3 py-2.5"><span className={cn("whitespace-nowrap rounded px-1.5 py-0.5 font-mono text-[11px]", tone(e.action))}>{e.action}</span></td>
                      <td className="max-w-[220px] truncate px-3 py-2.5 text-slate-600" title={e.subject ?? ""}>{e.subject ?? "–"}</td>
                      <td className="px-3 py-2.5 text-slate-800">{e.summary}</td>
                      <td className="px-5 py-2.5 font-mono text-[11px] text-slate-400" title={e.hash}>{e.hash.slice(0, 10)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="px-5 py-6 text-[13px] text-slate-500">No events match.</p>
          )}
        </Card>
      </div>
    </>
  );
}
