"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useLive } from "../live/LiveProvider";
import { Icon } from "../ui/Icon";

const initials = (s: string) =>
  s
    .split(/[\s._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("") || "?";

/** Top-right identity: the signed-in GitHub user, or the demo persona with a sign-in link. */
export function UserMenu() {
  const { session } = useLive();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  if (session === undefined) {
    return (
      <div className="ml-2 flex items-center gap-2 border-l border-slate-200 pl-3" aria-hidden>
        <div className="hidden space-y-1 sm:block"><div className="h-2.5 w-20 rounded bg-slate-200" /><div className="h-2 w-14 rounded bg-slate-100" /></div>
        <span className="h-7 w-7 rounded-full bg-slate-200" />
      </div>
    );
  }

  const user = session.user;
  if (!user) {
    return (
      <div className="ml-2 flex items-center gap-2 border-l border-slate-200 pl-3">
        <div className="hidden text-right leading-tight sm:block">
          <div className="text-[12px] font-semibold text-navy-900">Demo user</div>
          <div className="text-[10px] text-slate-500">Contoso Bank · sample data</div>
        </div>
        <a href={session.configured ? "/signin" : "/connect"} className="flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-gradient-to-b from-azure-600 to-[#0a4fb0] px-3 text-[12px] font-semibold text-white shadow-sm transition-all hover:-translate-y-0.5 hover:shadow-md">
          <Icon name="users" className="h-3.5 w-3.5" />
          Sign in
        </a>
      </div>
    );
  }

  const display = user.name || user.login;
  const signOut = async () => {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
    window.location.href = "/";
  };

  return (
    <div ref={ref} className="relative ml-2 border-l border-slate-200 pl-3">
      <button onClick={() => setOpen((o) => !o)} className="flex items-center gap-2 rounded-full py-0.5 pl-2 pr-0.5 transition-colors hover:bg-slate-100" aria-haspopup="menu" aria-expanded={open}>
        <div className="hidden text-right leading-tight sm:block">
          <div className="max-w-[160px] truncate text-[12px] font-semibold text-navy-900">{display}</div>
          <div className="max-w-[160px] truncate text-[10px] text-slate-500">@{user.login} · GitHub</div>
        </div>
        {user.avatar_url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={user.avatar_url} alt="" referrerPolicy="no-referrer" className="h-7 w-7 rounded-full bg-azure-600 object-cover ring-2 ring-white shadow-sm" />
        ) : (
          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-gradient-to-br from-iq-500 to-azure-600 text-[11px] font-semibold text-white ring-2 ring-white shadow-sm">{initials(display)}</span>
        )}
      </button>
      {open && (
        <div role="menu" className="riq-menu absolute right-0 z-50 mt-2 w-60 overflow-hidden rounded-2xl bg-white text-slate-800 shadow-[0_24px_48px_-20px_rgba(11,31,58,0.35)] ring-1 ring-slate-200">
          <div className="border-b border-slate-100 px-3.5 py-3">
            <div className="truncate text-[13px] font-medium text-slate-900">{display}</div>
            <div className="truncate text-[12px] text-slate-500">{user.email ?? `@${user.login}`}</div>
          </div>
          <a href={`https://github.com/${user.login}`} target="_blank" rel="noreferrer" className="flex items-center gap-2 px-3.5 py-2 text-[13px] hover:bg-slate-50" role="menuitem">
            <Icon name="external" className="h-3.5 w-3.5 text-slate-400" />GitHub profile
          </a>
          <Link href="/connect" onClick={() => setOpen(false)} className="flex items-center gap-2 px-3.5 py-2 text-[13px] hover:bg-slate-50" role="menuitem">
            <Icon name="git" className="h-3.5 w-3.5 text-slate-400" />Repositories
          </Link>
          <button onClick={signOut} className="flex w-full items-center gap-2 border-t border-slate-100 px-3.5 py-2 text-left text-[13px] text-red-600 hover:bg-red-50" role="menuitem">
            <Icon name="x" className="h-3.5 w-3.5" />Sign out
          </button>
        </div>
      )}
    </div>
  );
}
