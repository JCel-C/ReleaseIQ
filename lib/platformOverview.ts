import type { DatabaseSync } from "node:sqlite";
import type { PriceInfo } from "./billing";
import type { OrgSummary } from "./org";
import { STOPPED_AFTER, type SyncProblemKind } from "./live/syncHealth";
import { priceOf } from "./pricing";

/**
 * The founder's overview on the Platform console: how many customers, on which plans, how much they
 * use, who to call this week, and recurring revenue. `summarizeOverview` is pure (pass time and the
 * numbers in); `overviewInputs` and `repositoriesByOwner` read the database.
 */

export interface OverviewInputs {
  /** Stripe subscription per organisation id (lib/billing org_billing). */
  billing: Map<number, { plan: string | null; interval: string | null; status: string | null }>;
  /** Assessments (releases + pull requests) per owner user id in the last 30 days. */
  assessments30: Map<number, number>;
}

export interface TrialEnding {
  id: number;
  name: string;
  ownerLogin: string;
  daysLeft: number;
  repositories: number;
}

export interface Overview {
  organisations: { total: number; trial: number; paying: number; trialEnded: number; suspended: number; deleting: number };
  repositories: number;
  people: number;
  signups: { last7: number; last30: number };
  trialsEndingSoon: TrialEnding[];
  usage: { assessments30: number; activeOrganisations30: number };
  /** Monthly recurring revenue from live Stripe subscriptions (yearly / 12), or null when there are no prices to work it out. */
  mrr: { amount: number; currency: string; subscriptions: number } | null;
  /** Paying organisations whose plan isn't billed through Stripe (Enterprise, or set by hand). */
  invoicedOutsideStripe: number;
}

const DAY = 86_400_000;
const LIVE = new Set(["active", "trialing", "past_due"]);

export function summarizeOverview(orgs: OrgSummary[], inputs: OverviewInputs, prices: PriceInfo[], now: Date): Overview {
  const t = now.getTime();
  const within = (iso: string, days: number) => t - Date.parse(iso) <= days * DAY;
  const deleting = orgs.filter((o) => o.state.deletionScheduledFor);
  const suspended = orgs.filter((o) => !o.state.deletionScheduledFor && o.state.suspended);
  const rest = orgs.filter((o) => !o.state.deletionScheduledFor && !o.state.suspended);
  const trial = rest.filter((o) => o.plan === "trial" && !o.state.trialEnded);
  const trialEnded = rest.filter((o) => o.plan === "trial" && o.state.trialEnded);
  const paying = rest.filter((o) => o.plan !== "trial" && !o.state.billingLapsed);

  let mrrMinor = 0;
  let currency: string | null = null;
  let subscriptions = 0;
  let invoicedOutsideStripe = 0;
  for (const o of paying) {
    const b = inputs.billing.get(o.id);
    const billed = b && b.status && LIVE.has(b.status) && b.plan === o.plan;
    if (!billed) {
      invoicedOutsideStripe++;
      continue;
    }
    const price = prices.find((p) => p.plan === b.plan && p.interval === b.interval);
    if (!price || price.amount === null || !price.currency) continue;
    if (currency && currency !== price.currency) continue; // one currency only; mixed prices would need conversion
    currency = price.currency;
    // Prices are per person: the subscription bills at least the plan's minimum.
    const people = Math.max(1, o.usage.members, priceOf(b.plan as never)?.minPeople ?? 1);
    mrrMinor += (b.interval === "year" ? price.amount / 12 : price.amount) * people;
    subscriptions++;
  }

  return {
    organisations: { total: orgs.length, trial: trial.length, paying: paying.length, trialEnded: trialEnded.length, suspended: suspended.length, deleting: deleting.length },
    repositories: orgs.reduce((n, o) => n + o.usage.repositories, 0),
    people: orgs.reduce((n, o) => n + o.usage.members, 0),
    signups: { last7: orgs.filter((o) => within(o.createdAt, 7)).length, last30: orgs.filter((o) => within(o.createdAt, 30)).length },
    trialsEndingSoon: trial
      .filter((o) => o.state.trialDaysLeft !== null && o.state.trialDaysLeft <= 7)
      .map((o) => ({ id: o.id, name: o.name, ownerLogin: o.ownerLogin, daysLeft: o.state.trialDaysLeft ?? 0, repositories: o.usage.repositories }))
      .sort((a, b) => a.daysLeft - b.daysLeft),
    usage: {
      assessments30: orgs.reduce((n, o) => n + (inputs.assessments30.get(o.ownerUserId) ?? 0), 0),
      activeOrganisations30: orgs.filter((o) => (inputs.assessments30.get(o.ownerUserId) ?? 0) > 0).length,
    },
    mrr: currency ? { amount: Math.round(mrrMinor), currency, subscriptions } : null,
    invoicedOutsideStripe,
  };
}

/** What the overview needs from the database besides the organisations themselves. */
export function overviewInputs(db: DatabaseSync, now: Date): OverviewInputs {
  const since = new Date(now.getTime() - 30 * DAY).toISOString();
  const billing = new Map<number, { plan: string | null; interval: string | null; status: string | null }>();
  for (const r of db.prepare(`SELECT org_id, plan, interval, status FROM org_billing`).all() as unknown as { org_id: number; plan: string | null; interval: string | null; status: string | null }[]) {
    billing.set(r.org_id, { plan: r.plan, interval: r.interval, status: r.status });
  }
  const assessments30 = new Map<number, number>();
  const rows = db
    .prepare(
      `SELECT r.user_id AS owner, COUNT(*) AS n FROM (
         SELECT repository_id FROM release_assessments WHERE julianday(assessed_at) >= julianday(?)
         UNION ALL
         SELECT repository_id FROM pr_assessments WHERE julianday(assessed_at) >= julianday(?)
       ) a JOIN repositories r ON r.id = a.repository_id GROUP BY r.user_id`,
    )
    .all(since, since) as unknown as { owner: number; n: number }[];
  for (const r of rows) assessments30.set(r.owner, r.n);
  return { billing, assessments30 };
}

export interface OrgRepository {
  fullName: string;
  private: boolean;
  lastSyncedAt: string | null;
  connectedAt: string;
  assessments30: number;
  /** Set when syncing has stopped: since when, and whether only the customer can fix it. */
  syncStopped: { since: string; kind: SyncProblemKind } | null;
}

/** Each organisation's repositories (keyed by owner user id), for the expandable rows. Names only: no code or content. */
export function repositoriesByOwner(db: DatabaseSync, now: Date): Map<number, OrgRepository[]> {
  const since = new Date(now.getTime() - 30 * DAY).toISOString();
  const rows = db
    .prepare(
      `SELECT r.user_id, r.full_name, r.private, r.last_synced_at, r.connected_at, sp.since AS stopped_since, sp.kind AS stopped_kind,
         (SELECT COUNT(*) FROM release_assessments a WHERE a.repository_id = r.id AND julianday(a.assessed_at) >= julianday(?))
         + (SELECT COUNT(*) FROM pr_assessments p WHERE p.repository_id = r.id AND julianday(p.assessed_at) >= julianday(?)) AS n
       FROM repositories r LEFT JOIN repository_sync_problems sp ON sp.repository_id = r.id AND sp.failures >= ${STOPPED_AFTER}
       ORDER BY r.full_name COLLATE NOCASE`,
    )
    .all(since, since) as unknown as { user_id: number; full_name: string; private: number; last_synced_at: string | null; connected_at: string; stopped_since: string | null; stopped_kind: SyncProblemKind | null; n: number }[];
  const out = new Map<number, OrgRepository[]>();
  for (const r of rows) {
    const list = out.get(r.user_id) ?? [];
    list.push({ fullName: r.full_name, private: Boolean(r.private), lastSyncedAt: r.last_synced_at, connectedAt: r.connected_at, assessments30: r.n, syncStopped: r.stopped_since && r.stopped_kind ? { since: r.stopped_since, kind: r.stopped_kind } : null });
    out.set(r.user_id, list);
  }
  return out;
}
