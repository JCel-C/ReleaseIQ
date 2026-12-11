"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Logo } from "@/components/shell/Logo";
import { Icon, type IconName } from "@/components/ui/Icon";
import { cn } from "@/lib/format";
import { RequestDemoButton } from "./RequestDemo";

type Item = { href: string; icon: IconName; title: string; text: string };
const MENUS: { id: string; label: string; items: Item[]; footer?: string }[] = [
  {
    id: "platform",
    label: "Platform",
    items: [
      { href: "/product/governance", icon: "shield", title: "Governance", text: "Policies, approvals and stage gates" },
      { href: "/product/risk", icon: "chart", title: "Risk", text: "A 0–100 score with a reason for every point" },
      { href: "/product/compliance", icon: "layers", title: "Compliance", text: "Your delivery methodology, checked on every change" },
      { href: "/product/audit", icon: "file", title: "Audit", text: "Tamper-evident log and evidence packs" },
    ],
  },
  {
    id: "solutions",
    label: "Solutions",
    items: [
      { href: "/solutions/cio", icon: "users", title: "For CIOs", text: "Visibility and control across every team" },
      { href: "/solutions/cto", icon: "rocket", title: "For CTOs", text: "Delivery speed without the surprises" },
      { href: "/solutions/ciso", icon: "shield", title: "For CISOs", text: "Security and compliance before production" },
      { href: "/solutions/cro", icon: "target", title: "For CROs", text: "Operational risk and assurance, with evidence" },
    ],
    footer: "Built for regulated teams: banking, FinTech and insurance.",
  },
  {
    id: "resources",
    label: "Resources",
    items: [
      { href: "/resources/demo", icon: "sparkles", title: "Live demo", text: "Explore Release Steward with sample data, no sign-up" },
      { href: "/resources/user-guide", icon: "file", title: "User guide", text: "Step by step, from first login to approvals and billing" },
      { href: "/pricing", icon: "calendar", title: "Plans", text: "Free 14-day trial, then a plan that fits" },
      { href: "/resources/integrations", icon: "git", title: "Integrations", text: "GitHub, Jira, Azure DevOps, AWS and Entra" },
    ],
  },
];

/** Public top bar: product menus, log in, and Request a demo. Turns solid once you scroll. */
export function SiteHeader({ signedIn }: { signedIn: boolean }) {
  const [open, setOpen] = useState<string | null>(null);
  const [mobile, setMobile] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pathname = usePathname();
  const navRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  useEffect(() => {
    setOpen(null);
    setMobile(false);
  }, [pathname]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && (setOpen(null), setMobile(false));
    const onDown = (e: MouseEvent) => navRef.current && !navRef.current.contains(e.target as Node) && setOpen(null);
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onDown);
    };
  }, []);

  const enter = (id: string) => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    setOpen(id);
  };
  const leave = () => {
    closeTimer.current = setTimeout(() => setOpen(null), 160);
  };

  return (
    <header className={cn("sticky top-0 z-40 print:hidden transition-[background-color,box-shadow,backdrop-filter] duration-300", scrolled || mobile ? "bg-white/85 shadow-[0_1px_0_rgba(15,23,42,0.06),0_8px_24px_-16px_rgba(15,23,42,0.25)] backdrop-blur-md" : "bg-transparent")}>
      <div className="mx-auto flex h-16 max-w-[1240px] items-center gap-3 px-4 sm:px-6">
        <Link href="/" className="group flex items-center gap-2.5" aria-label="Release Steward home">
          <Logo className="h-8 w-8 transition-transform duration-300 group-hover:-rotate-6 group-hover:scale-110" />
          <span className="text-[17px] font-bold tracking-tight text-navy-900 sm:text-[19px]">Release<span className="text-azure-700">Steward</span></span>
        </Link>
        <span aria-hidden className="mx-3 hidden h-6 w-px bg-slate-200 lg:block" />
        <nav ref={navRef} aria-label="Main" className="hidden items-center gap-1 lg:flex">
          {MENUS.map((m) => {
            const here = m.items.some((it) => pathname === it.href);
            return (
            <div key={m.id} className="relative" onMouseEnter={() => enter(m.id)} onMouseLeave={leave}>
              <button
                type="button"
                aria-expanded={open === m.id}
                aria-controls={`menu-${m.id}`}
                onClick={() => setOpen(open === m.id ? null : m.id)}
                className={cn("relative flex items-center gap-1 rounded-md px-3 py-2 text-[14.5px] font-medium transition-colors", open === m.id ? "bg-azure-50 text-azure-800" : here ? "text-azure-800" : "text-slate-700 hover:text-navy-900")}
              >
                {m.label}
                <Icon name="chevronDown" className={cn("h-4 w-4 transition-transform duration-200", open === m.id && "rotate-180")} />
                {here && <span aria-hidden className="absolute inset-x-3 -bottom-0.5 h-0.5 rounded-full bg-azure-600" />}
              </button>
              {open === m.id && (
                <div id={`menu-${m.id}`} className="riq-menu absolute left-0 top-full w-[420px] pt-2">
                  <div className="rounded-xl bg-white p-2 shadow-[0_24px_48px_-20px_rgba(11,31,58,0.35)] ring-1 ring-slate-200">
                    <ul className="grid gap-0.5">
                      {m.items.map((it) => (
                        <li key={it.href}>
                          <Link href={it.href} onClick={() => setOpen(null)} aria-current={pathname === it.href ? "page" : undefined} className="group flex items-start gap-3 rounded-lg px-3 py-2.5 transition-colors hover:bg-azure-50 focus-visible:bg-azure-50 focus-visible:outline-none">
                            <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-azure-50 text-azure-700 transition-all duration-300 group-hover:scale-110 group-hover:bg-azure-600 group-hover:text-white"><Icon name={it.icon} className="h-4 w-4" /></span>
                            <span className="min-w-0">
                              <span className="flex items-center gap-1 text-[14px] font-semibold text-slate-900">{it.title}<Icon name="arrowRight" className="h-3.5 w-3.5 -translate-x-1 text-azure-600 opacity-0 transition-all group-hover:translate-x-0 group-hover:opacity-100" /></span>
                              <span className="block text-[12.5px] text-slate-500">{it.text}</span>
                            </span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                    {m.footer && <p className="mt-1 border-t border-slate-100 px-3 pb-1 pt-2 text-[12px] text-slate-500">{m.footer}</p>}
                  </div>
                </div>
              )}
            </div>
            );
          })}
        </nav>
        <div className="ml-auto flex items-center gap-2">
          {signedIn ? (
            <Link href="/dashboard" className="hidden rounded-md px-3 py-2 text-[14px] font-medium text-slate-700 transition-colors hover:bg-slate-100 hover:text-navy-900 sm:inline-flex">Open dashboard</Link>
          ) : (
            <Link href="/signin" className="hidden rounded-md px-3 py-2 text-[14px] font-medium text-slate-700 transition-colors hover:bg-slate-100 hover:text-navy-900 sm:inline-flex">Log in</Link>
          )}
          <span className="hidden min-[420px]:block"><RequestDemoButton source="header" size="sm" className="whitespace-nowrap" /></span>
          <button type="button" onClick={() => setMobile((v) => !v)} aria-expanded={mobile} aria-label="Menu" className="flex h-10 w-10 items-center justify-center rounded-md text-slate-700 hover:bg-slate-100 lg:hidden">
            <Icon name={mobile ? "x" : "menu"} />
          </button>
        </div>
      </div>
      {mobile && (
        <div className="riq-menu max-h-[calc(100vh-4rem)] overflow-y-auto border-t border-slate-200 bg-white px-4 pb-5 lg:hidden">
          {MENUS.map((m) => (
            <div key={m.id} className="pt-4">
              <p className="px-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">{m.label}</p>
              <ul className="mt-1">
                {m.items.map((it) => (
                  <li key={it.href}>
                    <Link href={it.href} onClick={() => setMobile(false)} className="flex items-center gap-3 rounded-md px-2 py-2 text-[14px] text-slate-800 hover:bg-azure-50">
                      <Icon name={it.icon} className="h-4 w-4 text-azure-700" />
                      {it.title}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
          <div className="mt-4 border-t border-slate-100 pt-4">
            <Link href={signedIn ? "/dashboard" : "/signin"} className="flex h-10 items-center justify-center rounded-md text-[14px] font-medium text-slate-800 ring-1 ring-slate-300">{signedIn ? "Open dashboard" : "Log in"}</Link>
          </div>
        </div>
      )}
    </header>
  );
}
