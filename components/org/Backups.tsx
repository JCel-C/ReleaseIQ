"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { BackupStatus } from "@/lib/backup";
import type { Hosting } from "@/lib/hosting";
import { cn } from "@/lib/format";
import { ago } from "../live/parts";
import { Icon } from "../ui/Icon";
import { Button, Card } from "../ui/primitives";

const size = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/** Database backups for the people who run the platform: health, the newest backups, back up now. */
export function Backups({ status, hosting = "desktop" }: { status: BackupStatus; hosting?: Hosting }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const run = async () => {
    setBusy(true);
    setMessage(null);
    const r = await fetch("/api/platform/backups", { method: "POST" }).catch(() => null);
    const body = (await r?.json().catch(() => null)) as { error?: string; backup?: { file: string } } | null;
    setBusy(false);
    setMessage(r?.ok ? { ok: true, text: `Backed up: ${body?.backup?.file}` } : { ok: false, text: body?.error ?? "Backup failed" });
    router.refresh();
  };

  const healthy = !status.stale && !status.lastError;
  const scheduled = status.intervalHours > 0;
  return (
    <div className="mx-auto max-w-[1200px] px-4 pt-5 sm:px-6">
      <Card>
        <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 px-5 py-3">
          <span className={cn("grid h-8 w-8 place-items-center rounded-lg text-white", healthy ? "bg-gradient-to-br from-iq-500 to-azure-600" : "bg-gradient-to-br from-amber-500 to-rose-500")}>
            <Icon name="database" className="h-4 w-4" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="text-[14px] font-semibold text-slate-900">Database backups</h2>
            <p className="text-[12px] text-slate-500">
              {scheduled ? `Every ${status.intervalHours} hours` : "Scheduled backups are off"} · keeping the newest {status.keep} · encrypted with {status.encryptedWith}
            </p>
          </div>
          <Button variant="primary" icon="download" disabled={busy} onClick={run}>{busy ? "Backing up…" : "Back up now"}</Button>
        </div>

        <div className="space-y-3 px-5 py-4">
          {status.lastError && (
            <p className="rounded-lg bg-rose-50 px-3 py-2 text-[12.5px] text-rose-800 ring-1 ring-inset ring-rose-200">
              The last backup failed{status.lastErrorAt ? ` ${ago(status.lastErrorAt)}` : ""}: {status.lastError}
            </p>
          )}
          {status.stale && !status.lastError && (
            <p className="rounded-lg bg-amber-50 px-3 py-2 text-[12.5px] text-amber-900 ring-1 ring-inset ring-amber-200">
              {status.last ? `The newest backup is from ${ago(status.last.createdAt)}.` : "There are no backups yet."} Take one now.
            </p>
          )}
          {message && <p className={cn("text-[12.5px]", message.ok ? "text-emerald-700" : "text-rose-700")}>{message.text}</p>}

          <div className="grid gap-3 sm:grid-cols-3">
            <Fact label="Last backup" value={status.last ? ago(status.last.createdAt) : "Never"} />
            <Fact label="Backups kept" value={`${status.count} (${size(status.totalBytes)})`} />
            <Fact label="Audit chain in last backup" value={status.last?.checks?.auditChainOk === undefined ? "Not checked" : status.last.checks.auditChainOk ? "Intact" : "Not intact"} />
          </div>

          {status.backups.length > 0 && (
            <ul className="divide-y divide-slate-100 rounded-xl ring-1 ring-slate-100">
              {status.backups.slice(0, 5).map((b) => (
                <li key={b.file} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-3 py-2 text-[12.5px]">
                  <span className="font-mono text-[12px] text-slate-800">{b.file}</span>
                  <span className="text-slate-500">{size(b.bytes)}</span>
                  <span className="text-slate-500">{b.reason}</span>
                  <span className="ml-auto text-slate-400">{ago(b.createdAt)}</span>
                </li>
              ))}
            </ul>
          )}
          <p className="text-[12px] text-slate-500">
            Folder in the container: <span className="font-mono">{status.dir}</span>.{" "}
            {hosting === "azure" ? (
              <>Each backup is also copied to geo-redundant Azure Blob storage. Restore from GitHub: Actions → Deploy → <span className="font-mono">restore</span>.</>
            ) : (
              <>Keep a copy off this machine (set BACKUP_HOST_DIR to a synced or external folder). Restore with <span className="font-mono">.\deploy\start.ps1 -Restore latest</span>.</>
            )}
          </p>
        </div>
      </Card>
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-slate-50/80 px-3 py-2.5 ring-1 ring-inset ring-slate-100">
      <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{label}</div>
      <div className="mt-0.5 text-[14px] font-semibold text-navy-900">{value}</div>
    </div>
  );
}
