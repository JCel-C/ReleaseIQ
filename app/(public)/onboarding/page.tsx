import { redirect } from "next/navigation";
import { OnboardingForm } from "@/components/org/OnboardingForm";
import { getDb } from "@/lib/db";
import { orgOf, TRIAL_DAYS } from "@/lib/org";
import { currentViewer } from "@/lib/server/session";

export const metadata = { title: "Name your organisation · Release Steward" };
export const dynamic = "force-dynamic";

export default async function Onboarding() {
  const user = await currentViewer().catch(() => null);
  if (!user) redirect("/signup");
  if (!user.isOwner || orgOf(getDb(), user.id)) redirect("/dashboard"); // a member of another organisation, or already set up
  return (
    <div className="mx-auto max-w-[520px] px-4 py-12">
      <h1 className="text-[24px] font-semibold tracking-tight text-slate-900">Name your organisation</h1>
      <p className="mt-1.5 text-[14px] text-slate-600">Signed in as {user.name || user.login}. Your {TRIAL_DAYS}-day free trial starts now; everything your organisation adds is only visible to its members.</p>
      <OnboardingForm suggestion={user.name ? `${user.name.split(" ")[0]}'s organisation` : ""} />
    </div>
  );
}
