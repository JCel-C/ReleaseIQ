"use client";

import { useEffect, useState } from "react";
import { Icon } from "@/components/ui/Icon";
import { cn } from "@/lib/format";

const START = [
  "Release v2.4.0 scored 38/100 (medium)",
  "Security approved release v2.4.0",
  "CAB approved release v2.4.0",
  "Release v2.4.0 deployed to production",
];

async function sha256(text: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function chain(events: string[]): Promise<string[]> {
  const out: string[] = [];
  let prev = "0".repeat(64);
  for (const e of events) {
    prev = await sha256(`${prev}|${e}`);
    out.push(prev);
  }
  return out;
}

/** A real SHA-256 hash chain: edit any event and every fingerprint after it stops matching. */
export function HashChainDemo() {
  const [events, setEvents] = useState(START);
  const [sealed, setSealed] = useState<string[]>([]);
  const [now, setNow] = useState<string[]>([]);
  useEffect(() => {
    chain(START).then((h) => {
      setSealed(h);
      setNow(h);
    });
  }, []);
  useEffect(() => {
    chain(events).then(setNow);
  }, [events]);
  const firstBad = now.findIndex((h, i) => sealed[i] && h !== sealed[i]);
  const tampered = firstBad >= 0;
  return (
    <div>
      <ol className="grid gap-2">
        {events.map((e, i) => {
          const bad = tampered && i >= firstBad;
          return (
            <li key={i} className={cn("grid items-center gap-2 rounded-xl p-3 ring-1 transition-colors duration-300 sm:grid-cols-[28px_1fr_200px]", bad ? "bg-red-50 ring-red-200" : "bg-white ring-slate-200")}>
              <span className={cn("hidden h-7 w-7 items-center justify-center rounded-full text-[12px] font-semibold sm:flex", bad ? "bg-red-100 text-red-700" : "bg-iq-50 text-iq-700")}>{i + 1}</span>
              <input value={e} onChange={(ev) => setEvents((xs) => xs.map((x, j) => (j === i ? ev.target.value : x)))} aria-label={`Event ${i + 1}`} className="min-w-0 rounded-md border border-transparent bg-transparent px-2 py-1 text-[13.5px] text-slate-900 outline-none transition-colors hover:border-slate-200 focus:border-azure-400 focus:bg-white" />
              <code className={cn("truncate rounded-md px-2 py-1 font-mono text-[11.5px]", bad ? "bg-red-100 text-red-700" : "bg-slate-100 text-slate-600")} title={now[i]}>{now[i] ? `${now[i].slice(0, 20)}…` : "…"}</code>
            </li>
          );
        })}
      </ol>
      <div aria-live="polite" className={cn("mt-3 flex flex-wrap items-center gap-3 rounded-xl px-4 py-3 text-[13.5px] transition-colors", tampered ? "bg-red-600 text-white" : "bg-iq-50 text-iq-800")}>
        <Icon name={tampered ? "alert" : "checkCircle"} className="h-5 w-5" />
        <span className="flex-1">{tampered ? `Chain broken from event ${firstBad + 1}: the fingerprints no longer match what was recorded.` : "Chain verifies: every fingerprint matches. Try editing an event."}</span>
        {tampered && <button type="button" onClick={() => setEvents(START)} className="rounded-md bg-white/15 px-3 py-1 text-[12.5px] font-medium ring-1 ring-white/30 hover:bg-white/25">Undo changes</button>}
      </div>
    </div>
  );
}
