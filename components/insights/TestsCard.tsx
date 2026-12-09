import Link from "next/link";
import { cn } from "@/lib/format";
import type { ChangeTests, SuiteResult } from "@/lib/testresults/types";
import { Icon } from "../ui/Icon";
import { Card, CardHeader } from "../ui/primitives";

const dur = (ms: number | null) => (ms === null ? null : ms < 60_000 ? `${Math.round(ms / 1000)}s` : `${Math.round(ms / 60_000)} min`);
const covTone = (p: number) => (p >= 80 ? "bg-emerald-500" : p >= 60 ? "bg-amber-400" : "bg-red-500");

/** Test results and coverage uploaded from CI for this change: what the risk score used. */
export function TestsCard({ tests: t, admin }: { tests: ChangeTests; admin?: boolean }) {
  const tt = t.totals;
  const verdict =
    !tt || !tt.tests ? null
    : tt.failed ? { text: `${tt.failed} failing`, cls: "bg-red-50 text-red-700 ring-red-600/20" }
    : { text: "All passed", cls: "bg-emerald-50 text-emerald-700 ring-emerald-600/20" };
  return (
    <Card>
      <CardHeader
        icon="checkCircle"
        title="Tests"
        description={tt ? `${tt.tests ? `${tt.tests.toLocaleString("en-GB")} tests` : "Coverage only"} across ${tt.suites} suite${tt.suites === 1 ? "" : "s"}${tt.lineCoverage !== null ? ` · ${tt.lineCoverage}% line coverage` : ""}` : "Test results and coverage uploaded from CI"}
        action={verdict ? <span className={cn("inline-flex rounded-md px-2 py-0.5 text-[12px] font-medium ring-1 ring-inset", verdict.cls)}>{verdict.text}</span> : undefined}
      />
      {t.suites.length ? (
        <ul className="divide-y divide-slate-100">{t.suites.map((s) => <Suite key={s.suite} s={s} />)}</ul>
      ) : (
        <p className="px-5 py-4 text-[13px] text-slate-600">
          No test results uploaded for {t.commits ? `the ${t.commits} commit${t.commits === 1 ? "" : "s"} in this change` : "this change"}. Failing tests raise the risk score and passing ones lower it.{" "}
          {admin ? <Link href="/connectors#tests" className="font-medium text-azure-700 hover:underline">Add an upload step to your pipeline</Link> : "A workspace admin can add an upload step to your pipeline."}
        </p>
      )}
    </Card>
  );
}

function Suite({ s }: { s: SuiteResult }) {
  const passed = s.tests !== null ? s.tests - (s.failed ?? 0) - (s.skipped ?? 0) : null;
  return (
    <li className="px-5 py-3">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="text-[13px] font-medium text-slate-900">{s.suite}</span>
        <span className="text-[11.5px] text-slate-400"><span className="font-mono">{s.sha.slice(0, 7)}</span>{dur(s.durationMs) ? ` · ${dur(s.durationMs)}` : ""} · {s.formats.join(" + ")}</span>
        {s.runUrl && <a href={s.runUrl} target="_blank" rel="noopener noreferrer" className="text-[11.5px] font-medium text-azure-700 hover:underline">CI run <Icon name="external" className="inline h-3 w-3" /></a>}
        {s.tests !== null && (
          <span className={cn("ml-auto inline-flex shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset", s.failed ? "bg-red-50 text-red-700 ring-red-600/20" : "bg-emerald-50 text-emerald-700 ring-emerald-600/20")}>
            {s.failed ? `${s.failed} failed` : `${passed} passed`}{s.skipped ? ` · ${s.skipped} skipped` : ""}
          </span>
        )}
      </div>
      {s.lineCoverage !== null && (
        <div className="mt-2 flex items-center gap-2 text-[11.5px] text-slate-500">
          <span className="w-16 shrink-0">Lines</span>
          <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-100"><span className={cn("riq-grow block h-full rounded-full", covTone(s.lineCoverage))} style={{ width: `${s.lineCoverage}%` }} /></span>
          <span className="w-12 shrink-0 text-right tabular-nums text-slate-700">{s.lineCoverage}%</span>
        </div>
      )}
      {s.branchCoverage !== null && (
        <div className="mt-1 flex items-center gap-2 text-[11.5px] text-slate-500">
          <span className="w-16 shrink-0">Branches</span>
          <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-100"><span className={cn("riq-grow block h-full rounded-full", covTone(s.branchCoverage))} style={{ width: `${s.branchCoverage}%` }} /></span>
          <span className="w-12 shrink-0 text-right tabular-nums text-slate-700">{s.branchCoverage}%</span>
        </div>
      )}
      {s.failing.length > 0 && (
        <ul className="mt-2 space-y-1">
          {s.failing.slice(0, 5).map((f, i) => (
            <li key={i} className="rounded-md bg-red-50/60 px-2 py-1 text-[12px] text-red-900 ring-1 ring-inset ring-red-100">
              <span className="font-medium">{f.name}</span>{f.classname && <span className="text-red-700/70"> · {f.classname}</span>}
              {f.message && <div className="truncate text-[11.5px] text-red-800/80">{f.message}</div>}
            </li>
          ))}
          {s.failing.length > 5 && <li className="text-[11.5px] text-slate-500">and {s.failing.length - 5} more</li>}
        </ul>
      )}
    </li>
  );
}
