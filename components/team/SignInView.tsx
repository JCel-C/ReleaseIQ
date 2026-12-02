"use client";

import { useState } from "react";
import { Icon } from "../ui/Icon";
import { Card } from "../ui/primitives";

const MicrosoftMark = ({ className = "h-4 w-4" }: { className?: string }) => (
  <svg viewBox="0 0 21 21" className={className} aria-hidden>
    <rect x="1" y="1" width="9" height="9" fill="#f25022" />
    <rect x="11" y="1" width="9" height="9" fill="#7fba00" />
    <rect x="1" y="11" width="9" height="9" fill="#00a4ef" />
    <rect x="11" y="11" width="9" height="9" fill="#ffb900" />
  </svg>
);

/** Sign in: team members with their Microsoft work account, developers and the workspace owner with GitHub. */
export function SignInView({ email: initial, error }: { email: string; error: string | null }) {
  const [email, setEmail] = useState(initial);
  return (
    <div className="mx-auto max-w-[520px] px-4 py-10">
      <h1 className="text-[22px] font-semibold tracking-tight text-slate-900">Sign in to ReleaseIQ</h1>
      <p className="mt-1 text-[13.5px] text-slate-600">Use the account your ReleaseIQ admin added you with.</p>
      {error && (
        <p role="alert" className="mt-4 flex items-start gap-2 rounded-md bg-red-50 px-3 py-2.5 text-[13px] text-red-700 ring-1 ring-inset ring-red-200">
          <Icon name="alert" className="mt-0.5 h-4 w-4 shrink-0" />
          {error}
        </p>
      )}
      <Card className="mt-5 p-5">
        <div className="text-[14px] font-semibold text-slate-900">Team members</div>
        <p className="mt-0.5 text-[12.5px] text-slate-600">Sign in with your Microsoft work account. ReleaseIQ checks it against your organisation&apos;s Microsoft Entra directory.</p>
        <form action="/api/auth/microsoft/start" method="get" className="mt-3 space-y-2.5">
          <label className="block">
            <span className="text-[12px] font-medium text-slate-700">Work email</span>
            <input name="email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@company.com" autoComplete="email" className="mt-1 h-10 w-full rounded-md border border-slate-300 px-3 text-[14px] outline-none focus:border-azure-500 focus:ring-2 focus:ring-azure-100" />
          </label>
          <button type="submit" className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-md bg-white px-4 text-[14px] font-medium text-slate-800 ring-1 ring-inset ring-slate-300 hover:bg-slate-50">
            <MicrosoftMark /> Sign in with Microsoft
          </button>
        </form>
      </Card>
      <Card className="mt-3 p-5">
        <div className="text-[14px] font-semibold text-slate-900">Developers and workspace owners</div>
        <p className="mt-0.5 text-[12.5px] text-slate-600">Sign in with GitHub to connect repositories, or if you were added by GitHub username.</p>
        <a href="/api/auth/github/login" className="mt-3 inline-flex h-10 w-full items-center justify-center gap-2 rounded-md bg-slate-900 px-4 text-[14px] font-medium text-white hover:bg-slate-800">
          <Icon name="git" className="h-4 w-4" /> Continue with GitHub
        </a>
      </Card>
    </div>
  );
}
