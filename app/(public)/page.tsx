import Link from "next/link";
import { Icon, type IconName } from "@/components/ui/Icon";
import { PLANS } from "@/lib/org";
import { currentUser } from "@/lib/server/session";

export const metadata = { title: "ReleaseIQ · Know the risk before you release" };
export const dynamic = "force-dynamic";

const FEATURES: { icon: IconName; title: string; text: string }[] = [
  { icon: "target", title: "A risk score for every change", text: "Every pull request and release is scored 0 to 100, with a plain-English reason for every point." },
  { icon: "shield", title: "Policies and approvals", text: "Your release policies are checked automatically, and the right people approve: Security, DBA, CAB and more." },
  { icon: "history", title: "Audit-ready evidence", text: "A tamper-evident audit log and CAB packet, executive brief and evidence pack for every release." },
  { icon: "layers", title: "Fits how you work", text: "GitHub, Jira, Azure DevOps, AWS and Azure pipelines, Microsoft Entra sign-in, and your delivery methodology." },
];

/** The home page: what ReleaseIQ is, plans, and the way in (sign up, sign in, demo, or your dashboard). */
export default async function Welcome() {
  const signedIn = Boolean(await currentUser().catch(() => null));
  return (
    <>
      <section className="bg-navy-900 pb-16 pt-10 text-white">
        <div className="mx-auto max-w-[1100px] px-4 sm:px-6">
          <p className="text-[12px] font-semibold uppercase tracking-wider text-iq-300">Release governance for regulated teams</p>
          <h1 className="mt-3 max-w-3xl text-[34px] font-semibold leading-tight tracking-tight sm:text-[44px]">Know the risk before you release.</h1>
          <p className="mt-4 max-w-2xl text-[16px] leading-relaxed text-white/75">ReleaseIQ scores every pull request and release, checks it against your policies, collects the approvals it needs and keeps the evidence your auditors ask for. Built for banks, FinTech and insurers.</p>
          <div className="mt-7 flex flex-wrap gap-3">
            {signedIn ? (
              <Link href="/dashboard" className="inline-flex h-11 items-center rounded-md bg-iq-500 px-5 text-[15px] font-semibold text-navy-900 hover:bg-iq-400">Continue to your dashboard</Link>
            ) : (
              <>
                <Link href="/signin" className="inline-flex h-11 items-center gap-2 rounded-md bg-iq-500 px-5 text-[15px] font-semibold text-navy-900 hover:bg-iq-400"><Icon name="shield" className="h-4 w-4" />Please log in</Link>
                <Link href="/signup" className="inline-flex h-11 items-center rounded-md px-5 text-[15px] font-medium text-white ring-1 ring-inset ring-white/25 hover:bg-white/10">Start your free trial</Link>
              </>
            )}
            <Link href="/demo" className="inline-flex h-11 items-center gap-2 rounded-md px-5 text-[15px] font-medium text-white ring-1 ring-inset ring-white/25 hover:bg-white/10"><Icon name="sparkles" className="h-4 w-4" />Try the demo</Link>
          </div>
          <p className="mt-3 text-[12.5px] text-white/50">{signedIn ? "You're logged in on this browser." : "Returning? Log in with Microsoft or GitHub and confirm with multi-factor authentication."} New organisations get 14 days free, no card needed.</p>
        </div>
      </section>

      <section className="mx-auto grid max-w-[1100px] gap-4 px-4 py-12 sm:grid-cols-2 sm:px-6 lg:grid-cols-4">
        {FEATURES.map((f) => (
          <div key={f.title} className="rounded-lg bg-white p-5 ring-1 ring-slate-200">
            <span className="flex h-9 w-9 items-center justify-center rounded-md bg-azure-50 text-azure-700"><Icon name={f.icon} /></span>
            <h2 className="mt-3 text-[15px] font-semibold text-slate-900">{f.title}</h2>
            <p className="mt-1 text-[13px] leading-relaxed text-slate-600">{f.text}</p>
          </div>
        ))}
      </section>

      <section id="plans" className="mx-auto max-w-[1100px] px-4 pb-14 sm:px-6">
        <h2 className="text-[22px] font-semibold tracking-tight text-slate-900">Plans</h2>
        <p className="mt-1 text-[13.5px] text-slate-600">Start with a free trial. When you&apos;re ready, choose a plan and we&apos;ll set it up for you.</p>
        <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {PLANS.map((p) => (
            <div key={p.id} className="flex flex-col rounded-lg bg-white p-5 ring-1 ring-slate-200">
              <h3 className="text-[16px] font-semibold text-slate-900">{p.name}</h3>
              <p className="mt-1 flex-1 text-[13px] leading-relaxed text-slate-600">{p.summary}</p>
              <ul className="mt-3 space-y-1 text-[12.5px] text-slate-700">
                <li>{p.repositories === null ? "Unlimited" : p.repositories} repositories</li>
                <li>{p.members === null ? "Unlimited" : p.members} people</li>
              </ul>
              <Link href="/signup" className="mt-4 inline-flex h-9 items-center justify-center rounded-md bg-slate-900 px-3 text-[13px] font-medium text-white hover:bg-slate-800">{p.id === "trial" ? "Start free trial" : "Start with a trial"}</Link>
            </div>
          ))}
        </div>
      </section>
    </>
  );
}
