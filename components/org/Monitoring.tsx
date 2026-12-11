"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { MonitoringStatus } from "@/lib/monitoring";
import { howToSet, machineName, type Hosting } from "@/lib/hosting";
import type { ErrorGroup } from "@/lib/monitoring/errors";
import { cn } from "@/lib/format";
import { ago } from "../live/parts";
import { Icon } from "../ui/Icon";
import { Button, Card } from "../ui/primitives";

const KIND: Record<string, string> = { slack: "Slack", "teams-workflow": "Microsoft Teams", teams: "Microsoft Teams", discord: "Discord", generic: "webhook" };
const LABEL: Record<string, string> = { tunnel: "Public URL", backup: "Backups", sync: "GitHub sync", errors: "Error rate" };

/** Monitoring for the people who run the platform: alert channel, heartbeat, health checks, errors. */
export function Monitoring({ status, hosting = "desktop" }: { status: MonitoringStatus; hosting?: Hosting }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const act = async (action: "test" | "run") => {
    setBusy(action);
    setMessage(null);
    const r = await fetch("/api/platform/monitoring", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action }) }).catch(() => null);
    const body = (await r?.json().catch(() => null)) as { error?: string } | null;
    setBusy(null);
    setMessage(r?.ok ? { ok: true, text: action === "test" ? "Test alert sent. Check your channel." : "Checks ran." } : { ok: false, text: body?.error ?? "That didn't work" });
    router.refresh();
  };

  const failing = status.checks.filter((c) => c.state === "failing");
  const healthy = failing.length === 0;
  return (
    <div id="monitoring" className="mx-auto max-w-[1200px] scroll-mt-20 px-4 pt-5 sm:px-6">
      <Card>
        <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 px-5 py-3">
          <span className={cn("grid h-8 w-8 place-items-center rounded-lg text-white", healthy ? "bg-gradient-to-br from-iq-500 to-azure-600" : "bg-gradient-to-br from-amber-500 to-rose-500")}>
            <Icon name="zap" className="h-4 w-4" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="text-[14px] font-semibold text-slate-900">Monitoring</h2>
            <p className="text-[12px] text-slate-500">
              {healthy ? "All checks passing" : `${failing.length} check${failing.length === 1 ? "" : "s"} failing`} · {status.errors.length} open error{status.errors.length === 1 ? "" : "s"} · last run {status.lastRunAt ? ago(status.lastRunAt) : "not yet"}
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <Button icon="refresh" disabled={busy !== null} onClick={() => act("run")}>{busy === "run" ? "Checking…" : "Run checks"}</Button>
            <Button variant="primary" icon="send" disabled={busy !== null} onClick={() => act("test")}>{busy === "test" ? "Sending…" : "Send test alert"}</Button>
          </div>
        </div>

        <div className="space-y-4 px-5 py-4">
          {message && <p className={cn("text-[12.5px]", message.ok ? "text-emerald-700" : "text-rose-700")}>{message.text}</p>}

          <div className="grid gap-3 sm:grid-cols-2">
            <Setting
              ok={status.alerts.configured}
              label="Alerts"
              value={status.alerts.configured ? `To ${KIND[status.alerts.kind ?? "generic"]}` : "Not set up"}
              hint={status.alerts.configured ? "New errors, failing checks and recoveries are posted to your channel." : `${howToSet("ALERT_WEBHOOK_URL (a Slack, Teams or Discord webhook)", hosting)}.`}
            />
            <Setting
              ok={status.heartbeat.configured && status.heartbeat.lastOk !== false}
              label="Heartbeat"
              value={!status.heartbeat.configured ? "Not set up" : status.heartbeat.lastAt ? `Last ping ${ago(status.heartbeat.lastAt)}${status.heartbeat.lastOk === false ? " (failed)" : ""}` : "Waiting for the first ping"}
              hint={status.heartbeat.configured ? `An outside service alerts you if the pings stop: ${hosting === "azure" ? "server down" : "PC off"}, app crashed or network down.` : `${howToSet("HEARTBEAT_URL (a Healthchecks.io or Better Stack heartbeat)", hosting)}, so you hear about it when ${machineName(hosting)} is down.`}
            />
          </div>

          {status.checks.length > 0 && (
            <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {status.checks.map((c) => (
                <li key={c.key} className={cn("rounded-xl px-3 py-2.5 ring-1 ring-inset", c.state === "failing" ? "bg-rose-50 ring-rose-200" : "bg-slate-50/80 ring-slate-100")}>
                  <div className="flex items-center gap-1.5 text-[12px] font-semibold text-navy-900">
                    <Icon name={c.state === "failing" ? "alert" : "checkCircle"} className={cn("h-3.5 w-3.5", c.state === "failing" ? "text-rose-600" : "text-emerald-600")} />
                    {LABEL[c.key] ?? c.key}
                  </div>
                  <p className="mt-0.5 line-clamp-3 text-[11.5px] text-slate-600">{c.detail}</p>
                  <p className="mt-0.5 text-[11px] text-slate-400">{c.state === "failing" ? "failing" : "ok"} since {ago(c.changedAt)}</p>
                </li>
              ))}
            </ul>
          )}

          <div>
            <h3 className="mb-1.5 text-[12px] font-semibold uppercase tracking-wide text-slate-500">Open errors · {status.errorsLastHour} in the last hour</h3>
            {status.errors.length ? (
              <ul className="divide-y divide-slate-100 rounded-xl ring-1 ring-slate-100">
                {status.errors.map((e) => <ErrorRow key={e.id} e={e} />)}
              </ul>
            ) : (
              <p className="rounded-xl bg-slate-50/80 px-3 py-3 text-[12.5px] text-slate-500 ring-1 ring-inset ring-slate-100">No open errors. Errors from the server and from people&apos;s browsers appear here, grouped, with tokens and email addresses removed.</p>
            )}
          </div>
        </div>
      </Card>
    </div>
  );
}

function Setting({ ok, label, value, hint }: { ok: boolean; label: string; value: string; hint: string }) {
  return (
    <div className={cn("rounded-xl px-3 py-2.5 ring-1 ring-inset", ok ? "bg-slate-50/80 ring-slate-100" : "bg-amber-50 ring-amber-200")}>
      <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{label}</div>
      <div className="mt-0.5 text-[14px] font-semibold text-navy-900">{value}</div>
      <p className="mt-0.5 text-[11.5px] text-slate-600">{hint}</p>
    </div>
  );
}

function ErrorRow({ e }: { e: ErrorGroup }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const resolve = async () => {
    setBusy(true);
    await fetch(`/api/platform/errors/${e.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ resolved: true }) }).catch(() => null);
    setBusy(false);
    router.refresh();
  };
  return (
    <li className="px-3 py-2.5">
      <div className="flex flex-wrap items-start gap-2">
        <button type="button" onClick={() => setOpen(!open)} className="min-w-0 flex-1 text-left">
          <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
            <span className={cn("rounded-full px-2 py-0.5 text-[10.5px] font-semibold uppercase", e.source === "server" ? "bg-navy-900/5 text-navy-900" : "bg-azure-50 text-azure-700")}>{e.source}</span>
            <span className="font-medium text-slate-900">{e.message}</span>
          </div>
          <div className="mt-0.5 text-[11.5px] text-slate-500">
            {e.route ?? "no route"} · {e.count.toLocaleString("en-GB")} time{e.count === 1 ? "" : "s"} · first {ago(e.firstSeenAt)} · last {ago(e.lastSeenAt)}
          </div>
        </button>
        <Button icon="check" disabled={busy} onClick={resolve}>Resolved</Button>
      </div>
      {open && e.sampleStack && <pre className="mt-2 max-h-64 overflow-auto rounded-lg bg-navy-900 p-3 text-[11px] leading-relaxed text-slate-100">{e.sampleStack}</pre>}
    </li>
  );
}
