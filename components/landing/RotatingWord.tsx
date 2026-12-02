"use client";

import { useEffect, useState } from "react";

/**
 * Cycles through a few words (pauses on hover; one fixed word when motion is reduced). The class
 * goes on the animated word itself, so gradient text (background-clip) still paints.
 */
export function RotatingWord({ words, interval = 2600, className }: { words: string[]; interval?: number; className?: string }) {
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (paused || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const t = setInterval(() => setI((x) => (x + 1) % words.length), interval);
    return () => clearInterval(t);
  }, [paused, interval, words.length]);
  return (
    <span onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)}>
      <span className="sr-only">{words[0]}</span>
      <span key={i} aria-hidden className={`riq-word ${className ?? ""}`}>{words[i]}</span>
    </span>
  );
}
