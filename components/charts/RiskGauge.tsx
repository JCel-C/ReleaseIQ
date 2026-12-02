import { riskTone } from "@/lib/format";
import type { RiskLevel } from "@/lib/types";

/** Semicircular 0–100 risk gauge with band ticks. */
export function RiskGauge({ score, level, size = 180, projected }: { score: number; level: RiskLevel; size?: number; projected?: number }) {
  const r = 70;
  const c = Math.PI * r;
  const color = riskTone[level].hex;
  const arc = "M 20 90 A 70 70 0 0 1 160 90";
  const angle = (v: number) => Math.PI * (1 - v / 100);
  const pt = (v: number, rr: number) => [90 + rr * Math.cos(angle(v)), 90 - rr * Math.sin(angle(v))];
  return (
    <svg viewBox="0 0 180 104" style={{ width: size }} aria-label={`Risk score ${score} of 100`}>
      <path d={arc} fill="none" stroke="#eef2f6" strokeWidth="14" strokeLinecap="round" />
      {projected !== undefined && projected < score && (
        <path d={arc} fill="none" stroke={color} strokeOpacity="0.22" strokeWidth="14" strokeLinecap="round" strokeDasharray={`${(score / 100) * c} ${c}`} />
      )}
      <path d={arc} fill="none" stroke={color} strokeWidth="14" strokeLinecap="round" strokeDasharray={`${((projected ?? score) / 100) * c} ${c}`} className="riq-sweep" style={{ ["--riq-len" as string]: `${((projected ?? score) / 100) * c}` }} />
      {[30, 55, 75].map((t) => {
        const [x1, y1] = pt(t, 58);
        const [x2, y2] = pt(t, 64);
        return <line key={t} x1={x1} y1={y1} x2={x2} y2={y2} stroke="#cbd5e1" strokeWidth="1.5" />;
      })}
      <text x="90" y="78" textAnchor="middle" className="fill-slate-900 text-[30px] font-semibold tabular-nums">{projected ?? score}</text>
      <text x="90" y="96" textAnchor="middle" className="fill-slate-400 text-[10px]">{projected !== undefined ? `projected · was ${score}` : "of 100"}</text>
    </svg>
  );
}
