"use client";

import { useState } from "react";
import type { Series } from "./LineChart";

const W = 640;
const PAD = { l: 32, r: 8, t: 10, b: 24 };

export function StackedBars({ labels, series, height = 220 }: { labels: string[]; series: Series[]; height?: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const H = height;
  const totals = labels.map((_, i) => series.reduce((s, x) => s + x.data[i], 0));
  const max = Math.ceil((Math.max(...totals) * 1.1) / 10) * 10;
  const iw = W - PAD.l - PAD.r;
  const ih = H - PAD.t - PAD.b;
  const bw = (iw / labels.length) * 0.56;
  const cx = (i: number) => PAD.l + (i + 0.5) * (iw / labels.length);
  const y = (v: number) => PAD.t + ih - (v / max) * ih;

  return (
    <div className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" onMouseLeave={() => setHover(null)}>
        {[0, 0.5, 1].map((t) => (
          <g key={t}>
            <line x1={PAD.l} x2={W - PAD.r} y1={y(t * max)} y2={y(t * max)} stroke="#eef2f6" />
            <text x={PAD.l - 6} y={y(t * max) + 3} textAnchor="end" className="fill-slate-400 text-[10px]">{Math.round(t * max)}</text>
          </g>
        ))}
        {labels.map((l, i) => {
          let acc = 0;
          return (
            <g key={l} onMouseEnter={() => setHover(i)} opacity={hover === null || hover === i ? 1 : 0.45}>
              <rect x={cx(i) - iw / labels.length / 2} y={PAD.t} width={iw / labels.length} height={ih} fill="transparent" />
              {series.map((s, si) => {
                const v = s.data[i];
                const yTop = y(acc + v);
                const h = y(acc) - yTop;
                acc += v;
                return <rect key={s.name} x={cx(i) - bw / 2} y={yTop} width={bw} height={Math.max(0, h - (si < series.length - 1 ? 0 : 0))} rx={si === series.length - 1 ? 2 : 0} fill={s.color} />;
              })}
              <text x={cx(i)} y={H - 6} textAnchor="middle" className="fill-slate-400 text-[10px]">{l}</text>
            </g>
          );
        })}
      </svg>
      {hover !== null && (
        <div className="pointer-events-none absolute top-0 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] shadow-lg" style={{ left: `calc(${(cx(hover) / W) * 100}% + ${hover > labels.length / 2 ? "-160px" : "14px"})` }}>
          <div className="mb-1 font-medium text-slate-900">{labels[hover]} · {totals[hover]} releases</div>
          {series.map((s) => (
            <div key={s.name} className="flex items-center gap-2 text-slate-600">
              <span className="h-2 w-2 rounded-sm" style={{ background: s.color }} />
              <span className="flex-1">{s.name}</span>
              <span className="font-medium tabular-nums text-slate-900">{s.data[hover]}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
