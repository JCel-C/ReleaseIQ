import type { ReactNode } from "react";
import { LiveProvider } from "../live/LiveProvider";
import { Sidebar } from "./Sidebar";
import { TopBar } from "./TopBar";

/**
 * The signed-in app: glass top bar, sidebar, and the same light backdrop as the public site
 * (soft azure sheen and a dot grid that fades out), fixed behind every screen.
 */
export function AppShell({ children }: { children: ReactNode }) {
  return (
    <LiveProvider>
      <div className="relative min-h-screen bg-[#f5f8fc]">
        <div aria-hidden className="pointer-events-none fixed inset-0 overflow-hidden">
          <div className="riq-sheen absolute -right-[15%] -top-[35%] h-[90%] w-[60%] bg-gradient-to-bl from-azure-200/45 via-azure-100/20 to-transparent blur-2xl" />
          <div className="absolute -left-40 top-[55%] h-96 w-96 rounded-full bg-iq-200/25 blur-3xl" />
          <div className="absolute inset-0 bg-[radial-gradient(rgba(0,90,200,0.06)_1px,transparent_1px)] [background-size:22px_22px] [mask-image:linear-gradient(to_bottom,black,transparent_60%)]" />
        </div>
        <TopBar />
        <div className="relative flex">
          <Sidebar />
          <main className="min-w-0 flex-1">{children}</main>
        </div>
      </div>
    </LiveProvider>
  );
}
