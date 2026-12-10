import type { ChangeLink, PlanItem, PlanSummary, Readiness, ReadinessReason, Verdict } from "./types";

/**
 * Release readiness for one sprint, fix version or iteration. Pure and deterministic: everything it
 * needs (items, their linked changes and today's date) is passed in.
 *
 *   Not ready  a linked change is blocked by a policy gate, Release Steward recommends blocking it, its tests
 *              fail, or the plan has ended with work still open
 *   At risk    approvals are pending, a gate needs action, a change is high risk or should be delayed,
 *              or open work is left with two days or less to go
 *   Ready      none of the above
 *   Done       the sprint is closed or the version released
 */

const HIGH = new Set(["High", "Critical"]);
const CODE_LEVELS = new Set(["story", "bug", "task"]);
const DAY_MS = 86_400_000;

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const list = (xs: string[], max = 4) => (xs.length <= max ? xs.join(", ") : `${xs.slice(0, max).join(", ")} and ${xs.length - max} more`);

export function daysBetween(fromDay: string, toDay: string): number {
  return Math.round((Date.parse(`${toDay}T00:00:00Z`) - Date.parse(`${fromDay}T00:00:00Z`)) / DAY_MS);
}

/** Every distinct change across the items (a pull request can carry several items). */
export function uniqueChanges(items: PlanItem[]): ChangeLink[] {
  const seen = new Map<string, ChangeLink>();
  for (const i of items) for (const c of i.changes) if (!seen.has(c.href)) seen.set(c.href, c);
  return [...seen.values()];
}

export function assessReadiness(input: { plan: PlanSummary; items: PlanItem[]; releases?: ChangeLink[]; today: string }): Readiness {
  const { plan, items, today } = input;
  const releases = input.releases ?? [];
  const done = items.filter((i) => i.statusCategory === "done").length;
  const doing = items.filter((i) => i.statusCategory === "doing").length;
  const todo = items.length - done - doing;
  const open = items.filter((i) => i.statusCategory !== "done");
  const daysLeft = plan.endDate ? daysBetween(today, plan.endDate) : null;

  const changes = uniqueChanges(items);
  const live = changes.filter((c) => c.state === "open");
  // Releases are already published: they're listed with their gate, but readiness is about what's still to ship.
  const gated = live;
  const blocked = gated.filter((c) => c.gate === "Blocked");
  const blockRec = gated.filter((c) => c.decision === "Block" && c.gate !== "Blocked");
  const delayRec = gated.filter((c) => c.decision === "Delay");
  const needsAction = gated.filter((c) => c.gate === "Needs action");
  const failing = gated.filter((c) => (c.testsFailed ?? 0) > 0);
  const highRisk = live.filter((c) => c.riskLevel && HIGH.has(c.riskLevel));
  const pendingApprovals = gated.reduce((s, c) => s + c.pendingApprovals, 0);
  const merged = changes.filter((c) => c.state === "merged");
  const released = changes.filter((c) => c.state === "released");
  const doneWithoutCode = items.filter((i) => i.statusCategory === "done" && CODE_LEVELS.has(i.level) && !i.changes.length);
  const openWithoutCode = open.filter((i) => i.statusCategory === "doing" && CODE_LEVELS.has(i.level) && !i.changes.length);

  const reasons: ReadinessReason[] = [];
  const add = (severity: ReadinessReason["severity"], text: string, refs: string[] = []) => reasons.push({ severity, text, refs });
  const labels = (cs: ChangeLink[]) => cs.map((c) => c.label);

  if (blocked.length) add("blocker", `${plural(blocked.length, "change")} blocked by a policy gate: ${list(labels(blocked))}.`, labels(blocked));
  if (blockRec.length) add("blocker", `Release Steward recommends blocking ${list(labels(blockRec))}.`, labels(blockRec));
  if (failing.length) add("blocker", `Failing tests in ${list(labels(failing))}.`, labels(failing));
  if (plan.state !== "closed" && daysLeft !== null && daysLeft < 0 && open.length)
    add("blocker", `${plan.kind === "version" ? "The release date" : "The end date"} passed ${plural(-daysLeft, "day")} ago with ${plural(open.length, "item")} not done.`, open.map((i) => i.label));

  if (delayRec.length) add("warning", `Release Steward recommends delaying ${list(labels(delayRec))}.`, labels(delayRec));
  if (pendingApprovals) add("warning", `${plural(pendingApprovals, "approval")} still pending.`, labels(gated.filter((c) => c.pendingApprovals)));
  if (needsAction.length) add("warning", `${plural(needsAction.length, "change")} ${needsAction.length === 1 ? "needs" : "need"} action before the gate passes: ${list(labels(needsAction))}.`, labels(needsAction));
  if (highRisk.length) add("warning", `${plural(highRisk.length, "high-risk change")} still open: ${list(labels(highRisk))}.`, labels(highRisk));
  if (open.length && daysLeft !== null && daysLeft >= 0 && daysLeft <= 2 && plan.state !== "closed")
    add("warning", `${plural(open.length, "item")} still open with ${daysLeft === 0 ? "the last day today" : `${plural(daysLeft, "day")} to go`}.`, open.map((i) => i.label));

  if (open.length && !(daysLeft !== null && daysLeft <= 2)) add("note", `${plural(open.length, "item")} not done yet (${doing} in progress, ${todo} to do).`, open.map((i) => i.label));
  if (openWithoutCode.length) add("note", `${plural(openWithoutCode.length, "item")} in progress without a linked pull request yet.`, openWithoutCode.map((i) => i.label));
  if (merged.length) add("note", `${plural(merged.length, "change")} merged and waiting for a release.`, labels(merged));
  if (doneWithoutCode.length) add("note", `${plural(doneWithoutCode.length, "done item")} with no linked pull request. Fine for non-code work; otherwise reference the key in the pull request.`, doneWithoutCode.map((i) => i.label));

  const verdict: Verdict = plan.state === "closed" ? "Done" : !items.length ? "No items" : reasons.some((r) => r.severity === "blocker") ? "Not ready" : reasons.some((r) => r.severity === "warning") ? "At risk" : "Ready";
  const highestRisk = live.filter((c) => c.riskScore !== null).sort((a, b) => b.riskScore! - a.riskScore!)[0] ?? null;
  const pct = items.length ? Math.round((done / items.length) * 100) : 0;
  const what = plan.kind === "version" ? "This version" : plan.kind === "sprint" ? "This sprint" : "This iteration";
  const summary =
    verdict === "Done" ? `${what} is ${plan.kind === "version" ? "released" : "closed"}: ${done} of ${plural(items.length, "item")} done.`
    : verdict === "No items" ? `${what} has no work items in Release Steward yet. Refresh to list them from the tracker.`
    : verdict === "Not ready" ? `${what} is not ready: ${reasons.filter((r) => r.severity === "blocker").length} blocking issue${reasons.filter((r) => r.severity === "blocker").length === 1 ? "" : "s"}, ${pct}% of items done.`
    : verdict === "At risk" ? `${what} is at risk: ${reasons.filter((r) => r.severity === "warning").length} thing${reasons.filter((r) => r.severity === "warning").length === 1 ? "" : "s"} to resolve, ${pct}% of items done.`
    : `${what} is ready as far as its linked changes go: no blocked gates, pending approvals or failing tests; ${pct}% of items done.`;

  return {
    plan,
    verdict,
    summary,
    daysLeft,
    progress: { total: items.length, done, doing, todo, pct },
    code: {
      itemsWithCode: items.filter((i) => i.changes.length).length,
      doneWithoutCode: doneWithoutCode.length,
      openChanges: live.length,
      merged: merged.length,
      released: released.length,
      blocked: blocked.length,
      needsAction: needsAction.length,
      pendingApprovals,
      highRisk: highRisk.length,
      failingTests: failing.length,
    },
    highestRisk,
    reasons,
    items,
    releases,
  };
}
