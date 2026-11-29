import type { Outcome } from "./types";

/**
 * Infer a release's outcome from what happened after it, using imported data only.
 * Conservative: an inferred outcome always carries its confidence and evidence, and a manual
 * outcome always takes precedence (see store.ts).
 */
export interface OutcomeInput {
  tag: string;
  publishedAt: string;
  attributedPulls: { number: number; title: string }[];
  next: { tag: string; publishedAt: string; changeTexts: string[] } | null; // texts of PRs/commits in the next release window
  dataUntil: string; // latest timestamp we hold for the repository
}

const HOUR = 3600_000;
const HOTFIX = /\b(hotfix|hot-fix|urgent|emergency|incident|sev[- ]?[12]|rollback|roll back)\b/i;
const patchBump = (a: string, b: string) => {
  const p = (t: string) => t.match(/(\d+)\.(\d+)\.(\d+)/)?.slice(1).map(Number);
  const x = p(a), y = p(b);
  return !!x && !!y && x[0] === y[0] && x[1] === y[1] && y[2] > x[2];
};

export function inferOutcome(i: OutcomeInput): Outcome | null {
  const t0 = new Date(i.publishedAt).getTime();
  if (i.next) {
    const hours = (new Date(i.next.publishedAt).getTime() - t0) / HOUR;
    const reverts = i.next.changeTexts.filter((t) => /^\s*revert\b|^Revert "/i.test(t));
    const revertsOurs = reverts.filter((t) => i.attributedPulls.some((p) => t.includes(`#${p.number}`) || t.includes(p.title)));
    if (revertsOurs.length) {
      return { status: "rolled_back", source: "inferred", confidence: 0.75, evidence: [`${i.next.tag} reverts changes from ${i.tag}`, ...revertsOurs.slice(0, 3).map((t) => t.split("\n")[0].slice(0, 140))] };
    }
    const hotfixTexts = i.next.changeTexts.filter((t) => HOTFIX.test(t));
    if (hours <= 72 && (hotfixTexts.length || reverts.length || patchBump(i.tag, i.next.tag))) {
      return {
        status: "hotfixed",
        source: "inferred",
        confidence: hotfixTexts.length || reverts.length ? 0.65 : 0.5,
        evidence: [`${i.next.tag} followed ${Math.round(hours)}h later${patchBump(i.tag, i.next.tag) ? " as a patch release" : ""}`, ...[...reverts, ...hotfixTexts].slice(0, 3).map((t) => t.split("\n")[0].slice(0, 140))],
      };
    }
  }
  const observedHours = ((i.next ? new Date(i.next.publishedAt).getTime() : new Date(i.dataUntil).getTime()) - t0) / HOUR;
  if (observedHours >= 7 * 24) {
    return { status: "success", source: "inferred", confidence: 0.5, evidence: [`No revert or hotfix release within 7 days of ${i.tag}`] };
  }
  return null; // too early to tell
}
