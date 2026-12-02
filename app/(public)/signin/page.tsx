import { SignInView } from "@/components/team/SignInView";

export const metadata = { title: "Sign in · ReleaseIQ" };
export const dynamic = "force-dynamic";

export default async function Page({ searchParams }: { searchParams: Promise<{ email?: string; error?: string }> }) {
  const p = await searchParams;
  return <SignInView email={p.email ?? ""} error={p.error ?? null} />;
}
