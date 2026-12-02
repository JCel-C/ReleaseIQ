import { cn } from "@/lib/format";

/** Stripe-style horizontal bar list. */
export function BarList({ items, color = "bg-azure-500/15", accent, format = (n: number) => String(n), max, mono = false }: { items: { label: string; value: number }[]; color?: string; accent?: (v: number) => string; format?: (n: number) => string; max?: number; mono?: boolean }) {
  const m = max ?? Math.max(...items.map((i) => i.value));
  return (
    <ul className="space-y-1.5">
      {items.map((i) => (
        <li key={i.label} className="relative flex h-7 items-center justify-between rounded px-2 text-[13px]">
          <div className={cn("riq-grow absolute inset-y-0 left-0 rounded", accent ? accent(i.value) : color)} style={{ width: `${(i.value / m) * 100}%` }} />
          <span className={cn("relative truncate text-slate-700", mono ? "font-mono text-[12px]" : "text-[13px]")}>{i.label}</span>
          <span className="relative tabular-nums font-medium text-slate-900">{format(i.value)}</span>
        </li>
      ))}
    </ul>
  );
}
