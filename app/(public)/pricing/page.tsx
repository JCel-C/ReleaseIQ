import { ClosingCta, FaqBlock, OverviewHero, Section } from "@/components/landing/Overview";
import { Pricing } from "@/components/landing/widgets/Pricing";
import { formatMoney, MONTHS_CHARGED_PER_YEAR, priceOf } from "@/lib/pricing";
import { Reveal } from "@/components/motion/Reveal";
import { Icon } from "@/components/ui/Icon";
import { PLANS } from "@/lib/org";

export const metadata = { title: "Plans · Release Steward" };
export const dynamic = "force-dynamic";

const EVERY_PLAN = ["Risk score on every pull request and release", "Policies, approvals and stage gates", "Audit log, CAB packets and evidence packs", "Jira, Azure DevOps and CI/CD connectors", "Microsoft Entra sign-in and MFA for everyone"];
const n = (v: number | null) => (v === null ? "Unlimited" : String(v));

/** Plans: the cards, a plan finder and a comparison. */
export default function Page() {
  return (
    <>
      <OverviewHero crumb={{ label: "Resources", href: "/pricing" }} eyebrow="Plans" icon="calendar" title="Start free. Grow when you're ready." intro="Every organisation starts with a 14-day free trial with everything included. Then you pay per person, by plan, monthly or yearly with month 12 free." source="pricing" secondary={{ href: "#calculator", label: "Work out your price" }} />
      <Pricing plans={PLANS.map(({ id, name, summary, repositories, members, methodologies }) => ({ id, name, summary, repositories, members, methodologies }))} />
      <section className="mx-auto max-w-[1240px] px-4 pt-6 sm:px-6">
        <Reveal>
          <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[13.5px] text-slate-600"><span className="font-semibold text-slate-800">Every plan includes:</span>{EVERY_PLAN.map((x) => <span key={x} className="inline-flex items-center gap-1"><Icon name="check" className="h-3.5 w-3.5 text-iq-600" />{x}</span>)}</p>
        </Reveal>
      </section>
      <Section eyebrow="Compare" title="Plans side by side">
        <Reveal>
          <div className="overflow-x-auto rounded-2xl bg-white ring-1 ring-slate-200">
            <table className="w-full min-w-[640px] text-left text-[14px]">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[12.5px] uppercase tracking-wider text-slate-500"><th className="px-5 py-3 font-semibold"> </th>{PLANS.map((p) => <th key={p.id} className="px-5 py-3 font-semibold">{p.name}</th>)}</tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {[["Per person per month", (p: (typeof PLANS)[number]) => { const pr = priceOf(p.id); return p.id === "trial" ? "Free for 14 days" : pr ? `${pr.quoted ? "From " : ""}${formatMoney(pr.perPerson.USD, "USD")} · ${formatMoney(pr.perPerson.ZAR, "ZAR")} · ${formatMoney(pr.perPerson.GBP, "GBP")}` : "—"; }], ["People billed at least", (p: (typeof PLANS)[number]) => { const pr = priceOf(p.id); return pr ? (pr.quoted ? "Quoted" : String(pr.minPeople)) : "—"; }], ["Repositories", (p: (typeof PLANS)[number]) => n(p.repositories)], ["People", (p: (typeof PLANS)[number]) => n(p.members)], ["Custom methodologies", (p: (typeof PLANS)[number]) => n(p.methodologies)], ["Length", (p: (typeof PLANS)[number]) => (p.id === "trial" ? "14 days" : "Ongoing")], ["Onboarding and support", (p: (typeof PLANS)[number]) => (p.id === "enterprise" ? "Included" : "Help and FAQ")]].map(([label, f]) => (
                  <tr key={label as string} className="transition-colors hover:bg-azure-50/50"><td className="px-5 py-3 font-medium text-slate-800">{label as string}</td>{PLANS.map((p) => <td key={p.id} className="px-5 py-3 text-slate-600">{(f as (p: (typeof PLANS)[number]) => string)(p)}</td>)}</tr>
                ))}
              </tbody>
            </table>
          </div>
        </Reveal>
      </Section>
      <Section eyebrow="Questions" title="About plans">
        <FaqBlock faqs={[
          { q: "Who counts as a person?", a: "Everyone in your organisation who can sign in: engineers, approvers, admins and the owner. People who only see a pull request comment or an email from Release Steward don't count." },
          { q: "How does yearly billing work?", a: `You pay for ${MONTHS_CHARGED_PER_YEAR} months and get 12: month 12 is free. Monthly billing is at the list price and you can cancel at the end of any month.` },
          { q: "What if we add people during the year?", a: "Your bill follows the number of people in your organisation. People you add are charged for the rest of the billing period, and people you remove stop being charged from the next one." },
          { q: "Why is there a minimum number of people?", a: "Team bills at least 3 people and Business at least 20, so a small team that needs more repositories isn't charged less on a bigger plan." },
          { q: "Which currency do we pay in?", a: "US dollars, South African rand or British pounds. Prices exclude taxes such as VAT, which are added where they apply." },
          { q: "What happens when the trial ends?", a: "Your organisation becomes read-only: everyone can still see everything, but nothing can be changed and syncing pauses until a plan is chosen. Nothing is deleted." },
          { q: "Can we change plans later?", a: "Yes, up or down at any time. If you move to a smaller plan, existing repositories and people stay; you just can't add more beyond the new limits." },
        ]} />
      </Section>
      <ClosingCta source="pricing-cta" />
    </>
  );
}
