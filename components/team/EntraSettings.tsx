"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { cn } from "@/lib/format";
import type { EntraSettingsView } from "@/lib/entra/store";
import { ago } from "../live/parts";
import { Icon } from "../ui/Icon";
import { Button, Card, CardHeader } from "../ui/primitives";

const input = "h-9 w-full rounded-md border border-slate-300 px-2.5 text-[13px] outline-none focus:border-azure-500 focus:ring-2 focus:ring-azure-100";

/** The workspace's Microsoft Entra app registration: look people up, sign them in, send the welcome email. */
export function EntraSettingsCard({ settings: s, redirectUri }: { settings: EntraSettingsView | null; redirectUri: string }) {
  const router = useRouter();
  const [editing, setEditing] = useState(!s);
  const [form, setForm] = useState({ tenant: s?.tenant ?? "", clientId: s?.clientId ?? "", secret: "", sender: s?.sender ?? "" });
  const [testTo, setTestTo] = useState("");
  const [state, setState] = useState<{ busy?: boolean; ok?: boolean; text?: string }>({});
  const [copied, setCopied] = useState(false);

  const test = async (sendTo?: string) => {
    setState({ busy: true });
    const r = await fetch("/api/team/entra/test", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sendTo }) }).catch(() => null);
    const b = (await r?.json().catch(() => null)) as { ok?: boolean; detail?: string; error?: string } | null;
    setState({ ok: !!b?.ok, text: b?.detail ?? b?.error ?? "Test failed" });
    router.refresh();
  };
  const save = async () => {
    setState({ busy: true });
    const r = await fetch("/api/team/entra", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...form, secret: form.secret || undefined }) }).catch(() => null);
    const b = (await r?.json().catch(() => null)) as { error?: string } | null;
    if (!r?.ok) return setState({ ok: false, text: b?.error ?? "Couldn't save" });
    setForm((f) => ({ ...f, secret: "" }));
    setEditing(false);
    router.refresh();
    await test();
  };
  const remove = async () => {
    if (!window.confirm("Disconnect Microsoft Entra ID? People added by work email can't sign in until it's set up again.")) return;
    await fetch("/api/team/entra", { method: "DELETE" }).catch(() => null);
    setEditing(true);
    setState({});
    router.refresh();
  };
  const copy = async () => {
    await navigator.clipboard?.writeText(redirectUri).catch(() => null);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <Card>
      <CardHeader
        icon="shield"
        title="Microsoft Entra ID"
        description={s ? <>Tenant {s.tenantId ?? s.tenant} · welcome emails from {s.sender}</> : "Confirm people against your directory, let them sign in with Microsoft, and send welcome emails from your Microsoft 365 mailbox"}
        action={s ? <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11.5px] font-medium", s.lastError ? "bg-red-50 text-red-700" : "bg-emerald-50 text-emerald-700")}><span className={cn("h-1.5 w-1.5 rounded-full", s.lastError ? "bg-red-500" : "bg-emerald-500")} />{s.lastError ? "Problem" : "Connected"}</span> : undefined}
      />
      {s && !editing && (
        <div className="space-y-2.5 px-5 pb-4 text-[12.5px] text-slate-600">
          <p>Application (client) ID <span className="font-mono">{s.clientId}</span> · {s.lastTestAt ? `checked ${ago(s.lastTestAt)}` : "not checked yet"} · saved by {s.updatedBy}</p>
          {s.lastError && <p className="rounded-md bg-red-50 px-3 py-2 text-red-700 ring-1 ring-inset ring-red-200">{s.lastError}</p>}
          <div className="flex flex-wrap items-center gap-1.5">
            <Button icon="check" onClick={() => test()} disabled={state.busy}>Test connection</Button>
            <Button icon="settings" onClick={() => setEditing(true)}>Edit</Button>
            <Button icon="x" onClick={remove}>Disconnect</Button>
          </div>
          <form className="flex flex-wrap items-center gap-1.5 pt-1" onSubmit={(e) => { e.preventDefault(); test(testTo); }}>
            <input value={testTo} onChange={(e) => setTestTo(e.target.value)} type="email" placeholder="you@company.com" aria-label="Send a test email to" className={cn(input, "max-w-xs")} />
            <Button type="submit" icon="send" disabled={state.busy || !testTo.trim()}>Send a test email</Button>
          </form>
        </div>
      )}
      {editing && (
        <div className="px-5 pb-5">
          <ol className="mb-4 space-y-1.5 rounded-md bg-slate-50 px-4 py-3 text-[12.5px] leading-relaxed text-slate-600 ring-1 ring-inset ring-slate-200">
            <li><strong>1.</strong> Azure portal → <strong>Microsoft Entra ID → App registrations → New registration</strong>. Name it Release Steward, choose <em>Accounts in this organizational directory only</em>.</li>
            <li>
              <strong>2.</strong> Redirect URI: platform <strong>Web</strong>,{" "}
              <code className="break-all rounded bg-white px-1 font-mono text-[11.5px] ring-1 ring-inset ring-slate-200">{redirectUri}</code>{" "}
              <button type="button" onClick={copy} className="font-medium text-azure-700 hover:underline">{copied ? "Copied" : "Copy"}</button>
            </li>
            <li><strong>3.</strong> <strong>API permissions → Add → Microsoft Graph → Application permissions:</strong> <code className="font-mono text-[11.5px]">User.Read.All</code> and <code className="font-mono text-[11.5px]">Mail.Send</code>. Then <strong>Grant admin consent</strong>. (Sign-in uses the default delegated User.Read, openid, profile and email.)</li>
            <li><strong>4.</strong> <strong>Certificates &amp; secrets → New client secret</strong>. Copy the secret <em>value</em>.</li>
            <li><strong>5.</strong> Choose the mailbox welcome emails come from, such as a shared mailbox releasesteward@yourdomain. Your Exchange admin can limit the app to only that mailbox with an application access policy.</li>
          </ol>
          <form className="grid grid-cols-1 gap-3 text-[12.5px] md:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save(); }}>
            <Field label="Directory (tenant) ID or domain"><input value={form.tenant} onChange={(e) => setForm({ ...form, tenant: e.target.value })} placeholder="contoso.com or 00000000-0000-…" autoComplete="off" spellCheck={false} className={cn(input, "font-mono")} /></Field>
            <Field label="Application (client) ID"><input value={form.clientId} onChange={(e) => setForm({ ...form, clientId: e.target.value })} placeholder="00000000-0000-0000-0000-000000000000" autoComplete="off" spellCheck={false} className={cn(input, "font-mono")} /></Field>
            <Field label={s ? "Client secret value (leave empty to keep the current one)" : "Client secret value"}><input type="password" value={form.secret} onChange={(e) => setForm({ ...form, secret: e.target.value })} autoComplete="new-password" className={input} /></Field>
            <Field label="Send welcome emails from"><input type="email" value={form.sender} onChange={(e) => setForm({ ...form, sender: e.target.value })} placeholder="releasesteward@contoso.com" autoComplete="off" className={input} /></Field>
            <p className="text-slate-500 md:col-span-2">The client secret is encrypted and never shown again. Secrets expire, so note the expiry date and update it here before then.</p>
            <div className="flex items-center gap-2 md:col-span-2">
              <Button type="submit" variant="primary" icon="check" disabled={state.busy}>{state.busy ? "Saving…" : s ? "Save and test" : "Connect Microsoft Entra ID"}</Button>
              {s && <Button onClick={() => setEditing(false)}>Cancel</Button>}
            </div>
          </form>
        </div>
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
