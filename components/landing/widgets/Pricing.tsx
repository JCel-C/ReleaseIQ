"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Icon } from "@/components/ui/Icon";
import { cn } from "@/lib/format";
import type { PlanId } from "@/lib/org";
import { CURRENCIES, formatMoney, MONTHS_CHARGED_PER_YEAR, priceOf, quote, type Billing, type Currency } from "@/lib/pricing";
import { Reveal } from "@/components/motion/Reveal";
import { RequestDemoButton } from "../RequestDemo";

export type PricingPlan = { id: PlanId; name: string; summary: string; repositories: number | null; members: number | null; methodologies: number | null };

const n = (v: number | null) => (v === null ? "Unlimited" : String(v));
const KEY = "riq_pricing";

/** Currency and billing period, shared by the plan cards and the calculator (remembered on this browser). */
function usePricingPrefs(): [Currency, (c: Currency) => void, Billing, (b: Billing) => void] {
  const [currency, setCurrency] = useState<Currency>("USD");
  const [billing, setBilling] = useState<Billing>("month");
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}") as { currency?: Currency; billing?: Billing };
      if (saved.currency && (CURRENCIES as readonly string[]).includes(saved.currency)) setCurrency(saved.currency);
      if (saved.billing === "month" || saved.billing === "year") setBilling(saved.billing);
    } catch {}
  }, []);
  const save = (c: Currency, b: Billing) => {
    try { localStorage.setItem(KEY, JSON.stringify({ currency: c, billing: b })); } catch {}
  };
  return [currency, (c) => { setCurrency(c); save(c, billing); }, billing, (b) => { setBilling(b); save(currency, b); }];
}

function Switch<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { id: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div role="group" aria-label={label} className="inline-flex rounded-lg bg-slate-100 p-0.5 text-[13px] font-medium">
      {options.map((o) => (
        <button key={o.id} type="button" aria-pressed={value === o.id} onClick={() => onChange(o.id)} className={cn("rounded-md px-3 py-1.5 transition-colors", value === o.id ? "bg-white text-navy-900 shadow-sm" : "text-slate-600 hover:text-slate-900")}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** The plan cards with prices, then the calculator. */
export function Pricing({ plans }: { plans: PricingPlan[] }) {
  const [currency, setCurrency, billing, setBilling] = usePricingPrefs();
  const controls = (
    <div className="flex flex-wrap items-center gap-2">
      <Switch label="Currency" value={currency} onChange={setCurrency} options={CURRENCIES.map((c) => ({ id: c, label: c }))} />
      <Switch label="Billing period" value={billing} onChange={setBilling} options={[{ id: "month", label: "Monthly" }, { id: "year", label: "Yearly: month 12 free" }]} />
    </div>
  );
  return (
    <>
      <section className="mx-auto max-w-[1240px] px-4 sm:px-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-[14px] text-slate-600">Priced per person who uses Release Steward, each month. Taxes extra where they apply.</p>
          {controls}
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {plans.map((p, i) => <PlanCard key={p.id} p={p} currency={currency} billing={billing} delay={i * 90} />)}
        </div>
      </section>
      <section id="calculator" className="mx-auto max-w-[1240px] scroll-mt-24 px-4 pt-14 sm:px-6">
        <p className="text-[12.5px] font-semibold uppercase tracking-wider text-azure-700">Price calculator</p>
        <h2 className="mt-1 text-[26px] font-bold text-navy-900 sm:text-[30px]">What would it cost us?</h2>
        <p className="mt-2 max-w-2xl text-[15px] text-slate-600">Move the sliders to match your organisation. We pick the plan that fits and show the price.</p>
        <div className="mt-5"><Calculator plans={plans} currency={currency} billing={billing} controls={controls} /></div>
      </section>
    </>
  );
}

function PlanCard({ p, currency, billing, delay }: { p: PricingPlan; currency: Currency; billing: Billing; delay: number }) {
  const price = priceOf(p.id);
  const per = price ? (billing === "year" ? (price.perPerson[currency] * MONTHS_CHARGED_PER_YEAR) / 12 : price.perPerson[currency]) : null;
  return (
    <Reveal delay={delay}>
      <div className="riq-lift group relative flex h-full flex-col rounded-2xl bg-white p-5 ring-1 ring-slate-200 hover:ring-2 hover:ring-azure-400">
        <h2 className="text-[18px] font-bold text-navy-900">{p.name}</h2>
        <div className="mt-2 min-h-[58px]">
          {p.id === "trial" ? (
            <p><span className="text-[30px] font-bold text-navy-900">Free</span><span className="ml-1 text-[13px] text-slate-500">for 14 days</span></p>
          ) : price && per !== null ? (
            <>
              <p>
                {price.quoted && <span className="mr-1 text-[13px] text-slate-500">from</span>}
                <span className="text-[30px] font-bold tabular-nums text-navy-900">{formatMoney(per, currency)}</span>
                <span className="ml-1 text-[13px] text-slate-500">per person / month</span>
              </p>
              <p className="text-[12px] text-slate-500">{price.quoted ? "Quoted for your organisation" : `${billing === "year" ? `${formatMoney(price.perPerson[currency] * MONTHS_CHARGED_PER_YEAR, currency)} per person, billed yearly` : "Billed monthly"} · at least ${price.minPeople} people`}</p>
            </>
          ) : null}
        </div>
        <p className="mt-2 flex-1 text-[13.5px] leading-relaxed text-slate-600">{p.summary}</p>
        <ul className="mt-3 space-y-1 text-[13px] text-slate-700">
          <li className="flex items-center gap-1.5"><Icon name="check" className="h-3.5 w-3.5 text-iq-600" />{n(p.repositories)} repositories</li>
          <li className="flex items-center gap-1.5"><Icon name="check" className="h-3.5 w-3.5 text-iq-600" />{n(p.members)} people</li>
          <li className="flex items-center gap-1.5"><Icon name="check" className="h-3.5 w-3.5 text-iq-600" />{n(p.methodologies)} custom methodolog{p.methodologies === 1 ? "y" : "ies"}</li>
        </ul>
        {p.id === "enterprise" ? <RequestDemoButton source="pricing-enterprise" size="sm" label="Talk to us" className="mt-4 w-full" /> : <Link href="/signup" className="mt-4 inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-navy-900 px-3 text-[14px] font-medium text-white transition-colors group-hover:bg-azure-600">{p.id === "trial" ? "Start free trial" : "Start with a trial"}</Link>}
      </div>
    </Reveal>
  );
}

function Calculator({ plans, currency, billing, controls }: { plans: PricingPlan[]; currency: Currency; billing: Billing; controls: React.ReactNode }) {
  const [people, setPeople] = useState(15);
  const [repos, setRepos] = useState(6);
  const q = quote({ people, repositories: repos, currency, billing }, plans);
  const plan = plans.find((p) => p.id === q.plan)!;
  const money = (v: number) => formatMoney(v, currency);
  const sliders = [
    { label: "People who use Release Steward", hint: "Engineers, approvers and anyone who signs in", v: people, set: setPeople, max: 400 },
    { label: "Repositories", hint: "GitHub repositories you connect", v: repos, set: setRepos, max: 120 },
  ];
  return (
    <div className="grid gap-5 lg:grid-cols-[1fr_360px]">
      <div className="grid content-start gap-5 rounded-2xl bg-white p-5 ring-1 ring-slate-200">
        {sliders.map((s) => (
          <label key={s.label} className="grid gap-2">
            <span className="flex items-baseline justify-between gap-3 text-[14px] font-medium text-slate-700">
              <span>{s.label}<span className="block text-[12px] font-normal text-slate-500">{s.hint}</span></span>
              <input type="number" min={1} max={5000} value={s.v} onChange={(e) => s.set(Math.max(1, Math.min(5000, Number(e.target.value) || 1)))} aria-label={s.label} className="w-24 rounded-md border border-slate-300 px-2 py-1 text-right text-[22px] font-bold tabular-nums text-azure-800 outline-none focus:border-azure-500" />
            </span>
            <input type="range" min={1} max={s.max} value={Math.min(s.v, s.max)} onChange={(e) => s.set(Number(e.target.value))} aria-label={`${s.label} slider`} className="w-full accent-[#0078d4]" />
          </label>
        ))}
        {controls}
        <div className="flex flex-wrap gap-2">
          {plans.filter((p) => p.id !== "trial").map((p) => <span key={p.id} className={cn("rounded-full px-3 py-1 text-[12.5px] ring-1 transition-all", p.id === q.plan ? "bg-azure-600 text-white ring-azure-600" : "text-slate-500 ring-slate-200")}>{p.name}: {p.repositories ?? "unlimited"} repositories, {p.members ?? "unlimited"} people</span>)}
        </div>
      </div>
      <div aria-live="polite" className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-[#0c3a8a] to-navy-900 p-5 text-white">
        <p className="text-[11.5px] font-semibold uppercase tracking-wider text-iq-300">Your plan</p>
        <p key={q.plan} className="riq-page mt-1 text-[28px] font-bold">{plan.name}</p>
        {q.quoted ? (
          <>
            <p className="mt-2 text-[14px] text-white/80">From <strong className="text-white">{money(q.perPerson)}</strong> per person per month, for {q.billedPeople.toLocaleString()} {q.billedPeople === 1 ? "person" : "people"} or more.</p>
            <p className="mt-3 text-[30px] font-bold tabular-nums">from {money(billing === "year" ? q.perInvoice : q.monthly)}<span className="ml-1 text-[14px] font-normal text-white/70">{billing === "year" ? "per year" : "per month"}</span></p>
            <p className="mt-1 text-[12.5px] text-white/65">Enterprise is quoted for your organisation, with onboarding and support included.</p>
          </>
        ) : (
          <>
            <p className="mt-2 text-[14px] text-white/80">{q.billedPeople.toLocaleString()} {q.billedPeople === 1 ? "person" : "people"} × {money(q.perPerson)} per month{q.billedPeople > q.people ? ` (the ${plan.name} plan bills at least ${q.billedPeople})` : ""}</p>
            <p className="mt-3 text-[34px] font-bold tabular-nums">{money(q.perInvoice)}<span className="ml-1 text-[14px] font-normal text-white/70">{billing === "year" ? "per year" : "per month"}</span></p>
            <p className="mt-1 text-[12.5px] text-white/70">
              {billing === "year" ? <>That&apos;s {money(q.perInvoice / 12)} a month. Month 12 is free: you save {money(q.yearlySaving)}.</> : <>{money(q.perYear)} over 12 months. Pay yearly and month 12 is free: save {money(q.yearlySaving)}.</>}
            </p>
          </>
        )}
        <div className="mt-4 grid gap-2">
          {q.quoted ? <RequestDemoButton source="pricing-calculator" light size="sm" label="Get a quote" /> : <Link href="/signup" className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-white text-[14px] font-semibold text-navy-900 transition-colors hover:bg-azure-50">Start with a free trial<Icon name="arrowRight" className="h-4 w-4" /></Link>}
          <p className="text-[12px] text-white/60">Every plan starts with 14 days free, no card needed. Prices exclude taxes such as VAT.</p>
        </div>
      </div>
    </div>
  );
}
