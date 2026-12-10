import { Logo } from "@/components/shell/Logo";
import { Icon, type IconName } from "@/components/ui/Icon";

/** The navy summary card beside an overview page's headline. */
export function Highlight({ title, icon, points, footer }: { title: string; icon: IconName; points: string[]; footer?: { label: string; items: { icon: IconName; name: string }[] } }) {
  return (
    <div className="riq-spot relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#0c3a8a] via-[#0b2f6e] to-navy-900 p-6 text-white shadow-[0_30px_60px_-28px_rgba(10,60,160,0.75)]">
      <span aria-hidden className="riq-float pointer-events-none absolute -right-16 -top-16 h-56 w-56 rounded-full bg-azure-400/30 blur-3xl" />
      <div className="relative flex items-center gap-2.5">
        <Logo className="h-7 w-7" />
        <span className="text-[13px] font-medium text-white/70">Release Steward</span>
        <span className="ml-auto flex h-10 w-10 items-center justify-center rounded-xl bg-white/15 ring-1 ring-white/25"><Icon name={icon} /></span>
      </div>
      <p className="relative mt-4 text-[20px] font-bold">{title}</p>
      <ul className="riq-stagger relative mt-3 space-y-2">
        {points.map((p) => (
          <li key={p} className="flex gap-2.5 rounded-xl bg-white/10 px-3 py-2.5 text-[14px] ring-1 ring-white/10 transition-colors hover:bg-white/15">
            <Icon name="check" className="mt-0.5 h-4 w-4 shrink-0 text-iq-300" />
            {p}
          </li>
        ))}
      </ul>
      {footer && (
        <div className="relative mt-4 border-t border-white/15 pt-3">
          <p className="text-[11.5px] font-semibold uppercase tracking-wider text-white/60">{footer.label}</p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {footer.items.map((t) => <span key={t.name} className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-1 text-[12.5px] ring-1 ring-white/15"><Icon name={t.icon} className="h-3.5 w-3.5 text-iq-300" />{t.name}</span>)}
          </div>
        </div>
      )}
    </div>
  );
}
