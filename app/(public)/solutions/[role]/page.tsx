import { notFound } from "next/navigation";
import { Highlight } from "@/components/landing/Highlight";
import { ClosingCta, FaqBlock, OverviewHero, RelatedCards, Section } from "@/components/landing/Overview";
import { PILLARS, ROLES, type RoleId } from "@/components/landing/content";
import { ROLE_PAGES } from "@/components/landing/overviews";
import { BeforeAfter } from "@/components/landing/widgets/BeforeAfter";
import { Reveal } from "@/components/motion/Reveal";

export const dynamic = "force-dynamic";
type Props = { params: Promise<{ role: string }> };

export async function generateMetadata({ params }: Props) {
  const r = ROLE_PAGES[(await params).role as RoleId];
  return { title: r ? `${r.title} · Release Steward` : "Release Steward" };
}

/** Public overview for one leader: /solutions/cio, /cto, /ciso, /cro. */
export default async function Page({ params }: Props) {
  const id = (await params).role as RoleId;
  const page = ROLE_PAGES[id];
  const role = ROLES.find((x) => x.id === id);
  if (!page || !role) notFound();
  return (
    <>
      <OverviewHero
        crumb={{ label: "Solutions", href: "/solutions/cio" }}
        eyebrow={`${page.title} · ${role.focus}`}
        icon={role.icon}
        title={page.headline}
        intro={page.intro}
        source={`solutions-${id}`}
        secondary={{ href: "#questions", label: "Questions you can answer" }}
        aside={<Highlight title={`What the ${role.title} gets`} icon={role.icon} points={role.gets} />}
      />
      <Section eyebrow="The difference" title="From chasing status to knowing it" intro={`What changes for a ${page.name.toLowerCase()} when every release carries its own risk, sign-off and evidence.`}>
        <BeforeAfter before={page.challenges} after={role.gets} />
      </Section>
      <Section id="questions" eyebrow="Answers on demand" title="Questions you can answer in seconds">
        <FaqBlock faqs={page.questions} />
      </Section>
      <Section eyebrow="What you'll watch" title="The measures that matter to you">
        <div className="grid gap-4 sm:grid-cols-3">
          {page.metrics.map((m, i) => (
            <Reveal key={m.label} delay={i * 90}>
              <div className="riq-lift h-full rounded-2xl bg-gradient-to-br from-azure-50 to-white p-5 ring-1 ring-azure-100">
                <p className="text-[19px] font-bold text-azure-800">{m.label}</p>
                <p className="mt-1 text-[14px] text-slate-600">{m.text}</p>
              </div>
            </Reveal>
          ))}
        </div>
      </Section>
      <Section eyebrow="How Release Steward helps" title="The parts of the platform you'll use most">
        <RelatedCards items={PILLARS.filter((p) => role.pillars.includes(p.id)).concat(PILLARS.filter((p) => !role.pillars.includes(p.id))).slice(0, 3).map((p) => ({ href: `/product/${p.id}`, icon: p.icon, title: p.title, text: p.headline }))} />
      </Section>
      <Section eyebrow="Other leaders" title="Release Steward for the rest of your leadership team">
        <RelatedCards items={ROLES.filter((r) => r.id !== id).map((r) => ({ href: `/solutions/${r.id}`, icon: r.icon, title: ROLE_PAGES[r.id].title, text: ROLE_PAGES[r.id].headline }))} />
      </Section>
      <ClosingCta title={`Book a ${role.title} walkthrough`} source={`solutions-${id}-cta`} />
    </>
  );
}
