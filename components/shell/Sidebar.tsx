"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/format";
import { Icon, type IconName } from "../ui/Icon";

const nav: { section: string; items: { href: string; label: string; icon: IconName; badge?: string; soon?: boolean }[] }[] = [
  {
    section: "Overview",
    items: [
      { href: "/", label: "Dashboard", icon: "home" },
      { href: "/releases", label: "Releases", icon: "rocket", badge: "9" },
      { href: "/analysis", label: "AI Analysis", icon: "sparkles" },
      { href: "/analytics", label: "Analytics", icon: "chart" },
    ],
  },
  {
    section: "Governance",
    items: [
      { href: "#", label: "Policies", icon: "shield", soon: true },
      { href: "#", label: "Approvals", icon: "users", badge: "4", soon: true },
      { href: "#", label: "Audit log", icon: "history", soon: true },
    ],
  },
  {
    section: "Inventory",
    items: [
      { href: "/connect", label: "Connect repository", icon: "git" },
      { href: "#", label: "Services", icon: "server", soon: true },
    ],
  },
];

export function Sidebar() {
  const pathname = usePathname();
  const isActive = (href: string) => (href === "/" ? pathname === "/" : href !== "#" && pathname.startsWith(href.split("/").slice(0, 2).join("/")));

  return (
    <aside className="sticky top-12 hidden h-[calc(100vh-3rem)] w-60 shrink-0 flex-col border-r border-slate-200 bg-white lg:flex">
      <nav className="flex-1 overflow-y-auto px-3 py-4">
        {nav.map((group) => (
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
                      <Icon name={item.icon} className={cn("h-4 w-4", active ? "text-azure-600" : "text-slate-400 group-hover:text-slate-600", item.icon === "sparkles" && !active && "text-iq-600")} />
                      <span className="flex-1">{item.label}</span>
                      {item.badge && <span className="rounded bg-slate-100 px-1.5 text-[10px] font-semibold tabular-nums text-slate-500">{item.badge}</span>}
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
        <p className="mt-1 text-[11px] leading-relaxed text-slate-500">690 releases analyzed in 12 weeks. 36 risky deploys stopped before production.</p>
        <div className="mt-2 flex items-center gap-1.5 text-[10px] text-slate-400">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
          GitHub connected via OAuth
        </div>
      </div>
    </aside>
  );
}
