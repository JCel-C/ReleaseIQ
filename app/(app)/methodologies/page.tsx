import Link from "next/link";
import { DemoBanner } from "@/components/live/parts";
import { ApplyPreset } from "@/components/methodology/ApplyPreset";
import { PageHeader } from "@/components/shell/PageHeader";
import { Icon } from "@/components/ui/Icon";
import { Badge, Card, CardHeader } from "@/components/ui/primitives";
import { DEMO_METHODOLOGY } from "@/lib/demoInsights";
import { cn } from "@/lib/format";
import { getPolicySettings, governanceFor, listSubjects, syncApprovals } from "@/lib/governance/store";
import { describeParams, POLICY_BY_KEY } from "@/lib/governance/policies";
import { liveContext } from "@/lib/live/page";
import { repositoriesOf } from "@/lib/live/views";
import { BLOCKS, BUILTIN_DEFS, ENVIRONMENTS, evaluateConformance, METHODOLOGIES, METRICS, type Methodology } from "@/lib/methodology";
import { listCustom, methodologiesFor, resolveMethodology, usageOf } from "@/lib/methodology/custom";
import { MethodologyStudio, UseAsTemplate, type Catalog } from "@/components/methodology/MethodologyStudio";
import { POLICIES } from "@/lib/governance/policies";
import { APPROVAL_ROLES } from "@/lib/roles";
import { getSettings, methodologyFor } from "@/lib/workspace";

export const metadata = { title: "Methodologies · Release Steward" };
export const dynamic = "force-dynamic";

/** "Commits allowed without a PR" → "commits allowed without a PR" (keeps acronyms). */

interface RepoRow {
  name: string;
  methodology: string | null;
  source: string;
  conformance: number | null;
  checked: number;
}

export default async function Page() {
  const { db, user, live, owner, scope, orgStatus } = await liveContext();
  const all: Methodology[] = user && live ? methodologiesFor(db, user.id) : METHODOLOGIES;
  const byId = new Map(all.map((m) => [m.id, m]));
  let rows: RepoRow[];
  let defaultMethodology: string | null = null;
  if (user && live) {
    const settings = getSettings(db, user.id);
    defaultMethodology = settings.defaultMethodology;
    syncApprovals(db, user.id);
    const policy = getPolicySettings(db, user.id);
    // Same inputs as Release Details (approvals included), so the averages match the per-change scores
    const subjects = listSubjects(db, user.id, { repos: scope }).map((s) => {
      const g = governanceFor(db, user.id, s, policy);
      return { ...s, approvalsComplete: g.current.length ? g.current.every((x) => x.status === "approved") : null, approvals: g.current.map((x) => ({ role: x.role, status: x.status })), traceability: g.traceability, pipelines: g.pipelines };
    });
    rows = repositoriesOf(db, user.id).filter((r) => !scope || scope.includes(r.id)).map((r) => {
      const m = methodologyFor(db, user.id, r.id, settings);
      const method = resolveMethodology(db, user.id, m.methodology);
      const scores = method
        ? subjects.filter((s) => s.repositoryId === r.id).map((s) => evaluateConformance(method, { kind: s.type, signals: s.assessment.signals, approvalsComplete: s.approvalsComplete, approvals: s.approvals, traceability: s.traceability, pipelines: s.pipelines })?.score).filter((x): x is number => typeof x === "number")
        : [];
      return { name: r.full_name, methodology: m.methodology, source: m.source, conformance: scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null, checked: scores.length };
    });
  } else {
    rows = Object.entries(DEMO_METHODOLOGY).map(([svc, id]) => ({ name: `contoso/${svc}`, methodology: id, source: "demo team", conformance: null, checked: 0 }));
  }
  const usedBy = (id: string) => rows.filter((r) => r.methodology === id).map((r) => r.name);
  const admin = !!user?.admin && live;
  const catalog: Catalog = {
    blocks: BLOCKS.map((b) => ({ id: b.id, label: b.label, description: b.description, params: b.params })),
    metrics: METRICS.map((m) => ({ id: m.id, label: m.label, unit: m.unit })),
    roles: [...APPROVAL_ROLES],
    environments: [...ENVIRONMENTS],
    policies: POLICIES.map((p) => ({ key: p.key, name: p.name, params: p.params })),
  };

  return (
    <>
      {!live && <DemoBanner signedIn={!!user} />}
      <PageHeader
        crumbs={[{ label: owner, href: "/dashboard" }, { label: "Governance" }, { label: "Methodologies" }]}
        icon="layers"
        title="Methodologies"
        subtitle="How each team delivers software: the built-ins (Scrum, Kanban, TDD, Waterfall…) or your organisation's own framework, with its stage gates and sign-offs, checked on every pull request and release · conformance sits next to the risk score and never changes it"
      />
      <div className="mx-auto max-w-[1440px] space-y-5 px-4 py-5 sm:px-6">
        <Card>
          <CardHeader
            icon="git"
            title="Your repositories"
            description={live ? <>Set per repository on the <Link href="/services" className="font-medium text-azure-700 hover:underline">Services</Link> page, or declare <code className="rounded bg-slate-100 px-1 font-mono text-[12px]">methodology: scrum</code> in the repository&apos;s .releasesteward.yml{defaultMethodology ? ` · workspace default: ${byId.get(defaultMethodology)?.short ?? defaultMethodology}` : ""}</> : "Each Contoso Bank team works differently"}
          />
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[13px]">
              <thead className="text-[11px] uppercase tracking-wider text-slate-400">
                <tr><th className="px-5 py-2 font-medium">Repository</th><th className="px-3 py-2 font-medium">Methodology</th><th className="px-3 py-2 font-medium">From</th><th className="px-5 py-2 text-right font-medium">Average conformance</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((r) => (
                  <tr key={r.name}>
                    <td className="px-5 py-2.5 font-mono text-[12.5px] text-slate-800">{r.name}</td>
                    <td className="px-3 py-2.5">{r.methodology ? <>{byId.get(r.methodology)?.name ?? r.methodology}{byId.get(r.methodology)?.custom && <span className="ml-1.5 rounded bg-azure-50 px-1 py-px text-[10.5px] font-semibold text-azure-700">v{byId.get(r.methodology)?.version}</span>}</> : <span className="text-slate-400">Not set</span>}</td>
                    <td className="px-3 py-2.5 text-slate-500">{r.source}</td>
                    <td className="px-5 py-2.5 text-right tabular-nums">
                      {r.conformance === null ? <span className="text-slate-400">{r.methodology && live ? "No open changes" : "n/a"}</span> : <span className={cn("font-semibold", r.conformance >= 80 ? "text-emerald-700" : r.conformance >= 50 ? "text-amber-700" : "text-red-700")}>{r.conformance}% <span className="font-normal text-slate-400">· {r.checked} change{r.checked === 1 ? "" : "s"}</span></span>}
                    </td>
                  </tr>
                ))}
                {!rows.length && <tr><td colSpan={4} className="px-5 py-6 text-center text-slate-500">No repositories connected yet.</td></tr>}
              </tbody>
            </table>
          </div>
        </Card>

        {user && live && (
          <MethodologyStudio
            custom={listCustom(db, user.id).map((c) => ({ id: c.id, slug: c.slug, version: c.version, versions: c.versions, definition: c.definition, createdBy: c.createdBy, createdAt: c.createdAt, usage: usageOf(db, user.id, c.id) }))}
            templates={BUILTIN_DEFS}
            catalog={catalog}
            admin={admin}
            limit={orgStatus?.plan.methodologies ?? null}
            planName={orgStatus?.plan.name ?? null}
          />
        )}

        <h2 className="pt-2 text-[15px] font-semibold text-slate-900">Built-in methodologies</h2>
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
          {METHODOLOGIES.map((m) => {
            const users = usedBy(m.id);
            return (
              <Card key={m.id} className="flex flex-col">
                <CardHeader icon="layers" title={m.name} description={m.summary} action={users.length ? <Badge className="bg-azure-50 text-azure-700 ring-azure-200">{users.length} repo{users.length === 1 ? "" : "s"}</Badge> : undefined} />
                <div className="flex-1 space-y-4 px-5 pb-4">
                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Practices checked</div>
                    <ul className="mt-1.5 space-y-1.5">
                      {m.practices.map((p) => (
                        <li key={p.id} className="flex gap-2 text-[12.5px]">
                          <Icon name="check" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-iq-600" />
                          <span><span className="text-slate-800">{p.name}</span> <span className="text-slate-500">· {p.why}</span></span>
                        </li>
                      ))}
                    </ul>
                  </div>
                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Policy preset</div>
                    <ul className="mt-1.5 flex flex-wrap gap-1.5">
                      {m.preset.map((p) => (
                        <li key={p.key} className="rounded-md bg-slate-50 px-2 py-0.5 text-[11.5px] text-slate-600 ring-1 ring-inset ring-slate-200">
                          {POLICY_BY_KEY.get(p.key)?.name}: <strong className="font-medium">{p.mode}</strong>
                          {p.params && Object.keys(p.params).length ? ` (${describeParams(p.key, p.params)})` : ""}
                        </li>
                      ))}
                    </ul>
                  </div>
                  {users.length > 0 && <p className="text-[12px] text-slate-500">Used by {users.join(", ")}</p>}
                </div>
                {admin && <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 px-5 py-3"><ApplyPreset id={m.id} name={m.short} /><UseAsTemplate id={m.id} /></div>}
              </Card>
            );
          })}
        </div>
        <p className="flex items-start gap-1.5 text-[11.5px] text-slate-400">
          <Icon name="shield" className="mt-px h-3.5 w-3.5 shrink-0" />
          Practices are checked from the pull requests, commits and releases Release Steward imports: tests changed, batch size, cadence, reviews, descriptions, feature flags, timing and approvals. Policies are shared by the whole workspace, so applying a preset affects every repository.
        </p>
      </div>
    </>
  );
}
