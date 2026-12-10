import { Highlight } from "@/components/landing/Highlight";
import { ClosingCta, FeatureGrid, OverviewHero, Section } from "@/components/landing/Overview";
import { IntegrationsGrid } from "@/components/landing/widgets/IntegrationsGrid";

export const metadata = { title: "Integrations · Release Steward" };
export const dynamic = "force-dynamic";

/** Public overview of what Release Steward connects to. */
export default function Page() {
  return (
    <>
      <OverviewHero
        crumb={{ label: "Resources", href: "/resources/integrations" }}
        eyebrow="Integrations"
        icon="git"
        title="Works with the tools your teams already use"
        intro="Release Steward reads from source control, work tracking, CI/CD (including test results) and your identity provider. Nobody changes how they work: Release Steward brings it together for every release."
        source="integrations"
        secondary={{ href: "#all", label: "See every integration" }}
        aside={<Highlight title="Read-only by design" icon="shield" points={["Release Steward reads your tools; it doesn't change your code, tickets or pipelines. The one exception is optional: approving or rejecting a GitHub deployment that waits for it", "Tokens are encrypted and never shown again after you save them", "A failing connector never stops scoring: it's retried after the next sync"]} />}
      />
      <Section id="all" eyebrow="Integrations" title="Everything Release Steward connects to" intro="Pick a kind, then open one to see what it reads and how to connect it.">
        <IntegrationsGrid />
      </Section>
      <Section eyebrow="Security" title="How connections are kept safe">
        <FeatureGrid features={[
          { icon: "shield", title: "Encrypted secrets", text: "Tokens and keys are encrypted at rest and never returned by the app or written to the audit log." },
          { icon: "users", title: "Per organisation", text: "Each organisation's connections and data are kept separate from every other organisation's." },
          { icon: "refresh", title: "Bounded and resilient", text: "Calls are limited and time-boxed. If a tool is down, scoring carries on and the connector retries later." },
        ]} />
      </Section>
      <ClosingCta source="integrations-cta" />
    </>
  );
}
