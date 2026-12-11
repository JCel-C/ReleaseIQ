import type { PlanId } from "./org";

/**
 * Published list prices: per person, per month, by plan, in USD, ZAR and GBP. Pure and browser-safe:
 * the pricing page, its calculator and the Organisation page all read this. Stripe prices must match
 * (docs/BILLING.md): per-unit prices, quantity = people.
 *
 * Billing: monthly at the list price, or yearly where month 12 is free (11 × the monthly price for
 * 12 months). Each plan bills at least `minPeople`. Enterprise is quoted ("from" price).
 */

export const CURRENCIES = ["USD", "ZAR", "GBP"] as const;
export type Currency = (typeof CURRENCIES)[number];
export type Billing = "month" | "year";
export type PaidPlanId = Exclude<PlanId, "trial">;

export interface PlanPrice {
  plan: PaidPlanId;
  /** Per person per month, in whole currency units. Enterprise: the "from" price. */
  perPerson: Record<Currency, number>;
  /** People billed at least. */
  minPeople: number;
  quoted: boolean;
}

export const PRICES: PlanPrice[] = [
  { plan: "team", perPerson: { USD: 29, ZAR: 529, GBP: 23 }, minPeople: 3, quoted: false },
  { plan: "business", perPerson: { USD: 24, ZAR: 439, GBP: 19 }, minPeople: 20, quoted: false },
  { plan: "enterprise", perPerson: { USD: 19, ZAR: 349, GBP: 15 }, minPeople: 100, quoted: true },
];

/** Months charged for a year: month 12 is free. */
export const MONTHS_CHARGED_PER_YEAR = 11;

export const priceOf = (plan: PlanId): PlanPrice | null => PRICES.find((p) => p.plan === plan) ?? null;

const SYMBOL: Record<Currency, string> = { USD: "$", ZAR: "R", GBP: "£" };
const LOCALE: Record<Currency, string> = { USD: "en-US", ZAR: "en-ZA", GBP: "en-GB" };

/** "$1,234", "R12 345", "£980" (whole units; prices are whole numbers). */
export function formatMoney(amount: number, currency: Currency): string {
  const n = new Intl.NumberFormat(LOCALE[currency], { maximumFractionDigits: 0 }).format(Math.round(amount));
  return `${SYMBOL[currency]}${n}`;
}

export interface Quote {
  plan: PaidPlanId;
  /** People entered, and people billed (at least the plan's minimum). */
  people: number;
  billedPeople: number;
  repositories: number;
  currency: Currency;
  billing: Billing;
  perPerson: number;
  /** What a month costs on monthly billing. */
  monthly: number;
  /** What you pay each time you're billed (a month, or a year at 11 months). */
  perInvoice: number;
  /** Cost over 12 months on this billing, and what yearly billing saves over 12 months. */
  perYear: number;
  yearlySaving: number;
  /** Enterprise: a starting estimate, confirmed in a quote. */
  quoted: boolean;
}

/** Plan limits, as in PLANS (lib/org.ts, which is server-only, so callers pass them in). */
export interface PlanLimits {
  id: PlanId;
  repositories: number | null;
  members: number | null;
}

/** The smallest plan whose limits fit, then its price. People and repositories are at least 1. */
export function quote(input: { people: number; repositories: number; currency: Currency; billing: Billing }, plans: PlanLimits[]): Quote {
  const people = Math.max(1, Math.floor(input.people) || 1);
  const repositories = Math.max(1, Math.floor(input.repositories) || 1);
  const paid = plans.filter((p) => p.id !== "trial" && priceOf(p.id));
  const fit = paid.find((p) => (p.repositories === null || repositories <= p.repositories) && (p.members === null || people <= p.members)) ?? paid[paid.length - 1];
  const price = priceOf(fit.id)!;
  const billedPeople = Math.max(people, price.minPeople);
  const perPerson = price.perPerson[input.currency];
  const monthly = billedPeople * perPerson;
  const yearly = monthly * MONTHS_CHARGED_PER_YEAR;
  return {
    plan: price.plan,
    people,
    billedPeople,
    repositories,
    currency: input.currency,
    billing: input.billing,
    perPerson,
    monthly,
    perInvoice: input.billing === "year" ? yearly : monthly,
    perYear: input.billing === "year" ? yearly : monthly * 12,
    yearlySaving: monthly * 12 - yearly,
    quoted: price.quoted,
  };
}
