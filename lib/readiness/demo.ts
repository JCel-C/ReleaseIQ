import { assessReadiness } from "./compute";
import type { ChangeLink, PlanItem, PlanSummary, Readiness } from "./types";

/** Contoso Bank sample sprints and fix versions for the demo (no database). */

export const DEMO_TODAY = "2026-12-09";

const plan = (p: Partial<PlanSummary> & Pick<PlanSummary, "id" | "tracker" | "kind" | "name" | "state">): PlanSummary => ({ project: "PAY", startDate: null, endDate: null, url: null, items: 0, membersFetchedAt: "2026-12-09T07:40:00Z", ...p });

const pr = (n: number, title: string, repo: string, c: Partial<ChangeLink> = {}): ChangeLink => ({
  type: "pr",
  label: `PR #${n}`,
  title,
  repository: `contoso/${repo}`,
  href: `/releases#pr-${n}`,
  state: "open",
  riskScore: 30,
  riskLevel: "Medium",
  decision: "Approve with conditions",
  gate: "Compliant",
  pendingApprovals: 0,
  testsFailed: 0,
  release: null,
  ...c,
});

const item = (key: string, title: string, type: string, level: PlanItem["level"], status: string, cat: PlanItem["statusCategory"], changes: ChangeLink[] = []): PlanItem => ({ key, label: key, title, type, level, status, statusCategory: cat, url: "#", changes });

const settlementPr = pr(412, "PAY-1204: retry failed settlements with idempotency keys", "payments-api", { riskScore: 64, riskLevel: "High", pendingApprovals: 2, gate: "Needs action" });
const ledgerPr = pr(418, "PAY-1211: ledger reconciliation job", "ledger-service", { riskScore: 41 });
const fxPr = pr(405, "PAY-1198: FX rate cache", "payments-api", { state: "released", riskScore: 22, riskLevel: "Low", gate: null, release: { label: "v3.1.4", href: "/releases" } });
const cardsPr = pr(421, "PAY-1219: card tokenisation for wallets", "cards-gateway", { riskScore: 78, riskLevel: "High", decision: "Block", gate: "Blocked", pendingApprovals: 1, testsFailed: 3 });
const dashPr = pr(399, "PAY-1190: payments dashboard filters", "web-banking", { state: "merged", riskScore: 18, riskLevel: "Low", gate: null });

const SPRINT: PlanSummary = plan({ id: "jira:sprint:24", tracker: "jira", kind: "sprint", name: "Payments Sprint 24", state: "active", startDate: "2026-11-30", endDate: "2026-12-11", items: 7 });
const VERSION: PlanSummary = plan({ id: "jira:version:10310", tracker: "jira", kind: "version", name: "Payments 3.2.0", state: "active", startDate: "2026-11-16", endDate: "2026-12-18", items: 6 });
const ITERATION: PlanSummary = plan({ id: "azure:iteration:Core Banking\\Sprint 12", tracker: "azure", kind: "iteration", name: "Sprint 12", project: "Core Banking", state: "future", startDate: "2026-12-14", endDate: "2026-12-25", items: 3 });
const CLOSED: PlanSummary = plan({ id: "jira:sprint:23", tracker: "jira", kind: "sprint", name: "Payments Sprint 23", state: "closed", startDate: "2026-11-16", endDate: "2026-11-27", items: 5 });

export const DEMO_PLANS: PlanSummary[] = [SPRINT, VERSION, ITERATION, CLOSED];

const ITEMS: Record<string, { items: PlanItem[]; releases?: ChangeLink[] }> = {
  [SPRINT.id]: {
    items: [
      item("PAY-1204", "Retry failed settlements", "Story", "story", "In Review", "doing", [settlementPr]),
      item("PAY-1211", "Nightly ledger reconciliation", "Story", "story", "In Progress", "doing", [ledgerPr]),
      item("PAY-1215", "Alert on reconciliation drift", "Task", "task", "In Progress", "doing"),
      item("PAY-1222", "Settlement report export", "Story", "story", "To Do", "todo"),
      item("PAY-1198", "Cache FX rates for quotes", "Story", "story", "Done", "done", [fxPr]),
      item("PAY-1190", "Dashboard filters", "Story", "story", "Done", "done", [dashPr]),
      item("PAY-1201", "Update the settlement runbook", "Task", "task", "Done", "done"),
    ],
    releases: [{ ...fxPr, type: "release", label: "v3.1.4", title: "v3.1.4", repository: "contoso/payments-api", riskScore: 22, riskLevel: "Low", decision: "Approve", gate: "Compliant", release: null }],
  },
  [VERSION.id]: {
    items: [
      item("PAY-1219", "Card tokenisation for wallets", "Story", "story", "In Review", "doing", [cardsPr]),
      item("PAY-1204", "Retry failed settlements", "Story", "story", "In Review", "doing", [settlementPr]),
      item("PAY-1211", "Nightly ledger reconciliation", "Story", "story", "In Progress", "doing", [ledgerPr]),
      item("PAY-1190", "Dashboard filters", "Story", "story", "Done", "done", [dashPr]),
      item("PAY-1188", "PSD2 consent screen copy", "Bug", "bug", "Done", "done"),
      item("PAY-1180", "Multi-currency settlement", "Epic", "epic", "In Progress", "doing", [settlementPr, ledgerPr]),
    ],
  },
  [ITERATION.id]: {
    items: [
      item("AB#4410", "Overdraft limit review", "User Story", "story", "New", "todo"),
      item("AB#4412", "Statement PDF accessibility", "User Story", "story", "New", "todo"),
      item("AB#4415", "Rotate core banking certificates", "Task", "task", "New", "todo"),
    ],
  },
  [CLOSED.id]: {
    items: [
      item("PAY-1170", "Instant payments limits", "Story", "story", "Done", "done", [pr(380, "PAY-1170: instant payment limits", "payments-api", { state: "released", gate: null, release: { label: "v3.1.3", href: "/releases" } })]),
      item("PAY-1172", "Fraud score threshold tuning", "Story", "story", "Done", "done"),
      item("PAY-1175", "Retire legacy BACS client", "Task", "task", "Done", "done"),
      item("PAY-1176", "Payment status webhooks", "Story", "story", "Done", "done"),
      item("PAY-1178", "Settlement retry design", "Spike", "other", "Done", "done"),
    ],
  },
};

export function demoReadiness(id: string | null | undefined): Readiness {
  const p = DEMO_PLANS.find((x) => x.id === id) ?? SPRINT;
  const d = ITEMS[p.id];
  return assessReadiness({ plan: p, items: d.items, releases: d.releases, today: DEMO_TODAY });
}
