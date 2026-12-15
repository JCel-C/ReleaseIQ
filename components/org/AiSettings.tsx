"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { cn } from "@/lib/format";
import { AI_PROVIDERS, DEFAULT_DAILY_LIMIT, MAX_DAILY_LIMIT, providerInfo, type AiProviderId } from "@/lib/assistant/providers";
import type { AiState } from "@/lib/assistant/types";
import { Badge, Button, Card, CardHeader } from "../ui/primitives";

const input = "h-9 w-full rounded-md border border-slate-300 bg-white px-2.5 text-[13px] outline-none focus:border-azure-500 focus:ring-2 focus:ring-azure-100";

function Field({ label, help, children }: { label: string; help?: React.ReactNode; children: React.ReactNode }) {
  return (
    <label className="grid gap-1 text-[12.5px] font-medium text-slate-700">
      {label}
      {children}
      {help && <span className="text-[11.5px] font-normal text-slate-500">{help}</span>}
    </label>
  );
}

/**
 * AI analysis for the organisation: its own provider and key (Anthropic, OpenAI or Azure OpenAI), and the
 * on/off switch. Release Steward has no key of its own for customers: each organisation pays its provider.
 */
export function AiSettings({ state, admin }: { state: AiState; admin: boolean }) {
  const router = useRouter();
  const p = state.provider;
  const [provider, setProvider] = useState<AiProviderId>(p?.provider ?? "anthropic");
  const [form, setForm] = useState({ apiKey: "", model: p?.model ?? "", endpoint: p?.endpoint ?? "", dailyLimit: String(p?.dailyLimit ?? DEFAULT_DAILY_LIMIT) });
  const [busy, setBusy] = useState<"save" | "remove" | "toggle" | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const info = providerInfo(provider)!;
  const sameProvider = p?.provider === provider;
  const processing = providerInfo(p?.provider)?.processing ?? "the AI provider your organisation chooses";

  const call = async (method: "PUT" | "DELETE", body?: unknown) => {
    const r = await fetch("/api/org/ai", { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined }).catch(() => null);
    const b = (await r?.json().catch(() => null)) as { error?: string } | null;
    return { ok: !!r?.ok, error: b?.error ?? "Couldn't save. Try again." };
  };
  const save = async () => {
    setBusy("save");
    setMsg(null);
    const r = await call("PUT", { provider, apiKey: form.apiKey, model: form.model, endpoint: form.endpoint, dailyLimit: form.dailyLimit });
    setBusy(null);
    if (!r.ok) return setMsg({ ok: false, text: r.error });
    setForm((f) => ({ ...f, apiKey: "" }));
    setMsg({ ok: true, text: `Saved. The test call to ${info.short} worked.${state.enabled ? "" : " Turn AI analysis on below to start using it."}` });
    router.refresh();
  };
  const remove = async () => {
    if (!confirm("Remove your organisation's AI key? AI analysis stops until an admin adds one again.")) return;
    setBusy("remove");
    setMsg(null);
    const r = await call("DELETE");
    setBusy(null);
    if (!r.ok) return setMsg({ ok: false, text: r.error });
    setMsg({ ok: true, text: "Key removed." });
    router.refresh();
  };
  const toggle = async () => {
    setBusy("toggle");
    setMsg(null);
    const r = await fetch("/api/workspace/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ aiEnabled: !state.enabled }) }).catch(() => null);
    const b = (await r?.json().catch(() => null)) as { error?: string } | null;
    setBusy(null);
    if (!r?.ok) return setMsg({ ok: false, text: b?.error ?? "Couldn't save" });
    setMsg({ ok: true, text: state.enabled ? "AI analysis turned off." : "AI analysis turned on. Open any release or pull request to write a brief." });
    router.refresh();
  };

  return (
    <Card>
      <div id="ai" />
      <CardHeader
        icon="sparkles"
        title={<span className="flex items-center gap-2">AI analysis <Badge className={state.enabled && state.configured ? "bg-emerald-50 text-emerald-700 ring-emerald-600/20" : "bg-slate-50 text-slate-600 ring-slate-300"}>{state.enabled && state.configured ? "On" : "Off"}</Badge></span>}
        description="Steward writes a brief for each release or pull request and answers questions about it, from what Release Steward already knows: risk factors, work items, pipelines, policies, approvals and similar past releases. It uses your organisation's own AI provider and key, so the usage is billed to your account with that provider."
      />
      <div className="space-y-4 px-5 pb-5 pt-3 text-[13px] text-slate-700">
        <ul className="list-disc space-y-1 pl-5 text-slate-600">
          <li>When it&apos;s on, the record of the change someone asks about (titles, work item names, results, people&apos;s GitHub usernames) is sent to {processing}, under your organisation&apos;s own agreement with that provider. No source code is sent.</li>
          <li>Release Steward keeps each brief and answer with your organisation&apos;s data, and every request is in the audit log. Your key is encrypted, never shown again and left out of data exports.</li>
          <li>It only explains and advises. Risk scores, recommendations, policy results and approvals never depend on it.</li>
        </ul>

        {p ? (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg bg-slate-50 px-3 py-2 text-[12.5px] ring-1 ring-inset ring-slate-200">
            <span><strong className="font-semibold text-slate-900">{p.providerName}</strong> · {p.provider === "azure" ? "deployment" : "model"} {p.model}</span>
            <span className="text-slate-500">key ending …{p.keyHint}</span>
            <span className="text-slate-500">{state.usedToday} of {p.dailyLimit} requests used today</span>
            <span className="text-slate-400">saved by {p.updatedBy} on {p.updatedAt.slice(0, 10)}</span>
          </div>
        ) : (
          <p className="rounded-md bg-amber-50 px-3 py-2 text-amber-800 ring-1 ring-inset ring-amber-600/20">No AI provider yet. {admin ? "Add your organisation's key below to use AI analysis." : "An admin adds your organisation's key here."}</p>
        )}

        {admin && (
          <div className="space-y-3 rounded-xl p-4 ring-1 ring-inset ring-slate-200">
            <div role="radiogroup" aria-label="AI provider" className="flex flex-wrap gap-2">
              {AI_PROVIDERS.map((x) => (
                <button
                  key={x.id}
                  type="button"
                  role="radio"
                  aria-checked={provider === x.id}
                  onClick={() => {
                    setProvider(x.id);
                    setForm((f) => ({ ...f, apiKey: "", model: p?.provider === x.id ? p.model : "", endpoint: p?.provider === x.id ? p.endpoint ?? "" : "" }));
                  }}
                  className={cn("h-8 rounded-full px-3 text-[12.5px] ring-1 ring-inset transition-all", provider === x.id ? "bg-azure-600 text-white ring-azure-600" : "text-slate-700 ring-slate-300 hover:ring-azure-400")}
                >
                  {x.name}
                </button>
              ))}
            </div>
            {provider === "azure" && <p className="text-[12px] text-slate-500">Microsoft Copilot has no API that other products can use. Azure OpenAI is Microsoft&apos;s way to use the same kind of models with your own Azure account and region.</p>}
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={sameProvider ? `${info.keyLabel} (leave empty to keep the key ending …${p!.keyHint})` : info.keyLabel} help={<>From {info.keyWhere}.</>}>
                <input type="password" value={form.apiKey} onChange={(e) => setForm({ ...form, apiKey: e.target.value })} autoComplete="new-password" spellCheck={false} className={input} />
              </Field>
              <Field label={info.modelLabel} help={info.modelHelp}>
                <input value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} list={info.suggestedModels.length ? `models-${info.id}` : undefined} placeholder={info.defaultModel ?? (info.id === "azure" ? "e.g. steward-analysis" : "e.g. gpt-5")} spellCheck={false} className={input} />
                {info.suggestedModels.length > 0 && <datalist id={`models-${info.id}`}>{info.suggestedModels.map((m) => <option key={m} value={m} />)}</datalist>}
              </Field>
              {info.needsEndpoint && (
                <Field label="Endpoint" help="Keys and Endpoint page of your Azure OpenAI resource.">
                  <input value={form.endpoint} onChange={(e) => setForm({ ...form, endpoint: e.target.value })} placeholder="https://your-resource.openai.azure.com" spellCheck={false} className={input} />
                </Field>
              )}
              <Field label="Daily limit" help={`Briefs and questions per day for the whole organisation (UTC), to keep your provider bill predictable. Up to ${MAX_DAILY_LIMIT}.`}>
                <input type="number" min={1} max={MAX_DAILY_LIMIT} value={form.dailyLimit} onChange={(e) => setForm({ ...form, dailyLimit: e.target.value })} className={input} />
              </Field>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="primary" icon="check" disabled={!!busy} onClick={save}>{busy === "save" ? "Testing the key…" : "Save and test"}</Button>
              {p && <Button variant="danger" disabled={!!busy} onClick={remove}>{busy === "remove" ? "Removing…" : "Remove key"}</Button>}
              <span className="text-[11.5px] text-slate-500">Saving makes one tiny test call to {info.short}.</span>
            </div>
          </div>
        )}

        {admin ? (
          <div className="flex flex-wrap items-center gap-3">
            <Button variant={state.enabled ? "secondary" : "ai"} icon="sparkles" disabled={!!busy || (!state.enabled && !state.configured)} onClick={toggle}>{busy === "toggle" ? "Saving…" : state.enabled ? "Turn AI analysis off" : "Turn AI analysis on"}</Button>
            {!state.enabled && !state.configured && <span className="text-[12px] text-slate-500">Add a key first.</span>}
          </div>
        ) : (
          <p className="text-[12px] text-slate-500">Only admins can change this.</p>
        )}
        {msg && <p role="status" className={cn("rounded-md px-3 py-2 ring-1 ring-inset", msg.ok ? "bg-emerald-50 text-emerald-800 ring-emerald-200" : "bg-red-50 text-red-700 ring-red-200")}>{msg.text}</p>}
      </div>
    </Card>
  );
}
