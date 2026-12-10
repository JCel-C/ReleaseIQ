"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { CommitRow, GithubRepoItem, ImportResultResponse, MeResponse, PullRow, ReleaseRow, RepositorySummary, SyncRunRow } from "@/lib/api-types";
import { cn } from "@/lib/format";
import { PageHeader } from "../shell/PageHeader";
import { Icon } from "../ui/Icon";
import { Avatar, Badge, Button, Card, CardHeader } from "../ui/primitives";

type Scope = { pulls: boolean; commits: boolean; releases: boolean };
type Toast = { kind: "success" | "error"; text: string } | null;

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error((data as { error?: string }).error ?? `Request failed (${res.status})`), { data, status: res.status });
  return data as T;
}

const ago = (iso: string | null) => {
  if (!iso) return "never";
  const t = new Date(iso.includes("T") ? iso : iso.replace(" ", "T") + "Z").getTime();
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)}d ago`;
  return new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
};

const langColor: Record<string, string> = { TypeScript: "#3178c6", JavaScript: "#f1e05a", Go: "#00add8", Python: "#3572a5", Java: "#b07219", Kotlin: "#a97bff", "C#": "#178600", Rust: "#dea584", HCL: "#844fba", Swift: "#f05138" };

const ERRORS: Record<string, string> = {
  access_denied: "You cancelled the GitHub authorization.",
  invalid_state: "The sign-in link expired or was tampered with. Please try again.",
  not_configured: "GitHub OAuth isn't configured on this server yet.",
  app_not_configured: "The Release Steward GitHub App isn't set up on this server yet.",
  app_admin_only: "Only workspace admins can add the GitHub App.",
  app_not_yours: "GitHub says your account can't manage that installation.",
  app_relogin: "Log out, log in with GitHub again, then add the GitHub App.",
  app_failed: "Couldn't add the GitHub App. Please try again.",
};

interface AppState {
  app: { configured: boolean; slug: string | null; installPath: string; publicPage: string | null };
  installations: { id: number; account: string; type: string; selection: string; suspended: boolean; addedBy: string | null; addedAt: string; manageUrl: string }[];
  needsApp: string[];
}

/** `owner` = the signed-in person's organisation name ("Contoso Bank" only in the demo). */
export function ConnectView({ owner }: { owner: string }) {
  const [me, setMe] = useState<MeResponse | null>(null);
  const [repos, setRepos] = useState<GithubRepoItem[] | null>(null);
  const [connected, setConnected] = useState<RepositorySummary[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState("");
  const [visibility, setVisibility] = useState<"all" | "private" | "public">("all");
  const [connecting, setConnecting] = useState(false);
  const [importing, setImporting] = useState<Record<number, boolean>>({});
  const [scopes, setScopes] = useState<Record<number, Scope>>({});
  const [expanded, setExpanded] = useState<number | null>(null);
  const [toast, setToast] = useState<Toast>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [app, setApp] = useState<AppState | null>(null);

  const flash = (t: Toast) => {
    setToast(t);
    setTimeout(() => setToast(null), 4500);
  };

  // Surface OAuth redirect results (?connected=1 / ?error=…)
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const err = p.get("error");
    if (err) flash({ kind: "error", text: ERRORS[err] ?? err });
    if (p.get("connected")) flash({ kind: "success", text: "GitHub connected. Pick the repositories to import." });
    if (p.get("app") === "installed") {
      const moved = Number(p.get("moved") ?? 0);
      flash({ kind: "success", text: `GitHub App added on ${p.get("account")}. Pick its repositories below.${moved ? ` ${moved} connected repositor${moved === 1 ? "y is" : "ies are"} now read through the app.` : ""}` });
    }
    if (p.get("app") === "requested") flash({ kind: "success", text: "Request sent. An owner of that GitHub organisation needs to approve the Release Steward app." });
    if (err || p.get("connected") || p.get("app")) window.history.replaceState(null, "", window.location.pathname);
  }, []);

  const loadConnected = useCallback(async () => {
    const r = await api<{ repositories: RepositorySummary[] }>("/api/repositories");
    setConnected(r.repositories);
  }, []);

  const loadApp = useCallback(async () => {
    setApp(await api<AppState>("/api/github/installations").catch(() => null));
  }, []);

  const loadRepos = useCallback(async () => {
    setRepos(null);
    setLoadError(null);
    try {
      const r = await api<{ repositories: GithubRepoItem[] }>("/api/github/repos");
      setRepos(r.repositories);
    } catch (e) {
      setLoadError((e as Error).message);
      setRepos([]);
    }
  }, []);

  useEffect(() => {
    api<MeResponse>("/api/auth/me")
      .then((m) => {
        setMe(m);
        if (m.user) {
          loadRepos();
          loadApp();
          loadConnected().catch(() => {});
        }
      })
      .catch(() => setMe({ configured: false, user: null, github: null }));
  }, [loadRepos, loadConnected, loadApp]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (repos ?? []).filter((r) => (visibility === "all" || (visibility === "private") === r.private) && (!q || r.fullName.toLowerCase().includes(q) || (r.description ?? "").toLowerCase().includes(q)));
  }, [repos, query, visibility]);

  const connectedIds = new Set(connected.map((c) => c.github_id));

  const toggle = (fullName: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(fullName)) n.delete(fullName);
      else n.add(fullName);
      return n;
    });

  async function connectSelected() {
    setConnecting(true);
    try {
      const r = await api<{ connected: RepositorySummary[]; repositories: RepositorySummary[] }>("/api/repositories", { method: "POST", body: JSON.stringify({ fullNames: [...selected] }) });
      setConnected(r.repositories);
      setRepos((list) => list?.map((x) => ({ ...x, connectedId: r.repositories.find((c) => c.github_id === x.githubId)?.id ?? x.connectedId })) ?? list);
      setSelected(new Set());
      flash({ kind: "success", text: `Connected ${r.connected.length} repositor${r.connected.length === 1 ? "y" : "ies"}. Import data to start scoring releases.` });
      loadApp();
    } catch (e) {
      flash({ kind: "error", text: (e as Error).message });
    } finally {
      setConnecting(false);
    }
  }

  async function runImport(repo: RepositorySummary) {
    const scope = scopes[repo.id] ?? { pulls: true, commits: true, releases: true };
    setImporting((s) => ({ ...s, [repo.id]: true }));
    try {
      const r = await api<ImportResultResponse>(`/api/repositories/${repo.id}/import`, { method: "POST", body: JSON.stringify(scope) });
      setConnected((list) => list.map((c) => (c.id === repo.id ? r.repository : c)));
      const { pulls, commits, releases, durationMs } = r.result;
      flash({ kind: "success", text: `${repo.full_name}: imported ${pulls} PRs, ${commits} commits and ${releases} releases in ${(durationMs / 1000).toFixed(1)}s.` });
      setExpanded(repo.id);
    } catch (e) {
      const data = (e as { data?: Partial<ImportResultResponse> }).data;
      if (data?.repository) setConnected((list) => list.map((c) => (c.id === repo.id ? data.repository! : c)));
      flash({ kind: "error", text: `${repo.full_name}: ${(e as Error).message}` });
    } finally {
      setImporting((s) => ({ ...s, [repo.id]: false }));
    }
  }

  async function importAll() {
    for (const r of connected) await runImport(r);
  }

  async function disconnect(repo: RepositorySummary) {
    await api(`/api/repositories/${repo.id}`, { method: "DELETE" });
    setConnected((l) => l.filter((c) => c.id !== repo.id));
    setRepos((list) => list?.map((x) => (x.githubId === repo.github_id ? { ...x, connectedId: null } : x)) ?? list);
    flash({ kind: "success", text: `Disconnected ${repo.full_name} and deleted its imported data.` });
    loadApp();
  }

  async function signOut() {
    await api("/api/auth/logout", { method: "POST" });
    setMe((m) => (m ? { ...m, user: null, github: null } : m));
    setRepos(null);
    setConnected([]);
  }

  const step = !me?.user ? 1 : connected.length === 0 ? 2 : connected.some((c) => c.last_synced_at) ? 4 : 3;

  return (
    <>
      <PageHeader
        crumbs={[{ label: owner, href: "/dashboard" }, { label: "Integrations" }, { label: "Connect repository" }]}
        icon="git"
        title="Connect repository"
        subtitle="Import pull requests, commits and releases from GitHub. Release Steward scores every release from this data."
        actions={
          me?.user ? (
            <div className="flex items-center gap-2">
              <div className="flex items-center gap-2 rounded-md border border-slate-200 bg-white py-1 pl-1 pr-2.5 text-[12px]">
                {me.user.avatar_url ? <img src={me.user.avatar_url} alt="" className="h-6 w-6 rounded-full" /> : <Avatar initials={me.user.login.slice(0, 2).toUpperCase()} />}
                <span className="font-medium text-slate-800">{me.user.login}</span>
                <span className="flex items-center gap-1 text-emerald-600"><span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />Connected</span>
              </div>
              <Button icon="x" onClick={signOut}>Sign out</Button>
            </div>
          ) : undefined
        }
      />

      <div className="mx-auto max-w-[1440px] space-y-5 px-6 py-5">
        <Stepper step={step} />

        {!me ? (
          <Card className="p-8"><div className="shimmer h-24 rounded-lg" /></Card>
        ) : !me.configured ? (
          <SetupCard />
        ) : !me.user ? (
          <SignInCard />
        ) : (
          <>
          {app?.app.configured && <GitHubAppCard state={app} onChange={() => { loadApp(); loadRepos(); }} onError={(text) => flash({ kind: "error", text })} />}
          <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
            {/* Repository picker */}
            <Card className="flex flex-col">
              <CardHeader
                icon="search"
                title="Select repositories"
                description={repos ? (app?.app.configured ? `${repos.length} repositories the Release Steward GitHub App can read` : `${repos.length} repositories you can access on GitHub`) : "Loading from GitHub…"}
                action={<button onClick={loadRepos} className="text-slate-400 hover:text-slate-700" aria-label="Refresh"><Icon name="refresh" /></button>}
              />
              <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-4 py-3">
                <label className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md border border-slate-200 px-2.5 text-[13px] focus-within:border-azure-500 focus-within:ring-2 focus-within:ring-azure-100">
                  <Icon name="search" className="h-3.5 w-3.5 text-slate-400" />
                  <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Filter by name or description" className="w-full bg-transparent outline-none placeholder:text-slate-400" />
                </label>
                <div className="flex rounded-md border border-slate-200 p-0.5 text-[12px]">
                  {(["all", "private", "public"] as const).map((v) => (
                    <button key={v} onClick={() => setVisibility(v)} className={cn("rounded px-2 py-1 capitalize", visibility === v ? "bg-slate-100 font-medium text-slate-900" : "text-slate-500 hover:text-slate-800")}>{v}</button>
                  ))}
                </div>
              </div>

              <ul className="max-h-[520px] flex-1 divide-y divide-slate-100 overflow-y-auto">
                {repos === null &&
                  Array.from({ length: 6 }).map((_, i) => (
                    <li key={i} className="flex items-center gap-3 px-4 py-3"><div className="shimmer h-4 w-4 rounded" /><div className="flex-1 space-y-1.5"><div className="shimmer h-3.5 w-2/5 rounded" /><div className="shimmer h-3 w-3/5 rounded" /></div></li>
                  ))}
                {loadError && <li className="px-4 py-6 text-center text-[13px] text-red-600">{loadError}</li>}
                {repos && !loadError && filtered.length === 0 && (
                  <li className="px-4 py-8 text-center text-[13px] text-slate-500">
                    {app?.app.configured && repos.length === 0 ? "Add the Release Steward GitHub App above, on the repositories you want to govern. They'll appear here." : "No repositories match."}
                  </li>
                )}
                {filtered.map((r) => {
                  const isConnected = r.connectedId !== null || connectedIds.has(r.githubId);
                  const isSel = selected.has(r.fullName);
                  return (
                    <li key={r.githubId}>
                      <label className={cn("flex cursor-pointer items-start gap-3 px-4 py-2.5 transition-colors", isConnected ? "cursor-default bg-slate-50/60" : isSel ? "bg-azure-50/60" : "hover:bg-slate-50")}>
                        <input type="checkbox" className="mt-1 h-3.5 w-3.5 accent-[#0078d4]" disabled={isConnected} checked={isConnected || isSel} onChange={() => toggle(r.fullName)} />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-[13px] font-medium text-slate-900"><span className="font-normal text-slate-500">{r.owner}/</span>{r.name}</span>
                            {r.private && <Badge className="bg-slate-50 text-slate-600 ring-slate-300">Private</Badge>}
                            {r.archived && <Badge className="bg-amber-50 text-amber-700 ring-amber-600/20">Archived</Badge>}
                            {isConnected && <Badge className="bg-emerald-50 text-emerald-700 ring-emerald-600/20">Connected</Badge>}
                          </div>
                          {r.description && <p className="truncate text-[12px] text-slate-500">{r.description}</p>}
                          <div className="mt-0.5 flex items-center gap-3 text-[11px] text-slate-400">
                            {r.language && <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full" style={{ background: langColor[r.language] ?? "#94a3b8" }} />{r.language}</span>}
                            <span>Pushed {ago(r.pushedAt)}</span>
                            <span className="font-mono">{r.defaultBranch}</span>
                          </div>
                        </div>
                      </label>
                    </li>
                  );
                })}
              </ul>

              <div className="flex items-center justify-between gap-3 border-t border-slate-100 px-4 py-3">
                <span className="text-[12px] text-slate-500">{selected.size ? `${selected.size} selected` : "Choose repositories to govern"}</span>
                <div className="flex gap-2">
                  {selected.size > 0 && <Button variant="ghost" onClick={() => setSelected(new Set())}>Clear</Button>}
                  <Button variant="primary" icon="plus" disabled={!selected.size || connecting} onClick={connectSelected}>
                    {connecting ? "Connecting…" : `Connect ${selected.size || ""} ${selected.size === 1 ? "repository" : "repositories"}`}
                  </Button>
                </div>
              </div>
            </Card>

            {/* Connected repositories */}
            <Card className="h-fit">
              <CardHeader
                icon="database"
                title="Connected repositories"
                description="Imported data is stored in the local Release Steward database"
                action={connected.length > 0 && <Button icon="download" onClick={importAll} disabled={Object.values(importing).some(Boolean)}>Import all</Button>}
              />
              {connected.length === 0 ? (
                <div className="flex flex-col items-center px-6 py-14 text-center">
                  <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-azure-50 text-azure-600"><Icon name="git" className="h-6 w-6" /></span>
                  <h4 className="mt-3 text-[14px] font-semibold text-slate-900">No repositories connected yet</h4>
                  <p className="mt-1 max-w-sm text-[13px] text-slate-500">Select repositories on the left. Release Steward imports their pull requests, commits and releases and starts scoring release risk.</p>
                </div>
              ) : (
                <ul className="divide-y divide-slate-100">
                  {connected.map((repo) => (
                    <ConnectedRow
                      key={repo.id}
                      repo={repo}
                      busy={!!importing[repo.id]}
                      scope={scopes[repo.id] ?? { pulls: true, commits: true, releases: true }}
                      onScope={(s) => setScopes((x) => ({ ...x, [repo.id]: s }))}
                      onImport={() => runImport(repo)}
                      onDisconnect={() => disconnect(repo)}
                      expanded={expanded === repo.id}
                      onToggle={() => setExpanded((e) => (e === repo.id ? null : repo.id))}
                    />
                  ))}
                </ul>
              )}
            </Card>
          </div>
          </>
        )}
      </div>

      {toast && (
        <div className="fixed bottom-5 right-5 z-50 flex max-w-md items-start gap-2.5 rounded-2xl border border-slate-200 bg-white p-3.5 text-[13px] shadow-xl">
          <span className={cn("mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full", toast.kind === "success" ? "bg-emerald-50 text-emerald-600" : "bg-red-50 text-red-600")}>
            <Icon name={toast.kind === "success" ? "check" : "alert"} className="h-3 w-3" strokeWidth={2.4} />
          </span>
          <span className="text-slate-700">{toast.text}</span>
        </div>
      )}
    </>
  );
}

/** The GitHub App: where Release Steward gets read-only access to an organisation's chosen repositories. */
function GitHubAppCard({ state, onChange, onError }: { state: AppState; onChange: () => void; onError: (text: string) => void }) {
  const forget = async (id: number, account: string) => {
    if (!window.confirm(`Stop using the GitHub App installation on ${account} in Release Steward? Repositories on ${account} stop syncing. To remove the app from GitHub as well, use "Manage on GitHub".`)) return;
    try {
      await api(`/api/github/installations/${id}`, { method: "DELETE" });
      onChange();
    } catch (e) {
      onError((e as Error).message);
    }
  };
  return (
    <Card>
      <CardHeader
        icon="shield"
        title="Release Steward GitHub App"
        description="Read-only access to the repositories your GitHub organisation chooses. Tokens belong to the organisation and expire after an hour."
        action={<a href={state.app.installPath}><Button variant="primary" icon="plus">{state.installations.length ? "Add another organisation" : "Add the GitHub App"}</Button></a>}
      />
      <div className="space-y-3 px-5 pb-5">
        {state.installations.length === 0 ? (
          <p className="text-[13px] text-slate-600">
            Add the app to your GitHub organisation (or your own account) and choose which repositories Release Steward may read. It asks for read access to code, pull requests, Actions and deployments, and nothing else. A GitHub organisation owner may need to approve it.
          </p>
        ) : (
          <ul className="divide-y divide-slate-100 rounded-xl ring-1 ring-slate-200">
            {state.installations.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-[13px]">
                <Icon name={i.type === "Organization" ? "users" : "git"} className="h-4 w-4 text-slate-400" />
                <span className="font-medium text-slate-900">{i.account}</span>
                <span className="text-slate-500">{i.selection === "all" ? "All repositories" : "Selected repositories"}</span>
                {i.suspended && <Badge className="bg-amber-50 text-amber-700 ring-amber-600/20">Suspended on GitHub</Badge>}
                <span className="ml-auto flex items-center gap-3">
                  <a href={i.manageUrl} target="_blank" rel="noreferrer" className="font-medium text-azure-700 hover:underline">Manage on GitHub</a>
                  <button type="button" onClick={() => forget(i.id, i.account)} className="text-slate-500 hover:text-red-600">Stop using</button>
                </span>
              </li>
            ))}
          </ul>
        )}
        {state.needsApp.length > 0 && (
          <p role="status" className="flex items-start gap-2 rounded-md bg-amber-50 px-3 py-2.5 text-[12.5px] text-amber-800 ring-1 ring-inset ring-amber-600/20">
            <Icon name="alert" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              {state.needsApp.length === 1 ? "This repository is" : "These repositories are"} still read with a person&apos;s GitHub login: <strong>{state.needsApp.join(", ")}</strong>. Add the app on {[...new Set(state.needsApp.map((n) => n.split("/")[0]))].join(", ")} to move {state.needsApp.length === 1 ? "it" : "them"} over. Nothing else changes.
            </span>
          </p>
        )}
      </div>
    </Card>
  );
}

function Stepper({ step }: { step: number }) {
  const steps = [
    { n: 1, title: "Authenticate with GitHub", desc: "Log in, then choose what Release Steward may read" },
    { n: 2, title: "Select repositories", desc: "Choose what Release Steward governs" },
    { n: 3, title: "Import data", desc: "PRs, commits and releases" },
  ];
  return (
    <ol className="grid grid-cols-1 overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-[0_14px_34px_-26px_rgba(11,31,58,0.35)] sm:grid-cols-3">
      {steps.map((s, i) => {
        const done = step > s.n;
        const active = step === s.n;
        return (
          <li key={s.n} className={cn("flex items-center gap-3 px-5 py-3.5", i > 0 && "border-t border-slate-100 sm:border-l sm:border-t-0", active && "bg-azure-50/50")}>
            <span className={cn("flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[12px] font-semibold", done ? "bg-emerald-500 text-white" : active ? "bg-azure-600 text-white" : "bg-slate-100 text-slate-500")}>
              {done ? <Icon name="check" className="h-3.5 w-3.5" strokeWidth={3} /> : s.n}
            </span>
            <div>
              <div className={cn("text-[13px] font-medium", active || done ? "text-slate-900" : "text-slate-500")}>{s.title}</div>
              <div className="text-[11px] text-slate-400">{s.desc}</div>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function GithubMark({ className = "h-5 w-5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden="true">
      <path d="M12 .3a12 12 0 0 0-3.8 23.4c.6.1.8-.3.8-.6v-2c-3.3.7-4-1.6-4-1.6-.6-1.4-1.4-1.8-1.4-1.8-1-.7.1-.7.1-.7 1.2.1 1.8 1.2 1.8 1.2 1 1.8 2.8 1.3 3.5 1 0-.8.4-1.3.7-1.6-2.7-.3-5.5-1.3-5.5-6 0-1.2.5-2.3 1.3-3.1-.2-.4-.6-1.6 0-3.2 0 0 1-.3 3.4 1.2a11.5 11.5 0 0 1 6 0c2.3-1.5 3.3-1.2 3.3-1.2.6 1.6.2 2.8 0 3.2.9.8 1.3 1.9 1.3 3.2 0 4.6-2.8 5.6-5.5 5.9.5.4.9 1 .9 2.2v3.3c0 .3.1.7.8.6A12 12 0 0 0 12 .3" />
    </svg>
  );
}

function SignInCard() {
  return (
    <Card className="overflow-hidden">
      <div className="grid md:grid-cols-[1.1fr_1fr]">
        <div className="p-8">
          <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-slate-900 text-white"><GithubMark className="h-6 w-6" /></span>
          <h2 className="mt-4 text-[20px] font-semibold tracking-tight text-slate-900">Connect your GitHub account</h2>
          <p className="mt-1.5 max-w-md text-[14px] leading-relaxed text-slate-600">Release Steward reads pull requests, commits and releases to score release risk before code reaches production.</p>
          <a href="/api/auth/github/login" className="mt-5 inline-flex h-10 items-center gap-2 rounded-md bg-slate-900 px-4 text-[14px] font-medium text-white shadow-sm hover:bg-slate-800">
            <GithubMark className="h-4 w-4" /> Continue with GitHub
          </a>
          <p className="mt-3 text-[11px] text-slate-400">You'll be redirected to github.com to approve access.</p>
        </div>
        <div className="border-t border-slate-100 bg-slate-50/70 p-8 md:border-l md:border-t-0">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">What Release Steward can access</div>
          <ul className="mt-3 space-y-3 text-[13px]">
            {[
              { icon: "git" as const, t: "Read repositories", d: "Pull requests, commits, releases and branch metadata" },
              { icon: "shield" as const, t: "Read-only governance", d: "Release Steward never pushes code or changes your repositories" },
              { icon: "database" as const, t: "Stored locally, encrypted", d: "Data stays in your Release Steward database; tokens are AES-256-GCM encrypted" },
              { icon: "x" as const, t: "Revoke any time", d: "Disconnect here or in GitHub → Settings → Applications" },
            ].map((x) => (
              <li key={x.t} className="flex gap-3">
                <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-white text-azure-600 ring-1 ring-inset ring-slate-200"><Icon name={x.icon} className="h-3.5 w-3.5" /></span>
                <div>
                  <div className="font-medium text-slate-800">{x.t}</div>
                  <div className="text-[12px] text-slate-500">{x.d}</div>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </Card>
  );
}

function SetupCard() {
  const env = `GITHUB_CLIENT_ID=your_client_id
GITHUB_CLIENT_SECRET=your_client_secret
SESSION_SECRET=${"<at least 32 random characters>"}
APP_URL=http://localhost:3000`;
  return (
    <Card>
      <CardHeader icon="settings" title="Set up GitHub OAuth" description="One-time setup by an administrator (about 2 minutes)" />
      <ol className="grid gap-5 p-6 md:grid-cols-3">
        <li>
          <div className="text-[12px] font-semibold text-azure-700">1 · Create an OAuth App</div>
          <p className="mt-1 text-[13px] text-slate-600">GitHub → Settings → Developer settings → OAuth Apps → <strong>New OAuth App</strong>.</p>
        </li>
        <li>
          <div className="text-[12px] font-semibold text-azure-700">2 · Set the callback URL</div>
          <p className="mt-1 text-[13px] text-slate-600">Homepage: <code className="rounded bg-slate-100 px-1 font-mono text-[12px]">http://localhost:3000</code><br />Callback: <code className="rounded bg-slate-100 px-1 font-mono text-[12px]">http://localhost:3000/api/auth/github/callback</code></p>
        </li>
        <li>
          <div className="text-[12px] font-semibold text-azure-700">3 · Add .env.local and restart</div>
          <pre className="mt-1.5 overflow-x-auto rounded-md bg-navy-900 p-3 font-mono text-[11px] leading-relaxed text-iq-100">{env}</pre>
        </li>
      </ol>
    </Card>
  );
}

function ConnectedRow({ repo, busy, scope, onScope, onImport, onDisconnect, expanded, onToggle }: { repo: RepositorySummary; busy: boolean; scope: Scope; onScope: (s: Scope) => void; onImport: () => void; onDisconnect: () => void; expanded: boolean; onToggle: () => void }) {
  const failed = repo.last_sync_status === "failed";
  return (
    <li>
      <div className="px-5 py-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <button onClick={onToggle} className="flex min-w-0 items-start gap-2 text-left">
            <Icon name={expanded ? "chevronDown" : "chevronRight"} className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="truncate text-[13px] font-semibold text-slate-900">{repo.full_name}</span>
                {repo.private ? <Badge className="bg-slate-50 text-slate-600 ring-slate-300">Private</Badge> : null}
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-x-3 text-[11px] text-slate-400">
                <span className="font-mono">{repo.default_branch}</span>
                <span>
                  {busy ? "Importing…" : repo.last_synced_at ? `Synced ${ago(repo.last_synced_at)}` : "Not imported yet"}
                </span>
                {failed && !busy && <span className="text-red-600">Last import failed: {repo.last_sync_error}</span>}
              </div>
            </div>
          </button>
          <div className="flex items-center gap-1.5">
            <Button variant="primary" icon={busy ? "refresh" : "download"} onClick={onImport} disabled={busy || (!scope.pulls && !scope.commits && !scope.releases)} className={busy ? "[&_svg]:animate-spin" : undefined}>
              {busy ? "Importing" : repo.last_synced_at ? "Re-import" : "Import"}
            </Button>
            <button onClick={onDisconnect} disabled={busy} className="flex h-8 w-8 items-center justify-center rounded-md text-slate-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-40" aria-label={`Disconnect ${repo.full_name}`} title="Disconnect and delete imported data">
              <Icon name="x" />
            </button>
          </div>
        </div>

        <div className="mt-3 grid grid-cols-3 gap-2 pl-6">
          {([
            ["pulls", "Pull requests", repo.pull_count, "git"],
            ["commits", "Commits", repo.commit_count, "history"],
            ["releases", "Releases", repo.release_count, "rocket"],
          ] as const).map(([key, label, count, icon]) => (
            <label key={key} className={cn("flex cursor-pointer items-center gap-2.5 rounded-md border px-3 py-2 transition-colors", scope[key] ? "border-azure-200 bg-azure-50/40" : "border-slate-200 opacity-60")}>
              <input type="checkbox" className="h-3.5 w-3.5 accent-[#0078d4]" checked={scope[key]} onChange={() => onScope({ ...scope, [key]: !scope[key] })} disabled={busy} />
              <Icon name={icon} className="h-3.5 w-3.5 text-slate-400" />
              <div className="min-w-0">
                <div className="text-[15px] font-semibold tabular-nums leading-tight text-slate-900">{count.toLocaleString()}</div>
                <div className="truncate text-[11px] text-slate-500">{label}</div>
              </div>
            </label>
          ))}
        </div>
        {busy && <div className="ml-6 mt-3 h-1 overflow-hidden rounded-full bg-slate-100"><div className="shimmer h-full w-full" style={{ background: "linear-gradient(90deg,#deecf9 25%,#0078d4 50%,#deecf9 75%)", backgroundSize: "200% 100%" }} /></div>}
      </div>
      {expanded && <ImportedData repoId={repo.id} version={`${repo.last_synced_at}-${repo.pull_count}-${repo.commit_count}-${repo.release_count}`} />}
    </li>
  );
}

function ImportedData({ repoId, version }: { repoId: number; version: string }) {
  const [tab, setTab] = useState<"pulls" | "commits" | "releases" | "syncs">("pulls");
  // Rows are tagged with the tab they were loaded for. Switching tabs renders the new tab before its
  // data arrives; without the tag the previous tab's rows were drawn with the new tab's layout
  // (e.g. pull requests read as commits) and the page crashed.
  const [loaded, setLoaded] = useState<{ tab: typeof tab; rows: unknown[] } | null>(null);
  const rows = loaded && loaded.tab === tab ? loaded.rows : null;

  useEffect(() => {
    let current = true;
    const url = tab === "syncs" ? `/api/repositories/${repoId}` : `/api/repositories/${repoId}/${tab}?limit=8`;
    api<{ items?: unknown[]; syncRuns?: SyncRunRow[] }>(url)
      .then((d) => current && setLoaded({ tab, rows: (tab === "syncs" ? d.syncRuns : d.items) ?? [] }))
      .catch(() => current && setLoaded({ tab, rows: [] }));
    return () => {
      current = false; // a slower response for a tab you've left must not overwrite the current one
    };
  }, [tab, repoId, version]);

  return (
    <div className="border-t border-slate-100 bg-slate-50/50 px-5 pb-4 pt-2">
      <div className="mb-2 flex gap-1 border-b border-slate-200">
        {(["pulls", "commits", "releases", "syncs"] as const).map((t) => (
          <button key={t} onClick={() => setTab(t)} className={cn("-mb-px border-b-2 px-3 py-2 text-[12px] font-medium", tab === t ? "border-azure-600 text-azure-700" : "border-transparent text-slate-500 hover:text-slate-800")}>
            {{ pulls: "Pull requests", commits: "Commits", releases: "Releases", syncs: "Import history" }[t]}
          </button>
        ))}
      </div>
      {rows === null ? (
        <div className="space-y-2 py-2">{[0, 1, 2].map((i) => <div key={i} className="shimmer h-8 rounded" />)}</div>
      ) : rows.length === 0 ? (
        <p className="py-6 text-center text-[12px] text-slate-500">Nothing imported yet. Run an import to pull data from GitHub.</p>
      ) : (
        <ul className="divide-y divide-slate-200/70 text-[12px]">
          {tab === "pulls" &&
            (rows as PullRow[]).map((p) => (
              <li key={p.id} className="flex items-center gap-3 py-2">
                <span className={cn("rounded px-1.5 py-px text-[10px] font-semibold", p.merged ? "bg-violet-50 text-violet-700" : p.state === "open" ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500")}>{p.merged ? "Merged" : p.state === "open" ? (p.draft ? "Draft" : "Open") : "Closed"}</span>
                <a href={p.html_url} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate text-slate-800 hover:text-azure-700 hover:underline"><span className="font-mono text-slate-400">#{p.number}</span> {p.title}</a>
                <span className="hidden font-mono text-slate-400 sm:inline">{p.head_ref} → {p.base_ref}</span>
                <span className="w-20 text-right text-slate-400">{p.author_login}</span>
                <span className="w-16 text-right text-slate-400">{ago(p.updated_at)}</span>
              </li>
            ))}
          {tab === "commits" &&
            (rows as CommitRow[]).map((c) => (
              <li key={c.id} className="flex items-center gap-3 py-2">
                <a href={c.html_url} target="_blank" rel="noreferrer" className="font-mono text-azure-700 hover:underline">{c.sha.slice(0, 7)}</a>
                <span className="min-w-0 flex-1 truncate text-slate-800">{(c.message ?? "").split("\n")[0]}</span>
                <span className="w-24 truncate text-right text-slate-400">{c.author_login ?? c.author_name}</span>
                <span className="w-16 text-right text-slate-400">{ago(c.committed_at)}</span>
              </li>
            ))}
          {tab === "releases" &&
            (rows as ReleaseRow[]).map((r) => (
              <li key={r.id} className="flex items-center gap-3 py-2">
                <span className="rounded bg-slate-100 px-1.5 py-px font-mono text-[11px] text-slate-700">{r.tag_name}</span>
                <a href={r.html_url} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate text-slate-800 hover:text-azure-700 hover:underline">{r.name || r.tag_name}</a>
                {r.prerelease ? <Badge className="bg-amber-50 text-amber-700 ring-amber-600/20">Pre-release</Badge> : null}
                {r.draft ? <Badge className="bg-slate-50 text-slate-600 ring-slate-300">Draft</Badge> : null}
                <span className="w-16 text-right text-slate-400">{ago(r.published_at ?? r.created_at)}</span>
              </li>
            ))}
          {tab === "syncs" &&
            (rows as SyncRunRow[]).map((s) => (
              <li key={s.id} className="flex items-center gap-3 py-2">
                <span className={cn("h-2 w-2 rounded-full", s.status === "succeeded" ? "bg-emerald-500" : s.status === "failed" ? "bg-red-500" : "bg-amber-400")} />
                <span className="w-20 capitalize text-slate-700">{s.status}</span>
                <span className="min-w-0 flex-1 truncate text-slate-500">{s.error ?? `${s.pulls_imported} PRs · ${s.commits_imported} commits · ${s.releases_imported} releases`}</span>
                <span className="text-slate-400">{ago(s.started_at)}</span>
              </li>
            ))}
        </ul>
      )}
    </div>
  );
}
