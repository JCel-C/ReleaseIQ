import Link from "next/link";
import type { ReactNode } from "react";
import { Icon, type IconName } from "../ui/Icon";

/**
 * Page title area, in the style of the public site: breadcrumb, a gradient icon tile, a bold
 * navy title, and actions on the right. It sits on the app backdrop rather than a white strip.
 */
export function PageHeader({ crumbs, title, subtitle, icon, actions, meta }: { crumbs: { label: string; href?: string }[]; title: ReactNode; subtitle?: ReactNode; icon?: IconName; actions?: ReactNode; meta?: ReactNode }) {
  return (
    <div className="relative">
      <div className="riq-stagger mx-auto max-w-[1440px] px-6 pt-5">
        <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-1 text-[12.5px] text-slate-500">
          {crumbs.map((c, i) => (
            <span key={c.label} className="flex items-center gap-1">
              {i > 0 && <Icon name="chevronRight" className="h-3 w-3 text-slate-300" />}
              {c.href ? <Link href={c.href} className="font-medium text-azure-700 transition-colors hover:text-azure-900">{c.label}</Link> : <span>{c.label}</span>}
            </span>
          ))}
        </nav>
        <div className="flex flex-wrap items-end justify-between gap-4 pb-5 pt-3">
          <div className="flex min-w-0 items-start gap-3.5">
            {icon && (
              <span className="group mt-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-azure-500 to-[#0a4fb0] text-white shadow-[0_10px_22px_-10px_rgba(0,90,200,0.75)] ring-1 ring-inset ring-white/20">
                <Icon name={icon} className="h-5 w-5 transition-transform duration-300 group-hover:scale-110" />
              </span>
            )}
            <div className="min-w-0">
              <h1 className="text-[26px] font-extrabold leading-tight tracking-[-0.02em] text-navy-900 sm:text-[28px]">{title}</h1>
              {subtitle && <p className="mt-1 text-[13.5px] text-slate-600">{subtitle}</p>}
              {meta && <div className="mt-2">{meta}</div>}
            </div>
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </div>
      </div>
    </div>
  );
}

/** A row of quick actions under the page title, as a frosted pill bar. */
export function CommandBar({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto max-w-[1440px] px-6">
      <div className="flex items-center gap-0.5 overflow-x-auto rounded-xl bg-white/70 px-1.5 py-1 shadow-[0_8px_24px_-20px_rgba(11,31,58,0.4)] ring-1 ring-slate-200/80 backdrop-blur">{children}</div>
    </div>
  );
}

export function Command({ icon, children, onClick }: { icon: IconName; children: ReactNode; onClick?: () => void }) {
  return (
    <button onClick={onClick} className="group inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium text-slate-700 transition-colors hover:bg-azure-50 hover:text-azure-800">
      <Icon name={icon} className="h-4 w-4 text-azure-600 transition-transform duration-200 group-hover:scale-110" />
      {children}
    </button>
  );
}
