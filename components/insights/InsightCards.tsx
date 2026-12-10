import Link from "next/link";
import { fmtHours, fmtMoney, type DowntimeEstimate } from "@/lib/downtime";
import { cn } from "@/lib/format";
import type { Conformance, PracticeStatus } from "@/lib/methodology";
import { Icon } from "../ui/Icon";
import { Card, CardHeader } from "../ui/primitives";

const STATUS: Record<PracticeStatus, { icon: "check" | "alert" | "x" | "more"; cls: string; label: string }> = {
  met: { icon: "check", cls: "bg-emerald-50 text-emerald-700", label: "Met" },
  partial: { icon: "alert", cls: "bg-amber-50 text-amber-700", label: "Partly" },
  missed: { icon: "x", cls: "bg-red-50 text-red-700", label: "Missed" },
  na: { icon: "more", cls: "bg-slate-100 text-slate-400", label: "Doesn't apply" },
};
const LEVEL: Record<Conformance["level"], string> = {
  Conforms: "bg-emerald-50 text-emerald-700 ring-emerald-600/20",
  Partly: "bg-amber-50 text-amber-800 ring-amber-600/20",
  "Off track": "bg-red-50 text-red-700 ring-red-600/20",
  "Not enough data": "bg-slate-50 text-slate-600 ring-slate-300",
};

/** How well this change follows its team's delivery methodology. Doesn't change the risk score. */
export function MethodologyCard({ conformance, source, admin }: { conformance: Conformance | null; source: string; admin?: boolean }) {
  if (!conformance)
    return (
      <Card>
        <CardHeader icon="layers" title="Delivery methodology" description="Not set for this repository" />
        <p className="px-5 pb-5 text-[13px] text-slate-600">
          Pick the team&apos;s methodology (Scrum, Kanban, TDD, Waterfall…) to check each change against its practices.{" "}
          {admin ? <Link href="/methodologies" className="font-medium text-azure-700 hover:underline">Choose one</Link> : <>A workspace admin can choose one on the <Link href="/methodologies" className="font-medium text-azure-700 hover:underline">Methodologies</Link> page.</>} You can also declare <code className="rounded bg-slate-100 px-1 font-mono text-[12px]">methodology: scrum</code> in the repository&apos;s .releasesteward.yml.
        </p>
      </Card>
    );
  const c = conformance;
  return (
    <Card>
      <CardHeader
        icon="layers"
        title="Delivery methodology"
        description={<>{c.methodology.name}{c.methodology.version ? ` (version ${c.methodology.version})` : ""} · {source.replace(/ · version \d+$/, "")}</>}
        action={<span className={cn("inline-flex items-center rounded-md px-2 py-0.5 text-[12px] font-medium ring-1 ring-inset", LEVEL[c.level])}>{c.score === null ? c.level : `${c.score}% · ${c.level}`}</span>}
      />
      {c.score !== null && (
        <div className="px-5">
          <div className="h-1.5 overflow-hidden rounded-full bg-slate-100">
            <div className={cn("riq-grow h-full rounded-full", c.score >= 80 ? "bg-emerald-500" : c.score >= 50 ? "bg-amber-500" : "bg-red-500")} style={{ width: `${c.score}%` }} />
          </div>
        </div>
      )}
      {c.gates && c.gates.length > 0 && (
        <div className="mx-5 mt-3 rounded-md bg-slate-50 px-3 py-2.5 ring-1 ring-inset ring-slate-200">
          <div className="flex flex-wrap items-baseline justify-between gap-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            <span>Stage gates</span>
            <span className="normal-case tracking-normal text-slate-600">{c.stage ? <>Reached <strong className="font-semibold text-slate-800">{c.stage}</strong></> : "No gate passed yet"}</span>
          </div>
          <ol className="mt-2 space-y-1.5">
            {c.gates.map((g, i) => (
              <li key={g.id} className="flex items-start gap-2 text-[12.5px]">
                <span className={cn("mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10.5px] font-semibold", g.status === "passed" ? "bg-emerald-500 text-white" : g.status === "blocked" ? "bg-red-500 text-white" : "bg-amber-100 text-amber-800 ring-1 ring-inset ring-amber-300")}>{g.status === "passed" ? <Icon name="check" className="h-3 w-3" strokeWidth={3} /> : i + 1}</span>
                <div className="min-w-0"><span className="font-medium text-slate-800">{g.name}</span> <span className="text-slate-500">· {g.detail}</span></div>
              </li>
            ))}
          </ol>
        </div>
      )}
      <ul className="divide-y divide-slate-100 pt-2">
        {c.results.map((r) => {
          const t = STATUS[r.status];
          return (
            <li key={r.id} className="flex items-start gap-3 px-5 py-2.5">
              <span className={cn("mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full", t.cls)} title={t.label}>
                <Icon name={t.icon} className="h-3 w-3" strokeWidth={2.4} />
              </span>
              <div className="min-w-0 flex-1">
                <div className={cn("text-[13px]", r.status === "na" ? "text-slate-400" : "text-slate-800")}>{r.name}</div>
                <div className="text-[12px] text-slate-500">{r.detail}</div>
              </div>
            </li>
          );
        })}
      </ul>
      <p className="border-t border-slate-100 px-5 py-2.5 text-[11.5px] text-slate-400">Conformance is shown next to the risk score and never changes it. <Link href="/methodologies" className="text-azure-700 hover:underline">About methodologies</Link></p>
    </Card>
  );
}

/** What a failure of this change would cost across its blast radius. */
export function DowntimeCard({ estimate, admin }: { estimate: DowntimeEstimate | null; admin?: boolean }) {
  if (!estimate)
    return (
      <Card>
        <CardHeader icon="target" title="Cost of failure" description="Needs the service in the dependency graph" />
        <p className="px-5 pb-5 text-[13px] text-slate-600">This repository isn&apos;t in the dependency graph yet. Re-import it, or declare it in a .releasesteward.yml, to estimate what a failure would cost.</p>
      </Card>
    );
  const e = estimate;
  const m = (n: number, compact = true) => fmtMoney(n, e.currency, compact);
  return (
    <Card>
      <CardHeader icon="target" title="Cost of failure" description={`Downtime across the blast radius · ${e.currency}`} action={<Link href="/services" className="text-[12px] font-medium text-azure-700 hover:underline">{admin ? "Set costs" : "Costs per service"}</Link>} />
      <div className="grid grid-cols-3 divide-x divide-slate-100 border-y border-slate-100">
        <Figure label="Expected" value={m(e.expected)} hint={`${Math.round(e.chanceOfFailure * 100)}% chance × if it fails`} strong />
        <Figure label="If it fails" value={m(e.ifFails)} hint={`${fmtHours(e.outageHours.expected)} outage`} />
        <Figure label="Worst case" value={m(e.worstCase)} hint={`${fmtHours(e.outageHours.worst)}, everything down`} />
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-[12.5px]">
          <thead className="text-[11px] uppercase tracking-wider text-slate-400">
            <tr>
              <th className="whitespace-nowrap px-4 py-2 font-medium">Service</th>
              <th className="whitespace-nowrap px-2 py-2 text-right font-medium">Affected</th>
              <th className="whitespace-nowrap px-2 py-2 text-right font-medium">Per hour</th>
              <th className="whitespace-nowrap px-4 py-2 text-right font-medium">If it fails</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {e.lines.map((l) => (
              <tr key={l.service}>
                <td className="px-4 py-2">
                  <div className="whitespace-nowrap font-mono text-slate-800">{l.label}</div>
                  <div className="text-[11px] text-slate-400">{l.relation === "released" ? "this service" : l.relation}</div>
                </td>
                <td className="whitespace-nowrap px-2 py-2 text-right tabular-nums text-slate-600">{Math.round(l.likelihood * 100)}%</td>
                <td className="whitespace-nowrap px-2 py-2 text-right tabular-nums text-slate-700">
                  {m(l.costPerHour)}
                  {l.costSource === "default" && <div className="text-[10.5px] text-slate-400" title={`Default for ${l.criticality} criticality`}>default</div>}
                </td>
                <td className="whitespace-nowrap px-4 py-2 text-right font-medium tabular-nums text-slate-900">{m(l.ifFails)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="space-y-1 border-t border-slate-100 px-5 py-3 text-[11.5px] text-slate-500">
        {e.assumptions.map((a) => (
          <li key={a} className="flex gap-1.5"><span className="text-slate-300">·</span>{a}</li>
        ))}
      </ul>
    </Card>
  );
}

function Figure({ label, value, hint, strong }: { label: string; value: string; hint: string; strong?: boolean }) {
  return (
    <div className="px-4 py-3 text-center">
      <div className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-500">{label}</div>
      <div className={cn("mt-0.5 tabular-nums", strong ? "text-[22px] font-semibold text-slate-900" : "text-[18px] font-semibold text-slate-700")}>{value}</div>
      <div className="text-[11px] leading-snug text-slate-400">{hint}</div>
    </div>
  );
}
