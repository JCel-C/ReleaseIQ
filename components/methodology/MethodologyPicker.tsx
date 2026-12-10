"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { describeParams, POLICY_BY_KEY } from "@/lib/governance/policies";
import type { MethodologySummary } from "@/lib/methodology";
import { MethodologyOptions } from "./MethodologyList";
import { GOVERNANCE_CHANGED } from "../governance/actions";
import { Button, Card, CardHeader } from "../ui/primitives";

/** Policies page: pick a delivery methodology, preview its preset, apply it and optionally make it the default. */
export function MethodologyPicker({ current, admin, methodologies }: { current: string | null; admin: boolean; methodologies: MethodologySummary[] }) {
  const byId = new Map(methodologies.map((x) => [x.id, x]));
  const router = useRouter();
  const [id, setId] = useState(current ?? "scrum");
  const [makeDefault, setMakeDefault] = useState(!current);
  const [state, setState] = useState<"idle" | "busy" | "done" | string>("idle");
  const m = byId.get(id) ?? methodologies[0];

  const apply = async () => {
    if (!window.confirm(`Apply the ${m.short} policy preset? It changes the workspace's policies, which every repository shares. Each change is recorded in the audit log.`)) return;
    setState("busy");
    const r = await fetch(`/api/methodologies/${encodeURIComponent(id)}/preset`, { method: "POST" }).catch(() => null);
    if (!r?.ok) return setState(((await r?.json().catch(() => null)) as { error?: string } | null)?.error ?? "Couldn't apply the preset");
    if (makeDefault) await fetch("/api/workspace/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ defaultMethodology: id }) }).catch(() => null);
    setState("done");
    router.refresh();
    window.dispatchEvent(new Event(GOVERNANCE_CHANGED));
  };

  return (
    <Card>
      <CardHeader
        icon="layers"
        title="Delivery methodology"
        description={<>Workspace default: <strong className="font-medium text-slate-700">{current ? byId.get(current)?.name ?? "not set" : "not set"}</strong>. Each repository can have its own on the <Link href="/services" className="font-medium text-azure-700 hover:underline">Services</Link> page or in its .releasesteward.yml. <Link href="/methodologies" className="font-medium text-azure-700 hover:underline">About methodologies</Link></>}
      />
      {admin ? (
        <div className="space-y-3 px-5 pb-5">
          <label className="block max-w-sm">
            <span className="text-[12px] font-medium text-slate-700">Methodology</span>
            <select value={id} onChange={(e) => { setId(e.target.value); setState("idle"); }} aria-label="Methodology" className="mt-1 h-9 w-full rounded-md border border-slate-300 bg-white px-2 text-[13px]">
              <MethodologyOptions list={methodologies} />
            </select>
          </label>
          <p className="text-[12.5px] text-slate-600">{m.summary}</p>
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Its preset sets</div>
            <ul className="mt-1.5 flex flex-wrap gap-1.5">
              {m.preset.map((p) => (
                <li key={p.key} className="rounded-md bg-slate-50 px-2 py-0.5 text-[11.5px] text-slate-600 ring-1 ring-inset ring-slate-200">
                  {POLICY_BY_KEY.get(p.key)?.name}: <strong className="font-medium">{p.mode}</strong>
                  {p.params && Object.keys(p.params).length ? ` (${describeParams(p.key, p.params)})` : ""}
                </li>
              ))}
            </ul>
          </div>
          <label className="flex items-center gap-2 text-[12.5px] text-slate-700">
            <input type="checkbox" checked={makeDefault} onChange={(e) => setMakeDefault(e.target.checked)} className="h-3.5 w-3.5 accent-azure-600" />
            Also make {m.short} the workspace default methodology
          </label>
          <div className="flex items-center gap-2">
            <Button variant="primary" icon="shield" onClick={apply} disabled={state === "busy"}>{state === "busy" ? "Applying…" : `Apply ${m.short} preset`}</Button>
            {state === "done" && <span className="text-[12px] text-emerald-700">Applied. The policies below are updated.</span>}
            {state !== "idle" && state !== "busy" && state !== "done" && <span className="text-[12px] text-red-600">{state}</span>}
          </div>
        </div>
      ) : (
        <p className="px-5 pb-5 text-[12.5px] text-slate-500">Only workspace admins can change the methodology or apply its preset.</p>
      )}
    </Card>
  );
}
