import Link from "next/link";
import type { ReactNode } from "react";
import { Icon, type IconName } from "../ui/Icon";

export function PageHeader({ crumbs, title, subtitle, icon, actions, meta }: { crumbs: { label: string; href?: string }[]; title: ReactNode; subtitle?: ReactNode; icon?: IconName; actions?: ReactNode; meta?: ReactNode }) {
  return (
    <div className="border-b border-slate-200 bg-white">
      <div className="mx-auto max-w-[1440px] px-6 pt-3">
        <nav className="flex items-center gap-1 text-[12px] text-slate-500">
          {crumbs.map((c, i) => (
            <span key={c.label} className="flex items-center gap-1">
              {i > 0 && <Icon name="chevronRight" className="h-3 w-3 text-slate-300" />}
              {c.href ? <Link href={c.href} className="text-azure-700 hover:underline">{c.label}</Link> : <span>{c.label}</span>}
            </span>
          ))}
        </nav>
        <div className="flex flex-wrap items-end justify-between gap-4 pb-4 pt-2">
          <div className="flex items-start gap-3">
            {icon && (
              <span className="mt-0.5 flex h-10 w-10 items-center justify-center rounded-lg bg-azure-50 text-azure-600 ring-1 ring-inset ring-azure-100">
                <Icon name={icon} className="h-5 w-5" />
              </span>
            )}
            <div>
              <h1 className="text-[22px] font-semibold tracking-tight text-slate-900">{title}</h1>
              {subtitle && <p className="mt-0.5 text-[13px] text-slate-500">{subtitle}</p>}
              {meta && <div className="mt-2">{meta}</div>}
            </div>
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </div>
      </div>
    </div>
  );
}

/** Azure-style command bar: a row of flat icon + label actions under the page title. */
export function CommandBar({ children }: { children: ReactNode }) {
  return (
    <div className="border-b border-slate-200 bg-white">
      <div className="mx-auto flex max-w-[1440px] items-center gap-0.5 overflow-x-auto px-4 py-1">{children}</div>
    </div>
  );
}

export function Command({ icon, children, onClick }: { icon: IconName; children: ReactNode; onClick?: () => void }) {
  return (
    <button onClick={onClick} className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded px-2.5 text-[13px] text-slate-700 hover:bg-slate-100">
      <Icon name={icon} className="h-4 w-4 text-azure-600" />
      {children}
    </button>
  );
}
