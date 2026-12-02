import Link from "next/link";
import { cn } from "@/lib/format";
import type { ChangePipelines, PipelineRun, RunStatus } from "@/lib/pipelines/types";
import { Icon } from "../ui/Icon";
import { Card, CardHeader } from "../ui/primitives";

const STATUS: Record<RunStatus, { label: string; pill: string; dot: string }> = {
  succeeded: { label: "Passed", pill: "bg-emerald-50 text-emerald-700 ring-emerald-600/20", dot: "bg-emerald-500" },
  failed: { label: "Failed", pill: "bg-red-50 text-red-700 ring-red-600/20", dot: "bg-red-500" },
  running: { label: "Running", pill: "bg-amber-50 text-amber-800 ring-amber-600/20", dot: "bg-amber-400" },
  cancelled: { label: "Cancelled", pill: "bg-slate-100 text-slate-600 ring-slate-500/20", dot: "bg-slate-300" },
  other: { label: "Not run", pill: "bg-slate-50 text-slate-500 ring-slate-400/20", dot: "bg-slate-200" },
};
const ENV_LABEL: Record<string, string> = { development: "Dev", qa: "QA", uat: "UAT", staging: "Staging", "pre-production": "Pre-prod", production: "Production" };
const KIND_LABEL = { pipeline: "Pipeline", build: "Build", deploy: "Deploy" } as const;

/** The CI/CD runs that built, tested and deployed this change, with their stages and the environments reached. */
export function PipelinesCard({ pipelines: p, admin }: { pipelines: ChangePipelines; admin?: boolean }) {
  const verdict =
    p.latest.length === 0 ? null
    : p.failed ? { text: `${p.failed} failed`, cls: STATUS.failed.pill }
    : p.running ? { text: `${p.running} running`, cls: STATUS.running.pill }
    : p.succeeded === p.latest.length ? { text: "All passed", cls: STATUS.succeeded.pill }
    : { text: `${p.succeeded} of ${p.latest.length} passed`, cls: STATUS.cancelled.pill };
  const runs = p.runs.slice(0, 8);
  return (
    <Card>
      <CardHeader
        icon="zap"
        title="Pipelines"
        description={p.tools.length ? `Builds, tests and deploys from ${p.tools.join(", ")}` : "CI/CD runs for this change's commits"}
        action={verdict ? <span className={cn("inline-flex rounded-md px-2 py-0.5 text-[12px] font-medium ring-1 ring-inset", verdict.cls)}>{verdict.text}</span> : undefined}
      />
      {p.runs.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 px-5 pb-3 text-[12px]">
          <span className="text-slate-500">Reached:</span>
          {p.deployedTo.length ? (
            p.deployedTo.map((e, i) => (
              <span key={e} className="inline-flex items-center gap-1.5">
                {i > 0 && <span className="text-slate-300">→</span>}
                <span className={cn("rounded-full px-2 py-0.5 font-medium ring-1 ring-inset", e === "production" ? "bg-azure-50 text-azure-700 ring-azure-200" : "bg-slate-50 text-slate-700 ring-slate-200")}>{ENV_LABEL[e] ?? e}</span>
              </span>
            ))
          ) : (
            <span className="text-slate-600">not deployed yet</span>
          )}
        </div>
      )}
      {runs.length > 0 ? (
        <ul className="divide-y divide-slate-100 border-t border-slate-100">{runs.map((r) => <Run key={`${r.provider}:${r.runId}`} r={r} />)}</ul>
      ) : (
        <p className="px-5 pb-4 text-[13px] text-slate-600">
          No pipeline run found for {p.commits ? `the ${p.commits} commit${p.commits === 1 ? "" : "s"} in this change` : "this change"}. GitHub Actions runs show up automatically after the next sync.{" "}
          {admin ? <><Link href="/connectors#pipelines" className="font-medium text-azure-700 hover:underline">Connect AWS, Azure Pipelines, Jenkins or GitLab</Link> to match their runs too.</> : "A workspace admin can connect AWS, Azure Pipelines, Jenkins or GitLab."}
        </p>
      )}
      {p.runs.length > runs.length && <p className="border-t border-slate-100 px-5 py-2 text-[12px] text-slate-500">and {p.runs.length - runs.length} older run{p.runs.length - runs.length === 1 ? "" : "s"}</p>}
    </Card>
  );
}

function Run({ r }: { r: PipelineRun }) {
  const s = STATUS[r.status];
  return (
    <li className="px-5 py-3">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="rounded bg-slate-100 px-1.5 py-px text-[10.5px] font-semibold uppercase tracking-wide text-slate-600">{r.tool}</span>
        <a href={r.url} target="_blank" rel="noopener noreferrer" className="min-w-0 truncate text-[13px] font-medium text-slate-900 hover:underline">{r.pipeline}</a>
        <span className="text-[11.5px] text-slate-400">{KIND_LABEL[r.kind]}{r.environment ? ` · ${ENV_LABEL[r.environment] ?? r.environment}` : ""} · <span className="font-mono">{r.commitSha.slice(0, 7)}</span></span>
        <span className={cn("ml-auto inline-flex shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset", s.pill)}>{s.label}</span>
        <Icon name="external" className="h-3 w-3 shrink-0 text-slate-300" />
      </div>
      {r.stages.length > 0 && (
        <ol className="mt-2 flex flex-wrap items-center gap-1">
          {r.stages.map((st, i) => (
            <li key={`${st.name}-${i}`} className="inline-flex items-center gap-1">
              {i > 0 && <span className="h-px w-2 bg-slate-200" />}
              <span className="inline-flex items-center gap-1.5 rounded-md bg-slate-50 px-1.5 py-0.5 text-[11.5px] text-slate-700 ring-1 ring-inset ring-slate-200" title={STATUS[st.status].label}>
                <span className={cn("h-1.5 w-1.5 rounded-full", STATUS[st.status].dot)} />
                {st.name}
              </span>
            </li>
          ))}
        </ol>
      )}
    </li>
  );
}
