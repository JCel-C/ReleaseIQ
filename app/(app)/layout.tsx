import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { LegalBanner } from "@/components/legal/LegalBanner";
import { OrgBanner } from "@/components/org/OrgBanner";
import { SyncBanner } from "@/components/live/SyncBanner";
import { AppShell } from "@/components/shell/AppShell";
import { loginState } from "@/lib/server/session";

/**
 * The app: top bar, sidebar, live updates, and the organisation's plan banner. A login that still
 * needs its MFA step goes there; an ended session goes to the login screen. Visitors without a
 * session browse the demo.
 */
export default async function AppLayout({ children }: { children: ReactNode }) {
  const s = await loginState({ touch: true });
  if (s.status === "pending") redirect("/signin/mfa");
  if (s.status === "expired") redirect(`/api/auth/expired?reason=${s.reason}`);
  return (
    <AppShell>
      <OrgBanner />
      <SyncBanner />
      <LegalBanner />
      {children}
    </AppShell>
  );
}
