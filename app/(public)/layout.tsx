import Link from "next/link";
import type { ReactNode } from "react";
import { Logo } from "@/components/shell/Logo";
import { currentUser } from "@/lib/server/session";

/** Public pages (landing, sign-in, sign-up): no app chrome. */
export default async function PublicLayout({ children }: { children: ReactNode }) {
  const signedIn = Boolean(await currentUser().catch(() => null));
  return (
    <div className="min-h-screen bg-slate-50">
      <header className="bg-navy-900 text-white">
        <div className="mx-auto flex h-14 max-w-[1100px] items-center gap-3 px-4 sm:px-6">
          <Link href="/" className="flex items-center gap-2.5">
            <Logo />
            <span className="text-[16px] font-semibold tracking-tight">ReleaseIQ</span>
          </Link>
          <nav className="ml-auto flex items-center gap-1 text-[13px]">
            <Link href="/demo" className="hidden rounded-md px-3 py-1.5 text-white/80 hover:bg-white/10 hover:text-white sm:inline">Try the demo</Link>
            {signedIn ? (
              <Link href="/dashboard" className="rounded-md bg-iq-500 px-3 py-1.5 font-medium text-navy-900 hover:bg-iq-400">Open dashboard</Link>
            ) : (
              <>
                <Link href="/signin" className="rounded-md px-3 py-1.5 text-white/80 hover:bg-white/10 hover:text-white">Sign in</Link>
                <Link href="/signup" className="rounded-md bg-iq-500 px-3 py-1.5 font-medium text-navy-900 hover:bg-iq-400">Start free trial</Link>
              </>
            )}
          </nav>
        </div>
      </header>
      <main>{children}</main>
      <footer className="border-t border-slate-200 py-6 text-center text-[12px] text-slate-500">ReleaseIQ · Know the risk before you release</footer>
    </div>
  );
}
