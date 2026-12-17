"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { cn } from "@/lib/format";
import type { BillingState } from "@/lib/billing";
import { CURRENCIES, MONTHS_CHARGED_PER_YEAR, PRICES, formatMoney, type Currency } from "@/lib/pricing";
import type { Organization, OrgState, Plan } from "@/lib/org";
import { Icon } from "../ui/Icon";
import { Button, Card, CardHeader, Progress } from "../ui/primitives";
import { CheckoutForm } from "./CheckoutForm";

const fmtDate = (iso: string) => {
  const d = new Date(iso);
  return `${d.getUTCDate()} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getUTCMonth()]} ${d.getUTCFullYear()}`;
};

const money = (amount: number | null, currency: string | null) =>
  amount === null || !currency ? null : new Intl.NumberFormat("en-GB", { style: "currency", currency: currency.toUpperCase(), minimumFractionDigits: amount % 100 ? 2 : 0 }).format(amount / 100);

const STATUS: Record<string, { label: string; tone: string }> = {
  active: { label: "Active", tone: "bg-emerald-50 text-emerald-700" },
  trialing: { label: "Active", tone: "bg-emerald-50 text-emerald-700" },
  past_due: { label: "Payment failed", tone: "bg-amber-50 text-amber-800" },
  incomplete: { label: "Waiting for payment", tone: "bg-amber-50 text-amber-800" },
  unpaid: { label: "Unpaid", tone: "bg-red-50 text-red-700" },
  canceled: { label: "Ended", tone: "bg-slate-100 text-slate-700" },
  incomplete_expired: { label: "Not started", tone: "bg-slate-100 text-slate-700" },
  manual: { label: "Set by Release Steward", tone: "bg-slate-100 text-slate-700" },
};

/** The organisation's name, plan, usage against its limits, trial, subscription and plan requests. */
export function OrganisationView({ org, state, plans, admin, billing, returned, billingEmail = null }: { org: Organization; state: OrgState; plans: Plan[]; admin: boolean; billing: BillingState; returned: "success" | "cancelled" | null; billingEmail?: string | null }) {
  const router = useRouter();
  const [name, setName] = useState(org.name);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(
    returned === "success" ? { ok: true, text: "Thank you. Your payment went through; your plan updates as soon as Stripe confirms it (usually within a minute)." } : returned === "cancelled" ? { ok: false, text: "Checkout was cancelled. Nothing was charged." } : null,
  );
  const [busy, setBusy] = useState(false);
  const hasYearly = billing.prices.some((p) => p.interval === "year");
  const [interval, setInterval] = useState<"month" | "year">("month");
  const [currency, setCurrency] = useState<Currency>("USD");
  const [checkout, setCheckout] = useState<{ clientSecret: string; publishableKey: string; planName: string } | null>(null);

  /** The customer portal answers with a Stripe URL to go to; checkout with the embedded payment form's client secret. */
  const go = async (url: string, body: unknown, planName?: string) => {
    setBusy(true);
    setMsg(null);
    const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const b = (await r?.json().catch(() => null)) as { url?: string; client_secret?: string; publishable_key?: string | null; error?: string } | null;
    if (r?.ok && b?.url) return void (window.location.href = b.url);
    if (r?.ok && b?.client_secret && b.publishable_key) {
      setBusy(false);
      return setCheckout({ clientSecret: b.client_secret, publishableKey: b.publishable_key, planName: planName ?? "your plan" });
    }
    setBusy(false);
    setMsg({ ok: false, text: b?.error ?? "Couldn't reach billing. Try again in a moment." });
  };
  const priceOf = (plan: string) => billing.prices.find((p) => p.plan === plan && p.interval === interval) ?? null;
  /** The published per-person price (lib/pricing) in the chosen currency, and how many people a subscription bills. */
  const listed = (plan: string) => {
    const p = PRICES.find((x) => x.plan === plan);
    if (!p) return null;
    const people = Math.max(1, state.usage.members, p.minPeople);
    const each = p.perPerson[currency] * (interval === "year" ? MONTHS_CHARGED_PER_YEAR : 1);
    return { each, people, total: each * people, minPeople: p.minPeople, quoted: p.quoted };
  };
  const sub = billing.subscription;

  const send = async (url: string, method: "PATCH" | "POST", body: unknown, ok: string) => {
    setBusy(true);
    setMsg(null);
    const r = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const b = (await r?.json().catch(() => null)) as { error?: string } | null;
    setBusy(false);
    setMsg(r?.ok ? { ok: true, text: ok } : { ok: false, text: b?.error ?? "Couldn't save" });
    router.refresh();
  };

  const usage = [
    { label: "Repositories", used: state.usage.repositories, limit: state.plan.repositories },
    { label: "People", used: state.usage.members, limit: state.plan.members },
  ];
  return (
    <div className="mx-auto max-w-[1100px] space-y-5 px-4 py-5 sm:px-6">
      {msg && <p role="status" className={cn("rounded-md px-3 py-2 text-[13px] ring-1 ring-inset", msg.ok ? "bg-emerald-50 text-emerald-800 ring-emerald-200" : "bg-red-50 text-red-700 ring-red-200")}>{msg.text}</p>}
      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader icon="target" title="Plan" description={state.plan.summary} action={<span className={cn("rounded-full px-2.5 py-0.5 text-[12px] font-medium", state.readOnly ? "bg-red-50 text-red-700" : "bg-emerald-50 text-emerald-700")}>{state.suspended ? "Suspended" : state.trialEnded ? "Trial ended" : state.plan.name}</span>} />
          <div className="space-y-4 px-5 pb-5 text-[13px]">
            {org.plan === "trial" && org.trialEndsAt && (
              <p className={cn(state.trialEnded ? "text-red-700" : "text-slate-700")}>
                {state.trialEnded ? `Your free trial ended on ${fmtDate(org.trialEndsAt)}. Your data is kept; choose a plan to keep making changes.` : `Free trial: ${state.trialDaysLeft} day${state.trialDaysLeft === 1 ? "" : "s"} left (until ${fmtDate(org.trialEndsAt)}).`}
              </p>
            )}
            {state.suspended && <p className="text-red-700">{state.reason}</p>}
            {usage.map((u) => (
              <div key={u.label}>
                <div className="mb-1 flex justify-between text-[12.5px]"><span className="font-medium text-slate-700">{u.label}</span><span className="tabular-nums text-slate-500">{u.used} of {u.limit ?? "unlimited"}</span></div>
                {u.limit !== null && <Progress value={Math.min(100, (u.used / u.limit) * 100)} tone={u.used >= u.limit ? "bg-red-500" : u.used / u.limit > 0.8 ? "bg-amber-500" : "bg-azure-600"} />}
              </div>
            ))}
            {org.requestedPlan && <p className="flex items-start gap-1.5 rounded-md bg-azure-50 px-3 py-2 text-azure-800 ring-1 ring-inset ring-azure-200"><Icon name="check" className="mt-0.5 h-3.5 w-3.5" />You asked for the {plans.find((p) => p.id === org.requestedPlan)?.name} plan{org.requestedBy ? ` (${org.requestedBy})` : ""}. Release Steward will be in touch to set it up.</p>}
          </div>
        </Card>
        <Card>
          <CardHeader icon="settings" title="Organisation" description="Everything your organisation adds is only visible to its members." />
          <form className="space-y-3 px-5 pb-5 text-[13px]" onSubmit={(e) => { e.preventDefault(); send("/api/org", "PATCH", { name }, "Name saved."); }}>
            <label className="block">
              <span className="text-[12.5px] font-medium text-slate-700">Name</span>
              <input value={name} onChange={(e) => setName(e.target.value)} disabled={!admin} className="mt-1 h-9 w-full rounded-md border border-slate-300 px-2.5 outline-none focus:border-azure-500 disabled:bg-slate-50" />
            </label>
            <p className="text-[12px] text-slate-500">Short name: <span className="font-mono">{org.slug}</span> · created {fmtDate(org.createdAt)}</p>
            {admin && <Button type="submit" variant="primary" disabled={busy || name.trim() === org.name || name.trim().length < 2}>Save name</Button>}
          </form>
        </Card>
      </div>
      {(sub || billing.hasCustomer) && (
        <Card>
          <CardHeader icon="shield" title="Subscription" description={billing.testMode ? "Stripe test mode: no real payments are taken." : "Billed by Stripe. Change plan, update your card, download invoices or cancel in Manage billing."} action={sub?.status ? <span className={cn("rounded-full px-2.5 py-0.5 text-[12px] font-medium", STATUS[sub.status]?.tone ?? "bg-slate-100 text-slate-700")}>{STATUS[sub.status]?.label ?? sub.status}</span> : undefined} />
          <div className="flex flex-wrap items-center justify-between gap-3 px-5 pb-5 text-[13px] text-slate-700">
            <p>
              {sub ? <>{plans.find((p) => p.id === sub.plan)?.name ?? "Unknown"} plan{sub.interval ? `, billed ${sub.interval === "year" ? "yearly" : "monthly"}` : ""}. </> : "No subscription yet. "}
              {sub?.currentPeriodEnd && (sub.status === "active" || sub.status === "trialing" || sub.status === "past_due") && (sub.cancelAtPeriodEnd ? <span className="text-amber-800">Ends on {fmtDate(sub.currentPeriodEnd)}; after that the organisation becomes read-only.</span> : <>Renews on {fmtDate(sub.currentPeriodEnd)}.</>)}
              {sub?.status === "past_due" && <span className="block text-amber-800">The last payment failed. Update your card in Manage billing; Stripe retries automatically.</span>}
            </p>
            {admin && billing.hasCustomer && <Button variant="secondary" disabled={busy} onClick={() => go("/api/billing/portal", {})}>Manage billing</Button>}
          </div>
        </Card>
      )}
      {checkout && <CheckoutForm key={checkout.clientSecret} {...checkout} onClose={() => setCheckout(null)} />}
      <Card>
        <CardHeader
          icon="layers"
          title="Plans"
          description={!admin ? "Only admins can choose a plan." : billing.canSubscribe ? "Subscribe to Team or Business by card with Stripe; your plan changes as soon as the payment goes through. For Enterprise, ask and we'll be in touch. Your data stays as it is." : billing.enabled ? "Change or cancel your subscription in Manage billing. For Enterprise, ask and we'll be in touch." : "Ask for a plan and Release Steward will set it up and invoice you. Your data stays as it is."}
          action={billing.canSubscribe ? (
            <div className="flex flex-wrap gap-2">
              <div role="group" aria-label="Currency" className="inline-flex rounded-lg bg-slate-100 p-0.5 text-[12px] font-medium">
                {CURRENCIES.map((c) => <button key={c} type="button" aria-pressed={currency === c} onClick={() => setCurrency(c)} className={cn("rounded-md px-2.5 py-1", currency === c ? "bg-white text-slate-900 shadow-sm" : "text-slate-600")}>{c}</button>)}
              </div>
              {hasYearly && (
                <div role="group" aria-label="Billing period" className="inline-flex rounded-lg bg-slate-100 p-0.5 text-[12px] font-medium">
                  {(["month", "year"] as const).map((i) => <button key={i} type="button" aria-pressed={interval === i} onClick={() => setInterval(i)} className={cn("rounded-md px-2.5 py-1", interval === i ? "bg-white text-slate-900 shadow-sm" : "text-slate-600")}>{i === "month" ? "Monthly" : "Yearly (month 12 free)"}</button>)}
                </div>
              )}
            </div>
          ) : undefined}
        />
        <div className="grid gap-3 px-5 pb-5 sm:grid-cols-2 lg:grid-cols-4">
          {plans.map((p) => {
            const current = p.id === org.plan;
            return (
              <div key={p.id} className={cn("riq-lift flex flex-col rounded-lg p-4 ring-1 hover:ring-azure-300", current ? "bg-azure-50/60 ring-azure-300" : "ring-slate-200")}>
                <div className="flex items-center justify-between"><span className="text-[14px] font-semibold text-slate-900">{p.name}</span>{current && <span className="rounded-full bg-azure-600 px-2 py-0.5 text-[10.5px] font-semibold text-white">Current</span>}</div>
                <p className="mt-1 flex-1 text-[12.5px] leading-relaxed text-slate-600">{p.summary}</p>
                <p className="mt-2 text-[12px] text-slate-700">{p.repositories ?? "Unlimited"} repositories · {p.members ?? "Unlimited"} people</p>
                {billing.enabled && (priceOf(p.id) || (p.id === "enterprise" && listed(p.id))) && (() => {
                  const l = listed(p.id);
                  if (!l) return <p className="mt-1 text-[13px] font-semibold text-slate-900">{money(priceOf(p.id)!.amount, priceOf(p.id)!.currency) ?? ""}</p>;
                  return (
                    <div className="mt-1">
                      <p className="text-[13px] font-semibold text-slate-900">{l.quoted ? "From " : ""}{formatMoney(l.each, currency)}<span className="font-normal text-slate-500"> per person per {interval}</span></p>
                      {!l.quoted && <p className="text-[11.5px] text-slate-500">{l.people} {l.people === 1 ? "person" : "people"}{l.people > state.usage.members ? ` (at least ${l.minPeople})` : ""}: {formatMoney(l.total, currency)} per {interval}, excl. VAT</p>}
                    </div>
                  );
                })()}
                {admin && !current && billing.canSubscribe && priceOf(p.id) ? (
                  <Button className="mt-3" variant="primary" disabled={busy} onClick={() => go("/api/billing/checkout", { plan: p.id, interval, currency: currency.toLowerCase() }, p.name)}>Subscribe to {p.name}</Button>
                ) : admin && p.id !== "trial" && !current && !(billing.enabled && p.id !== "enterprise") && (
                  <Button className="mt-3" variant={org.requestedPlan === p.id ? "secondary" : "primary"} disabled={busy || org.requestedPlan === p.id} onClick={() => send("/api/org/request", "POST", { plan: p.id }, `Thanks. We've sent your request for the ${p.name} plan to Release Steward.`)}>
                    {org.requestedPlan === p.id ? "Requested" : `Request ${p.name}`}
                  </Button>
                )}
              </div>
            );
          })}
        </div>
        {billingEmail && (
          <p className="border-t border-slate-100 px-5 py-3 text-[12.5px] text-slate-600">
            Questions about your plan, invoices or Enterprise? Email <a href={`mailto:${billingEmail}`} className="font-medium text-azure-700 underline-offset-2 hover:underline">{billingEmail}</a>.
          </p>
        )}
      </Card>
    </div>
  );
}
