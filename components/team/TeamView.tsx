"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { cn } from "@/lib/format";
import type { EntraSettingsView } from "@/lib/entra/store";
import type { TeamMember } from "@/lib/team";
import { ago } from "../live/parts";
import { EntraSettingsCard } from "./EntraSettings";
import { GOVERNANCE_CHANGED } from "../governance/actions";
import { Icon } from "../ui/Icon";
import { Button, Card, CardHeader } from "../ui/primitives";

type Me = { login: string; admin: boolean; isOwner: boolean };

/** People, their approval roles and admin rights. Admins edit; everyone else reads. */
export function TeamView({ members, roles, me, entra, redirectUri }: { members: TeamMember[]; roles: string[]; me: Me; entra: EntraSettingsView | null; redirectUri: string }) {
  const uncovered = roles.filter((r) => !members.some((m) => m.roles.includes(r)));
  return (
    <div className="mx-auto max-w-[1100px] space-y-5 px-4 py-5 sm:px-6">
      {!me.admin && (
        <div className="flex items-start gap-2 rounded-lg bg-slate-50 px-4 py-3 text-[13px] text-slate-600 ring-1 ring-inset ring-slate-200">
          <Icon name="shield" className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
          Only workspace admins can change the team. Your roles: {members.find((m) => m.login.toLowerCase() === me.login.toLowerCase())?.roles.join(", ") || "none yet"}.
        </div>
      )}
      {uncovered.length > 0 && (
        <div className="flex items-start gap-2 rounded-lg bg-amber-50 px-4 py-3 text-[13px] text-amber-900 ring-1 ring-inset ring-amber-200">
          <Icon name="alert" className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <span>Nobody holds {uncovered.length === 1 ? "this role" : "these roles"} yet, so approvals for {uncovered.length === 1 ? "it" : "them"} can&apos;t be given: <strong>{uncovered.join(", ")}</strong>.</span>
        </div>
      )}

      <Card>
        <CardHeader icon="users" title="People and roles" description="Approve / Reject only appears for the roles a person holds. Admins can connect repositories, change policies and manage the team." />
        <ul className="divide-y divide-slate-100">
          {members.map((m) => (
            <MemberRow key={`${m.id}-${m.login}`} m={m} roles={roles} me={me} />
          ))}
        </ul>
      </Card>

      {me.admin && <AddMember roles={roles} entra={!!entra} />}
      {me.admin && <EntraSettingsCard settings={entra} redirectUri={redirectUri} />}

      <Card className="px-5 py-4 text-[12.5px] leading-relaxed text-slate-600">
        <div className="mb-1 font-medium text-slate-900">How people join</div>
        <p><strong>By work email (recommended):</strong> Release Steward looks the person up in your Microsoft Entra directory and only adds them if their account exists and is enabled. They get a welcome email from your Microsoft 365 mailbox with their role and a sign-in link, and sign in with Microsoft. Release Steward checks it&apos;s the same Entra account that was added.</p>
        <p className="mt-1.5"><strong>By GitHub username:</strong> for developers. They sign in with their own GitHub account.</p>
        <p className="mt-1.5">Either way, they land in this workspace with the roles you gave them, every decision is recorded in the audit log under their name, and removing someone ends their access straight away.</p>
      </Card>
    </div>
  );
}

function MemberRow({ m, roles, me }: { m: TeamMember; roles: string[]; me: Me }) {
  const router = useRouter();
  const [edit, setEdit] = useState(false);
  const [sel, setSel] = useState<string[]>(m.roles);
  const [admin, setAdmin] = useState(m.admin);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const isMe = m.login.toLowerCase() === me.login.toLowerCase();

  const [note, setNote] = useState<string | null>(null);
  const post = async (what: "welcome" | "verify" | "reset-mfa") => {
    setBusy(true);
    setErr(null);
    setNote(null);
    const r = await fetch(`/api/team/${m.id}/${what}`, { method: "POST" }).catch(() => null);
    const b = (await r?.json().catch(() => null)) as { error?: string; sent?: boolean; member?: TeamMember } | null;
    setBusy(false);
    if (!r?.ok) setErr(b?.error ?? "Couldn't reach Microsoft Entra");
    else if (what === "welcome") (b?.sent ? setNote(`Welcome email sent to ${m.entra?.email}.`) : setErr(`Email failed: ${(b as { error?: string })?.error ?? "unknown error"}`));
    else setNote(what === "verify" ? "Checked in Microsoft Entra." : "Multi-factor authentication reset. They'll set up a new authenticator app at their next login.");
    router.refresh();
  };
  const call = async (method: "PATCH" | "DELETE", body?: unknown) => {
    setBusy(true);
    setErr(null);
    const r = await fetch(`/api/team/${m.id}`, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined }).catch(() => null);
    setBusy(false);
    if (!r?.ok) {
      setErr(((await r?.json().catch(() => null)) as { error?: string } | null)?.error ?? "Couldn't save the change");
      return false;
    }
    setEdit(false);
    router.refresh();
    window.dispatchEvent(new Event(GOVERNANCE_CHANGED));
    return true;
  };

  return (
    <li className="px-5 py-3.5">
      <div className="flex flex-wrap items-start gap-3">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full bg-azure-100 text-[12px] font-semibold text-azure-800">
          {m.avatarUrl ? <img src={m.avatarUrl} alt="" className="h-full w-full object-cover" /> : m.login.slice(0, 2).toUpperCase()}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2 text-[13.5px]">
            <span className="font-medium text-slate-900">{m.name || m.login}</span>
            <span className="text-slate-400">{m.entra ? m.entra.email : `@${m.login}`}</span>
            {m.isOwner && <Tag className="bg-navy-900 text-white">Owner</Tag>}
            {!m.isOwner && m.admin && <Tag className="bg-azure-50 text-azure-700 ring-1 ring-inset ring-azure-200">Admin</Tag>}
            {isMe && <Tag className="bg-slate-100 text-slate-600">You</Tag>}
            {m.entra && (m.entra.enabled ? <Tag className="bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-200">Confirmed in Microsoft Entra</Tag> : <Tag className="bg-red-50 text-red-700 ring-1 ring-inset ring-red-200">Disabled in Microsoft Entra</Tag>)}
            {m.entra?.guest && <Tag className="bg-slate-100 text-slate-600">Guest</Tag>}
            {m.mfa && <Tag className="bg-slate-50 text-slate-600 ring-1 ring-inset ring-slate-200">Authenticator app set up</Tag>}
            {!m.joined && <Tag className="bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-200">Hasn&apos;t signed in yet</Tag>}
          </div>
          {m.entra && (
            <div className="mt-0.5 text-[12px] text-slate-500">
              {[m.entra.jobTitle, m.entra.department].filter(Boolean).join(" · ") || "No job title in Entra"}
              {" · "}checked {ago(m.entra.verifiedAt)}
              {m.entra.signedInAt ? ` · signed in with Microsoft ${ago(m.entra.signedInAt)}` : ""}
              {" · "}
              {m.entra.welcomeSentAt ? <span className="text-emerald-700">welcome email sent {ago(m.entra.welcomeSentAt)}</span> : m.entra.welcomeError ? <span className="text-red-600" title={m.entra.welcomeError}>welcome email failed: {m.entra.welcomeError}</span> : <span>welcome email not sent</span>}
            </div>
          )}
          {!edit ? (
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {m.roles.length ? m.roles.map((r) => <Tag key={r} className="bg-white text-slate-700 ring-1 ring-inset ring-slate-300">{r}</Tag>) : <span className="text-[12px] text-slate-400">No approval roles: can view, not approve</span>}
            </div>
          ) : (
            <div className="mt-2 space-y-2">
              <RolePicker roles={roles} value={sel} onChange={setSel} />
              {!m.isOwner && (
                <label className="flex items-center gap-2 text-[12.5px] text-slate-700">
                  <input type="checkbox" checked={admin} onChange={(e) => setAdmin(e.target.checked)} className="h-3.5 w-3.5 accent-azure-600" />
                  Admin: can connect repositories, change policies and manage the team
                </label>
              )}
              {err && <p className="text-[12px] text-red-600">{err}</p>}
              <div className="flex gap-1.5">
                <Button variant="primary" onClick={() => call("PATCH", { roles: sel, admin })} disabled={busy}>{busy ? "Saving…" : "Save"}</Button>
                <Button onClick={() => { setEdit(false); setSel(m.roles); setAdmin(m.admin); setErr(null); }}>Cancel</Button>
              </div>
            </div>
          )}
        </div>
        {me.admin && !edit && (
          <div className="flex flex-wrap items-center gap-1.5">
            <Button icon="settings" onClick={() => setEdit(true)}>Edit roles</Button>
            {m.entra && <Button icon="send" onClick={() => post("welcome")} disabled={busy}>{m.entra.welcomeSentAt ? "Resend email" : "Send email"}</Button>}
            {m.entra && <Button icon="refresh" onClick={() => post("verify")} disabled={busy}>Check in Entra</Button>}
            {!m.isOwner && !isMe && m.mfa && <Button icon="shield" onClick={() => { if (window.confirm(`Reset multi-factor authentication for ${m.name || m.login}? Their authenticator app and recovery codes stop working, they're logged out, and they set up a new app at their next login.`)) post("reset-mfa"); }} disabled={busy}>Reset MFA</Button>}
            {!m.isOwner && (
              <Button icon="x" onClick={() => { if (window.confirm(`Remove ${m.name || m.login} from the team? Their access ends straight away.`)) call("DELETE"); }} disabled={busy}>
                Remove
              </Button>
            )}
          </div>
        )}
      </div>
      {err && !edit && <p className="mt-1 text-[12px] text-red-600">{err}</p>}
      {note && !edit && <p className="mt-1 text-[12px] text-emerald-700">{note}</p>}
    </li>
  );
}

function AddMember({ roles, entra }: { roles: string[]; entra: boolean }) {
  const router = useRouter();
  const [mode, setMode] = useState<"email" | "github">(entra ? "email" : "github");
  const [who, setWho] = useState("");
  const [sel, setSel] = useState<string[]>([]);
  const [admin, setAdmin] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const submit = async () => {
    setBusy(true);
    setMsg(null);
    const payload = mode === "email" ? { email: who.trim(), roles: sel, admin } : { login: who.trim(), roles: sel, admin };
    const r = await fetch("/api/team", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) }).catch(() => null);
    setBusy(false);
    const body = (await r?.json().catch(() => null)) as { error?: string; member?: TeamMember; welcome?: { sent: boolean; error: string | null } } | null;
    if (!r?.ok) return setMsg({ ok: false, text: body?.error ?? "Couldn't add them" });
    if (mode === "email") {
      const e = body?.member?.entra;
      const who2 = `${e?.displayName ?? who}${e?.jobTitle ? ` (${e.jobTitle})` : ""}`;
      setMsg(body?.welcome?.sent ? { ok: true, text: `Confirmed in Microsoft Entra and added: ${who2}. Welcome email sent to ${e?.email}.` } : { ok: false, text: `Confirmed in Microsoft Entra and added: ${who2}, but the welcome email failed: ${body?.welcome?.error}. Fix it below and use "Send email" on their row.` });
    } else setMsg({ ok: true, text: `Added ${who.replace(/^@/, "")}. Send them the Release Steward link so they can sign in with GitHub.` });
    setWho("");
    setSel([]);
    setAdmin(false);
    router.refresh();
    window.dispatchEvent(new Event(GOVERNANCE_CHANGED));
  };
  return (
    <Card>
      <CardHeader icon="plus" title="Add a person" description={mode === "email" ? "By work email. Release Steward confirms them in your Microsoft Entra directory, then emails them their role and a sign-in link." : "By GitHub username, for developers who sign in with GitHub."} />
      <form
        className="space-y-3 px-5 pb-5"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <div className="inline-flex rounded-md bg-slate-100 p-0.5 text-[12.5px]" role="tablist" aria-label="Add by">
          {(["email", "github"] as const).map((k) => (
            <button key={k} type="button" role="tab" aria-selected={mode === k} onClick={() => { setMode(k); setMsg(null); setWho(""); }} className={cn("rounded px-3 py-1 font-medium", mode === k ? "bg-white text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-900")}>
              {k === "email" ? "Work email (Microsoft)" : "GitHub username"}
            </button>
          ))}
        </div>
        {mode === "email" && !entra ? (
          <p className="rounded-md bg-amber-50 px-3 py-2 text-[12.5px] text-amber-900 ring-1 ring-inset ring-amber-200">Set up Microsoft Entra ID below first. Release Steward uses it to confirm the person and send the welcome email.</p>
        ) : (
          <>
            <label className="block max-w-sm">
              <span className="text-[12px] font-medium text-slate-700">{mode === "email" ? "Work email" : "GitHub username"}</span>
              <input value={who} onChange={(e) => setWho(e.target.value)} type={mode === "email" ? "email" : "text"} placeholder={mode === "email" ? "e.g. thandi@contoso.com" : "e.g. octocat"} autoComplete="off" className="mt-1 h-9 w-full rounded-md border border-slate-300 px-2.5 text-[13px] outline-none focus:border-azure-500 focus:ring-2 focus:ring-azure-100" />
            </label>
            <div>
              <span className="text-[12px] font-medium text-slate-700">Approval roles</span>
              <div className="mt-1"><RolePicker roles={roles} value={sel} onChange={setSel} /></div>
            </div>
            <label className="flex items-center gap-2 text-[12.5px] text-slate-700">
              <input type="checkbox" checked={admin} onChange={(e) => setAdmin(e.target.checked)} className="h-3.5 w-3.5 accent-azure-600" />
              Admin: can connect repositories, change policies and manage the team
            </label>
            {msg && <p className={cn("text-[12.5px]", msg.ok ? "text-emerald-700" : "text-red-600")}>{msg.text}</p>}
            <Button type="submit" variant="primary" icon="plus" disabled={busy || !who.trim()}>{busy ? (mode === "email" ? "Checking Microsoft Entra…" : "Adding…") : mode === "email" ? "Check and add" : "Add to team"}</Button>
          </>
        )}
      </form>
    </Card>
  );
}

function RolePicker({ roles, value, onChange }: { roles: string[]; value: string[]; onChange: (v: string[]) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5" role="group" aria-label="Approval roles">
      {roles.map((r) => {
        const on = value.includes(r);
        return (
          <button
            key={r}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(on ? value.filter((x) => x !== r) : [...value, r])}
            className={cn("inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[12px] font-medium ring-1 ring-inset transition-colors", on ? "bg-azure-600 text-white ring-azure-600" : "bg-white text-slate-600 ring-slate-300 hover:bg-slate-50")}
          >
            {on && <Icon name="check" className="h-3 w-3" strokeWidth={3} />}
            {r}
          </button>
        );
      })}
    </div>
  );
}

const Tag = ({ className, children }: { className?: string; children: React.ReactNode }) => <span className={cn("inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium", className)}>{children}</span>;
