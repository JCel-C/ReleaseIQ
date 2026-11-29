"use client";

import { useState } from "react";

export interface Series {
  name: string;
  color: string;
  data: number[];
}

const W = 460;
const PAD = { l: 36, r: 10, t: 10, b: 22 };

function niceMax(v: number) {
  const pow = Math.pow(10, Math.floor(Math.log10(v || 1)));
  const n = v / pow;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * pow;
}

/** Multi-series line/area chart with hover crosshair. No dependencies. */
export function LineChart({ labels, series, height = 220, area = true, suffix = "" }: { labels: string[]; series: Series[]; height?: number; area?: boolean; suffix?: string }) {
  const format = (n: number) => `${n}${suffix}`;
  const [hover, setHover] = useState<number | null>(null);
  const H = height;
  const max = niceMax(Math.max(...series.flatMap((s) => s.data)) * 1.1);
  const iw = W - PAD.l - PAD.r;
  const ih = H - PAD.t - PAD.b;
  const x = (i: number) => PAD.l + (i / (labels.length - 1)) * iw;
  const y = (v: number) => PAD.t + ih - (v / max) * ih;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => t * max);

  return (
    <div className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" onMouseLeave={() => setHover(null)}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.l} x2={W - PAD.r} y1={y(t)} y2={y(t)} stroke="#eef2f6" />
            <text x={PAD.l - 8} y={y(t) + 3} textAnchor="end" className="fill-slate-400 text-[10px]">{format(Math.round(t * 10) / 10)}</text>
          </g>
        ))}
        {labels.map((l, i) => (i % 2 === 0 || labels.length < 8 ? <text key={l} x={x(i)} y={H - 6} textAnchor="middle" className="fill-slate-400 text-[10px]">{l}</text> : null))}
        {series.map((s) => {
          const d = s.data.map((v, i) => `${i ? "L" : "M"}${x(i)},${y(v)}`).join(" ");
          return (
            <g key={s.name}>
              {area && (
                <>
                  <defs>
                    <linearGradient id={`lg-${s.name.replace(/\W/g, "")}`} x1="0" x2="0" y1="0" y2="1">
                      <stop offset="0%" stopColor={s.color} stopOpacity="0.16" />
                      <stop offset="100%" stopColor={s.color} stopOpacity="0" />
                    </linearGradient>
                  </defs>
                  <path d={`${d} L${x(s.data.length - 1)},${y(0)} L${x(0)},${y(0)} Z`} fill={`url(#lg-${s.name.replace(/\W/g, "")})`} />
                </>
              )}
              <path d={d} fill="none" stroke={s.color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
            </g>
          );
        })}
        {hover !== null && (
          <g>
            <line x1={x(hover)} x2={x(hover)} y1={PAD.t} y2={PAD.t + ih} stroke="#cbd5e1" strokeDasharray="3 3" />
            {series.map((s) => (
              <circle key={s.name} cx={x(hover)} cy={y(s.data[hover])} r="3.5" fill="#fff" stroke={s.color} strokeWidth="2" />
            ))}
          </g>
        )}
        {labels.map((l, i) => (
          <rect key={l} x={x(i) - iw / labels.length / 2} y={PAD.t} width={iw / labels.length} height={ih} fill="transparent" onMouseEnter={() => setHover(i)} />
        ))}
      </svg>
      {hover !== null && (
        <div className="pointer-events-none absolute top-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] shadow-lg" style={{ left: `calc(${(x(hover) / W) * 100}% + ${hover > labels.length / 2 ? "-150px" : "10px"})` }}>
          <div className="mb-1 font-medium text-slate-900">{labels[hover]}</div>
          {series.map((s) => (
            <div key={s.name} className="flex items-center gap-2 text-slate-600">
              <span className="h-2 w-2 rounded-full" style={{ background: s.color }} />
              <span className="flex-1">{s.name}</span>
              <span className="font-medium tabular-nums text-slate-900">{format(s.data[hover])}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function Legend({ series }: { series: { name: string; color: string }[] }) {
  return (
    <div className="flex flex-wrap items-center gap-4 text-xs text-slate-500">
      {series.map((s) => (
        <span key={s.name} className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-sm" style={{ background: s.color }} />
          {s.name}
        </span>
      ))}
    </div>
  );
}
