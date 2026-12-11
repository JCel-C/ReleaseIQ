import Link from "next/link";
import { legalConfig } from "@/lib/legal";
import { contactConfig } from "@/lib/contact";
import type { ReactNode } from "react";
import { RequestDemoDialog } from "@/components/landing/RequestDemo";
import { SiteHeader } from "@/components/landing/SiteHeader";
import { Logo } from "@/components/shell/Logo";
import { currentUser } from "@/lib/server/session";

/** Public pages (home, sign-in, sign-up): the site header and footer, no app chrome. */
export default async function PublicLayout({ children }: { children: ReactNode }) {
  const signedIn = Boolean(await currentUser().catch(() => null));
  const contact = contactConfig();
  return (
    <div className="min-h-screen bg-[#f7f9fc]">
      <SiteHeader signedIn={signedIn} />
      <main>{children}</main>
      <RequestDemoDialog />
      <footer className="border-t border-slate-200 bg-white print:hidden">
        <div className="mx-auto flex max-w-[1240px] flex-wrap items-center gap-x-6 gap-y-2 px-4 py-6 text-[13px] text-slate-500 sm:px-6">
          <span className="flex items-center gap-2 font-semibold text-navy-900"><Logo className="h-5 w-5" />Release Steward</span>
          <span>Know the risk before you release</span>
          <nav className="ml-auto flex flex-wrap gap-4">
            <Link href="/product/governance" className="hover:text-azure-700">Platform</Link>
            <Link href="/resources/integrations" className="hover:text-azure-700">Integrations</Link>
            <Link href="/resources/demo" className="hover:text-azure-700">Live demo</Link>
            <Link href="/resources/user-guide" className="hover:text-azure-700">User guide</Link>
            <Link href="/resources/faq" className="hover:text-azure-700">Help and FAQ</Link>
            <Link href="/pricing" className="hover:text-azure-700">Plans</Link>
            <Link href={signedIn ? "/dashboard" : "/signin"} className="hover:text-azure-700">{signedIn ? "Dashboard" : "Log in"}</Link>
          </nav>
        </div>
        <div className="border-t border-slate-100">
          <nav aria-label="Legal" className="mx-auto flex max-w-[1240px] flex-wrap gap-x-5 gap-y-1 px-4 py-3 text-[12.5px] text-slate-500 sm:px-6">
            <Link href="/legal/terms" className="hover:text-azure-700">Terms</Link>
            <Link href="/legal/privacy" className="hover:text-azure-700">Privacy</Link>
            <Link href="/legal/dpa" className="hover:text-azure-700">Data processing</Link>
            <Link href="/legal/subprocessors" className="hover:text-azure-700">Sub-processors</Link>
            <Link href="/legal/security" className="hover:text-azure-700">Security</Link>
            {contact.hello && <a href={`mailto:${contact.hello}`} className="hover:text-azure-700">Contact: {contact.hello}</a>}
            {contact.support && <a href={`mailto:${contact.support}`} className="hover:text-azure-700">Support: {contact.support}</a>}
            <span className="ml-auto">© {new Date().getFullYear()} {legalConfig().company}</span>
          </nav>
        </div>
      </footer>
    </div>
  );
}
