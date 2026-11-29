import type { ReactNode } from "react";
import { LiveProvider } from "../live/LiveProvider";
import { Sidebar } from "./Sidebar";
import { TopBar } from "./TopBar";

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <LiveProvider>
      <div className="min-h-screen">
        <TopBar />
        <div className="flex">
          <Sidebar />
          <main className="min-w-0 flex-1">{children}</main>
        </div>
      </div>
    </LiveProvider>
  );
}
