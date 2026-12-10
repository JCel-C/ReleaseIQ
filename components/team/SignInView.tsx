"use client";

import Link from "next/link";
import { useState } from "react";
import { Icon } from "../ui/Icon";

const MicrosoftMark = ({ className = "h-4 w-4" }: { className?: string }) => (
  <svg viewBox="0 0 21 21" className={className} aria-hidden>
    <rect x="1" y="1" width="9" height="9" fill="#f25022" />
    <rect x="11" y="1" width="9" height="9" fill="#7fba00" />
    <rect x="1" y="11" width="9" height="9" fill="#00a4ef" />
    <rect x="11" y="11" width="9" height="9" fill="#ffb900" />
  </svg>
);

/**
 * The login screen. Team members log in with their Microsoft work account, developers and owners
 * with GitHub; either way the login finishes with multi-factor authentication.
 */
export function SignInView({ email: initial, error, notice }: { email: string; error: string | null; notice: string | null }) {
  const [email, setEmail] = useState(initial);
  return (
    <div className="flex min-h-[calc(100vh-8rem)] items-start justify-center px-4 py-10 sm:items-center">
      <div className="w-full max-w-[420px]">
        <div className="rounded-xl bg-white p-6 shadow-sm ring-1 ring-slate-200 sm:p-8">
          <div className="flex items-center gap-2 text-azure-700"><Icon name="shield" className="h-5 w-5" /><span className="text-[12px] font-semibold uppercase tracking-wider">Secure login</span></div>
          <h1 className="mt-2 text-[22px] font-semibold tracking-tight text-slate-900">Log in to Release Steward</h1>
          <p className="mt-1 text-[13px] text-slate-600">Use the account your organisation added you with.</p>
          {notice && <p role="status" className="mt-4 rounded-md bg-amber-50 px-3 py-2.5 text-[13px] text-amber-900 ring-1 ring-inset ring-amber-200">{notice}</p>}
          {error && (
            <p role="alert" className="mt-4 flex items-start gap-2 rounded-md bg-red-50 px-3 py-2.5 text-[13px] text-red-700 ring-1 ring-inset ring-red-200">
              <Icon name="alert" className="mt-0.5 h-4 w-4 shrink-0" />
              {error}
            </p>
          )}
          <form action="/api/auth/microsoft/start" method="get" className="mt-5 space-y-3">
            <label className="block">
              <span className="text-[12.5px] font-medium text-slate-700">Work email</span>
              <input name="email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@company.com" autoComplete="username" autoFocus className="mt-1 h-11 w-full rounded-md border border-slate-300 px-3 text-[14px] outline-none focus:border-azure-500 focus:ring-2 focus:ring-azure-100" />
            </label>
            <button type="submit" className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-md bg-azure-600 px-4 text-[14px] font-medium text-white hover:bg-azure-700">
              <MicrosoftMark /> Continue with Microsoft
            </button>
          </form>
          <div className="my-5 flex items-center gap-3 text-[11.5px] uppercase tracking-wider text-slate-400"><span className="h-px flex-1 bg-slate-200" />or<span className="h-px flex-1 bg-slate-200" /></div>
          <a href="/api/auth/github/login" className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-md bg-slate-900 px-4 text-[14px] font-medium text-white hover:bg-slate-800">
            <Icon name="git" className="h-4 w-4" /> Continue with GitHub
          </a>
          <p className="mt-2 text-center text-[12px] text-slate-500">GitHub asks which account to use. Pick &ldquo;Use a different account&rdquo; to switch.</p>
          <p className="mt-5 flex items-start gap-2 rounded-md bg-slate-50 px-3 py-2.5 text-[12px] leading-relaxed text-slate-600 ring-1 ring-inset ring-slate-200">
            <Icon name="check" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
            Every login is confirmed with multi-factor authentication: your Microsoft MFA, or a code from your authenticator app.
          </p>
        </div>
        <p className="mt-4 text-center text-[13px] text-slate-600">New to Release Steward? <Link href="/signup" className="font-medium text-azure-700 hover:underline">Start a free trial</Link></p>
      </div>
    </div>
  );
}
