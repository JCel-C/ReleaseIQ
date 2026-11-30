"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { cn } from "@/lib/format";
import type { PolicyMode } from "@/lib/governance/policies";
import { Button } from "../ui/primitives";

/** Browser event fired after an approval or policy change, so the sidebar and bell update at once. */
export const GOVERNANCE_CHANGED = "releaseiq:governance-changed";

/** Approve / Reject one approval request, with an optional (approve) or required (reject) comment. */
export function ApprovalActions({ id, role, selfApproval }: { id: number; role: string; selfApproval?: boolean }) {
  const router = useRouter();
  const [mode, setMode] = useState<"idle" | "approve" | "reject">("idle");
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const submit = async () => {
    setBusy(true);
    setErr(null);
    const r = await fetch(`/api/governance/approvals/${id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ decision: mode === "approve" ? "approved" : "rejected", comment }) }).catch(() => null);
    setBusy(false);
    if (!r?.ok) {
      setErr(((await r?.json().catch(() => null)) as { error?: string } | null)?.error ?? "Could not save the decision");
      return;
    }
    setMode("idle");
    setComment("");
    router.refresh();
    window.dispatchEvent(new Event(GOVERNANCE_CHANGED));
  };
  if (mode === "idle")
    return (
      <div className="flex items-center gap-1.5">
        <Button variant="primary" icon="check" onClick={() => setMode("approve")}>Approve</Button>
        <Button icon="x" onClick={() => setMode("reject")}>Reject</Button>
      </div>
    );
  return (
    <div className="w-full space-y-2 rounded-md bg-slate-50 p-2.5 ring-1 ring-inset ring-slate-200">
      <div className="text-[12px] font-medium text-slate-700">{mode === "approve" ? `Approve as ${role}` : `Reject as ${role}`}</div>
      {selfApproval && mode === "approve" && <p className="text-[12px] text-amber-800">You are the author of this change. Approving it yourself will be flagged by the segregation-of-duties policy and recorded in the audit log.</p>}
      <textarea value={comment} onChange={(e) => setComment(e.target.value)} rows={2} placeholder={mode === "approve" ? "Comment (optional), e.g. conditions checked" : "Reason (required)"} className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-[13px] outline-none focus:border-azure-500" />
      {err && <p className="text-[12px] text-red-600">{err}</p>}
      <div className="flex gap-1.5">
        <Button variant={mode === "approve" ? "primary" : "secondary"} onClick={submit} disabled={busy || (mode === "reject" && !comment.trim())}>{busy ? "Saving…" : mode === "approve" ? "Confirm approval" : "Confirm rejection"}</Button>
        <Button onClick={() => { setMode("idle"); setErr(null); }}>Cancel</Button>
      </div>
    </div>
  );
}

/** Mode + thresholds editor for one policy. */
export function PolicyEditor({ policyKey, mode, params, defs }: { policyKey: string; mode: PolicyMode; params: Record<string, number>; defs: { key: string; label: string; min: number; max: number; unit?: string }[] }) {
  const router = useRouter();
  const [m, setM] = useState<PolicyMode>(mode);
  const [p, setP] = useState<Record<string, number>>(params);
  const [state, setState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const dirty = m !== mode || defs.some((d) => p[d.key] !== params[d.key]);
  const save = async (nextMode = m) => {
    setState("saving");
    const r = await fetch("/api/governance/policies", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: policyKey, mode: nextMode, params: p }) }).catch(() => null);
    setState(r?.ok ? "saved" : "error");
    if (r?.ok) {
      router.refresh();
      window.dispatchEvent(new Event(GOVERNANCE_CHANGED));
      setTimeout(() => setState("idle"), 2000);
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-3">
      <div className="inline-flex overflow-hidden rounded-md ring-1 ring-inset ring-slate-300">
        {(["block", "warn", "off"] as PolicyMode[]).map((x) => (
          <button
            key={x}
            onClick={() => {
              setM(x);
              if (!defs.length) void save(x);
            }}
            className={cn("px-2.5 py-1 text-[12px] font-medium capitalize", m === x ? (x === "block" ? "bg-red-600 text-white" : x === "warn" ? "bg-amber-500 text-white" : "bg-slate-600 text-white") : "bg-white text-slate-600 hover:bg-slate-50")}
          >
            {x}
          </button>
        ))}
      </div>
      {defs.map((d) => (
        <label key={d.key} className="flex items-center gap-1.5 text-[12px] text-slate-600">
          {d.label}
          <input type="number" min={d.min} max={d.max} value={p[d.key] ?? ""} onChange={(e) => setP({ ...p, [d.key]: Number(e.target.value) })} className="w-16 rounded border border-slate-300 px-1.5 py-0.5 text-right tabular-nums outline-none focus:border-azure-500" />
          {d.unit && <span className="text-slate-400">{d.unit}</span>}
        </label>
      ))}
      {defs.length > 0 && <Button onClick={() => save()} disabled={!dirty || state === "saving"}>{state === "saving" ? "Saving…" : "Save"}</Button>}
      {state === "saved" && <span className="text-[12px] text-emerald-600">Saved · re-evaluated</span>}
      {state === "error" && <span className="text-[12px] text-red-600">Could not save</span>}
    </div>
  );
}
