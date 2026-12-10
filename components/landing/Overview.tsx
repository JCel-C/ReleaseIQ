import Link from "next/link";
import type { ReactNode } from "react";
import { Reveal } from "@/components/motion/Reveal";
import { Icon, type IconName } from "@/components/ui/Icon";
import { cn } from "@/lib/format";
import type { Feature, QA, Step } from "./overviews";
import { RequestDemoButton } from "./RequestDemo";
import { Accordion } from "./widgets/Accordion";

/** Building blocks for the public overview pages, so every page looks and moves the same way. */

export function OverviewHero({ crumb, eyebrow, icon, title, intro, aside, source, secondary }: { crumb: { label: string; href: string }; eyebrow: string; icon: IconName; title: string; intro: string; aside?: ReactNode; source: string; secondary?: { href: string; label: string } }) {
  return (
    <section className="relative">
      <div aria-hidden className="pointer-events-none absolute inset-0 -top-16 overflow-hidden">
        <div className="riq-sheen absolute -right-[20%] -top-[30%] h-[140%] w-[70%] bg-gradient-to-bl from-azure-200/60 via-azure-100/30 to-transparent blur-2xl" />
        <div className="absolute inset-0 bg-[radial-gradient(rgba(0,90,200,0.07)_1px,transparent_1px)] [background-size:22px_22px] [mask-image:linear-gradient(to_bottom,black,transparent_75%)]" />
      </div>
      <div className={cn("relative mx-auto grid max-w-[1240px] items-center gap-10 px-4 pb-12 pt-6 sm:px-6 lg:pt-10", aside ? "lg:grid-cols-[1.1fr_1fr]" : null)}>
        <div className="riq-stagger">
          <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-[13px] text-slate-500">
            <Link href="/" className="hover:text-azure-700">Home</Link>
            <Icon name="chevronRight" className="h-3.5 w-3.5" />
            <Link href={crumb.href} className="hover:text-azure-700">{crumb.label}</Link>
          </nav>
          <p className="mt-5 flex items-center gap-2.5 text-[12.5px] font-semibold uppercase tracking-[0.18em] text-azure-800">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-azure-600 text-white shadow-md shadow-azure-600/30"><Icon name={icon} className="h-4 w-4" /></span>
            {eyebrow}
          </p>
          <h1 className="mt-4 max-w-3xl text-[36px] font-extrabold leading-[1.08] tracking-[-0.02em] text-navy-900 sm:text-[48px]">{title}</h1>
          <p className="mt-4 max-w-2xl text-[17px] leading-relaxed text-slate-600">{intro}</p>
          <div className="mt-7 flex flex-wrap gap-3">
            <RequestDemoButton source={source} />
            {secondary && <Link href={secondary.href} className="group inline-flex h-[52px] items-center gap-2 rounded-lg bg-white px-6 text-[15.5px] font-semibold text-navy-900 ring-1 ring-slate-300 transition-all hover:-translate-y-0.5 hover:shadow-md hover:ring-azure-400">{secondary.label}<Icon name="arrowRight" className="h-4 w-4 transition-transform group-hover:translate-x-1" /></Link>}
          </div>
        </div>
        {aside && <div className="riq-page" style={{ animationDelay: "160ms" }}>{aside}</div>}
      </div>
    </section>
  );
}

export function Section({ id, eyebrow, title, intro, children, className }: { id?: string; eyebrow?: string; title: string; intro?: string; children: ReactNode; className?: string }) {
  return (
    <section id={id} className={cn("mx-auto max-w-[1240px] scroll-mt-24 px-4 py-10 sm:px-6", className)}>
      <Reveal>
        {eyebrow && <p className="text-[12px] font-semibold uppercase tracking-[0.16em] text-azure-700">{eyebrow}</p>}
        <h2 className="mt-1 text-[26px] font-bold tracking-tight text-navy-900 sm:text-[30px]">{title}</h2>
        {intro && <p className="mt-1.5 max-w-2xl text-[15px] text-slate-600">{intro}</p>}
      </Reveal>
      <div className="mt-6">{children}</div>
    </section>
  );
}

export function FeatureGrid({ features }: { features: Feature[] }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {features.map((f, i) => (
        <Reveal key={f.title} delay={(i % 3) * 90}>
          <div tabIndex={0} className="riq-lift group relative h-full overflow-hidden rounded-2xl bg-white p-5 outline-none ring-1 ring-slate-200 hover:ring-azure-300 focus-visible:ring-2 focus-visible:ring-azure-500">
            <span aria-hidden className="absolute inset-x-0 top-0 h-1 origin-left scale-x-0 bg-gradient-to-r from-iq-500 to-azure-600 transition-transform duration-500 group-hover:scale-x-100 group-focus:scale-x-100" />
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-azure-50 text-azure-700 transition-all duration-300 group-hover:-rotate-6 group-hover:scale-110 group-hover:bg-azure-600 group-hover:text-white group-hover:shadow-lg group-hover:shadow-azure-600/30"><Icon name={f.icon} /></span>
            <h3 className="mt-3 text-[16px] font-semibold text-slate-900 transition-colors group-hover:text-azure-800">{f.title}</h3>
            <p className="mt-1 text-[13.5px] leading-relaxed text-slate-600">{f.text}</p>
          </div>
        </Reveal>
      ))}
    </div>
  );
}

export function Steps({ steps }: { steps: Step[] }) {
  return (
    <ol className="grid gap-4 md:grid-cols-4">
      {steps.map((s, i) => (
        <Reveal as="li" key={s.title} delay={i * 110}>
          <div className="group relative h-full rounded-2xl bg-white p-5 ring-1 ring-slate-200 transition-all duration-300 hover:-translate-y-1 hover:shadow-[0_20px_40px_-24px_rgba(11,31,58,0.35)] hover:ring-azure-300">
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-navy-900 text-[14px] font-bold text-white transition-colors duration-300 group-hover:bg-azure-600">{i + 1}</span>
            {i < steps.length - 1 && <span aria-hidden className="absolute left-[60px] right-[-16px] top-[38px] hidden h-px bg-gradient-to-r from-azure-300 to-transparent md:block" />}
            <h3 className="mt-3 text-[15.5px] font-semibold text-slate-900">{s.title}</h3>
            <p className="mt-1 text-[13.5px] leading-relaxed text-slate-600">{s.text}</p>
          </div>
        </Reveal>
      ))}
    </ol>
  );
}

export function WidgetFrame({ children }: { children: ReactNode }) {
  return (
    <Reveal>
      <div className="rounded-3xl bg-gradient-to-br from-azure-50 via-white to-iq-50/60 p-4 ring-1 ring-azure-100 shadow-[0_30px_60px_-40px_rgba(11,31,58,0.45)] sm:p-6">{children}</div>
    </Reveal>
  );
}

export function FaqBlock({ faqs }: { faqs: QA[] }) {
  return (
    <Reveal>
      <Accordion items={faqs.map((f) => ({ title: f.q, body: f.a }))} />
    </Reveal>
  );
}

export function RelatedCards({ items }: { items: { href: string; icon: IconName; title: string; text: string }[] }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {items.map((it, i) => (
        <Reveal key={it.href} delay={i * 90}>
          <Link href={it.href} className="group flex h-full items-start gap-3 rounded-2xl bg-white p-5 ring-1 ring-slate-200 transition-all duration-300 hover:-translate-y-1 hover:shadow-[0_20px_40px_-24px_rgba(11,31,58,0.35)] hover:ring-azure-300">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-azure-50 text-azure-700 transition-all duration-300 group-hover:scale-110 group-hover:bg-azure-600 group-hover:text-white"><Icon name={it.icon} /></span>
            <span className="min-w-0">
              <span className="flex items-center gap-1 text-[15.5px] font-semibold text-slate-900">{it.title}<Icon name="arrowRight" className="h-4 w-4 -translate-x-1 text-azure-600 opacity-0 transition-all group-hover:translate-x-0 group-hover:opacity-100" /></span>
              <span className="mt-0.5 block text-[13.5px] text-slate-600">{it.text}</span>
            </span>
          </Link>
        </Reveal>
      ))}
    </div>
  );
}

export function ClosingCta({ title = "See Release Steward on your own releases", text = "A 30-minute walkthrough, tailored to how your teams deliver.", source }: { title?: string; text?: string; source: string }) {
  return (
    <section className="mx-auto max-w-[1240px] px-4 pb-16 pt-6 sm:px-6">
      <Reveal>
        <div className="riq-spot relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#0c3a8a] via-[#0b2f6e] to-navy-900 px-6 py-10 text-white sm:px-10">
          <span aria-hidden className="riq-float pointer-events-none absolute -right-20 -top-20 h-72 w-72 rounded-full bg-azure-400/30 blur-3xl" />
          <div className="relative flex flex-wrap items-center justify-between gap-6">
            <div className="max-w-xl">
              <h2 className="text-[26px] font-bold leading-tight tracking-tight sm:text-[30px]">{title}</h2>
              <p className="mt-2 text-[15px] text-white/75">{text}</p>
            </div>
            <div className="flex flex-wrap gap-3">
              <RequestDemoButton source={source} light />
              <Link href="/resources/demo" className="group inline-flex h-[52px] items-center gap-2 rounded-lg px-6 text-[15.5px] font-semibold text-white ring-1 ring-inset ring-white/30 transition-all hover:-translate-y-0.5 hover:bg-white/10"><Icon name="sparkles" className="h-4 w-4 transition-transform group-hover:rotate-12 group-hover:scale-125" />About the live demo</Link>
            </div>
          </div>
        </div>
      </Reveal>
    </section>
  );
}
