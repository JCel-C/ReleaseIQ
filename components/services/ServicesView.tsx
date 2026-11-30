"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { cn } from "@/lib/format";
import type { Inventory, ServiceLink, ServiceRow } from "@/lib/services";
import { RiskBadge } from "../release/badges";
import { ago, DecisionBadge, LiveStatus } from "../live/parts";
import { Icon } from "../ui/Icon";
import { Badge, Card } from "../ui/primitives";

const CRIT: Record<string, string> = {
  high: "bg-red-50 text-red-700 ring-red-600/20",
  medium: "bg-amber-50 text-amber-800 ring-amber-600/20",
  low: "bg-slate-50 text-slate-600 ring-slate-300",
};

type SortKey = "risk" | "name" | "prs" | "failure";

/** Service inventory: what each service is, how risky its changes are, and what it touches. */
export function ServicesView({ inventory }: { inventory: Inventory }) {
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<SortKey>("risk");
  const [open, setOpen] = useState<string | null>(null);
  const t = inventory.totals;

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = inventory.services.filter((s) => !needle || [s.name, s.repository, s.audience, s.language].some((v) => v?.toLowerCase().includes(needle)));
    const risk = (s: ServiceRow) => Math.max(s.latestRelease?.risk ?? 0, s.riskiestOpenPr?.risk ?? 0);
    return [...list].sort((a, b) =>
      sort === "name" ? a.name.localeCompare(b.name) : sort === "prs" ? b.openPrs - a.openPrs : sort === "failure" ? (b.changeFailureRate ?? -1) - (a.changeFailureRate ?? -1) : risk(b) - risk(a),
    );
  }, [inventory.services, q, sort]);

  return (
    <div className="mx-auto max-w-[1440px] space-y-5 px-4 py-5 sm:px-6">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi icon="server" label="Services" value={t.services} hint={inventory.mode === "live" ? "connected repositories" : "in the demo catalog"} />
        <Kpi icon="alert" label="High or critical risk" value={t.highRisk} hint="latest release or an open PR" tone={t.highRisk ? "text-orange-700" : undefined} />
        <Kpi icon="git" label="Open pull requests" value={t.openPrs} hint="scored before they merge" />
        {inventory.mode === "live" ? <Kpi icon="refresh" label="Failing syncs" value={t.failingSyncs} hint={t.failingSyncs ? "check the service below" : "all imports healthy"} tone={t.failingSyncs ? "text-red-700" : undefined} /> : <Kpi icon="layers" label="Dependencies" value={t.dependencies} hint="from the service catalog" />}
      </div>

      <Card>
        <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 px-4 py-3">
          <label className="flex h-8 min-w-[220px] flex-1 items-center gap-2 rounded-md border border-slate-200 px-2.5 text-[13px] focus-within:border-azure-500 focus-within:ring-2 focus-within:ring-azure-100 sm:max-w-sm">
            <Icon name="search" className="h-3.5 w-3.5 text-slate-400" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a service, repository or team" aria-label="Find a service" className="w-full bg-transparent outline-none placeholder:text-slate-400" />
          </label>
          <label className="ml-auto flex items-center gap-2 text-[12px] text-slate-500">
            Sort by
            <select value={sort} onChange={(e) => setSort(e.target.value as SortKey)} className="h-8 rounded-md border border-slate-200 bg-white px-2 text-[12.5px] text-slate-700">
              <option value="risk">Highest risk</option>
              <option value="prs">Most open PRs</option>
              <option value="failure">Change failure rate</option>
              <option value="name">Name</option>
            </select>
          </label>
        </div>

        {rows.length === 0 ? (
          <p className="px-4 py-10 text-center text-[13px] text-slate-500">{inventory.services.length ? "No service matches that search." : "No services yet. Connect a repository to add one."}</p>
        ) : (
          <>
            <div className="hidden grid-cols-[minmax(220px,1.6fr)_minmax(200px,1.4fr)_minmax(130px,0.9fr)_minmax(110px,0.8fr)_minmax(150px,1fr)_28px] gap-4 border-b border-slate-100 bg-slate-50/60 px-4 py-2 text-[10.5px] font-semibold uppercase tracking-wider text-slate-500 lg:grid">
              <span>Service</span>
              <span>Latest release</span>
              <span>Open PRs</span>
              <span>90-day risk</span>
              <span>Health</span>
              <span />
            </div>
            <ul className="divide-y divide-slate-100">
              {rows.map((s) => (
                <ServiceItem key={s.id} s={s} expanded={open === s.id} onToggle={() => setOpen(open === s.id ? null : s.id)} />
              ))}
            </ul>
          </>
        )}
      </Card>

      <p className="flex items-start gap-1.5 text-[11.5px] text-slate-400">
        <Icon name="layers" className="mt-px h-3.5 w-3.5 shrink-0" />
        Dependencies come from each repository&apos;s .releaseiq.yml, catalog-info.yaml and package manifests, plus services named in pull requests. Add a .releaseiq.yml to declare them exactly.
      </p>
    </div>
  );
}

function ServiceItem({ s, expanded, onToggle }: { s: ServiceRow; expanded: boolean; onToggle: () => void }) {
  return (
    <li>
      <button onClick={onToggle} aria-expanded={expanded} className="grid w-full grid-cols-1 gap-3 px-4 py-3 text-left hover:bg-slate-50 lg:grid-cols-[minmax(220px,1.6fr)_minmax(200px,1.4fr)_minmax(130px,0.9fr)_minmax(110px,0.8fr)_minmax(150px,1fr)_28px] lg:items-center lg:gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-[13px] font-semibold text-slate-900">{s.name}</span>
            {s.criticality && <Badge className={CRIT[s.criticality]}>{s.criticality} criticality</Badge>}
          </div>
          <div className="mt-0.5 truncate text-[11.5px] text-slate-500">{[s.audience, s.repository, s.language].filter(Boolean).join(" · ") || "No details declared"}</div>
        </div>

        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <Label>Latest release</Label>
          {s.latestRelease ? (
            <>
              <span className="truncate font-mono text-[12px] text-slate-700">{s.latestRelease.label}</span>
              <RiskBadge level={s.latestRelease.level} score={s.latestRelease.risk} />
              <DecisionBadge decision={s.latestRelease.decision} />
            </>
          ) : (
            <span className="text-[12px] text-slate-400">No releases yet</span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <Label>Open PRs</Label>
          <span className="text-[13px] font-semibold tabular-nums text-slate-900">{s.openPrs}</span>
          {s.riskiestOpenPr && <RiskBadge level={s.riskiestOpenPr.level} score={s.riskiestOpenPr.risk} />}
        </div>

        <div className="flex items-center gap-1.5">
          <Label>90-day risk</Label>
          {s.avgRisk90d !== null ? (
            <span className="text-[13px] tabular-nums text-slate-700">
              <strong className="font-semibold text-slate-900">{s.avgRisk90d}</strong> avg · {s.releases90d} release{s.releases90d === 1 ? "" : "s"}
            </span>
          ) : (
            <span className="text-[12px] text-slate-400">No releases</span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <Label>Health</Label>
          <Health s={s} />
        </div>

        <Icon name="chevronDown" className={cn("hidden h-4 w-4 text-slate-400 transition-transform lg:block", expanded && "rotate-180")} />
      </button>

      {expanded && <Details s={s} />}
    </li>
  );
}

function Health({ s }: { s: ServiceRow }) {
  const cfr = s.changeFailureRate;
  return (
    <span className="flex flex-col gap-0.5 text-[12px]">
      {s.syncStatus === "failed" ? (
        <span className="flex items-center gap-1 font-medium text-red-700"><Icon name="alert" className="h-3.5 w-3.5" /> Sync failing</span>
      ) : s.syncStatus === "never" ? (
        <span className="text-slate-500">Not synced yet</span>
      ) : s.syncStatus === "ok" && s.lastSyncedAt ? (
        <span className="text-slate-500">Synced {ago(s.lastSyncedAt)}</span>
      ) : null}
      <span className={cn("tabular-nums", cfr === null ? "text-slate-400" : cfr >= 15 ? "text-red-700" : cfr >= 5 ? "text-amber-700" : "text-emerald-700")}>
        {cfr === null ? "No outcomes recorded" : `${cfr}% change failure (${s.outcomes.bad}/${s.outcomes.recorded})`}
      </span>
    </span>
  );
}

function Details({ s }: { s: ServiceRow }) {
  return (
    <div className="grid grid-cols-1 gap-4 border-t border-slate-100 bg-slate-50/60 px-4 py-4 md:grid-cols-3">
      <DepList title="Depends on" hint="If these fail, this service degrades" items={s.dependsOn} empty="No dependencies found" />
      <DepList title="Used by" hint="These break if this service's release fails" items={s.usedBy} empty="Nothing depends on it" />
      <div className="space-y-2 text-[12.5px]">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Go to</div>
        {s.latestRelease && (
          <Link href={s.latestRelease.href} className="flex items-center gap-1.5 font-medium text-azure-700 hover:underline">
            <Icon name="rocket" className="h-3.5 w-3.5" /> Latest release {s.latestRelease.label}
            <LiveStatus status={s.latestRelease.status} />
          </Link>
        )}
        {s.riskiestOpenPr && (
          <Link href={s.riskiestOpenPr.href} className="flex items-center gap-1.5 font-medium text-azure-700 hover:underline">
            <Icon name="git" className="h-3.5 w-3.5" /> Riskiest open PR: {s.riskiestOpenPr.label}
          </Link>
        )}
        {s.url && (
          <a href={s.url} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1.5 font-medium text-azure-700 hover:underline">
            <Icon name="external" className="h-3.5 w-3.5" /> Repository on GitHub
          </a>
        )}
        {s.incidents30d !== null && <div className="text-slate-500">{s.incidents30d} incident{s.incidents30d === 1 ? "" : "s"} in the last 12 months</div>}
        {s.syncError && <div className="rounded-md bg-red-50 px-2.5 py-1.5 text-[12px] text-red-700 ring-1 ring-inset ring-red-200">Last sync error: {s.syncError}</div>}
        {s.description && <p className="text-slate-500">{s.description}</p>}
      </div>
    </div>
  );
}

function DepList({ title, hint, items, empty }: { title: string; hint: string; items: ServiceLink[]; empty: string }) {
  return (
    <div>
      <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
        {title} <span className="font-normal normal-case tracking-normal text-slate-400">· {items.length}</span>
      </div>
      <p className="mb-2 text-[11.5px] text-slate-400">{hint}</p>
      {items.length === 0 ? (
        <p className="text-[12.5px] text-slate-400">{empty}</p>
      ) : (
        <ul className="flex flex-wrap gap-1.5">
          {items.map((d) => (
            <li key={`${d.id}-${d.via}`} className={cn("inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-mono text-[11.5px] ring-1 ring-inset", d.kind === "external" ? "bg-white text-slate-500 ring-slate-200" : "bg-white text-slate-800 ring-slate-300")}>
              {d.label}
              <span className="font-sans text-[10px] text-slate-400">{d.via}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Kpi({ icon, label, value, hint, tone }: { icon: "server" | "alert" | "git" | "refresh" | "layers"; label: string; value: number; hint: string; tone?: string }) {
  return (
    <Card className="px-4 py-3">
      <div className="flex items-center gap-1.5 text-[12px] text-slate-500">
        <Icon name={icon} className="h-3.5 w-3.5" /> {label}
      </div>
      <div className={cn("mt-1 text-[24px] font-semibold tabular-nums text-slate-900", tone)}>{value}</div>
      <div className="text-[11px] text-slate-400">{hint}</div>
    </Card>
  );
}

const Label = ({ children }: { children: string }) => <span className="w-24 shrink-0 text-[11px] text-slate-400 lg:hidden">{children}</span>;
