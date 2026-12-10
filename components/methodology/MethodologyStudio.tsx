"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { parse as parseYaml } from "yaml";
import { cn } from "@/lib/format";
import { compile, type GateDef, type MethodologyDef, type PracticeDef } from "@/lib/methodology";
import { toJson, toYaml, validateDefinition, type DefinitionError } from "@/lib/methodology/schema";
import { Icon } from "../ui/Icon";
import { Button, Card, CardHeader } from "../ui/primitives";

/**
 * Your organisation's own methodologies: the library (versions, usage, export, archive) and a
 * builder that edits a definition as a form or as YAML/JSON, validated live with the same rules
 * the server applies (lib/methodology/schema.ts).
 */

type ParamType = "number" | "ratio" | "days" | "hours" | "weekdays" | "boolean" | "metric" | "environment" | "role";
export interface Catalog {
  blocks: { id: string; label: string; description: string; params: { key: string; label: string; type: ParamType; default?: unknown; min?: number; max?: number; optional?: boolean }[] }[];
  metrics: { id: string; label: string; unit: "count" | "ratio" | "days" | "hour" }[];
  roles: string[];
  environments: string[];
  policies: { key: string; name: string; params: { key: string; label: string; default: number; min: number; max: number; unit?: string }[] }[];
}
export interface CustomItem {
  id: string;
  slug: string;
  version: number;
  versions: number;
  definition: MethodologyDef;
  createdBy: string;
  createdAt: string;
  usage: { repositories: string[]; isDefault: boolean };
}

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const input = "h-8 w-full rounded-md border border-slate-300 bg-white px-2 text-[12.5px] outline-none focus:border-azure-500 focus:ring-2 focus:ring-azure-100";
const label = "mb-1 block text-[11.5px] font-medium text-slate-600";
type Draft = Partial<MethodologyDef> & { practices: PracticeDef[]; gates: GateDef[]; requiredApprovals: string[]; preset: NonNullable<MethodologyDef["preset"]> };
const emptyDraft = (): Draft => ({ id: "", name: "", short: "", summary: "", practices: [{ id: "reviewed", use: "peer-review" }], gates: [], requiredApprovals: [], preset: [] });
const toDraft = (d: MethodologyDef): Draft => JSON.parse(JSON.stringify({ ...d, gates: d.gates ?? [], requiredApprovals: d.requiredApprovals ?? [], preset: d.preset ?? [] }));
/** Drop empty optional parts before validating/saving. */
const clean = (d: Draft): Record<string, unknown> => ({ ...d, gates: d.gates.length ? d.gates : undefined, requiredApprovals: d.requiredApprovals.length ? d.requiredApprovals : undefined, preset: d.preset.length ? d.preset : undefined });
const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").replace(/^[^a-z]+/, "").slice(0, 40);

export function MethodologyStudio({ custom, templates, catalog, admin, limit, planName }: { custom: CustomItem[]; templates: MethodologyDef[]; catalog: Catalog; admin: boolean; limit: number | null; planName: string | null }) {
  const [editing, setEditing] = useState<{ draft: Draft; existing: boolean; source: string } | null>(null);
  useEffect(() => {
    const onTemplate = (e: Event) => {
      const id = (e as CustomEvent<string>).detail;
      const t = templates.find((x) => x.id === id);
      if (t) {
        setEditing({ draft: toDraft({ ...t, id: `${t.id}-custom`, name: `${t.name} (our version)`, short: t.short }), existing: false, source: `template:${t.id}` });
        setTimeout(() => document.getElementById("methodology-builder")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
      }
    };
    window.addEventListener("riq-methodology-template", onTemplate);
    return () => {
      window.removeEventListener("riq-methodology-template", onTemplate);
    };
  }, [templates]);
  const full = limit !== null && custom.length >= limit;

  return (
    <Card>
      <CardHeader
        icon="layers"
        title="Your organisation's methodologies"
        description={<>Your own delivery framework, with its stage gates, required sign-offs and controls. Build it here, or import it as YAML or JSON. Every save is a new version{limit !== null && planName ? ` · ${custom.length} of ${limit} on the ${planName} plan` : ""}.</>}
        action={admin && !editing ? <Button variant="primary" icon="plus" disabled={full} onClick={() => setEditing({ draft: emptyDraft(), existing: false, source: "builder" })}>{full ? "Plan limit reached" : "New methodology"}</Button> : undefined}
      />
      {!editing && (
        <div className="px-5 pb-5">
          {custom.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-300 px-5 py-8 text-center">
              <Icon name="layers" className="mx-auto h-6 w-6 text-slate-400" />
              <p className="mx-auto mt-2 max-w-xl text-[13px] text-slate-600">Most organisations deliver their own way. Describe yours (practices, stage gates such as SIT, UAT and CAB, the roles that must sign off, and the policies that apply) and Release Steward checks every change against it.</p>
              {admin && (
                <div className="mt-4 flex flex-wrap justify-center gap-2">
                  <Button variant="primary" icon="plus" onClick={() => setEditing({ draft: emptyDraft(), existing: false, source: "builder" })}>Build from scratch</Button>
                  <ImportButton onLoaded={(d) => setEditing({ draft: d, existing: false, source: "import" })} />
                  <a href="/api/methodologies/template/waterfall?format=yaml" className="inline-flex h-8 items-center gap-1.5 rounded-md bg-white px-3 text-[13px] font-medium text-slate-700 ring-1 ring-inset ring-slate-300 hover:bg-slate-50"><Icon name="download" className="h-3.5 w-3.5" />Download a template file</a>
                </div>
              )}
            </div>
          ) : (
            <ul className="riq-stagger grid gap-3 lg:grid-cols-2">
              {custom.map((c) => <CustomCard key={c.slug} c={c} admin={admin} onEdit={() => setEditing({ draft: toDraft(c.definition), existing: true, source: "builder" })} />)}
            </ul>
          )}
          {admin && custom.length > 0 && <div className="mt-3 flex flex-wrap gap-2"><ImportButton onLoaded={(d) => setEditing({ draft: d, existing: custom.some((c) => c.slug === d.id), source: "import" })} /></div>}
        </div>
      )}
      {editing && <Builder key={`${editing.draft.id}-${editing.source}`} initial={editing.draft} existing={editing.existing} source={editing.source} catalog={catalog} templates={templates} onClose={() => setEditing(null)} />}
    </Card>
  );
}

// ------------------------------------------------------------------ library

function CustomCard({ c, admin, onEdit }: { c: CustomItem; admin: boolean; onEdit: () => void }) {
  const router = useRouter();
  const [history, setHistory] = useState<{ version: number; createdBy: string; createdAt: string; note: string | null }[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const d = c.definition;
  const archive = async () => {
    if (!window.confirm(`Archive ${d.name}? It disappears from the lists; its ${c.versions} version${c.versions === 1 ? "" : "s"} stay in the record.`)) return;
    const r = await fetch(`/api/methodologies/custom/${c.slug}`, { method: "DELETE" }).catch(() => null);
    if (!r?.ok) return setErr(((await r?.json().catch(() => null)) as { error?: string } | null)?.error ?? "Couldn't archive it");
    router.refresh();
  };
  const loadHistory = async () => {
    if (history) return setHistory(null);
    const r = await fetch(`/api/methodologies/custom/${c.slug}`).catch(() => null);
    const b = (await r?.json().catch(() => null)) as { versions?: typeof history } | null;
    setHistory(b?.versions ?? []);
  };
  const used = [...c.usage.repositories, ...(c.usage.isDefault ? ["workspace default"] : [])];
  return (
    <li className="riq-lift flex flex-col rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_14px_34px_-26px_rgba(11,31,58,0.35)] hover:border-azure-300">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2"><span className="text-[14px] font-semibold text-slate-900">{d.name}</span><span className="rounded bg-azure-50 px-1.5 py-px text-[11px] font-semibold text-azure-700">v{c.version}</span><span className="text-[11.5px] text-slate-400">{d.short}</span></div>
          {d.summary && <p className="mt-0.5 text-[12.5px] text-slate-600">{d.summary}</p>}
        </div>
      </div>
      <div className="mt-3 space-y-2 text-[12px] text-slate-600">
        <p>{d.practices.length} practice{d.practices.length === 1 ? "" : "s"}{d.preset?.length ? ` · ${d.preset.length} polic${d.preset.length === 1 ? "y" : "ies"} in its preset` : ""}</p>
        {d.gates && d.gates.length > 0 && <GateFlow gates={d.gates.map((g) => g.name)} />}
        {d.requiredApprovals && d.requiredApprovals.length > 0 && <p>Always needs sign-off from <strong className="font-medium text-slate-800">{d.requiredApprovals.join(", ")}</strong></p>}
        <p className="text-slate-500">{used.length ? `Used by ${used.join(", ")}` : "Not assigned to a repository yet"} · v{c.version} by {c.createdBy}</p>
      </div>
      {err && <p className="mt-2 text-[12px] text-red-600">{err}</p>}
      {history && (
        <ul className="mt-2 divide-y divide-slate-100 rounded-md bg-slate-50 text-[12px] ring-1 ring-inset ring-slate-200">
          {history.map((v) => (
            <li key={v.version} className="flex items-center gap-2 px-3 py-1.5">
              <span className="font-medium text-slate-800">v{v.version}</span>
              <span className="min-w-0 flex-1 truncate text-slate-500">{v.createdBy} · {new Date(v.createdAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}{v.note ? ` · ${v.note}` : ""}</span>
              <a href={`/api/methodologies/custom/${c.slug}?version=${v.version}&format=yaml`} className="text-azure-700 hover:underline">YAML</a>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-auto flex flex-wrap gap-1.5 pt-3">
        {admin && <Button icon="settings" onClick={onEdit}>Edit</Button>}
        <a href={`/api/methodologies/custom/${c.slug}?format=yaml`} className="inline-flex h-8 items-center gap-1.5 rounded-md bg-white px-3 text-[13px] font-medium text-slate-700 ring-1 ring-inset ring-slate-300 hover:bg-slate-50"><Icon name="download" className="h-3.5 w-3.5" />YAML</a>
        <a href={`/api/methodologies/custom/${c.slug}?format=json`} className="inline-flex h-8 items-center gap-1.5 rounded-md bg-white px-3 text-[13px] font-medium text-slate-700 ring-1 ring-inset ring-slate-300 hover:bg-slate-50">JSON</a>
        <Button icon="history" onClick={loadHistory}>{history ? "Hide history" : `History (${c.versions})`}</Button>
        {admin && <Button icon="x" onClick={archive}>Archive</Button>}
      </div>
    </li>
  );
}

export function GateFlow({ gates, statuses }: { gates: string[]; statuses?: ("passed" | "pending" | "blocked")[] }) {
  return (
    <ol className="flex flex-wrap items-center gap-1">
      {gates.map((g, i) => {
        const st = statuses?.[i];
        return (
          <li key={`${g}-${i}`} className="inline-flex items-center gap-1">
            {i > 0 && <Icon name="arrowRight" className="h-3 w-3 text-slate-300" />}
            <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11.5px] font-medium ring-1 ring-inset", st === "passed" ? "bg-emerald-50 text-emerald-700 ring-emerald-200" : st === "blocked" ? "bg-red-50 text-red-700 ring-red-200" : st === "pending" ? "bg-amber-50 text-amber-800 ring-amber-200" : "bg-slate-50 text-slate-700 ring-slate-200")}>
              {st === "passed" && <Icon name="check" className="h-3 w-3" />}
              {g}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function ImportButton({ onLoaded }: { onLoaded: (d: Draft) => void }) {
  const [err, setErr] = useState<string | null>(null);
  return (
    <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md bg-white px-3 text-[13px] font-medium text-slate-700 ring-1 ring-inset ring-slate-300 hover:bg-slate-50">
      <Icon name="file" className="h-3.5 w-3.5" />
      Import YAML or JSON
      <input
        type="file"
        accept=".yml,.yaml,.json,application/json,text/yaml"
        className="hidden"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (!f) return;
          if (f.size > 100_000) return setErr("That file is too large (100 KB at most)");
          try {
            const data = parseYaml(await f.text()) as Partial<MethodologyDef>;
            setErr(null);
            onLoaded({ ...emptyDraft(), ...(data as object), practices: Array.isArray(data?.practices) ? data.practices : [], gates: Array.isArray(data?.gates) ? data.gates : [], requiredApprovals: Array.isArray(data?.requiredApprovals) ? data.requiredApprovals : Array.isArray((data as { required_approvals?: string[] })?.required_approvals) ? (data as { required_approvals: string[] }).required_approvals : [], preset: Array.isArray(data?.preset) ? data.preset : [] } as Draft);
          } catch (x) {
            setErr(`Couldn't read ${f.name}: ${(x as Error).message.split("\n")[0]}`);
          }
        }}
      />
      {err && <span className="ml-2 text-[12px] font-normal text-red-600">{err}</span>}
    </label>
  );
}

// ------------------------------------------------------------------ builder

function Builder({ initial, existing, source, catalog, templates, onClose }: { initial: Draft; existing: boolean; source: string; catalog: Catalog; templates: MethodologyDef[]; onClose: () => void }) {
  const router = useRouter();
  const [draft, setDraft] = useState<Draft>(initial);
  const [tab, setTab] = useState<"build" | "code">("build");
  const [text, setText] = useState("");
  const [textErr, setTextErr] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string; errors?: DefinitionError[] } | null>(null);
  const [src, setSrc] = useState(source);

  const v = useMemo(() => validateDefinition(clean(draft), { custom: true }), [draft]);
  const preview = useMemo(() => (v.ok ? compile(v.def, { custom: true }) : null), [v]);
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const errFor = (path: string) => (v.ok ? [] : v.errors.filter((e) => e.path === path || e.path.startsWith(`${path}.`) || e.path.startsWith(`${path}[`)));

  const toCode = () => {
    setText(toYaml(clean(draft) as unknown as MethodologyDef));
    setTextErr(null);
    setTab("code");
  };
  const fromCode = () => {
    try {
      const data = parseYaml(text) as Partial<Draft>;
      setDraft({ ...emptyDraft(), ...(data as object), practices: data?.practices ?? [], gates: data?.gates ?? [], requiredApprovals: data?.requiredApprovals ?? (data as { required_approvals?: string[] })?.required_approvals ?? [], preset: data?.preset ?? [] } as Draft);
      setTextErr(null);
      setTab("build");
    } catch (e) {
      setTextErr(`Fix the YAML first: ${(e as Error).message.split("\n")[0]}`);
    }
  };
  const save = async () => {
    let body = clean(draft);
    if (tab === "code") {
      try {
        body = parseYaml(text) as Record<string, unknown>;
      } catch (e) {
        return setTextErr(`Fix the YAML first: ${(e as Error).message.split("\n")[0]}`);
      }
    }
    setBusy(true);
    setResult(null);
    const r = await fetch("/api/methodologies", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ definition: body, source: src, note }) }).catch(() => null);
    const b = (await r?.json().catch(() => null)) as { error?: string; errors?: DefinitionError[]; unchanged?: boolean; created?: boolean; changes?: string[]; methodology?: { version: number; definition: MethodologyDef } } | null;
    setBusy(false);
    if (!r?.ok) return setResult({ ok: false, text: b?.error ?? "Couldn't save", errors: b?.errors });
    setResult({ ok: true, text: b?.unchanged ? "Nothing changed, so no new version." : b?.created ? `${b.methodology?.definition.name} created (version 1). Assign it to repositories on the Services page, or make it the workspace default on the Policies page.` : `Version ${b?.methodology?.version} published${b?.changes?.length ? `: ${b.changes.join("; ")}` : ""}.` });
    router.refresh();
  };
  const download = (fmt: "yaml" | "json") => {
    const body = fmt === "yaml" ? toYaml(clean(draft) as unknown as MethodologyDef) : toJson(clean(draft) as unknown as MethodologyDef);
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([body], { type: fmt === "yaml" ? "application/yaml" : "application/json" }));
    a.download = `${draft.id || "methodology"}.${fmt === "yaml" ? "yml" : "json"}`;
    a.click();
  };

  return (
    <div id="methodology-builder" className="scroll-mt-20 border-t border-slate-100 px-5 pb-5 pt-4">
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <h4 className="mr-2 text-[14px] font-semibold text-slate-900">{existing ? `Edit ${initial.name}` : "New methodology"}</h4>
        <div className="inline-flex rounded-md bg-slate-100 p-0.5 text-[12.5px]" role="tablist">
          <button type="button" role="tab" aria-selected={tab === "build"} onClick={() => (tab === "code" ? fromCode() : null)} className={cn("rounded px-3 py-1 font-medium", tab === "build" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600")}>Build</button>
          <button type="button" role="tab" aria-selected={tab === "code"} onClick={() => (tab === "build" ? toCode() : null)} className={cn("rounded px-3 py-1 font-medium", tab === "code" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600")}>YAML / JSON</button>
        </div>
        {!existing && (
          <select aria-label="Start from" value="" onChange={(e) => { const t = templates.find((x) => x.id === e.target.value); if (t) { setDraft(toDraft({ ...t, id: `${t.id}-custom`, name: `${t.name} (our version)` })); setSrc(`template:${t.id}`); setTab("build"); } }} className={cn(input, "w-auto")}>
            <option value="">Start from a template…</option>
            {templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        )}
        <span className="ml-auto flex gap-1.5">
          <Button icon="download" onClick={() => download("yaml")}>YAML</Button>
          <Button onClick={() => download("json")}>JSON</Button>
          <Button icon="x" onClick={onClose}>Close</Button>
        </span>
      </div>

      <div className="grid gap-5 xl:grid-cols-[1fr_340px]">
        <div className="min-w-0 space-y-5">
          {tab === "code" ? (
            <div>
              <p className="mb-2 text-[12px] text-slate-500">Paste your methodology as YAML or JSON. Editors can validate it with the schema at <code className="rounded bg-slate-100 px-1 font-mono text-[11.5px]">/api/methodologies/schema</code>, and CI can check it with <code className="rounded bg-slate-100 px-1 font-mono text-[11.5px]">POST /api/methodologies/validate</code>.</p>
              <textarea value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} aria-label="Methodology as YAML or JSON" className="h-[460px] w-full rounded-md border border-slate-300 bg-slate-950 p-3 font-mono text-[12px] leading-relaxed text-slate-100 outline-none focus:border-azure-500" />
              {textErr && <p className="mt-1 text-[12px] text-red-600">{textErr}</p>}
              <Button className="mt-2" onClick={fromCode}>Check and show in the builder</Button>
            </div>
          ) : (
            <>
              <section className="grid gap-3 sm:grid-cols-2">
                <Field l="Name" errors={errFor("name")}><input value={draft.name ?? ""} onChange={(e) => set({ name: e.target.value, ...(existing || draft.id ? {} : {}) })} onBlur={() => !existing && !draft.id && draft.name && set({ id: slugify(draft.name) })} placeholder="Contoso Delivery Framework" className={input} /></Field>
                <Field l="Id (used in .releasesteward.yml)" errors={errFor("id")}><input value={draft.id ?? ""} onChange={(e) => set({ id: e.target.value.toLowerCase() })} disabled={existing} placeholder="contoso-delivery" className={cn(input, "font-mono", existing && "bg-slate-50")} /></Field>
                <Field l="Short name" errors={errFor("short")}><input value={draft.short ?? ""} onChange={(e) => set({ short: e.target.value })} placeholder="CDF" className={input} /></Field>
                <Field l="Summary" errors={errFor("summary")}><input value={draft.summary ?? ""} onChange={(e) => set({ summary: e.target.value })} placeholder="How we deliver, in one sentence" className={input} /></Field>
              </section>

              <Section title="Practices" hint="What every change should do. Weight makes a practice count more in the conformance score.">
                {draft.practices.map((p, i) => <PracticeRow key={i} p={p} catalog={catalog} errors={errFor(`practices[${i}]`)} onChange={(np) => set({ practices: draft.practices.map((x, j) => (j === i ? np : x)) })} onRemove={() => set({ practices: draft.practices.filter((_, j) => j !== i) })} />)}
                <AddBlock catalog={catalog} onAdd={(use) => set({ practices: [...draft.practices, { id: uniqueId(use, draft.practices.map((x) => x.id)), use }] })} />
                {errFor("practices").filter((e) => e.path === "practices").map((e) => <p key={e.message} className="text-[12px] text-red-600">{e.message}</p>)}
              </Section>

              <Section title="Stage gates" hint="The steps a change moves through, in order (e.g. SIT → UAT → CAB). Release details show which gate each change has reached.">
                {draft.gates.map((g, i) => <GateRow key={i} g={g} i={i} count={draft.gates.length} practices={draft.practices} catalog={catalog} errors={errFor(`gates[${i}]`)} onChange={(ng) => set({ gates: draft.gates.map((x, j) => (j === i ? ng : x)) })} onMove={(dir) => { const gs = [...draft.gates]; const [x] = gs.splice(i, 1); gs.splice(i + dir, 0, x); set({ gates: gs }); }} onRemove={() => set({ gates: draft.gates.filter((_, j) => j !== i) })} />)}
                <Button icon="plus" onClick={() => set({ gates: [...draft.gates, { id: uniqueId("gate", draft.gates.map((x) => x.id)), name: `Gate ${draft.gates.length + 1}`, requires: { approvals: [] } }] })}>Add gate</Button>
              </Section>

              <Section title="Always requires sign-off from" hint="Release Steward requests these approvals for every change in repositories that follow this methodology.">
                <Chips options={catalog.roles} value={draft.requiredApprovals} onChange={(r) => set({ requiredApprovals: r })} />
              </Section>

              <Section title="Policy preset" hint="Applied to the workspace's policies when someone chooses Apply preset.">
                {draft.preset.map((e, i) => {
                  const pol = catalog.policies.find((x) => x.key === e.key);
                  return (
                    <div key={i} className="flex flex-wrap items-end gap-2 rounded-md bg-slate-50 p-2 ring-1 ring-inset ring-slate-200">
                      <div className="min-w-[200px] flex-1"><span className={label}>Policy</span><select value={e.key} onChange={(x) => set({ preset: draft.preset.map((y, j) => (j === i ? { key: x.target.value, mode: y.mode } : y)) })} className={input}>{catalog.policies.map((p) => <option key={p.key} value={p.key}>{p.name}</option>)}</select></div>
                      <div><span className={label}>Mode</span><select value={e.mode} onChange={(x) => set({ preset: draft.preset.map((y, j) => (j === i ? { ...y, mode: x.target.value as "block" | "warn" | "off" } : y)) })} className={cn(input, "w-24")}><option value="block">Block</option><option value="warn">Warn</option><option value="off">Off</option></select></div>
                      {pol?.params.map((ps) => (
                        <div key={ps.key} className="w-36"><span className={label}>{ps.label}</span><input type="number" value={e.params?.[ps.key] ?? ""} placeholder={String(ps.default)} min={ps.min} max={ps.max} onChange={(x) => set({ preset: draft.preset.map((y, j) => (j === i ? { ...y, params: { ...(y.params ?? {}), ...(x.target.value === "" ? {} : { [ps.key]: Number(x.target.value) }) } } : y)) })} className={input} /></div>
                      ))}
                      <Button icon="x" onClick={() => set({ preset: draft.preset.filter((_, j) => j !== i) })}>Remove</Button>
                      {errFor(`preset[${i}]`).map((x) => <p key={x.path} className="w-full text-[12px] text-red-600">{x.message}</p>)}
                    </div>
                  );
                })}
                <Button icon="plus" onClick={() => set({ preset: [...draft.preset, { key: catalog.policies.find((p) => !draft.preset.some((x) => x.key === p.key))?.key ?? catalog.policies[0].key, mode: "warn" }] })}>Add policy</Button>
              </Section>
            </>
          )}
        </div>

        <aside className="space-y-4 xl:sticky xl:top-16 xl:self-start">
          <div className={cn("rounded-lg p-4 ring-1 ring-inset", v.ok ? "bg-emerald-50 ring-emerald-200" : "bg-amber-50 ring-amber-200")}>
            <div className={cn("flex items-center gap-1.5 text-[13px] font-semibold", v.ok ? "text-emerald-800" : "text-amber-900")}><Icon name={v.ok ? "checkCircle" : "alert"} className="h-4 w-4" />{v.ok ? "Ready to publish" : `${v.errors.length} thing${v.errors.length === 1 ? "" : "s"} to fix`}</div>
            {!v.ok && <ul className="mt-2 max-h-56 space-y-1 overflow-y-auto text-[12px] text-amber-900">{v.errors.map((e) => <li key={`${e.path}${e.message}`}><span className="font-mono text-[11px] text-amber-700">{e.path || "file"}</span> {e.message}</li>)}</ul>}
          </div>
          {preview && (
            <div className="rounded-lg bg-white p-4 ring-1 ring-slate-200">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Preview</div>
              <div className="mt-1 text-[14px] font-semibold text-slate-900">{preview.name} <span className="text-[12px] font-normal text-slate-400">{preview.short}</span></div>
              <ul className="mt-2 space-y-1">{preview.practices.map((p) => <li key={p.id} className="flex gap-1.5 text-[12px] text-slate-700"><Icon name="check" className="mt-0.5 h-3 w-3 shrink-0 text-iq-600" />{p.name}{p.weight !== 1 && <span className="text-slate-400">×{p.weight}</span>}</li>)}</ul>
              {preview.gates.length > 0 && <div className="mt-3"><GateFlow gates={preview.gates.map((g) => g.name)} /></div>}
              {preview.requiredApprovals.length > 0 && <p className="mt-2 text-[12px] text-slate-600">Sign-off: {preview.requiredApprovals.join(", ")}</p>}
            </div>
          )}
          <div className="space-y-2">
            <input value={note} onChange={(e) => setNote(e.target.value)} placeholder={existing ? "What changed? (optional, kept with the version)" : "Note (optional)"} className={input} />
            <Button variant="primary" icon="check" className="h-10 w-full justify-center" disabled={busy || (tab === "build" && !v.ok)} onClick={save}>{busy ? "Publishing…" : existing ? "Publish new version" : "Create methodology"}</Button>
            {result && (
              <div role="status" className={cn("rounded-md px-3 py-2 text-[12.5px] ring-1 ring-inset", result.ok ? "bg-emerald-50 text-emerald-800 ring-emerald-200" : "bg-red-50 text-red-700 ring-red-200")}>
                {result.text}
                {result.errors && <ul className="mt-1 list-disc pl-4">{result.errors.map((e) => <li key={`${e.path}${e.message}`}><span className="font-mono text-[11px]">{e.path}</span> {e.message}</li>)}</ul>}
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}

const uniqueId = (base: string, taken: string[]) => {
  let id = base.replace(/[^a-z0-9-]/g, "-");
  for (let n = 2; taken.includes(id); n++) id = `${base}-${n}`;
  return id;
};

function Section({ title, hint, children }: { title: string; hint: string; children: React.ReactNode }) {
  return (
    <section>
      <div className="mb-2"><h5 className="text-[13px] font-semibold text-slate-900">{title}</h5><p className="text-[12px] text-slate-500">{hint}</p></div>
      <div className="space-y-2">{children}</div>
    </section>
  );
}

function Field({ l, errors, children }: { l: string; errors: DefinitionError[]; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className={label}>{l}</span>
      {children}
      {errors.map((e) => <span key={e.message} className="mt-0.5 block text-[11.5px] text-red-600">{e.message}</span>)}
    </label>
  );
}

function Chips({ options, value, onChange }: { options: string[]; value: string[]; onChange: (v: string[]) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {options.map((o) => {
        const on = value.includes(o);
        return (
          <button key={o} type="button" aria-pressed={on} onClick={() => onChange(on ? value.filter((x) => x !== o) : [...value, o])} className={cn("inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[12px] font-medium ring-1 ring-inset transition-colors", on ? "bg-azure-600 text-white ring-azure-600" : "bg-white text-slate-600 ring-slate-300 hover:bg-slate-50")}>
            {on && <Icon name="check" className="h-3 w-3" strokeWidth={3} />}
            {o}
          </button>
        );
      })}
    </div>
  );
}

function AddBlock({ catalog, onAdd }: { catalog: Catalog; onAdd: (use: string) => void }) {
  return (
    <select aria-label="Add a practice" value="" onChange={(e) => e.target.value && onAdd(e.target.value)} className={cn(input, "w-auto")}>
      <option value="">+ Add a practice…</option>
      {catalog.blocks.map((b) => <option key={b.id} value={b.id}>{b.label}: {b.description}</option>)}
    </select>
  );
}

function PracticeRow({ p, catalog, errors, onChange, onRemove }: { p: PracticeDef; catalog: Catalog; errors: DefinitionError[]; onChange: (p: PracticeDef) => void; onRemove: () => void }) {
  const block = catalog.blocks.find((b) => b.id === p.use);
  const params = p.params ?? {};
  const setParam = (k: string, v: unknown) => {
    const next = { ...params };
    if (v === undefined || v === "") delete next[k];
    else next[k] = v;
    onChange({ ...p, params: Object.keys(next).length ? next : undefined });
  };
  const metric = catalog.metrics.find((m) => m.id === (params.metric ?? "pull_count"));
  return (
    <div className="rounded-md bg-slate-50 p-3 ring-1 ring-inset ring-slate-200">
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-[150px]"><span className={label}>Building block</span><select value={p.use} onChange={(e) => onChange({ id: p.id, use: e.target.value })} className={input}>{catalog.blocks.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}</select></div>
        <div className="min-w-[200px] flex-1"><span className={label}>Name (optional)</span><input value={p.name ?? ""} onChange={(e) => onChange({ ...p, name: e.target.value || undefined })} placeholder={block?.description} className={input} /></div>
        <div className="w-28"><span className={label}>Id</span><input value={p.id} onChange={(e) => onChange({ ...p, id: e.target.value.toLowerCase() })} className={cn(input, "font-mono")} /></div>
        <div className="w-20"><span className={label}>Weight</span><input type="number" step="0.5" min={0.1} max={10} value={p.weight ?? 1} onChange={(e) => onChange({ ...p, weight: e.target.value === "" || Number(e.target.value) === 1 ? undefined : Number(e.target.value) })} className={input} /></div>
        <Button icon="x" onClick={onRemove}>Remove</Button>
      </div>
      {block && block.params.length > 0 && (
        <div className="mt-2 flex flex-wrap items-end gap-3">
          {block.params.map((ps) => {
            const val = params[ps.key];
            const ratioMetric = p.use === "rule" && metric?.unit === "ratio" && ["max", "min", "tolerance"].includes(ps.key);
            switch (ps.type) {
              case "boolean":
                return <label key={ps.key} className="flex items-center gap-1.5 text-[12px] text-slate-700"><input type="checkbox" checked={Boolean(val ?? ps.default)} onChange={(e) => setParam(ps.key, e.target.checked)} className="h-3.5 w-3.5 accent-azure-600" />{ps.label}</label>;
              case "weekdays": {
                const days = (val as number[]) ?? (ps.default as number[]);
                return <div key={ps.key}><span className={label}>{ps.label}</span><div className="flex gap-1">{DAYS.map((d, i) => <button key={d} type="button" aria-pressed={days.includes(i)} onClick={() => setParam(ps.key, days.includes(i) ? days.filter((x) => x !== i) : [...days, i].sort())} className={cn("h-7 w-9 rounded text-[11.5px] font-medium ring-1 ring-inset", days.includes(i) ? "bg-azure-600 text-white ring-azure-600" : "bg-white text-slate-600 ring-slate-300")}>{d}</button>)}</div></div>;
              }
              case "metric":
                return <div key={ps.key} className="min-w-[220px]"><span className={label}>{ps.label}</span><select value={String(val ?? ps.default)} onChange={(e) => setParam(ps.key, e.target.value)} className={input}>{catalog.metrics.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</select></div>;
              case "environment":
                return <div key={ps.key} className="w-40"><span className={label}>{ps.label}</span><select value={String(val ?? ps.default)} onChange={(e) => setParam(ps.key, e.target.value)} className={input}>{catalog.environments.map((x) => <option key={x} value={x}>{x}</option>)}</select></div>;
              case "role":
                return <div key={ps.key} className="w-56"><span className={label}>{ps.label}</span><select value={String(val ?? ps.default)} onChange={(e) => setParam(ps.key, e.target.value)} className={input}>{catalog.roles.map((x) => <option key={x} value={x}>{x}</option>)}</select></div>;
              case "ratio":
                return <div key={ps.key} className="w-44"><span className={label}>{ps.label} (%)</span><input type="number" min={0} max={100} value={val === undefined ? "" : Math.round(Number(val) * 100)} placeholder={ps.default !== undefined ? String(Math.round(Number(ps.default) * 100)) : ""} onChange={(e) => setParam(ps.key, e.target.value === "" ? undefined : Number(e.target.value) / 100)} className={input} /></div>;
              default:
                return <div key={ps.key} className="w-36"><span className={label}>{ps.label}{ratioMetric ? " (%)" : ""}</span><input type="number" value={val === undefined ? "" : ratioMetric ? Math.round(Number(val) * 100) : String(val)} placeholder={ps.default !== undefined ? String(ps.default) : ps.optional ? "optional" : ""} onChange={(e) => setParam(ps.key, e.target.value === "" ? undefined : ratioMetric ? Number(e.target.value) / 100 : Number(e.target.value))} className={input} /></div>;
            }
          })}
        </div>
      )}
      {errors.map((e) => <p key={`${e.path}${e.message}`} className="mt-1 text-[11.5px] text-red-600">{e.message}</p>)}
    </div>
  );
}

function GateRow({ g, i, count, practices, catalog, errors, onChange, onMove, onRemove }: { g: GateDef; i: number; count: number; practices: PracticeDef[]; catalog: Catalog; errors: DefinitionError[]; onChange: (g: GateDef) => void; onMove: (dir: -1 | 1) => void; onRemove: () => void }) {
  const r = g.requires;
  const req = (patch: Partial<GateDef["requires"]>) => {
    const next = { ...r, ...patch };
    for (const k of Object.keys(next) as (keyof GateDef["requires"])[]) if (next[k] === undefined || (Array.isArray(next[k]) && !(next[k] as unknown[]).length)) delete next[k];
    onChange({ ...g, requires: next });
  };
  return (
    <div className="rounded-md bg-slate-50 p-3 ring-1 ring-inset ring-slate-200">
      <div className="flex flex-wrap items-end gap-2">
        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-azure-600 text-[12px] font-semibold text-white">{i + 1}</span>
        <div className="min-w-[200px] flex-1"><span className={label}>Gate name</span><input value={g.name} onChange={(e) => onChange({ ...g, name: e.target.value })} className={input} /></div>
        <div className="w-28"><span className={label}>Id</span><input value={g.id} onChange={(e) => onChange({ ...g, id: e.target.value.toLowerCase() })} className={cn(input, "font-mono")} /></div>
        <Button onClick={() => onMove(-1)} disabled={i === 0}>↑</Button>
        <Button onClick={() => onMove(1)} disabled={i === count - 1}>↓</Button>
        <Button icon="x" onClick={onRemove}>Remove</Button>
      </div>
      <div className="mt-2 grid gap-2 md:grid-cols-2">
        <div><span className={label}>Sign-off from</span><Chips options={catalog.roles} value={r.approvals ?? []} onChange={(v) => req({ approvals: v })} /></div>
        <div className="space-y-2">
          <div className="flex flex-wrap gap-2">
            <div className="w-40"><span className={label}>Deployed to</span><select value={r.environment ?? ""} onChange={(e) => req({ environment: e.target.value || undefined })} className={input}><option value="">No requirement</option>{catalog.environments.map((x) => <option key={x} value={x}>{x}</option>)}</select></div>
            <div className="w-36"><span className={label}>Linked to work (%)</span><input type="number" min={0} max={100} value={r.traced === undefined ? "" : Math.round(r.traced * 100)} onChange={(e) => req({ traced: e.target.value === "" ? undefined : Number(e.target.value) / 100 })} className={input} /></div>
            <label className="mt-5 flex items-center gap-1.5 text-[12px] text-slate-700"><input type="checkbox" checked={Boolean(r.pipeline)} onChange={(e) => req({ pipeline: e.target.checked || undefined })} className="h-3.5 w-3.5 accent-azure-600" />Pipeline passed</label>
          </div>
          <div><span className={label}>Practices met</span><Chips options={practices.map((p) => p.id)} value={r.practices ?? []} onChange={(v) => req({ practices: v })} /></div>
        </div>
      </div>
      {errors.map((e) => <p key={`${e.path}${e.message}`} className="mt-1 text-[11.5px] text-red-600">{e.message}</p>)}
    </div>
  );
}

/** "Use as a template" on a built-in methodology card: opens the builder with a copy. */
export function UseAsTemplate({ id }: { id: string }) {
  return (
    <Button icon="layers" onClick={() => window.dispatchEvent(new CustomEvent("riq-methodology-template", { detail: id }))}>
      Use as a template
    </Button>
  );
}
