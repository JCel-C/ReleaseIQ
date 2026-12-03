"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/format";
import { Icon } from "../ui/Icon";

/**
 * Real-time updates. Subscribes to /api/live (Server-Sent Events) when signed in, re-renders the
 * current page's server data on every event (router.refresh, debounced) and shows a toast.
 */

export interface LiveEventView {
  id: number;
  type: string;
  at: string;
  repository: string;
  title: string;
  detail?: string;
  href?: string;
  riskScore?: number;
  decision?: string;
}
type Status = "off" | "connecting" | "live" | "reconnecting";
export interface SessionUser {
  id: number;
  login: string;
  name: string | null;
  email: string | null;
  avatar_url: string | null;
}
/** undefined = still loading, null = signed out */
type Session = { user: SessionUser | null; configured: boolean; platformAdmin?: boolean } | undefined;
const Ctx = createContext<{ status: Status; events: LiveEventView[]; lastAt: string | null; session: Session }>({ status: "off", events: [], lastAt: null, session: undefined });
export const useLive = () => useContext(Ctx);

const REFRESHING = new Set(["release.assessed", "pr.assessed", "pr.closed", "sync.completed", "governance.changed"]);

export function LiveProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [status, setStatus] = useState<Status>("off");
  const [events, setEvents] = useState<LiveEventView[]>([]);
  const [toasts, setToasts] = useState<LiveEventView[]>([]);
  const [session, setSession] = useState<Session>(undefined);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let es: EventSource | null = null;
    let closed = false;
    let heartbeat: ReturnType<typeof setInterval> | null = null;
    fetch("/api/auth/me", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((me: { user?: SessionUser | null; configured?: boolean; platformAdmin?: boolean } | null) => {
        if (closed) return;
        setSession({ user: me?.user ?? null, configured: me?.configured ?? false, platformAdmin: me?.platformAdmin ?? false });
        if (!me?.user) return;
        // Ended sessions (30 minutes idle, 12 hours) go to the login screen without waiting for a click.
        heartbeat = setInterval(() => {
          fetch("/api/auth/session", { cache: "no-store" })
            .then((r) => (r.ok ? r.json() : null))
            .then((s: { status?: string; reason?: string | null } | null) => {
              if (s && s.status !== "active") window.location.href = s.status === "expired" ? `/api/auth/expired?reason=${s.reason ?? ""}` : "/signin";
            })
            .catch(() => {});
        }, 60_000);
        setStatus("connecting");
        es = new EventSource("/api/live");
        es.onopen = () => setStatus("live");
        es.onerror = () => setStatus("reconnecting");
        es.addEventListener("live", (msg) => {
          const e = JSON.parse((msg as MessageEvent).data) as LiveEventView;
          setStatus("live");
          setEvents((list) => [e, ...list].slice(0, 30));
          setToasts((t) => [e, ...t].slice(0, 3));
          setTimeout(() => setToasts((t) => t.filter((x) => x.id !== e.id)), 6000);
          if (REFRESHING.has(e.type)) {
            if (timer.current) clearTimeout(timer.current);
            timer.current = setTimeout(() => router.refresh(), 700);
          }
        });
      })
      .catch(() => setSession({ user: null, configured: false }));
    return () => {
      closed = true;
      es?.close();
      if (heartbeat) clearInterval(heartbeat);
    };
  }, [router]);

  return (
    <Ctx.Provider value={{ status, events, lastAt: events[0]?.at ?? null, session }}>
      {children}
      <div className="pointer-events-none fixed bottom-4 right-4 z-50 flex w-[360px] flex-col gap-2">
        {toasts.map((t) => (
          <div key={t.id} className="pointer-events-auto rounded-lg bg-white p-3 text-[13px] shadow-lg ring-1 ring-slate-200">
            <div className="flex items-start gap-2">
              <span className={cn("mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full", t.type === "sync.failed" ? "bg-red-50 text-red-600" : t.type === "webhook.received" ? "bg-azure-50 text-azure-600" : "bg-iq-50 text-iq-600")}>
                <Icon name={t.type === "sync.failed" ? "alert" : t.type === "webhook.received" ? "git" : "zap"} className="h-3 w-3" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="font-medium text-slate-900">{t.href ? <Link href={t.href} className="hover:underline">{t.title}</Link> : t.title}</div>
                <div className="truncate text-[12px] text-slate-500">{t.detail ?? t.repository}</div>
              </div>
            </div>
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}

const STATUS_STYLE: Record<Status, { label: string; dot: string; ring: string }> = {
  off: { label: "Demo", dot: "bg-slate-400", ring: "bg-slate-50 ring-slate-200 text-slate-500" },
  connecting: { label: "Connecting", dot: "bg-amber-500", ring: "bg-amber-50 ring-amber-200 text-amber-700" },
  live: { label: "Live", dot: "bg-emerald-500 animate-pulse", ring: "bg-emerald-50 ring-emerald-200 text-emerald-700" },
  reconnecting: { label: "Reconnecting", dot: "bg-amber-500", ring: "bg-amber-50 ring-amber-200 text-amber-700" },
};

/** Status pill for the top bar. */
export function LivePill() {
  const { status, lastAt } = useLive();
  const s = STATUS_STYLE[status];
  return (
    <span title={lastAt ? `Last update ${new Date(lastAt).toLocaleTimeString()}` : status === "off" ? "Showing demo data. Connect GitHub for live data." : "Waiting for events"} className={cn("hidden h-7 items-center gap-1.5 rounded-full px-2.5 text-[11.5px] font-semibold ring-1 ring-inset sm:flex", s.ring)}>
      <span className={cn("h-1.5 w-1.5 rounded-full", s.dot)} />
      {s.label}
    </span>
  );
}

/** "Updated 12s ago" that ticks, for page headers. */
export function UpdatedAgo({ at }: { at: string | null }) {
  const { lastAt } = useLive();
  const t = lastAt && (!at || lastAt > at) ? lastAt : at;
  const [, tick] = useState(0);
  useEffect(() => {
    const i = setInterval(() => tick((n) => n + 1), 5000);
    return () => clearInterval(i);
  }, []);
  if (!t) return <span>waiting for first sync</span>;
  const s = Math.max(0, Math.round((Date.now() - new Date(t).getTime()) / 1000));
  return <span>updated {s < 60 ? `${s}s` : s < 3600 ? `${Math.round(s / 60)} min` : `${Math.round(s / 3600)} h`} ago</span>;
}

/** Recent live events (Dashboard activity feed). */
export function LiveFeed() {
  const { events, status } = useLive();
  if (!events.length)
    return <p className="px-5 py-4 text-[13px] text-slate-500">{status === "live" ? "Connected. Push a commit, open a PR or publish a release and it will appear here within seconds." : "Connecting to the live stream…"}</p>;
  return (
    <ul className="divide-y divide-slate-100">
      {events.slice(0, 8).map((e) => (
        <li key={e.id} className="flex items-start gap-2.5 px-5 py-2.5 text-[13px]">
          <Icon name={e.type === "webhook.received" ? "git" : e.type === "sync.failed" ? "alert" : "zap"} className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
          <div className="min-w-0 flex-1">
            <div className="truncate text-slate-800">{e.href ? <Link className="hover:underline" href={e.href}>{e.title}</Link> : e.title}</div>
            <div className="truncate text-[11px] text-slate-400">{new Date(e.at).toLocaleTimeString()} · {e.detail ?? e.repository}</div>
          </div>
        </li>
      ))}
    </ul>
  );
}
