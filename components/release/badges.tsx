import { checkTone, cn, recTone, riskTone, statusTone } from "@/lib/format";
import type { CheckStatus, Recommendation, ReleaseStatus, RiskLevel } from "@/lib/types";
import { Badge } from "../ui/primitives";
import { Icon } from "../ui/Icon";

export function RiskBadge({ level, score }: { level: RiskLevel; score?: number }) {
  const t = riskTone[level];
  return (
    <Badge className={cn(t.bg, t.text, t.ring)}>
      {score !== undefined && <span className="tabular-nums font-semibold">{score}</span>}
      {level}
    </Badge>
  );
}

export function StatusBadge({ status }: { status: ReleaseStatus }) {
  const t = statusTone[status];
  return (
    <span className={cn("inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium", t.bg, t.text)}>
      <span className={cn("h-1.5 w-1.5 rounded-full", t.dot)} />
      {status}
    </span>
  );
}

export function CheckIcon({ status }: { status: CheckStatus }) {
  const t = checkTone[status];
  return (
    <span className={cn("inline-flex h-5 w-5 items-center justify-center rounded-full", t.bg, t.text)}>
      <Icon name={status === "pass" ? "check" : status === "warn" ? "alert" : "x"} className="h-3 w-3" strokeWidth={2.4} />
    </span>
  );
}

export function RecommendationBadge({ rec }: { rec: Recommendation }) {
  const t = recTone[rec];
  return (
    <span className={cn("inline-flex items-center gap-1 whitespace-nowrap rounded-md border px-1.5 py-0.5 text-[11px] font-medium", t.bg, t.text, t.border)}>
      <Icon name="sparkles" className="h-3 w-3" />
      {rec}
    </span>
  );
}
