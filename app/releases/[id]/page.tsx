import { notFound } from "next/navigation";
import { ReleaseDetailView } from "@/components/views/ReleaseDetailView";
import { getRelease, releases } from "@/lib/data";

export function generateStaticParams() {
  return releases.map((r) => ({ id: r.id }));
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const r = getRelease((await params).id);
  return { title: r ? `${r.name} ${r.version} · ReleaseIQ` : "Release · ReleaseIQ" };
}

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const release = getRelease((await params).id);
  if (!release) notFound();
  return <ReleaseDetailView release={release} />;
}
