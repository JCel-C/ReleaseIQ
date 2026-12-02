"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { useLive } from "../live/LiveProvider";
import { cn } from "@/lib/format";
import { Icon, type IconName } from "../ui/Icon";
import { GOVERNANCE_CHANGED } from "../governance/actions";

const nav: { section: string; items: { href: string; label: string; icon: IconName; badge?: string; soon?: boolean }[] }[] = [
  {
    section: "Overview",
    items: [
      { href: "/dashboard", label: "Dashboard", icon: "home" },
      { href: "/releases", label: "Releases", icon: "rocket", badge: "9" },
      { href: "/analysis", label: "AI Analysis", icon: "sparkles" },
      { href: "/analytics", label: "Analytics", icon: "chart" },
    ],
  },
  {
    section: "Governance",
    items: [
      { href: "/policies", label: "Policies", icon: "shield" },
      { href: "/approvals", label: "Approvals", icon: "users", badge: "4" },
      { href: "/audit", label: "Audit log", icon: "history" },
      { href: "/methodologies", label: "Methodologies", icon: "layers" },
      { href: "/team", label: "Team", icon: "users" },
    ],
  },
  {
    section: "Inventory",
    items: [
      { href: "/connect", label: "Connect repository", icon: "git" },
      { href: "/services", label: "Services", icon: "server" },
      { href: "/connectors", label: "Connectors", icon: "database" },
    ],
  },
  {
    section: "Settings",
    items: [
      { href: "/organisation", label: "Organisation", icon: "settings" },
      { href: "/platform", label: "Platform console", icon: "server" },
    ],
  },
];

/**
 * Real counts for signed-in users (demo numbers otherwise). Approvals counts the requests
 * waiting for *your* roles. Refreshed on every live event, right after you approve or change a
 * policy, when you navigate, and when the tab regains focus, so it never depends on the live
 * stream alone (tunnels can delay it).
 */
function useBadges(): Record<string, string | undefined> | null {
  const { session, events } = useLive();
  const pathname = usePathname();
  const [b, setB] = useState<Record<string, string | undefined> | null>(null);
  const [nudge, setNudge] = useState(0);
  const tick = events[0]?.id ?? 0;
  useEffect(() => {
    const bump = () => setNudge((n) => n + 1);
    const onVisible = () => {
      if (document.visibilityState === "visible") bump();
    };
    window.addEventListener(GOVERNANCE_CHANGED, bump);
    window.addEventListener("focus", bump);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener(GOVERNANCE_CHANGED, bump);
      window.removeEventListener("focus", bump);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);
  useEffect(() => {
    if (!session?.user) return;
    let stale = false;
    fetch("/api/governance/summary", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { pendingApprovals: number; pendingForMe?: number; openChanges: number } | null) => {
        if (stale || !d) return;
        const mine = d.pendingForMe ?? d.pendingApprovals;
        setB({ Releases: d.openChanges ? String(d.openChanges) : undefined, Approvals: mine ? String(mine) : undefined });
      })
      .catch(() => {});
    return () => {
      stale = true;
    };
  }, [session?.user, tick, nudge, pathname]);
  return session?.user ? b : null;
}

export function Sidebar() {
  const pathname = usePathname();
  const badges = useBadges();
  const { session } = useLive();
  // Visitors browse the demo (the dashboard lives at /demo); only platform admins see the console.
  const groups = nav.map((g) => ({
    ...g,
    items: g.items
      .filter((i) => i.href !== "/platform" || session?.platformAdmin)
      .filter((i) => i.href !== "/organisation" || session?.user)
      .map((i) => (i.href === "/dashboard" && session && !session.user ? { ...i, href: "/demo" } : i)),
  })).filter((g) => g.items.length);
  const isActive = (href: string) => (href === "/dashboard" || href === "/demo" ? pathname === href : href !== "#" && pathname.startsWith(href.split("/").slice(0, 2).join("/")));

  return (
    <aside className="sticky top-12 hidden h-[calc(100vh-3rem)] w-60 shrink-0 flex-col border-r border-slate-200 bg-white lg:flex">
      <nav className="flex-1 overflow-y-auto px-3 py-4">
        {groups.map((group) => (
          <div key={group.section} className="mb-5">
            <div className="mb-1.5 px-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">{group.section}</div>
            <ul className="space-y-0.5">
              {group.items.map((item) => {
                const active = isActive(item.href);
                return (
                  <li key={item.label}>
                    <Link
                      href={item.href}
                      aria-disabled={item.soon}
                      className={cn(
                        "group relative flex h-8 items-center gap-2.5 rounded-md px-2 text-[13px] transition-colors",
                        active ? "bg-azure-50 font-medium text-azure-800" : "text-slate-600 hover:bg-slate-100 hover:text-slate-900",
                        item.soon && "pointer-events-none opacity-60",
                      )}
                    >
                      {active && <span className="absolute -left-3 top-1.5 h-5 w-[3px] rounded-r bg-azure-600" />}
                      <Icon name={item.icon} className={cn("h-4 w-4 transition-transform duration-200 group-hover:translate-x-0.5 group-hover:scale-110", active ? "text-azure-600" : "text-slate-400 group-hover:text-slate-600", item.icon === "sparkles" && !active && "text-iq-600")} />
                      <span className="flex-1">{item.label}</span>
                      {(badges && item.label in badges ? badges[item.label] : item.badge) && <span className="rounded bg-slate-100 px-1.5 text-[10px] font-semibold tabular-nums text-slate-500">{badges && item.label in badges ? badges[item.label] : item.badge}</span>}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>
      <div className="m-3 rounded-lg ai-surface border border-iq-100 p-3">
        <div className="flex items-center gap-1.5 text-[12px] font-semibold text-slate-900">
          <Icon name="sparkles" className="h-3.5 w-3.5 text-iq-600" />
          ReleaseIQ AI
        </div>
        <p className="mt-1 text-[11px] leading-relaxed text-slate-500">Every pull request and release scored, checked against your policies and approved by the right people.</p>
        <div className="mt-2 flex items-center gap-1.5 text-[10px] text-slate-400">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
          GitHub connected via OAuth
        </div>
      </div>
    </aside>
  );
}
