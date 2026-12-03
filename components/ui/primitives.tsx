import type { ReactNode } from "react";
import { cn } from "@/lib/format";
import { Icon, type IconName } from "./Icon";

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <section className={cn("rounded-2xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(16,24,40,0.04),0_14px_34px_-26px_rgba(11,31,58,0.35)] transition-[box-shadow,border-color] duration-300 hover:border-azure-200 hover:shadow-[0_1px_2px_rgba(16,24,40,0.04),0_22px_44px_-26px_rgba(11,31,58,0.45)]", className)}>{children}</section>;
}

export function CardHeader({ title, description, action, icon }: { title: ReactNode; description?: ReactNode; action?: ReactNode; icon?: IconName }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-slate-100 px-5 py-3.5">
      <div className="flex items-start gap-2.5">
        {icon && <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-azure-50 text-azure-700 ring-1 ring-inset ring-azure-100"><Icon name={icon} className="h-3.5 w-3.5" /></span>}
        <div>
          <h3 className="text-[14px] font-semibold tracking-tight text-navy-900">{title}</h3>
          {description && <p className="mt-0.5 text-xs text-slate-500">{description}</p>}
        </div>
      </div>
      {action}
    </div>
  );
}

export function Badge({ className, children }: { className?: string; children: ReactNode }) {
  return <span className={cn("inline-flex items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset", className)}>{children}</span>;
}

type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "ai";
const variants: Record<ButtonVariant, string> = {
  primary: "bg-gradient-to-b from-azure-600 to-[#0a4fb0] text-white shadow-[0_6px_14px_-8px_rgba(0,90,200,0.8)] ring-1 ring-inset ring-white/10 hover:-translate-y-px hover:shadow-[0_10px_20px_-10px_rgba(0,90,200,0.85)]",
  secondary: "bg-white text-slate-700 ring-1 ring-inset ring-slate-300 shadow-sm hover:-translate-y-px hover:text-navy-900 hover:ring-azure-300 hover:shadow-md",
  ghost: "text-slate-600 hover:bg-azure-50 hover:text-azure-800",
  danger: "bg-white text-red-700 ring-1 ring-inset ring-red-200 hover:-translate-y-px hover:bg-red-50 hover:shadow-md",
  ai: "bg-gradient-to-r from-iq-500 to-iq-700 text-white shadow-[0_6px_14px_-8px_rgba(0,150,140,0.8)] hover:-translate-y-px hover:shadow-[0_10px_20px_-10px_rgba(0,150,140,0.85)]",
};

export function Button({ variant = "secondary", icon, children, className, onClick, type = "button", disabled }: { variant?: ButtonVariant; icon?: IconName; children?: ReactNode; className?: string; onClick?: () => void; type?: "button" | "submit"; disabled?: boolean }) {
  return (
    <button type={type} onClick={onClick} disabled={disabled} className={cn("group/btn inline-flex h-9 items-center gap-1.5 rounded-lg px-3.5 text-[13px] font-semibold transition-all duration-200 active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-50 disabled:active:scale-100", variants[variant], className)}>
      {icon && <Icon name={icon} className="h-3.5 w-3.5 transition-transform duration-200 group-hover/btn:scale-110" />}
      {children}
    </button>
  );
}

export function Avatar({ initials, className }: { initials: string; className?: string }) {
  const hues = ["bg-sky-100 text-sky-700", "bg-violet-100 text-violet-700", "bg-emerald-100 text-emerald-700", "bg-amber-100 text-amber-800", "bg-rose-100 text-rose-700"];
  const tone = hues[(initials.charCodeAt(0) + (initials.charCodeAt(1) || 0)) % hues.length];
  return <span className={cn("inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold", tone, className)}>{initials}</span>;
}

export function Delta({ value, suffix = "%", goodWhen = "up" }: { value: number; suffix?: string; goodWhen?: "up" | "down" }) {
  const good = goodWhen === "up" ? value >= 0 : value <= 0;
  return (
    <span className={cn("inline-flex items-center gap-0.5 rounded px-1 py-0.5 text-[11px] font-medium", good ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700")}>
      <Icon name={value >= 0 ? "arrowUp" : "arrowDown"} className="h-3 w-3" strokeWidth={2.2} />
      {Math.abs(value)}
      {suffix}
    </span>
  );
}

export function Progress({ value, className, tone = "bg-azure-600" }: { value: number; className?: string; tone?: string }) {
  return (
    <div className={cn("h-1.5 w-full overflow-hidden rounded-full bg-slate-100", className)}>
      <div className={cn("riq-grow h-full rounded-full", tone === "bg-azure-600" ? "bg-gradient-to-r from-iq-500 to-azure-600" : tone)} style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
    </div>
  );
}
