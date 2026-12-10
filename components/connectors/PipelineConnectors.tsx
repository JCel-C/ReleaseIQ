"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { cn } from "@/lib/format";
import type { ConnectorProvider, PipelineConnectorView } from "@/lib/pipelines/store";
import { ago } from "../live/parts";
import { Icon } from "../ui/Icon";
import { Button, Card, CardHeader } from "../ui/primitives";

interface Info {
  name: string;
  tools: string;
  url?: { label: string; hint: string; optional?: boolean };
  user?: { label: string; hint: string };
  region?: boolean;
  projects?: { label: string; hint: string };
  secret: string;
  help: string;
}
const INFO: Record<ConnectorProvider, Info> = {
  aws: {
    name: "AWS Developer Tools",
    tools: "CodePipeline, CodeBuild and CodeDeploy",
    user: { label: "Access key ID", hint: "AKIA…" },
    region: true,
    secret: "Secret access key",
    help: "Create an IAM user (or role) for Release Steward, attach the read-only policy below, then create an access key for it. Release Steward only lists pipelines, builds and deployments; it can't start, change or approve anything.",
  },
  azure: {
    name: "Azure Pipelines",
    tools: "builds and multi-stage pipelines",
    url: { label: "Organisation URL", hint: "https://dev.azure.com/your-org" },
    projects: { label: "Projects (optional, comma separated)", hint: "First 5 projects if empty" },
    secret: "Personal access token",
    help: "In Azure DevOps: User settings → Personal access tokens → New token, with the Build (Read) scope only.",
  },
  jenkins: {
    name: "Jenkins",
    tools: "jobs and Pipeline stages",
    url: { label: "Jenkins URL", hint: "https://jenkins.your-company.com" },
    user: { label: "Username", hint: "releasesteward" },
    projects: { label: "Jobs (comma separated; folder/job for jobs in folders)", hint: "payments-api, platform/ledger-core" },
    secret: "API token",
    help: "In Jenkins: your user → Configure → API Token → Add new token. Use a user with Overall/Read and Job/Read only.",
  },
  gitlab: {
    name: "GitLab CI",
    tools: "pipelines, jobs and environments",
    url: { label: "GitLab URL", hint: "https://gitlab.com", optional: true },
    projects: { label: "Projects (comma separated paths)", hint: "acme/payments-api, acme/web" },
    secret: "Access token",
    help: "A personal, group or project access token with the read_api scope.",
  },
};
const REGIONS = ["us-east-1", "us-east-2", "us-west-1", "us-west-2", "ca-central-1", "eu-west-1", "eu-west-2", "eu-west-3", "eu-central-1", "eu-north-1", "eu-south-1", "af-south-1", "me-south-1", "ap-south-1", "ap-southeast-1", "ap-southeast-2", "ap-northeast-1", "ap-northeast-2", "sa-east-1"];
const input = "h-9 w-full rounded-md border border-slate-300 px-2.5 outline-none focus:border-azure-500";

/** CI/CD connectors: GitHub Actions is always on; AWS, Azure Pipelines, Jenkins and GitLab CI are set up by admins. */
export function PipelineConnectors({ connectors, admin, demo, awsPolicy }: { connectors: PipelineConnectorView[]; admin: boolean; demo: boolean; awsPolicy: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const refresh = async () => {
    setBusy(true);
    setMsg(null);
    const r = await fetch("/api/pipelines/refresh", { method: "POST" }).catch(() => null);
    const b = (await r?.json().catch(() => null)) as { runs?: number; errors?: string[]; error?: string } | null;
    setBusy(false);
    setMsg(!r?.ok ? b?.error ?? "Refresh failed" : `${b?.runs ?? 0} pipeline run${b?.runs === 1 ? "" : "s"} matched to tracked commits.${b?.errors?.length ? ` Errors: ${b.errors.join("; ")}` : ""}`);
    router.refresh();
  };
  return (
    <section id="pipelines" className="scroll-mt-20 space-y-5">
      <div>
        <h2 className="text-[15px] font-semibold text-slate-900">Pipelines</h2>
        <p className="mt-0.5 text-[13px] text-slate-600">Find the CI/CD runs that built, tested and deployed each release and pull request, matched by commit. Their stages, results and the environments reached show on Release Details and AI Analysis, and feed the &ldquo;Pipeline passed before release&rdquo; policy.</p>
      </div>
      <Card>
        <CardHeader icon="git" title="GitHub Actions" description="Workflow runs, jobs and GitHub deployments for your connected repositories" action={<span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11.5px] font-medium text-emerald-700"><span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />Always on</span>} />
        <p className="px-5 pb-4 text-[12.5px] text-slate-600">Uses your GitHub sign-in; nothing to set up. Runs are fetched after every sync.</p>
      </Card>
      {(["aws", "azure", "jenkins", "gitlab"] as const).map((p) => <PipelineCard key={p} provider={p} c={connectors.find((x) => x.provider === p) ?? null} admin={admin && !demo} awsPolicy={awsPolicy} />)}
      {admin && !demo && (
        <div className="flex flex-wrap items-center gap-3">
          <Button icon="refresh" onClick={refresh} disabled={busy}>{busy ? "Refreshing…" : "Refresh pipeline runs now"}</Button>
          {msg && <span className="text-[12.5px] text-slate-600">{msg}</span>}
        </div>
      )}
    </section>
  );
}

function PipelineCard({ provider, c, admin, awsPolicy }: { provider: ConnectorProvider; c: PipelineConnectorView | null; admin: boolean; awsPolicy: string }) {
  const router = useRouter();
  const info = INFO[provider];
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({ baseUrl: c?.baseUrl ?? "", username: provider === "aws" ? "" : c?.username ?? "", secret: "", region: c?.region ?? "us-east-1", projects: (c?.projects ?? []).join(", ") });
  const [state, setState] = useState<{ busy?: boolean; ok?: boolean; text?: string }>({});
  const [copied, setCopied] = useState(false);

  const save = async () => {
    setState({ busy: true });
    const body = { provider, baseUrl: info.url ? form.baseUrl : undefined, username: info.user ? form.username : undefined, region: info.region ? form.region : undefined, secret: form.secret || undefined, projects: info.projects ? form.projects.split(",").map((s) => s.trim()).filter(Boolean) : undefined };
    const r = await fetch("/api/pipelines/connectors", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const b = (await r?.json().catch(() => null)) as { error?: string } | null;
    if (!r?.ok) return setState({ ok: false, text: b?.error ?? "Couldn't save" });
    setForm((f) => ({ ...f, secret: "" }));
    setEditing(false);
    router.refresh();
    await test();
  };
  const test = async () => {
    setState({ busy: true });
    const r = await fetch(`/api/pipelines/connectors/${provider}/test`, { method: "POST" }).catch(() => null);
    const b = (await r?.json().catch(() => null)) as { ok?: boolean; detail?: string; error?: string } | null;
    setState({ ok: !!b?.ok, text: b?.detail ?? b?.error ?? "Test failed" });
    router.refresh();
  };
  const remove = async () => {
    if (!window.confirm(`Disconnect ${info.name}? Its stored credentials and cached runs are deleted.`)) return;
    await fetch(`/api/pipelines/connectors/${provider}`, { method: "DELETE" }).catch(() => null);
    setEditing(false);
    setForm({ baseUrl: "", username: "", secret: "", region: "us-east-1", projects: "" });
    setState({});
    router.refresh();
  };
  const copy = async () => {
    await navigator.clipboard?.writeText(awsPolicy).catch(() => null);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };
  const where = c ? (provider === "aws" ? `${c.region} · key ${c.username}` : `${c.baseUrl}${c.username ? ` · ${c.username}` : ""}`) : null;

  return (
    <Card>
      <CardHeader
        icon="zap"
        title={info.name}
        description={c ? <>{where}{c.projects.length ? ` · ${c.projects.join(", ")}` : ""}</> : `Not connected · ${info.tools}`}
        action={c ? <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11.5px] font-medium", c.lastError ? "bg-red-50 text-red-700" : "bg-emerald-50 text-emerald-700")}><span className={cn("h-1.5 w-1.5 rounded-full", c.lastError ? "bg-red-500" : "bg-emerald-500")} />{c.lastError ? "Problem" : "Connected"}</span> : admin && !editing ? <Button icon="plus" onClick={() => setEditing(true)}>Connect</Button> : undefined}
      />
      {c && !editing && (
        <div className="space-y-2 px-5 pb-4 text-[12.5px] text-slate-600">
          <p>{c.runs} matched run{c.runs === 1 ? "" : "s"} cached · {c.lastSyncAt ? `checked ${ago(c.lastSyncAt)}` : "not checked yet"}</p>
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
          {info.url && <Field label={info.url.label}><input value={form.baseUrl} onChange={(e) => setForm({ ...form, baseUrl: e.target.value })} placeholder={info.url.hint} className={input} /></Field>}
          {info.user && <Field label={provider === "aws" && c ? `${info.user.label} (leave empty to keep ${c.username})` : info.user.label}><input value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} placeholder={info.user.hint} autoComplete="off" spellCheck={false} className={cn(input, "font-mono")} /></Field>}
          {info.region && (
            <Field label="Region">
              <select value={form.region} onChange={(e) => setForm({ ...form, region: e.target.value })} className={cn(input, "bg-white")}>
                {REGIONS.map((r) => <option key={r} value={r}>{r}</option>)}
              </select>
            </Field>
          )}
          <Field label={c ? `${info.secret} (leave empty to keep the current one)` : info.secret}><input type="password" value={form.secret} onChange={(e) => setForm({ ...form, secret: e.target.value })} autoComplete="new-password" className={input} /></Field>
          {info.projects && <Field label={info.projects.label}><input value={form.projects} onChange={(e) => setForm({ ...form, projects: e.target.value })} placeholder={info.projects.hint} className={input} /></Field>}
          <p className="text-slate-500 md:col-span-2">{info.help} Credentials are encrypted and never shown again.</p>
          <div className="flex items-center gap-2 md:col-span-2">
            <Button type="submit" variant="primary" icon="check" disabled={state.busy}>{state.busy ? "Saving…" : c ? "Save and test" : `Connect ${info.name}`}</Button>
            <Button onClick={() => setEditing(false)}>Cancel</Button>
          </div>
        </form>
      )}
      {provider === "aws" && (editing || !c) && (
        <details className="mx-5 mb-4 rounded-md bg-slate-50 ring-1 ring-inset ring-slate-200" open={editing}>
          <summary className="cursor-pointer px-3 py-2 text-[12.5px] font-medium text-slate-700">Read-only IAM policy for Release Steward</summary>
          <div className="border-t border-slate-200 px-3 py-2">
            <div className="mb-2 flex items-center justify-between gap-2 text-[12px] text-slate-500">
              <span>IAM → Policies → Create policy → JSON. Attach it to the user that owns the access key.</span>
              <Button icon={copied ? "check" : "file"} onClick={copy}>{copied ? "Copied" : "Copy"}</Button>
            </div>
            <pre className="max-h-72 overflow-auto rounded bg-white p-2 font-mono text-[11.5px] leading-relaxed text-slate-700 ring-1 ring-inset ring-slate-200">{awsPolicy}</pre>
          </div>
        </details>
      )}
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
