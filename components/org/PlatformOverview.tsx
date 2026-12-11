import Link from "next/link";
import type { Overview } from "@/lib/platformOverview";
import { Icon } from "../ui/Icon";
import { Card } from "../ui/primitives";

const n = (v: number) => v.toLocaleString("en-GB");
const money = (minor: number, currency: string) =>
  new Intl.NumberFormat("en-GB", { style: "currency", currency: currency.toUpperCase(), maximumFractionDigits: 0 }).format(minor / 100);

/** Headline figures for the people who run the platform: customers, usage, sign-ups, trials ending, revenue. */
export function PlatformOverview({ overview: o, billingEnabled }: { overview: Overview; billingEnabled: boolean }) {
  const orgs = o.organisations;
  const split = [
    orgs.trial && `${n(orgs.trial)} on trial`,
    orgs.paying && `${n(orgs.paying)} paying`,
    orgs.trialEnded && `${n(orgs.trialEnded)} trial ended`,
    orgs.suspended && `${n(orgs.suspended)} suspended`,
    orgs.deleting && `${n(orgs.deleting)} being deleted`,
  ].filter(Boolean) as string[];
  const mrr = o.mrr
    ? { value: money(o.mrr.amount, o.mrr.currency), note: `${n(o.mrr.subscriptions)} subscription${o.mrr.subscriptions === 1 ? "" : "s"}${o.invoicedOutsideStripe ? ` · ${n(o.invoicedOutsideStripe)} invoiced outside Stripe` : ""}` }
    : { value: "—", note: billingEnabled ? (o.invoicedOutsideStripe ? `${n(o.invoicedOutsideStripe)} invoiced outside Stripe` : "No Stripe subscriptions yet") : "Stripe isn't connected" };

  return (
    <div className="mx-auto max-w-[1200px] px-4 pt-5 sm:px-6">
      <Card>
        <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 px-5 py-3">
          <span className="grid h-8 w-8 place-items-center rounded-lg bg-gradient-to-br from-iq-500 to-azure-600 text-white">
            <Icon name="chart" className="h-4 w-4" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="text-[14px] font-semibold text-slate-900">Overview</h2>
            <p className="text-[12px] text-slate-500">Every organisation on Release Steward, as of now</p>
          </div>
        </div>

        <div className="space-y-4 px-5 py-4">
          <div className="riq-stagger grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Figure label="Organisations" value={n(orgs.total)} note={split.join(" · ") || "None yet"} />
            <Figure label="Monthly recurring revenue" value={mrr.value} note={mrr.note} />
            <Figure label="Repositories connected" value={n(o.repositories)} note={`${n(o.people)} ${o.people === 1 ? "person" : "people"} in total`} />
            <Figure label="New sign-ups" value={n(o.signups.last30)} note={`in 30 days · ${n(o.signups.last7)} in 7 days`} />
            <Figure label="Assessments" value={n(o.usage.assessments30)} note="releases and pull requests in 30 days" />
            <Figure label="Active organisations" value={n(o.usage.activeOrganisations30)} note="with an assessment in 30 days" />
            <Figure label="Trials ending" value={n(o.trialsEndingSoon.length)} note="in the next 7 days" tone={o.trialsEndingSoon.length ? "amber" : undefined} />
            <Figure label="Paying" value={orgs.total ? `${Math.round((orgs.paying / orgs.total) * 100)}%` : "—"} note="of all organisations" />
          </div>

          {o.trialsEndingSoon.length > 0 && (
            <div>
              <h3 className="mb-1.5 text-[12px] font-semibold uppercase tracking-wide text-slate-500">Trials ending this week</h3>
              <ul className="divide-y divide-slate-100 rounded-xl ring-1 ring-slate-100">
                {o.trialsEndingSoon.map((t) => (
                  <li key={t.id} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-3 py-2 text-[12.5px]">
                    <Link href={`#org-${t.id}`} className="font-semibold text-slate-900 hover:underline">{t.name}</Link>
                    <span className="text-slate-500">@{t.ownerLogin}</span>
                    <span className="text-slate-500">{n(t.repositories)} repositor{t.repositories === 1 ? "y" : "ies"}</span>
                    <span className="ml-auto font-medium text-amber-700">{t.daysLeft <= 0 ? "Ends today" : `${t.daysLeft} day${t.daysLeft === 1 ? "" : "s"} left`}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </Card>
    </div>
  );
}

function Figure({ label, value, note, tone }: { label: string; value: string; note: string; tone?: "amber" }) {
  return (
    <div className={tone === "amber" ? "rounded-xl bg-amber-50 px-3 py-2.5 ring-1 ring-inset ring-amber-200" : "rounded-xl bg-slate-50/80 px-3 py-2.5 ring-1 ring-inset ring-slate-100"}>
      <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{label}</div>
      <div className="mt-0.5 text-[22px] font-bold leading-tight text-navy-900">{value}</div>
      <div className="mt-0.5 text-[11.5px] leading-snug text-slate-500">{note}</div>
    </div>
  );
}
