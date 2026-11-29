export function Donut({ segments, size = 120, label, sublabel }: { segments: { label: string; value: number; color: string }[]; size?: number; label?: string; sublabel?: string }) {
  const total = segments.reduce((s, x) => s + x.value, 0) || 1;
  const r = 42;
  const c = 2 * Math.PI * r;
  let offset = 0;
  return (
    <svg viewBox="0 0 100 100" style={{ width: size, height: size }}>
      <circle cx="50" cy="50" r={r} fill="none" stroke="#eef2f6" strokeWidth="11" />
      {segments.map((s) => {
        const len = (s.value / total) * c;
        const el = <circle key={s.label} cx="50" cy="50" r={r} fill="none" stroke={s.color} strokeWidth="11" strokeDasharray={`${Math.max(0, len - 1.2)} ${c}`} strokeDashoffset={-offset} transform="rotate(-90 50 50)" />;
        offset += len;
        return el;
      })}
      {label && <text x="50" y="50" textAnchor="middle" className="fill-slate-900 text-[18px] font-semibold">{label}</text>}
      {sublabel && <text x="50" y="63" textAnchor="middle" className="fill-slate-400 text-[8px]">{sublabel}</text>}
    </svg>
  );
}
