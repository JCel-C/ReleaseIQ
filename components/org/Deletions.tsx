import type { DeletionRow, PurgeResult } from "@/lib/privacy";
import { Card, CardHeader } from "../ui/primitives";

const day = (iso: string) => iso.slice(0, 10);

/** Record of organisation deletions (scheduled and done) for the platform console. */
export function Deletions({ rows }: { rows: (DeletionRow & { result: PurgeResult | null })[] }) {
  const shown = rows.filter((r) => !r.cancelledAt);
  if (!shown.length) return null;
  return (
    <div className="mx-auto max-w-[1200px] px-4 pt-5 sm:px-6">
      <Card>
        <CardHeader icon="database" title="Organisation deletions" description="Scheduled deletions run automatically when their date passes. Completed ones keep only this record and the sealed audit links." />
        <ul className="divide-y divide-slate-100 px-5 pb-3 text-[13px]">
          {shown.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
              <span className="font-medium text-slate-900">{r.orgName}</span>
              <span className="text-slate-500">
                {r.completedAt
                  ? `Deleted ${day(r.completedAt)} · ${r.result?.auditErased ?? 0} audit events erased · ${r.result?.people ?? 0} people${r.result?.warnings.length ? ` · ${r.result.warnings.length} warning(s): ${r.result.warnings.join("; ")}` : ""}`
                  : `Requested ${day(r.requestedAt)} by ${r.requestedBy ?? "unknown"} · deletes ${day(r.deleteAfter)}`}
              </span>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
