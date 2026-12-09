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
      { href: "/readiness", label: "Release readiness", icon: "calendar" },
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
    <aside className="sticky top-14 hidden h-[calc(100vh-3.5rem)] w-64 shrink-0 flex-col border-r border-slate-200/70 bg-white/60 backdrop-blur-md lg:flex">
      <nav className="flex-1 overflow-y-auto px-3 py-5">
        {groups.map((group) => (
          <div key={group.section} className="mb-5">
            <div className="mb-1.5 px-3 text-[10.5px] font-semibold uppercase tracking-[0.16em] text-slate-400">{group.section}</div>
            <ul className="space-y-0.5">
              {group.items.map((item) => {
                const active = isActive(item.href);
                const count = badges && item.label in badges ? badges[item.label] : item.badge;
                return (
                  <li key={item.label}>
                    <Link
                      href={item.href}
                      aria-disabled={item.soon}
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "group relative flex h-9 items-center gap-2.5 overflow-hidden rounded-xl px-3 text-[13.5px] transition-all duration-200",
                        active ? "bg-gradient-to-r from-azure-600 to-[#0a4fb0] font-semibold text-white shadow-[0_8px_18px_-10px_rgba(0,90,200,0.8)]" : "text-slate-600 hover:bg-white hover:text-navy-900 hover:shadow-sm hover:ring-1 hover:ring-slate-200",
                        item.soon && "pointer-events-none opacity-60",
                      )}
                    >
                      {active && <span aria-hidden className="pointer-events-none absolute -right-6 -top-6 h-14 w-14 rounded-full bg-white/15 blur-md" />}
                      <Icon name={item.icon} className={cn("h-4 w-4 transition-transform duration-200 group-hover:scale-110", active ? "text-white" : "text-slate-400 group-hover:text-azure-600", item.icon === "sparkles" && !active && "text-iq-600")} />
                      <span className="flex-1">{item.label}</span>
                      {count && <span className={cn("rounded-full px-1.5 text-[10.5px] font-semibold tabular-nums", active ? "bg-white/20 text-white" : "bg-azure-50 text-azure-700 ring-1 ring-inset ring-azure-100")}>{count}</span>}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>
      <div className="riq-spot relative m-3 overflow-hidden rounded-2xl bg-gradient-to-br from-[#0c3a8a] via-[#0b2f6e] to-navy-900 p-4 text-white shadow-[0_18px_36px_-20px_rgba(10,60,160,0.7)]">
        <span aria-hidden className="riq-float pointer-events-none absolute -right-10 -top-10 h-28 w-28 rounded-full bg-azure-400/35 blur-2xl" />
        <div className="relative flex items-center gap-1.5 text-[12.5px] font-semibold">
          <Icon name="sparkles" className="h-3.5 w-3.5 text-iq-300" />
          ReleaseIQ AI
        </div>
        <p className="relative mt-1 text-[11.5px] leading-relaxed text-white/70">Every pull request and release scored, checked against your policies and approved by the right people.</p>
        <div className="relative mt-2.5 flex items-center gap-1.5 text-[10.5px] text-white/60">
          <span className="relative flex h-1.5 w-1.5"><span className="riq-ping absolute inset-0 rounded-full bg-emerald-400" /><span className="relative h-1.5 w-1.5 rounded-full bg-emerald-400" /></span>
          GitHub connected via OAuth
        </div>
      </div>
    </aside>
  );
}
