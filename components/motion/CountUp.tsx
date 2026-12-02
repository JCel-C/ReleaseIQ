"use client";

import { useEffect, useState } from "react";

/**
 * Counts a figure up from zero when it first appears: "42", "12.5%", "R 1.2M", "3 of 7". The
 * first number in the text is animated; everything around it stays as it is. Text without a
 * number (e.g. "—") is shown as is.
 */
export function CountUp({ value, duration = 900 }: { value: string | number; duration?: number }) {
  const text = String(value);
  const m = text.match(/^(\D*?)(\d[\d,]*(?:\.\d+)?)([\s\S]*)$/);
  const target = m ? Number(m[2].replace(/,/g, "")) : NaN;
  const decimals = m && m[2].includes(".") ? m[2].split(".")[1].length : 0;
  const [shown, setShown] = useState(text);
  useEffect(() => {
    if (!m || !Number.isFinite(target) || target === 0) {
      setShown(text);
      return;
    }
    if (typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      setShown(text);
      return;
    }
    let raf = 0;
    const start = performance.now();
    const fmt = (n: number) => {
      const s = n.toFixed(decimals);
      return m[2].includes(",") ? Number(s).toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals }) : s;
    };
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - p, 3);
      setShown(`${m[1]}${fmt(target * eased)}${m[3]}`);
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);
  return <span className="tabular-nums">{shown}</span>;
}
