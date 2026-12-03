"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/format";
import { useLive } from "../live/LiveProvider";
import { Icon } from "../ui/Icon";

interface Repo {
  id: number;
  fullName: string;
  name: string;
}

/**
 * Top-bar repository picker: tick one or more repositories and every screen (dashboard, releases,
 * analytics, AI analysis, approvals, audit, services, methodologies) shows only those.
 * Remembered in this browser. Hidden until the workspace has two or more repositories.
 */
export function RepoPicker() {
  const { session } = useLive();
  const router = useRouter();
  const [repos, setRepos] = useState<Repo[] | null>(null);
  const [selected, setSelected] = useState<number[] | null>(null); // applied; null = all
  const [draft, setDraft] = useState<Set<number>>(new Set());
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    const r = await fetch("/api/repo-scope", { cache: "no-store" }).catch(() => null);
    if (!r?.ok) return setRepos(null);
    const b = (await r.json()) as { repositories: Repo[]; selected: number[] | null };
    setRepos(b.repositories);
    setSelected(b.selected);
  }, []);
  useEffect(() => {
    if (session?.user) load();
  }, [session, load]);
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

  if (!session?.user || !repos || repos.length < 2) return null;

  const toggleOpen = () => {
    if (!open) {
      setDraft(new Set(selected ?? repos.map((r) => r.id)));
      setQ("");
      load();
    }
    setOpen((v) => !v);
  };
  const apply = async (ids: number[]) => {
    setBusy(true);
    const r = await fetch("/api/repo-scope", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ repositoryIds: ids.length === repos.length ? [] : ids }) }).catch(() => null);
    const b = (await r?.json().catch(() => null)) as { selected?: number[] | null } | null;
    setBusy(false);
    if (!r?.ok) return;
    setSelected(b?.selected ?? null);
    setOpen(false);
    router.refresh();
  };

  const shown = repos.filter((r) => r.fullName.toLowerCase().includes(q.trim().toLowerCase()));
  const allTicked = draft.size === repos.length;
  const label = !selected ? "All repositories" : selected.length === 1 ? repos.find((r) => r.id === selected[0])?.name ?? "1 repository" : `${selected.length} repositories`;
  const toggle = (id: number) =>
    setDraft((d) => {
      const n = new Set(d);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  return (
    <div ref={ref} className="relative">
      <button
        onClick={toggleOpen}
        aria-haspopup="dialog"
        aria-expanded={open}
        title="Choose which repositories the screens show"
        className={cn("flex h-9 max-w-[40vw] items-center gap-1.5 rounded-full px-3 text-[12.5px] font-semibold ring-1 ring-inset transition-all hover:shadow-sm sm:max-w-[240px]", selected ? "bg-iq-50 text-iq-800 ring-iq-300" : "bg-white text-slate-700 ring-slate-200 hover:ring-azure-300")}
      >
        <Icon name="git" className="h-3.5 w-3.5 shrink-0" />
        <span className="truncate">{label}</span>
        <svg viewBox="0 0 12 12" className="h-3 w-3 shrink-0 opacity-70" aria-hidden><path d="M3 4.5 6 7.5 9 4.5" fill="none" stroke="currentColor" strokeWidth="1.5" /></svg>
      </button>

      {open && (
        <div role="dialog" aria-label="Repositories" className="riq-menu fixed inset-x-2 top-16 z-50 flex max-h-[calc(100vh-5rem)] flex-col overflow-hidden rounded-2xl bg-white text-slate-900 shadow-[0_24px_48px_-20px_rgba(11,31,58,0.35)] ring-1 ring-slate-200 sm:absolute sm:inset-x-auto sm:left-0 sm:top-11 sm:w-[340px]">
          <div className="border-b border-slate-100 px-4 py-3">
            <div className="text-[13.5px] font-semibold">Repositories</div>
            <div className="text-[11.5px] text-slate-500">Every screen shows only the repositories you tick.</div>
          </div>
          {repos.length > 6 && (
            <div className="border-b border-slate-100 px-3 py-2">
              <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a repository" aria-label="Find a repository" className="h-8 w-full rounded-md border border-slate-300 px-2.5 text-[12.5px] outline-none focus:border-azure-500" />
            </div>
          )}
          <label className="flex cursor-pointer items-center gap-2.5 border-b border-slate-100 px-4 py-2 text-[12.5px] font-medium hover:bg-slate-50">
            <input type="checkbox" checked={allTicked} ref={(el) => { if (el) el.indeterminate = draft.size > 0 && !allTicked; }} onChange={() => setDraft(allTicked ? new Set() : new Set(repos.map((r) => r.id)))} className="h-3.5 w-3.5 accent-azure-600" />
            All repositories <span className="ml-auto text-[11.5px] font-normal text-slate-400">{draft.size} of {repos.length}</span>
          </label>
          <ul className="flex-1 overflow-y-auto py-1">
            {shown.map((r) => (
              <li key={r.id}>
                <label className="flex cursor-pointer items-center gap-2.5 px-4 py-1.5 text-[12.5px] hover:bg-slate-50">
                  <input type="checkbox" checked={draft.has(r.id)} onChange={() => toggle(r.id)} className="h-3.5 w-3.5 accent-azure-600" />
                  <span className="min-w-0 truncate">{r.fullName}</span>
                  <button type="button" onClick={(e) => { e.preventDefault(); setDraft(new Set([r.id])); }} className="ml-auto shrink-0 rounded px-1.5 text-[11px] text-azure-700 hover:bg-azure-50" title={`Show only ${r.fullName}`}>Only</button>
                </label>
              </li>
            ))}
            {!shown.length && <li className="px-4 py-3 text-[12.5px] text-slate-500">No repository matches.</li>}
          </ul>
          <div className="flex items-center gap-2 border-t border-slate-100 px-4 py-2.5">
            <button onClick={() => apply([...draft])} disabled={busy || draft.size === 0} className="h-8 rounded-lg bg-gradient-to-b from-azure-600 to-[#0a4fb0] px-3 text-[12.5px] font-semibold text-white shadow-sm hover:shadow-md disabled:opacity-50">
              {busy ? "Applying…" : draft.size === 0 ? "Tick at least one" : allTicked ? "Show all" : `Show ${draft.size} ${draft.size === 1 ? "repository" : "repositories"}`}
            </button>
            {selected && <button onClick={() => apply([])} disabled={busy} className="h-8 rounded-md px-2 text-[12.5px] text-slate-600 hover:bg-slate-100">Reset to all</button>}
          </div>
        </div>
      )}
    </div>
  );
}
