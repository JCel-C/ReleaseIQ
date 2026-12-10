import { notFound } from "next/navigation";
import { Highlight } from "@/components/landing/Highlight";
import { ClosingCta, FaqBlock, FeatureGrid, OverviewHero, RelatedCards, Section, Steps, WidgetFrame } from "@/components/landing/Overview";
import { INTEGRATIONS, PILLARS, type PillarId } from "@/components/landing/content";
import { PILLAR_PAGES } from "@/components/landing/overviews";
import { GateSimulator } from "@/components/landing/widgets/GateSimulator";
import { HashChainDemo } from "@/components/landing/widgets/HashChainDemo";
import { MethodologyExplorer } from "@/components/landing/widgets/MethodologyExplorer";
import { RiskSimulator } from "@/components/landing/widgets/RiskSimulator";

export const dynamic = "force-dynamic";
type Props = { params: Promise<{ pillar: string }> };

const WIDGETS: Record<PillarId, () => React.ReactNode> = {
  governance: () => <GateSimulator />,
  risk: () => <RiskSimulator />,
  compliance: () => <MethodologyExplorer />,
  audit: () => <HashChainDemo />,
};

export async function generateMetadata({ params }: Props) {
  const p = PILLAR_PAGES[(await params).pillar as PillarId];
  return { title: p ? `${p.eyebrow} · Release Steward` : "Release Steward" };
}

/** Public overview of one part of the platform: /product/governance, /risk, /compliance, /audit. */
export default async function Page({ params }: Props) {
  const id = (await params).pillar as PillarId;
  const page = PILLAR_PAGES[id];
  const pillar = PILLARS.find((x) => x.id === id);
  if (!page || !pillar) notFound();
  const tools = INTEGRATIONS.filter((t) => page.integrations.includes(t.id));
  return (
    <>
      <OverviewHero
        crumb={{ label: "Platform", href: "/product/governance" }}
        eyebrow={page.eyebrow}
        icon={pillar.icon}
        title={page.title}
        intro={page.intro}
        source={`product-${id}`}
        secondary={{ href: "#try", label: "Try it here" }}
        aside={<Highlight title={pillar.headline} icon={pillar.icon} points={pillar.points} footer={{ label: "Works with", items: tools.map((t) => ({ icon: t.icon, name: t.name })) }} />}
      />
      <Section eyebrow="What you get" title={`${page.eyebrow}, without the paperwork`}>
        <FeatureGrid features={page.features} />
      </Section>
      <Section id="try" eyebrow="Try it" title={page.widgetTitle} intro={page.widgetIntro}>
        <WidgetFrame>{WIDGETS[id]()}</WidgetFrame>
      </Section>
      <Section eyebrow="How it works" title="From change to decision">
        <Steps steps={page.steps} />
      </Section>
      <Section eyebrow="Questions" title="Common questions">
        <FaqBlock faqs={page.faqs} />
      </Section>
      <Section eyebrow="Explore" title="The rest of the platform">
        <RelatedCards items={PILLARS.filter((x) => x.id !== id).map((x) => ({ href: `/product/${x.id}`, icon: x.icon, title: x.title, text: x.headline }))} />
      </Section>
      <ClosingCta source={`product-${id}-cta`} />
    </>
  );
}
