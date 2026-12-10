import Link from "next/link";
import { ClosingCta, FaqBlock, OverviewHero, Section, WidgetFrame } from "@/components/landing/Overview";
import { RequestDemoButton } from "@/components/landing/RequestDemo";
import { PlanFinder } from "@/components/landing/widgets/PlanFinder";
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
      <OverviewHero crumb={{ label: "Resources", href: "/pricing" }} eyebrow="Plans" icon="calendar" title="Start free. Grow when you're ready." intro="Every organisation starts with a 14-day free trial with everything included. When you're ready, choose a plan and we'll set it up for you." source="pricing" secondary={{ href: "#finder", label: "Find your plan" }} />
      <section className="mx-auto max-w-[1240px] px-4 sm:px-6">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {PLANS.map((p, i) => (
            <Reveal key={p.id} delay={i * 90}>
              <div className="riq-lift group relative flex h-full flex-col rounded-2xl bg-white p-5 ring-1 ring-slate-200 hover:ring-2 hover:ring-azure-400">
                <h2 className="text-[18px] font-bold text-navy-900">{p.name}</h2>
                <p className="mt-1 flex-1 text-[13.5px] leading-relaxed text-slate-600">{p.summary}</p>
                <ul className="mt-3 space-y-1 text-[13px] text-slate-700">
                  <li className="flex items-center gap-1.5"><Icon name="check" className="h-3.5 w-3.5 text-iq-600" />{n(p.repositories)} repositories</li>
                  <li className="flex items-center gap-1.5"><Icon name="check" className="h-3.5 w-3.5 text-iq-600" />{n(p.members)} people</li>
                  <li className="flex items-center gap-1.5"><Icon name="check" className="h-3.5 w-3.5 text-iq-600" />{n(p.methodologies)} custom methodolog{p.methodologies === 1 ? "y" : "ies"}</li>
                </ul>
                {p.id === "enterprise" ? <RequestDemoButton source="pricing-enterprise" size="sm" label="Talk to us" className="mt-4 w-full" /> : <Link href="/signup" className="mt-4 inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-navy-900 px-3 text-[14px] font-medium text-white transition-colors group-hover:bg-azure-600">{p.id === "trial" ? "Start free trial" : "Start with a trial"}</Link>}
              </div>
            </Reveal>
          ))}
        </div>
        <Reveal>
          <p className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13.5px] text-slate-600"><span className="font-semibold text-slate-800">Every plan includes:</span>{EVERY_PLAN.map((x) => <span key={x} className="inline-flex items-center gap-1"><Icon name="check" className="h-3.5 w-3.5 text-iq-600" />{x}</span>)}</p>
        </Reveal>
      </section>
      <Section id="finder" eyebrow="Plan finder" title="Which plan fits?" intro="Move the sliders to match your organisation.">
        <WidgetFrame><PlanFinder plans={PLANS.map(({ id, name, repositories, members, methodologies }) => ({ id, name, repositories, members, methodologies }))} /></WidgetFrame>
      </Section>
      <Section eyebrow="Compare" title="Plans side by side">
        <Reveal>
          <div className="overflow-x-auto rounded-2xl bg-white ring-1 ring-slate-200">
            <table className="w-full min-w-[640px] text-left text-[14px]">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[12.5px] uppercase tracking-wider text-slate-500"><th className="px-5 py-3 font-semibold"> </th>{PLANS.map((p) => <th key={p.id} className="px-5 py-3 font-semibold">{p.name}</th>)}</tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {[["Repositories", (p: (typeof PLANS)[number]) => n(p.repositories)], ["People", (p: (typeof PLANS)[number]) => n(p.members)], ["Custom methodologies", (p: (typeof PLANS)[number]) => n(p.methodologies)], ["Length", (p: (typeof PLANS)[number]) => (p.id === "trial" ? "14 days" : "Ongoing")], ["Onboarding and support", (p: (typeof PLANS)[number]) => (p.id === "enterprise" ? "Included" : "Help and FAQ")]].map(([label, f]) => (
                  <tr key={label as string} className="transition-colors hover:bg-azure-50/50"><td className="px-5 py-3 font-medium text-slate-800">{label as string}</td>{PLANS.map((p) => <td key={p.id} className="px-5 py-3 text-slate-600">{(f as (p: (typeof PLANS)[number]) => string)(p)}</td>)}</tr>
                ))}
              </tbody>
            </table>
          </div>
        </Reveal>
      </Section>
      <Section eyebrow="Questions" title="About plans">
        <FaqBlock faqs={[
          { q: "What happens when the trial ends?", a: "Your organisation becomes read-only: everyone can still see everything, but nothing can be changed and syncing pauses until a plan is chosen. Nothing is deleted." },
          { q: "How do we choose a plan?", a: "An admin requests a plan from the Organisation page, and we set it up. Billing is arranged directly with us for now." },
          { q: "Can we change plans later?", a: "Yes, up or down at any time. If you move to a smaller plan, existing repositories and people stay; you just can't add more beyond the new limits." },
        ]} />
      </Section>
      <ClosingCta source="pricing-cta" />
    </>
  );
}
