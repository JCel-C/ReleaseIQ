"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { cn } from "@/lib/format";
import type { ConnectorView } from "@/lib/workitems/connectors";
import { ago } from "../live/parts";
import { Icon } from "../ui/Icon";
import { Button, Card, CardHeader } from "../ui/primitives";

type Kind = "jira" | "azure";
const INFO: Record<Kind, { name: string; urlLabel: string; urlHint: string; tokenLabel: string; tokenHelp: string }> = {
  jira: {
    name: "Jira",
    urlLabel: "Jira site URL",
    urlHint: "https://your-company.atlassian.net",
    tokenLabel: "API token",
    tokenHelp: "Jira Cloud: create an API token at id.atlassian.com → Security → API tokens, and enter your account email. Jira Data Center: use a personal access token and leave the email empty.",
  },
  azure: {
    name: "Azure DevOps",
    urlLabel: "Organisation URL",
    urlHint: "https://dev.azure.com/your-org",
    tokenLabel: "Personal access token",
    tokenHelp: "In Azure DevOps: User settings → Personal access tokens → New token, with the Work Items (Read) scope only.",
  },
};

/** Jira and Azure DevOps connectors: set up, test, refresh and disconnect (admins); everyone else reads. */
export function ConnectorsView({ connectors, admin, demo }: { connectors: ConnectorView[]; admin: boolean; demo: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const refresh = async () => {
    setBusy(true);
    setMsg(null);
    const r = await fetch("/api/connectors/refresh", { method: "POST" }).catch(() => null);
    const b = (await r?.json().catch(() => null)) as { fetched?: number; references?: number; errors?: string[]; error?: string } | null;
    setBusy(false);
    setMsg(!r?.ok ? b?.error ?? "Refresh failed" : `${b?.references ?? 0} references found in recent pull requests and commits; ${b?.fetched ?? 0} work items fetched.${b?.errors?.length ? ` Errors: ${b.errors.join("; ")}` : ""}`);
    router.refresh();
  };
  return (
    <div className="mx-auto max-w-[1100px] space-y-5 px-4 py-5 sm:px-6">
      <h2 className="text-[15px] font-semibold text-slate-900">Work items</h2>
      <Card className="px-5 py-4 text-[13px] leading-relaxed text-slate-600">
        <div className="mb-1 font-medium text-slate-900">How work is linked</div>
        Release Steward looks for work item keys in pull request titles, descriptions and branch names, and in commit messages: <code className="rounded bg-slate-100 px-1 font-mono text-[12px]">PAY-123</code> for Jira, <code className="rounded bg-slate-100 px-1 font-mono text-[12px]">AB#123</code> for Azure Boards, or a link to the item. That works without a connector. Connect your tracker to add each item&apos;s type, title and status, and the feature and epic it belongs to. Work items are refreshed after every GitHub sync.
      </Card>
      {demo && <p className="text-[12.5px] text-slate-500">Demo data: the Contoso Bank releases are linked to a sample Jira project. Connect a repository to set up your own trackers.</p>}
      {(["jira", "azure"] as const).map((k) => <ConnectorCard key={k} kind={k} c={connectors.find((x) => x.kind === k) ?? null} admin={admin && !demo} />)}
      {admin && !demo && connectors.length > 0 && (
        <div className="flex flex-wrap items-center gap-3">
          <Button icon="refresh" onClick={refresh} disabled={busy}>{busy ? "Refreshing…" : "Refresh all work items now"}</Button>
          {msg && <span className="text-[12.5px] text-slate-600">{msg}</span>}
        </div>
      )}
    </div>
  );
}

function ConnectorCard({ kind, c, admin }: { kind: Kind; c: ConnectorView | null; admin: boolean }) {
  const router = useRouter();
  const info = INFO[kind];
  const [editing, setEditing] = useState(!c);
  const [form, setForm] = useState({ baseUrl: c?.baseUrl ?? "", username: c?.username ?? "", token: "", projects: (c?.projects ?? []).join(", ") });
  const [state, setState] = useState<{ busy?: boolean; ok?: boolean; text?: string }>({});

  const save = async () => {
    setState({ busy: true });
    const r = await fetch("/api/connectors", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind, baseUrl: form.baseUrl, username: kind === "jira" ? form.username : undefined, token: form.token || undefined, projects: form.projects.split(/[\s,]+/).filter(Boolean) }) }).catch(() => null);
    const b = (await r?.json().catch(() => null)) as { error?: string } | null;
    if (!r?.ok) return setState({ ok: false, text: b?.error ?? "Couldn't save" });
    setForm((f) => ({ ...f, token: "" }));
    setEditing(false);
    router.refresh();
    await test();
  };
  const test = async () => {
    setState({ busy: true });
    const r = await fetch(`/api/connectors/${kind}/test`, { method: "POST" }).catch(() => null);
    const b = (await r?.json().catch(() => null)) as { ok?: boolean; detail?: string; error?: string } | null;
    setState({ ok: !!b?.ok, text: b?.detail ?? b?.error ?? "Test failed" });
    router.refresh();
  };
  const remove = async () => {
    if (!window.confirm(`Disconnect ${info.name}? Its stored token and cached work items are deleted.`)) return;
    await fetch(`/api/connectors/${kind}`, { method: "DELETE" }).catch(() => null);
    setEditing(true);
    setForm({ baseUrl: "", username: "", token: "", projects: "" });
    setState({});
    router.refresh();
  };

  return (
    <Card>
      <CardHeader
        icon="database"
        title={info.name}
        description={c ? <>{c.baseUrl}{c.username ? ` · ${c.username}` : ""}{c.projects.length ? ` · projects ${c.projects.join(", ")}` : ""}</> : "Not connected"}
        action={c ? <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11.5px] font-medium", c.lastError ? "bg-red-50 text-red-700" : "bg-emerald-50 text-emerald-700")}><span className={cn("h-1.5 w-1.5 rounded-full", c.lastError ? "bg-red-500" : "bg-emerald-500")} />{c.lastError ? "Problem" : "Connected"}</span> : undefined}
      />
      {c && !editing && (
        <div className="space-y-2 px-5 pb-4 text-[12.5px] text-slate-600">
          <p>{c.items} work item{c.items === 1 ? "" : "s"} cached · {c.lastSyncAt ? `refreshed ${ago(c.lastSyncAt)}` : "not refreshed yet"}</p>
          {c.lastError && <p className="rounded-md bg-red-50 px-3 py-2 text-red-700 ring-1 ring-inset ring-red-200">{c.lastError}</p>}
          {admin && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              <Button icon="check" onClick={test} disabled={state.busy}>Test connection</Button>
              <Button icon="settings" onClick={() => setEditing(true)}>Edit</Button>
              <Button icon="x" onClick={remove}>Disconnect</Button>
            </div>
          )}
        </div>
      )}
      {editing && admin && (
        <form className="grid grid-cols-1 gap-3 px-5 pb-5 text-[12.5px] md:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save(); }}>
          <Field label={info.urlLabel}><input value={form.baseUrl} onChange={(e) => setForm({ ...form, baseUrl: e.target.value })} placeholder={info.urlHint} className="h-9 w-full rounded-md border border-slate-300 px-2.5 outline-none focus:border-azure-500" /></Field>
          {kind === "jira" && <Field label="Account email (Jira Cloud)"><input value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} placeholder="you@company.com" autoComplete="off" className="h-9 w-full rounded-md border border-slate-300 px-2.5 outline-none focus:border-azure-500" /></Field>}
          <Field label={c ? `${info.tokenLabel} (leave empty to keep the current one)` : info.tokenLabel}><input type="password" value={form.token} onChange={(e) => setForm({ ...form, token: e.target.value })} autoComplete="new-password" className="h-9 w-full rounded-md border border-slate-300 px-2.5 outline-none focus:border-azure-500" /></Field>
          {kind === "jira" && <Field label="Project keys (optional, e.g. PAY, SEC)"><input value={form.projects} onChange={(e) => setForm({ ...form, projects: e.target.value })} placeholder="Recognise any key if empty" className="h-9 w-full rounded-md border border-slate-300 px-2.5 outline-none focus:border-azure-500" /></Field>}
          <p className="text-slate-500 md:col-span-2">{info.tokenHelp} The token is encrypted and never shown again.</p>
          <div className="flex items-center gap-2 md:col-span-2">
            <Button type="submit" variant="primary" icon="check" disabled={state.busy || !form.baseUrl.trim()}>{state.busy ? "Saving…" : c ? "Save and test" : `Connect ${info.name}`}</Button>
            {c && <Button onClick={() => setEditing(false)}>Cancel</Button>}
          </div>
        </form>
      )}
      {editing && !admin && <p className="px-5 pb-4 text-[12.5px] text-slate-500">Only workspace admins can connect {info.name}.</p>}
      {state.text && (
        <p className={cn("mx-5 mb-4 flex items-start gap-1.5 rounded-md px-3 py-2 text-[12.5px] ring-1 ring-inset", state.ok ? "bg-emerald-50 text-emerald-800 ring-emerald-200" : "bg-red-50 text-red-700 ring-red-200")}>
          <Icon name={state.ok ? "checkCircle" : "alert"} className="mt-px h-3.5 w-3.5 shrink-0" />
          {state.text}
        </p>
      )}
    </Card>
  );
}

const Field = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <label className="block">
    <span className="mb-1 block font-medium text-slate-700">{label}</span>
    {children}
  </label>
);
