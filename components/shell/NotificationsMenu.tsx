"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/format";
import type { Notification, NotificationFeed, Tone } from "@/lib/notifications";
import { ago } from "../live/parts";
import { useLive } from "../live/LiveProvider";
import { GOVERNANCE_CHANGED } from "../governance/actions";
import { Icon } from "../ui/Icon";

const TONE: Record<Tone, string> = {
  danger: "bg-red-50 text-red-600 ring-red-200",
  warning: "bg-amber-50 text-amber-600 ring-amber-200",
  info: "bg-azure-50 text-azure-600 ring-azure-200",
  success: "bg-emerald-50 text-emerald-600 ring-emerald-200",
};
const DEMO_READ_KEY = "releaseiq.demo-notifications-read";

/** Top-bar bell: what needs the user's attention, plus recent activity, with unread tracking. */
export function NotificationsMenu() {
  const { session, events } = useLive();
  const [open, setOpen] = useState(false);
  const [feed, setFeed] = useState<NotificationFeed | null>(null);
  const [failed, setFailed] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const tick = events[0]?.id ?? 0;

  const load = useCallback(() => {
    fetch("/api/notifications", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
      .then((f: NotificationFeed) => {
        setFailed(false);
        if (f.mode === "demo" && demoRead()) f = { ...f, unread: 0, attention: f.attention.map((n) => ({ ...n, unread: false })), activity: f.activity.map((n) => ({ ...n, unread: false })) };
        setFeed(f);
      })
      .catch(() => setFailed(true));
  }, []);

  // Load once the session is known, again on every live event, and when the menu opens
  useEffect(() => {
    if (session !== undefined) load();
  }, [session, tick, load]);
  useEffect(() => {
    if (open) load();
  }, [open, load]);
  useEffect(() => {
    window.addEventListener(GOVERNANCE_CHANGED, load);
    return () => window.removeEventListener(GOVERNANCE_CHANGED, load);
  }, [load]);
  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, []);

  const markRead = async () => {
    if (!feed) return;
    const clear = (n: Notification) => ({ ...n, unread: false });
    setFeed({ ...feed, unread: 0, attention: feed.attention.map(clear), activity: feed.activity.map(clear) });
    if (feed.mode === "demo") {
      try {
        localStorage.setItem(DEMO_READ_KEY, "1");
      } catch {
        /* storage unavailable: read state lasts until reload */
      }
      return;
    }
    await fetch("/api/notifications", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ read: "all" }) }).catch(() => {});
  };

  const unread = feed?.unread ?? 0;
  const label = unread ? `Notifications, ${unread} unread` : "Notifications";

  return (
    <div ref={ref} className="relative">
      <button onClick={() => setOpen((v) => !v)} aria-label={label} aria-expanded={open} aria-haspopup="dialog" className={cn("relative flex h-9 w-9 items-center justify-center rounded-full text-slate-500 transition-colors hover:bg-slate-100 hover:text-navy-900", open && "bg-azure-50 text-azure-700")}>
        <Icon name="bell" />
        {unread > 0 && <span className="absolute right-0.5 top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-gradient-to-r from-iq-500 to-azure-600 px-1 text-[9.5px] font-semibold tabular-nums text-white ring-2 ring-white">{unread > 9 ? "9+" : unread}</span>}
      </button>

      {open && (
        <div role="dialog" aria-label="Notifications" className="riq-menu fixed inset-x-2 top-16 z-50 flex max-h-[calc(100vh-5rem)] flex-col overflow-hidden rounded-2xl bg-white text-slate-900 shadow-[0_24px_48px_-20px_rgba(11,31,58,0.35)] ring-1 ring-slate-200 sm:absolute sm:inset-x-auto sm:right-0 sm:top-11 sm:w-[400px]">
          <div className="flex items-center gap-2 border-b border-slate-100 px-4 py-3">
            <div className="flex-1">
              <div className="text-[13.5px] font-semibold">Notifications</div>
              {feed?.mode === "demo" && <div className="text-[11px] text-slate-500">Demo data (Contoso Bank)</div>}
            </div>
            {unread > 0 && (
              <button onClick={markRead} className="text-[12px] font-medium text-azure-700 hover:underline">
                Mark all as read
              </button>
            )}
          </div>

          <div className="flex-1 overflow-y-auto">
            {!feed && !failed && <div className="px-4 py-8 text-center text-[12.5px] text-slate-400">Loading…</div>}
            {failed && !feed && (
              <div className="px-4 py-8 text-center text-[12.5px] text-slate-500">
                Couldn&apos;t load notifications. <button onClick={load} className="font-medium text-azure-700 underline">Try again</button>
              </div>
            )}
            {feed && (
              <>
                <Section title="Needs your attention" items={feed.attention} empty="Nothing is waiting on anyone. All open changes are compliant." onPick={() => setOpen(false)} />
                <Section title="Recent activity" items={feed.activity} empty="No activity in the last 14 days." onPick={() => setOpen(false)} />
              </>
            )}
          </div>

          <div className="flex items-center justify-between border-t border-slate-100 px-4 py-2.5 text-[12px]">
            {session?.user ? <span className="text-slate-400">Updates live as GitHub changes</span> : <Link href="/connect" onClick={() => setOpen(false)} className="font-medium text-azure-700 hover:underline">Sign in for your own notifications</Link>}
            <Link href="/audit" onClick={() => setOpen(false)} className="font-medium text-azure-700 hover:underline">
              Full audit log
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}

function Section({ title, items, empty, onPick }: { title: string; items: Notification[]; empty: string; onPick: () => void }) {
  return (
    <section>
      <h3 className="sticky top-0 z-10 bg-slate-50/95 px-4 py-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-slate-500 backdrop-blur">
        {title}
        {items.length > 0 && <span className="ml-1.5 font-normal text-slate-400">{items.length}</span>}
      </h3>
      {items.length === 0 ? (
        <p className="px-4 py-3 text-[12.5px] text-slate-400">{empty}</p>
      ) : (
        <ul className="divide-y divide-slate-100">
          {items.map((n) => (
            <li key={n.id}>
              <Row n={n} onPick={onPick} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Row({ n, onPick }: { n: Notification; onPick: () => void }) {
  const body = (
    <div className={cn("flex gap-3 px-4 py-2.5", n.href && "hover:bg-slate-50", n.unread && "bg-azure-50/40")}>
      <span className={cn("mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md ring-1 ring-inset", TONE[n.tone])}>
        <Icon name={n.icon} className="h-3.5 w-3.5" />
      </span>
      <div className="min-w-0 flex-1">
        <div className={cn("text-[12.5px] leading-snug", n.unread ? "font-semibold text-slate-900" : "font-medium text-slate-700")}>{n.title}</div>
        {n.detail && <div className="mt-0.5 line-clamp-2 text-[11.5px] leading-snug text-slate-500">{n.detail}</div>}
        <div className="mt-1 text-[10.5px] text-slate-400">{ago(n.at)}</div>
      </div>
      {n.unread && <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-azure-600" aria-label="Unread" />}
    </div>
  );
  return n.href ? (
    <Link href={n.href} onClick={onPick} className="block">
      {body}
    </Link>
  ) : (
    body
  );
}

function demoRead(): boolean {
  try {
    return localStorage.getItem(DEMO_READ_KEY) === "1";
  } catch {
    return false;
  }
}
