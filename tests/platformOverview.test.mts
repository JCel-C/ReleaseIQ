// The Platform console overview: organisations by state, usage, sign-ups, trials ending, recurring
// revenue from Stripe subscriptions, and each organisation's repositories. In-memory SQLite.
import assert from "node:assert/strict";
import { test } from "node:test";

process.env.DATABASE_PATH = ":memory:";
process.env.SESSION_SECRET = "test-secret-test-secret-test-secret-1234";
process.env.RELEASEIQ_DISABLE_SCHEDULER = "true";

const { getDb } = await import("../lib/db");
const org = await import("../lib/org");
const { summarizeOverview, overviewInputs, repositoriesByOwner } = await import("../lib/platformOverview");
type OrgSummary = import("../lib/org").OrgSummary;

const now = new Date("2026-12-11T12:00:00Z");
const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000).toISOString();
const daysAhead = (d: number) => new Date(now.getTime() + d * 86_400_000).toISOString();

function summary(id: number, over: Partial<OrgSummary> & { repos?: number; members?: number; lapsed?: boolean; deletion?: string | null }): OrgSummary {
  const base: org.Organization = { id, ownerUserId: 100 + id, name: `Org ${id}`, slug: `org-${id}`, plan: "trial", status: "active", trialEndsAt: daysAhead(10), requestedPlan: null, requestedBy: null, requestedAt: null, createdAt: daysAgo(60), ...over };
  const usage = { repositories: over.repos ?? 1, members: over.members ?? 1 };
  const billing = over.lapsed ? { plan: base.plan, status: "canceled" } : null;
  const state = org.stateOf(base, usage, now, billing as never, over.deletion ?? null);
  return { ...base, ownerLogin: `owner${id}`, usage, state, lastActivityAt: null };
}

test("summarizeOverview splits organisations, counts usage, sign-ups and trials ending", () => {
  const orgs = [
    summary(1, { createdAt: daysAgo(3), trialEndsAt: daysAhead(2), repos: 3, members: 2 }), // trial, ending soon, new this week
    summary(2, { createdAt: daysAgo(20), trialEndsAt: daysAhead(12) }), // trial, new this month
    summary(3, { trialEndsAt: daysAgo(1), repos: 0 }), // trial ended
    summary(4, { plan: "team", trialEndsAt: null, repos: 5, members: 4 }), // paying (Stripe)
    summary(5, { plan: "business", trialEndsAt: null, repos: 2, members: 6 }), // paying (yearly)
    summary(6, { plan: "enterprise", trialEndsAt: null, repos: 10, members: 30 }), // paying, invoiced by hand
    summary(7, { plan: "team", status: "suspended", trialEndsAt: null }), // suspended
    summary(8, { deletion: daysAhead(5) }), // being deleted
  ];
  const billing = new Map([
    [4, { plan: "team", interval: "month", status: "active" }],
    [5, { plan: "business", interval: "year", status: "active" }],
    [7, { plan: "team", interval: "month", status: "active" }], // suspended: not counted
  ]);
  const assessments30 = new Map([[101, 4], [104, 9]]);
  const prices = [
    { plan: "team" as const, interval: "month" as const, amount: 2900, currency: "usd" },
    { plan: "business" as const, interval: "year" as const, amount: 26400, currency: "usd" },
  ];
  const o = summarizeOverview(orgs, { billing, assessments30 }, prices, now);

  assert.deepEqual(o.organisations, { total: 8, trial: 2, paying: 3, trialEnded: 1, suspended: 1, deleting: 1 });
  assert.equal(o.repositories, 3 + 1 + 0 + 5 + 2 + 10 + 1 + 1);
  assert.equal(o.people, 2 + 1 + 1 + 4 + 6 + 30 + 1 + 1);
  assert.deepEqual(o.signups, { last7: 1, last30: 2 });
  assert.deepEqual(o.trialsEndingSoon.map((t) => [t.id, t.daysLeft, t.repositories]), [[1, 2, 3]]);
  assert.deepEqual(o.usage, { assessments30: 13, activeOrganisations30: 2 });
  // Per person: Team 4 people x 29.00 = 116.00; Business bills at least 20 people x 264.00 a year / 12 = 440.00
  assert.deepEqual(o.mrr, { amount: 55600, currency: "usd", subscriptions: 2 });
  assert.equal(o.invoicedOutsideStripe, 1);
});

test("summarizeOverview leaves revenue empty without prices and ignores lapsed subscriptions", () => {
  const orgs = [summary(1, { plan: "team", trialEndsAt: null }), summary(2, { plan: "team", trialEndsAt: null, lapsed: true })];
  const billing = new Map([[1, { plan: "team", interval: "month", status: "active" }], [2, { plan: "team", interval: "month", status: "canceled" }]]);
  const none = summarizeOverview(orgs, { billing, assessments30: new Map() }, [], now);
  assert.equal(none.mrr, null);
  assert.equal(none.organisations.paying, 1);
  const unknownPrice = summarizeOverview(orgs, { billing, assessments30: new Map() }, [{ plan: "team", interval: "month", amount: null, currency: null }], now);
  assert.equal(unknownPrice.mrr, null);
  assert.equal(summarizeOverview([], { billing: new Map(), assessments30: new Map() }, [], now).organisations.total, 0);
});

test("overviewInputs and repositoriesByOwner read billing, recent assessments and repositories per owner", () => {
  const db = getDb();
  db.exec(`INSERT INTO users (id, github_id, login) VALUES (201, 201, 'alpha'), (202, 202, 'beta')`);
  db.exec(`INSERT INTO repositories (id, user_id, github_id, owner, name, full_name, html_url, private, last_synced_at) VALUES
    (1, 201, 11, 'alpha', 'pay', 'alpha/pay', '#', 1, '${daysAgo(0)}'),
    (2, 201, 12, 'alpha', 'web', 'alpha/web', '#', 0, NULL),
    (3, 202, 13, 'beta', 'core', 'beta/core', '#', 1, '${daysAgo(1)}')`);
  const pr = db.prepare(`INSERT INTO pr_assessments (repository_id, number, title, html_url, pr_updated_at, engine_version, input_hash, risk_score, risk_level, decision, content, assessed_at) VALUES (?, ?, 't', '#', ?, '1', 'h', 10, 'Low', 'Approve', '{}', ?)`);
  pr.run(1, 1, daysAgo(2), daysAgo(2));
  pr.run(1, 2, daysAgo(5), daysAgo(5));
  pr.run(3, 3, daysAgo(40), daysAgo(40)); // too old
  const a = org.createOrg(db, 201, "alpha", { name: "Alpha" }, now);
  db.prepare(`INSERT INTO org_billing (org_id, customer_id, plan, interval, status, updated_at) VALUES (?, 'cus_1', 'team', 'month', 'active', ?)`).run(a.id, now.toISOString());

  const inputs = overviewInputs(db, now);
  assert.equal(inputs.assessments30.get(201), 2);
  assert.equal(inputs.assessments30.get(202), undefined);
  assert.deepEqual(inputs.billing.get(a.id), { plan: "team", interval: "month", status: "active" });

  const repos = repositoriesByOwner(db, now);
  assert.deepEqual(repos.get(201)?.map((r) => [r.fullName, r.private, r.assessments30, r.lastSyncedAt !== null]), [["alpha/pay", true, 2, true], ["alpha/web", false, 0, false]]);
  assert.deepEqual(repos.get(202)?.map((r) => [r.fullName, r.assessments30]), [["beta/core", 0]]);
});
