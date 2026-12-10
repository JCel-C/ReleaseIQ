import { redirect } from "next/navigation";
import { SignInView } from "@/components/team/SignInView";
import { loginState } from "@/lib/server/session";

export const metadata = { title: "Log in · Release Steward" };
export const dynamic = "force-dynamic";

const EXPIRED: Record<string, string> = {
  idle: "You were logged out after 30 minutes without activity. Please log in again.",
  max: "Your session reached its 12-hour limit. Please log in again.",
};

export default async function Page({ searchParams }: { searchParams: Promise<{ email?: string; error?: string; expired?: string }> }) {
  const s = await loginState();
  if (s.status === "active") redirect("/dashboard");
  if (s.status === "pending") redirect("/signin/mfa");
  const p = await searchParams;
  return <SignInView email={p.email ?? ""} error={p.error ?? null} notice={p.expired ? EXPIRED[p.expired] ?? null : null} />;
}
