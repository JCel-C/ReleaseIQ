// Public prices and the pricing calculator (lib/pricing.ts): per person, by plan, in USD, ZAR and
// GBP; yearly billing charges 11 months; each plan bills at least its minimum. Pure: no database.
import assert from "node:assert/strict";
import { test } from "node:test";
import { CURRENCIES, MONTHS_CHARGED_PER_YEAR, PRICES, formatMoney, priceOf, quote } from "../lib/pricing";

const plans = [
  { id: "trial" as const, repositories: 3, members: 5 },
  { id: "team" as const, repositories: 10, members: 25 },
  { id: "business" as const, repositories: 50, members: 150 },
  { id: "enterprise" as const, repositories: null, members: null },
];

test("every paid plan has a price in each currency, and bigger plans cost less per person", () => {
  for (const p of PRICES) for (const c of CURRENCIES) assert.ok(p.perPerson[c] > 0, `${p.plan} ${c}`);
  for (const c of CURRENCIES) assert.ok(priceOf("team")!.perPerson[c] > priceOf("business")!.perPerson[c]);
  assert.equal(priceOf("trial"), null);
  assert.equal(MONTHS_CHARGED_PER_YEAR, 11);
});

test("quote picks the smallest plan that fits and bills at least its minimum", () => {
  const small = quote({ people: 2, repositories: 2, currency: "USD", billing: "month" }, plans);
  assert.equal(small.plan, "team");
  assert.equal(small.billedPeople, 3);
  assert.equal(small.monthly, 3 * 29);
  assert.equal(small.perInvoice, small.monthly);

  const mid = quote({ people: 40, repositories: 12, currency: "ZAR", billing: "year" }, plans);
  assert.equal(mid.plan, "business", "too many people and repositories for Team");
  assert.equal(mid.billedPeople, 40);
  assert.equal(mid.perYear, 40 * 439 * 11);
  assert.equal(mid.perInvoice, mid.perYear);
  assert.equal(mid.yearlySaving, 40 * 439);

  const big = quote({ people: 500, repositories: 200, currency: "GBP", billing: "month" }, plans);
  assert.equal(big.plan, "enterprise");
  assert.equal(big.quoted, true);
});

test("odd input is made sensible", () => {
  const q = quote({ people: 0, repositories: Number.NaN, currency: "USD", billing: "month" }, plans);
  assert.equal(q.people, 1);
  assert.equal(q.repositories, 1);
});

test("money is shown with the right symbol", () => {
  assert.equal(formatMoney(1234, "USD"), "$1,234");
  assert.match(formatMoney(529, "ZAR"), /^R\s?529$/);
  assert.equal(formatMoney(23, "GBP"), "£23");
});
