import Link from "next/link";
import { redirect } from "next/navigation";
import { Icon } from "@/components/ui/Icon";
import { currentUser } from "@/lib/server/session";
import { TRIAL_DAYS } from "@/lib/org";

export const metadata = { title: "Start your free trial · Release Steward" };
export const dynamic = "force-dynamic";

export default async function SignUp() {
  if (await currentUser().catch(() => null)) redirect("/onboarding");
  return (
    <div className="mx-auto max-w-[560px] px-4 py-12">
      <h1 className="text-[24px] font-semibold tracking-tight text-slate-900">Start your free trial</h1>
      <p className="mt-1.5 text-[14px] text-slate-600">{TRIAL_DAYS} days with everything included. You&apos;ll be the owner of your organisation and can invite your team afterwards.</p>
      <ol className="mt-6 space-y-3 text-[13.5px] text-slate-700">
        {["Sign in with GitHub, where your code lives, so Release Steward can read your repositories (read-only).", "Name your organisation.", "Connect your repositories and add your team. Approvers can sign in with their Microsoft work account."].map((t, i) => (
          <li key={t} className="flex gap-3"><span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-azure-600 text-[12px] font-semibold text-white">{i + 1}</span>{t}</li>
        ))}
      </ol>
      <a href="/api/auth/github/login" className="mt-7 inline-flex h-11 w-full items-center justify-center gap-2 rounded-md bg-slate-900 px-4 text-[15px] font-medium text-white hover:bg-slate-800">
        <Icon name="git" className="h-4 w-4" /> Continue with GitHub
      </a>
      <p className="mt-3 text-center text-[12px] text-slate-500">You&apos;ll accept the <Link href="/legal/terms" className="underline hover:text-azure-700">Terms</Link> and <Link href="/legal/dpa" className="underline hover:text-azure-700">Data Processing Agreement</Link> when you create your organisation. <Link href="/legal/privacy" className="underline hover:text-azure-700">Privacy</Link></p>
      <p className="mt-4 text-center text-[13px] text-slate-500">Were you invited by your organisation? <Link href="/signin" className="font-medium text-azure-700 hover:underline">Sign in instead</Link></p>
    </div>
  );
}
