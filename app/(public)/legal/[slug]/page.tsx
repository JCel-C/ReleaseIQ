import { notFound } from "next/navigation";
import { legalDocument, subProcessors } from "@/components/legal/content";
import { LegalDoc } from "@/components/legal/LegalDoc";
import { legalConfig } from "@/lib/legal";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const doc = legalDocument(legalConfig(), (await params).slug);
  return { title: doc ? `${doc.title} · Release Steward` : "Release Steward", description: doc?.summary };
}

/** /legal/terms, /legal/privacy, /legal/dpa, /legal/subprocessors, /legal/security */
export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const cfg = legalConfig();
  const doc = legalDocument(cfg, (await params).slug);
  if (!doc) notFound();
  return <LegalDoc doc={doc} subProcessors={doc.slug === "subprocessors" ? subProcessors(cfg) : undefined} />;
}
