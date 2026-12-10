"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { cn } from "@/lib/format";
import type { AiState } from "@/lib/assistant/types";
import { Badge, Button, Card, CardHeader } from "../ui/primitives";

/** Turn AI analysis (Claude) on or off for the organisation. Off by default: it sends change records to Anthropic. */
export function AiSettings({ state, admin }: { state: AiState; admin: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const toggle = async () => {
    setBusy(true);
    setMsg(null);
    const r = await fetch("/api/workspace/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ aiEnabled: !state.enabled }) }).catch(() => null);
    const b = (await r?.json().catch(() => null)) as { error?: string } | null;
    setBusy(false);
    if (!r?.ok) return setMsg({ ok: false, text: b?.error ?? "Couldn't save" });
    setMsg({ ok: true, text: state.enabled ? "AI analysis turned off." : "AI analysis turned on. Open any release or pull request to write a brief." });
    router.refresh();
  };
  return (
    <Card>
      <div id="ai" />
      <CardHeader
        icon="sparkles"
        title={<span className="flex items-center gap-2">AI analysis <Badge className={state.enabled ? "bg-emerald-50 text-emerald-700 ring-emerald-600/20" : "bg-slate-50 text-slate-600 ring-slate-300"}>{state.enabled ? "On" : "Off"}</Badge></span>}
        description="Claude writes a brief for each release or pull request and answers questions about it, from what Release Steward already knows: risk factors, work items, pipelines, policies, approvals and similar past releases."
      />
      <div className="space-y-3 px-5 pb-5 pt-3 text-[13px] text-slate-700">
        <ul className="list-disc space-y-1 pl-5 text-slate-600">
          <li>When it&apos;s on, the record of the change you ask about (titles, work item names, results, people&apos;s GitHub usernames) is sent to Anthropic, which processes it in the United States. No source code is sent.</li>
          <li>Anthropic doesn&apos;t train its models on it. Release Steward keeps each brief and answer with your organisation&apos;s data, and every request is in the audit log.</li>
          <li>It only explains and advises. Risk scores, recommendations, policy results and approvals never depend on it.</li>
        </ul>
        {!state.configured && <p className="rounded-md bg-amber-50 px-3 py-2 text-amber-800 ring-1 ring-inset ring-amber-600/20">AI isn&apos;t set up on this server yet: whoever runs Release Steward needs to add an Anthropic API key.</p>}
        {state.configured && <p className="text-[12px] text-slate-500">{state.usedToday} of {state.dailyLimit} requests used today · model {state.model}</p>}
        {admin ? (
          <Button variant={state.enabled ? "secondary" : "ai"} icon="sparkles" disabled={busy} onClick={toggle}>{busy ? "Saving…" : state.enabled ? "Turn AI analysis off" : "Turn AI analysis on"}</Button>
        ) : (
          <p className="text-[12px] text-slate-500">Only admins can change this.</p>
        )}
        {msg && <p role="status" className={cn("rounded-md px-3 py-2 ring-1 ring-inset", msg.ok ? "bg-emerald-50 text-emerald-800 ring-emerald-200" : "bg-red-50 text-red-700 ring-red-200")}>{msg.text}</p>}
      </div>
    </Card>
  );
}
