"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { GOVERNANCE_CHANGED } from "../governance/actions";
import { Button } from "../ui/primitives";

/** Admins: replace the workspace's policy settings with a methodology's preset (each change is audited). */
export function ApplyPreset({ id, name }: { id: string; name: string }) {
  const router = useRouter();
  const [state, setState] = useState<"idle" | "busy" | "done" | string>("idle");
  const apply = async () => {
    if (!window.confirm(`Apply the ${name} policy preset? It changes the workspace's policies (shared by every repository). Each change is recorded in the audit log.`)) return;
    setState("busy");
    const r = await fetch(`/api/methodologies/${encodeURIComponent(id)}/preset`, { method: "POST" }).catch(() => null);
    if (!r?.ok) return setState(((await r?.json().catch(() => null)) as { error?: string } | null)?.error ?? "Couldn't apply the preset");
    setState("done");
    router.refresh();
    window.dispatchEvent(new Event(GOVERNANCE_CHANGED));
  };
  return (
    <span className="inline-flex items-center gap-2">
      <Button icon="shield" onClick={apply} disabled={state === "busy"}>{state === "busy" ? "Applying…" : "Apply policy preset"}</Button>
      {state === "done" && <span className="text-[12px] text-emerald-700">Applied. See Policies.</span>}
      {state !== "idle" && state !== "busy" && state !== "done" && <span className="text-[12px] text-red-600">{state}</span>}
    </span>
  );
}
