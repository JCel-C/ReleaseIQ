import Link from "next/link";
import { Highlight } from "@/components/landing/Highlight";
import { ClosingCta, OverviewHero, Section, WidgetFrame } from "@/components/landing/Overview";
import { DemoTour } from "@/components/landing/widgets/DemoTour";
import { Icon } from "@/components/ui/Icon";

export const metadata = { title: "Live demo · Release Steward" };
export const dynamic = "force-dynamic";

/** What's in the live demo, before you open it. */
export default function Page() {
  return (
    <>
      <OverviewHero
        crumb={{ label: "Resources", href: "/resources/demo" }}
        eyebrow="Live demo"
        icon="sparkles"
        title="Explore Release Steward with a sample bank"
        intro="The live demo runs on Contoso Bank, a made-up bank with payment, card and data teams. Every screen works, with sample releases, approvals and evidence. No sign-up, nothing to install."
        source="demo-page"
        aside={<Highlight title="In the demo" icon="sparkles" points={["Releases across payments, cards and data, scored and explained", "Approvals, policies and stage gates at work", "The audit log, CAB packets and evidence packs"]} />}
      />
      <Section eyebrow="Take the tour" title="What you'll find inside" intro="Step through the main screens here, then open the demo to try them yourself.">
        <WidgetFrame><DemoTour /></WidgetFrame>
        <div className="mt-6 flex flex-wrap items-center gap-3">
          <Link href="/demo" className="group inline-flex h-[52px] items-center gap-2 rounded-lg bg-navy-900 px-6 text-[15.5px] font-semibold text-white shadow-lg transition-all hover:-translate-y-0.5 hover:bg-azure-700"><Icon name="sparkles" className="h-4 w-4 transition-transform group-hover:rotate-12 group-hover:scale-125" />Open the live demo<Icon name="arrowRight" className="h-4 w-4 transition-transform group-hover:translate-x-1" /></Link>
          <p className="text-[13px] text-slate-500">Sample data only. People in the demo are shown by role, never by name.</p>
        </div>
      </Section>
      <ClosingCta title="Prefer a guided walkthrough?" text="We'll show you Release Steward with your own scenarios in 30 minutes." source="demo-page-cta" />
    </>
  );
}
