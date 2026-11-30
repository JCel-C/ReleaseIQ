"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { cn } from "@/lib/format";
import type { TeamMember } from "@/lib/team";
import { GOVERNANCE_CHANGED } from "../governance/actions";
import { Icon } from "../ui/Icon";
import { Button, Card, CardHeader } from "../ui/primitives";

type Me = { login: string; admin: boolean; isOwner: boolean };

/** People, their approval roles and admin rights. Admins edit; everyone else reads. */
export function TeamView({ members, roles, me }: { members: TeamMember[]; roles: string[]; me: Me }) {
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

      {me.admin && <AddMember roles={roles} />}

      <Card className="px-5 py-4 text-[12.5px] leading-relaxed text-slate-600">
        <div className="mb-1 font-medium text-slate-900">How people join</div>
        Add their GitHub username here, then send them the ReleaseIQ link. They sign in with <strong>their own</strong> GitHub account and land in this workspace with the roles you gave them. Every decision is recorded in the audit log under their name. Removing someone ends their access straight away.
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
            <span className="text-slate-400">@{m.login}</span>
            {m.isOwner && <Tag className="bg-navy-900 text-white">Owner</Tag>}
            {!m.isOwner && m.admin && <Tag className="bg-azure-50 text-azure-700 ring-1 ring-inset ring-azure-200">Admin</Tag>}
            {isMe && <Tag className="bg-slate-100 text-slate-600">You</Tag>}
            {!m.joined && <Tag className="bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-200">Hasn&apos;t signed in yet</Tag>}
          </div>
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
          <div className="flex items-center gap-1.5">
            <Button icon="settings" onClick={() => setEdit(true)}>Edit roles</Button>
            {!m.isOwner && (
              <Button icon="x" onClick={() => { if (window.confirm(`Remove ${m.login} from the team? Their access ends straight away.`)) call("DELETE"); }} disabled={busy}>
                Remove
              </Button>
            )}
          </div>
        )}
      </div>
      {err && !edit && <p className="mt-1 text-[12px] text-red-600">{err}</p>}
    </li>
  );
}

function AddMember({ roles }: { roles: string[] }) {
  const router = useRouter();
  const [login, setLogin] = useState("");
  const [sel, setSel] = useState<string[]>([]);
  const [admin, setAdmin] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const submit = async () => {
    setBusy(true);
    setMsg(null);
    const r = await fetch("/api/team", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ login, roles: sel, admin }) }).catch(() => null);
    setBusy(false);
    const body = (await r?.json().catch(() => null)) as { error?: string } | null;
    if (!r?.ok) return setMsg({ ok: false, text: body?.error ?? "Couldn't add them" });
    setMsg({ ok: true, text: `Added ${login.replace(/^@/, "")}. Send them the ReleaseIQ link so they can sign in with GitHub.` });
    setLogin("");
    setSel([]);
    setAdmin(false);
    router.refresh();
    window.dispatchEvent(new Event(GOVERNANCE_CHANGED));
  };
  return (
    <Card>
      <CardHeader icon="plus" title="Add a person" description="By GitHub username. They don't need to be on GitHub with you, just able to sign in." />
      <form
        className="space-y-3 px-5 pb-5"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <label className="block max-w-sm">
          <span className="text-[12px] font-medium text-slate-700">GitHub username</span>
          <input value={login} onChange={(e) => setLogin(e.target.value)} placeholder="e.g. octocat" autoComplete="off" className="mt-1 h-9 w-full rounded-md border border-slate-300 px-2.5 text-[13px] outline-none focus:border-azure-500 focus:ring-2 focus:ring-azure-100" />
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
        <Button type="submit" variant="primary" icon="plus" disabled={busy || !login.trim()}>{busy ? "Adding…" : "Add to team"}</Button>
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
