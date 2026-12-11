import { contactConfig } from "@/lib/contact";
import { GuideView } from "@/components/guide/GuideView";
import { ClosingCta, OverviewHero } from "@/components/landing/Overview";

export const metadata = { title: "User guide · Release Steward", description: "How to use Release Steward, step by step: getting started, reviewing and approving changes, policies, connectors, your team and billing." };
export const dynamic = "force-dynamic";

/** The user guide: public, so people can read it before and after signing up, and print it. */
export default function Page() {
  return (
    <>
      <OverviewHero crumb={{ label: "Resources", href: "/resources/user-guide" }} eyebrow="User guide" icon="file" title="Using Release Steward, step by step" intro="Everything from your first login to approving changes, tuning policies, connecting your tools and managing your plan. Pick your role for a suggested reading order, or read it straight through." source="guide" />
      <div className="pt-2"><GuideView supportEmail={contactConfig().support} /></div>
      <div className="print:hidden"><ClosingCta title="Prefer a walkthrough?" text="We'll show you how Release Steward would work for your teams in 30 minutes." source="guide-cta" /></div>
    </>
  );
}
