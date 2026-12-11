import { contactConfig } from "@/lib/contact";
import { HelpView } from "@/components/help/HelpView";
import { ClosingCta, OverviewHero } from "@/components/landing/Overview";

export const metadata = { title: "Help and FAQ · Release Steward" };
export const dynamic = "force-dynamic";

/** The public Help and FAQ: the same answers as in the app, without links into it. */
export default function Page() {
  return (
    <>
      <OverviewHero crumb={{ label: "Resources", href: "/resources/faq" }} eyebrow="Help and FAQ" icon="help" title="Answers to common questions" intro="How risk scores, policies, approvals, methodologies and evidence work, how people log in, and how plans work. Search, or browse by topic." source="faq" />
      <div className="pb-6"><HelpView publicSite supportEmail={contactConfig().support} /></div>
      <ClosingCta title="Didn't find your answer?" text="Ask us in a 30-minute walkthrough. We'll show you exactly how Release Steward would work for your teams." source="faq-cta" />
    </>
  );
}
