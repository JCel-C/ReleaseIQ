import Link from "next/link";
import { GovernanceMap } from "@/components/landing/GovernanceMap";
import { RequestDemoButton } from "@/components/landing/RequestDemo";
import { RotatingWord } from "@/components/landing/RotatingWord";
import { Stats } from "@/components/landing/Stats";
import { INTEGRATIONS } from "@/components/landing/content";
import { Reveal } from "@/components/motion/Reveal";
import { Icon, type IconName } from "@/components/ui/Icon";
import { PLANS } from "@/lib/org";
import { currentUser } from "@/lib/server/session";

export const metadata = { title: "Release Steward · Know the risk before you release" };
export const dynamic = "force-dynamic";

const OUTCOMES: { icon: IconName; title: string; text: string; href: string; more: string }[] = [
  { icon: "shield", title: "Prevent release failure", text: "Understand operational impact before deployment: risk, blast radius and the cost of downtime.", href: "/product/risk", more: "How risk scoring works" },
  { icon: "zap", title: "Automate governance", text: "Enforce approval and policy controls automatically, matched to how each team delivers.", href: "/product/governance", more: "How approvals work" },
  { icon: "layers", title: "Maintain audit readiness", text: "Generate evidence continuously across the delivery lifecycle, not the week before the audit.", href: "/product/audit", more: "What auditors get" },
];
const METHODS = ["Agile", "DevOps", "SAFe", "ITIL change (CAB)", "Your own methodology"];

/** The home page: what Release Steward is, the way in (log in, request a demo, try the demo), and plans. */
export default async function Welcome() {
  const signedIn = Boolean(await currentUser().catch(() => null));
  return (
    <>
      {/* Hero */}
      <section className="relative">
        <div aria-hidden className="pointer-events-none absolute inset-0 -top-16 overflow-hidden">
          <div className="riq-sheen absolute -right-[20%] -top-[30%] h-[140%] w-[70%] bg-gradient-to-bl from-azure-200/60 via-azure-100/30 to-transparent blur-2xl" />
          <div className="riq-float absolute -left-32 top-[60%] h-80 w-80 rounded-full bg-iq-200/40 blur-3xl" />
          <div className="absolute inset-0 bg-[radial-gradient(rgba(0,90,200,0.07)_1px,transparent_1px)] [background-size:22px_22px] [mask-image:linear-gradient(to_bottom,black,transparent_75%)]" />
        </div>
        <div className="relative mx-auto grid max-w-[1240px] items-start gap-10 px-4 pb-10 pt-8 sm:px-6 lg:grid-cols-[1fr_1.05fr] lg:gap-12 lg:pt-14">
          <div className="riq-stagger lg:pt-6">
            <p className="flex items-center gap-3 text-[12.5px] font-semibold uppercase tracking-[0.18em] text-azure-800"><span aria-hidden className="h-5 w-[3px] rounded-full bg-azure-600" />Release governance platform</p>
            <h1 className="mt-5 text-[40px] font-extrabold leading-[1.05] tracking-[-0.02em] text-navy-900 sm:text-[54px] lg:text-[58px]">
              Govern every release before it reaches{" "}
              <RotatingWord words={["production", "customers", "auditors"]} className="bg-gradient-to-r from-azure-700 to-[#0a4fb0] bg-clip-text text-transparent" />
            </h1>
            <p className="mt-5 max-w-xl text-[17px] leading-relaxed text-slate-600">Gain complete visibility into release risk, compliance status and deployment readiness across your software delivery ecosystem. Built for banks, FinTech and insurers.</p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <RequestDemoButton source="hero" />
              {signedIn ? (
                <Link href="/dashboard" className="group inline-flex h-[52px] items-center gap-2 rounded-lg bg-white px-6 text-[15.5px] font-semibold text-navy-900 ring-1 ring-slate-300 transition-all hover:-translate-y-0.5 hover:ring-azure-400 hover:shadow-md">Continue to your dashboard<Icon name="arrowRight" className="h-4 w-4 transition-transform group-hover:translate-x-1" /></Link>
              ) : (
                <Link href="/signin" className="group inline-flex h-[52px] items-center gap-2 rounded-lg bg-white px-6 text-[15.5px] font-semibold text-navy-900 ring-1 ring-slate-300 transition-all hover:-translate-y-0.5 hover:ring-azure-400 hover:shadow-md"><Icon name="shield" className="h-4 w-4 text-azure-700" />Please log in</Link>
              )}
            </div>
            <p className="mt-4 text-[13.5px] text-slate-500">
              Know the risk before you release.{" "}
              <Link href="/demo" className="group inline-flex items-center gap-1 font-semibold text-azure-700 hover:text-azure-800">Explore the live demo<Icon name="arrowRight" className="h-3.5 w-3.5 transition-transform group-hover:translate-x-1" /></Link>
              {!signedIn && <> · <Link href="/signup" className="font-semibold text-azure-700 hover:text-azure-800">start a 14-day free trial</Link></>}
            </p>
          </div>
          <div className="riq-page" style={{ animationDelay: "180ms" }}>
            <GovernanceMap />
          </div>
        </div>
      </section>

      {/* Figures */}
      <section className="mx-auto max-w-[1240px] px-4 sm:px-6">
        <Stats />
      </section>

      {/* Outcomes */}
      <section id="outcomes" className="mx-auto grid max-w-[1240px] gap-4 px-4 py-14 sm:px-6 md:grid-cols-3 md:gap-0">
        {OUTCOMES.map((o, i) => (
          <Reveal key={o.title} delay={i * 110} className={i > 0 ? "md:border-l md:border-slate-200" : ""}>
            <Link href={o.href} className="group flex h-full gap-4 rounded-2xl p-5 outline-none transition-all duration-300 hover:bg-white hover:shadow-[0_20px_40px_-24px_rgba(11,31,58,0.35)] focus-visible:bg-white focus-visible:ring-2 focus-visible:ring-azure-500 md:mx-3">
              <span className="relative flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl text-azure-600 transition-all duration-500 group-hover:-rotate-6 group-hover:scale-110 group-hover:bg-azure-600 group-hover:text-white group-hover:shadow-lg group-hover:shadow-azure-600/30">
                <Icon name={o.icon} className="h-9 w-9 transition-all duration-500 group-hover:h-7 group-hover:w-7" />
              </span>
              <span className="min-w-0">
                <span className="block text-[21px] font-bold tracking-tight text-navy-900">{o.title}</span>
                <span className="mt-1 block text-[15px] leading-relaxed text-slate-600">{o.text}</span>
                <span className="mt-2 inline-flex items-center gap-1 text-[13.5px] font-semibold text-azure-700 opacity-0 transition-all duration-300 group-hover:opacity-100 group-focus-visible:opacity-100">{o.more}<Icon name="arrowRight" className="h-3.5 w-3.5 transition-transform group-hover:translate-x-1" /></span>
              </span>
            </Link>
          </Reveal>
        ))}
      </section>

      {/* Ecosystem */}
      <section id="ecosystem" className="mx-auto max-w-[1240px] scroll-mt-24 px-4 sm:px-6">
        <Reveal>
          <div className="grid items-center gap-5 border-t border-slate-200 py-8 lg:grid-cols-[auto_minmax(0,1.6fr)_minmax(0,1fr)] lg:gap-8">
            <h2 className="text-[19px] font-bold leading-tight tracking-tight text-navy-900">Works across your<br className="hidden lg:block" /> existing ecosystem</h2>
            <ul className="flex flex-wrap items-center gap-2 lg:border-x lg:border-slate-200 lg:px-8">
              {INTEGRATIONS.map((t) => (
                <li key={t.id}>
                  <Link href="/resources/integrations" title={t.reads} className="group inline-flex h-9 items-center gap-1.5 rounded-full bg-white px-3 text-[14px] text-slate-700 ring-1 ring-slate-200 transition-all duration-300 hover:-translate-y-0.5 hover:text-azure-800 hover:ring-azure-300 hover:shadow-md">
                    <Icon name={t.icon} className="h-4 w-4 text-slate-400 transition-colors group-hover:text-azure-600" />
                    {t.name}
                    {t.soon && <span className="rounded-full bg-amber-100 px-1.5 text-[10px] font-semibold uppercase text-amber-800">Soon</span>}
                  </Link>
                </li>
              ))}
            </ul>
            <p className="text-[13.5px] text-slate-600">
              <span className="font-semibold text-slate-800">Supports </span>
              {METHODS.map((m, i) => (
                <span key={m}>
                  {i > 0 && <span className="px-1.5 text-slate-300">·</span>}
                  <Link href="/product/compliance" className="transition-colors hover:text-azure-700 hover:underline">{m}</Link>
                </span>
              ))}
            </p>
          </div>
        </Reveal>
      </section>

      {/* Plans */}
      <section id="plans" className="mx-auto max-w-[1240px] scroll-mt-24 px-4 pb-14 pt-6 sm:px-6">
        <Reveal>
          <h2 className="text-[26px] font-bold tracking-tight text-navy-900">Plans</h2>
          <p className="mt-1 text-[14.5px] text-slate-600">Start with a free trial. When you&apos;re ready, choose a plan and we&apos;ll set it up for you. <Link href="/pricing" className="font-semibold text-azure-700 hover:text-azure-800">Compare plans</Link></p>
        </Reveal>
        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {PLANS.map((p, i) => (
            <Reveal key={p.id} delay={i * 90}>
              <div className="riq-lift group flex h-full flex-col rounded-2xl bg-white p-5 ring-1 ring-slate-200 hover:ring-2 hover:ring-azure-400">
                <h3 className="text-[17px] font-bold text-navy-900 transition-colors group-hover:text-azure-700">{p.name}</h3>
                <p className="mt-1 flex-1 text-[13.5px] leading-relaxed text-slate-600">{p.summary}</p>
                <ul className="mt-3 space-y-1 text-[13px] text-slate-700">
                  <li className="flex items-center gap-1.5"><Icon name="check" className="h-3.5 w-3.5 text-iq-600" />{p.repositories === null ? "Unlimited" : p.repositories} repositories</li>
                  <li className="flex items-center gap-1.5"><Icon name="check" className="h-3.5 w-3.5 text-iq-600" />{p.members === null ? "Unlimited" : p.members} people</li>
                </ul>
                {p.id === "enterprise" ? (
                  <RequestDemoButton source="plan-enterprise" size="sm" label="Talk to us" className="mt-4 w-full" />
                ) : (
                  <Link href="/signup" className="mt-4 inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-navy-900 px-3 text-[14px] font-medium text-white transition-colors group-hover:bg-azure-600">{p.id === "trial" ? "Start free trial" : "Start with a trial"}<Icon name="arrowRight" className="h-3.5 w-3.5 -translate-x-1 opacity-0 transition-all duration-300 group-hover:translate-x-0 group-hover:opacity-100" /></Link>
                )}
              </div>
            </Reveal>
          ))}
        </div>
      </section>

      {/* Closing call to action */}
      <section className="mx-auto max-w-[1240px] px-4 pb-16 sm:px-6">
        <Reveal>
          <div className="riq-spot relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#0c3a8a] via-[#0b2f6e] to-navy-900 px-6 py-10 text-white sm:px-10">
            <span aria-hidden className="riq-float pointer-events-none absolute -right-20 -top-20 h-72 w-72 rounded-full bg-azure-400/30 blur-3xl" />
            <div className="relative flex flex-wrap items-center justify-between gap-6">
              <div className="max-w-xl">
                <h2 className="text-[26px] font-bold leading-tight tracking-tight sm:text-[30px]">See Release Steward on your own releases</h2>
                <p className="mt-2 text-[15px] text-white/75">A 30-minute walkthrough, tailored to how your teams deliver. Or explore the live demo right now, no sign-up needed.</p>
              </div>
              <div className="flex flex-wrap gap-3">
                <RequestDemoButton source="footer-cta" light />
                <Link href="/resources/demo" className="group inline-flex h-[52px] items-center gap-2 rounded-lg px-6 text-[15.5px] font-semibold text-white ring-1 ring-inset ring-white/30 transition-all hover:-translate-y-0.5 hover:bg-white/10"><Icon name="sparkles" className="h-4 w-4 transition-transform group-hover:rotate-12 group-hover:scale-125" />Try the demo</Link>
              </div>
            </div>
          </div>
        </Reveal>
      </section>
    </>
  );
}
