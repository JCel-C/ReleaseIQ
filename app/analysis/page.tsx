import { AnalysisView } from "@/components/views/AnalysisView";

export const metadata = { title: "AI Analysis · ReleaseIQ" };

export default async function Page({ searchParams }: { searchParams: Promise<{ id?: string }> }) {
  const { id } = await searchParams;
  return <AnalysisView key={id} initialId={id} />;
}
