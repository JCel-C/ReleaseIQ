import type { ReactNode } from "react";
import { OrgBanner } from "@/components/org/OrgBanner";
import { AppShell } from "@/components/shell/AppShell";

/** The app: top bar, sidebar, live updates, and the organisation's plan banner. */
export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <AppShell>
      <OrgBanner />
      {children}
    </AppShell>
  );
}
