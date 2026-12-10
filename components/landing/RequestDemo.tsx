"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/ui/Icon";
import { DEMO_INTERESTS, DEMO_ROLES, DEMO_TEAM_SIZES, validateDemoRequest } from "@/lib/demoRequests";
import { cn } from "@/lib/format";

const EVENT = "riq-request-demo";

/** Any "Request a demo" button: opens the one dialog on the page (RequestDemoDialog). */
export function RequestDemoButton({ source, size = "lg", label = "Request a demo", className, role, light }: { source: string; size?: "sm" | "lg"; label?: string; className?: string; role?: string; light?: boolean }) {
  return (
    <button
      type="button"
      onClick={() => window.dispatchEvent(new CustomEvent(EVENT, { detail: { source, role } }))}
      className={cn(
        "group relative inline-flex items-center justify-center gap-2 overflow-hidden rounded-lg font-semibold transition-all duration-300 hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.98]",
        light ? "bg-white text-navy-900 shadow-lg shadow-black/20 hover:bg-azure-50" : "bg-gradient-to-b from-azure-600 to-[#0a4fb0] text-white shadow-[0_8px_20px_-8px_rgba(0,90,200,0.7)] ring-1 ring-inset ring-white/10 hover:shadow-[0_14px_28px_-10px_rgba(0,90,200,0.8)]",
        size === "sm" ? "h-10 px-4 text-[14px]" : "h-[52px] px-7 text-[16px]",
        className,
      )}
    >
      <span aria-hidden className={cn("absolute inset-y-0 -left-1/2 w-1/3 -skew-x-12 opacity-0 transition-all duration-700 group-hover:left-[120%] group-hover:opacity-100", light ? "bg-azure-200/50" : "bg-white/25")} />
      <span className="relative">{label}</span>
      <Icon name="arrowRight" className="relative h-4 w-4 transition-transform duration-300 group-hover:translate-x-1" />
    </button>
  );
}

const field = "h-10 w-full rounded-md border bg-white px-3 text-[14px] text-slate-900 outline-none transition-colors placeholder:text-slate-400 focus:border-azure-500 focus:ring-2 focus:ring-azure-100";

/** The demo request form, in a modal dialog. Mount once per page. */
export function RequestDemoDialog() {
  const ref = useRef<HTMLDialogElement | null>(null);
  const [source, setSource] = useState("page");
  const [form, setForm] = useState({ name: "", email: "", company: "", role: "", teamSize: "", message: "", website: "" });
  const [interests, setInterests] = useState<string[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [state, setState] = useState<"form" | "sending" | "done">("form");
  const [serverError, setServerError] = useState<string | null>(null);

  useEffect(() => {
    const open = (e: Event) => {
      const d = (e as CustomEvent<{ source?: string; role?: string }>).detail ?? {};
      setSource(d.source ?? "page");
      if (d.role && (DEMO_ROLES as readonly string[]).includes(d.role)) setForm((f) => ({ ...f, role: f.role || d.role! }));
      setServerError(null);
      if (state === "done") setState("form");
      ref.current?.showModal();
    };
    window.addEventListener(EVENT, open);
    return () => window.removeEventListener(EVENT, open);
  }, [state]);

  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => {
    setForm((f) => ({ ...f, [k]: e.target.value }));
    if (errors[k]) setErrors(({ [k]: _drop, ...rest }) => rest);
  };
  const close = () => ref.current?.close();

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const payload = { ...form, interests, source };
    const v = validateDemoRequest(payload);
    if (!v.ok) {
      setErrors(v.errors);
      return;
    }
    setState("sending");
    setServerError(null);
    const r = await fetch("/api/demo-requests", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) }).catch(() => null);
    const b = (await r?.json().catch(() => null)) as { error?: string; errors?: Record<string, string> } | null;
    if (r?.ok) {
      setState("done");
      setForm({ name: "", email: "", company: "", role: "", teamSize: "", message: "", website: "" });
      setInterests([]);
      return;
    }
    setState("form");
    if (b?.errors) setErrors(b.errors);
    setServerError(b?.error ?? "We couldn't send that. Please try again in a moment.");
  };

  return (
    <dialog
      ref={ref}
      aria-labelledby="demo-title"
      onClick={(e) => e.target === ref.current && close()}
      className="riq-dialog m-auto w-[min(560px,calc(100vw-24px))] max-h-[calc(100vh-24px)] overflow-y-auto rounded-2xl bg-white p-0 text-slate-900 shadow-[0_40px_80px_-24px_rgba(11,31,58,0.55)] backdrop:bg-navy-950/50 backdrop:backdrop-blur-sm"
    >
      <div className="relative overflow-hidden bg-gradient-to-br from-navy-900 via-[#0d3577] to-azure-700 px-6 pb-5 pt-6 text-white">
        <span aria-hidden className="pointer-events-none absolute -right-10 -top-10 h-40 w-40 rounded-full bg-iq-400/30 blur-2xl riq-float" />
        <button type="button" onClick={close} aria-label="Close" className="absolute right-3 top-3 flex h-9 w-9 items-center justify-center rounded-md text-white/80 transition-colors hover:bg-white/10 hover:text-white"><Icon name="x" /></button>
        <p className="text-[12px] font-semibold uppercase tracking-wider text-iq-300">Request a demo</p>
        <h2 id="demo-title" className="mt-1 text-[22px] font-semibold leading-tight">See Release Steward on your own releases</h2>
        <p className="mt-1 text-[13.5px] text-white/75">A 30-minute walkthrough with our team, tailored to how you deliver. We reply within one working day.</p>
      </div>
      {state === "done" ? (
        <div className="riq-page px-6 py-8 text-center">
          <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-iq-50 text-iq-700 ring-8 ring-iq-50/60"><Icon name="check" className="h-7 w-7" /></span>
          <h3 className="mt-4 text-[18px] font-semibold">Thank you, we&apos;ve got your request</h3>
          <p className="mx-auto mt-1 max-w-sm text-[13.5px] text-slate-600">We&apos;ll email you to find a time. In the meantime, the live demo shows Release Steward with sample data.</p>
          <div className="mt-5 flex flex-wrap justify-center gap-2">
            <Link href="/demo" onClick={close} className="inline-flex h-10 items-center gap-2 rounded-md bg-azure-600 px-4 text-[14px] font-semibold text-white transition-colors hover:bg-azure-700"><Icon name="sparkles" className="h-4 w-4" />Explore the live demo</Link>
            <button type="button" onClick={close} className="inline-flex h-10 items-center rounded-md px-4 text-[14px] font-medium text-slate-700 ring-1 ring-slate-300 hover:bg-slate-50">Close</button>
          </div>
        </div>
      ) : (
        <form onSubmit={submit} noValidate className="grid gap-3.5 px-6 py-5">
          <div className="grid gap-3.5 sm:grid-cols-2">
            <Field label="Your name" error={errors.name}><input value={form.name} onChange={set("name")} autoComplete="name" className={cn(field, errors.name ? "border-red-400" : "border-slate-300")} /></Field>
            <Field label="Work email" error={errors.email}><input type="email" value={form.email} onChange={set("email")} autoComplete="email" className={cn(field, errors.email ? "border-red-400" : "border-slate-300")} /></Field>
            <Field label="Organisation" error={errors.company}><input value={form.company} onChange={set("company")} autoComplete="organization" className={cn(field, errors.company ? "border-red-400" : "border-slate-300")} /></Field>
            <Field label="Your role" error={errors.role}>
              <select value={form.role} onChange={set("role")} className={cn(field, "border-slate-300")}>
                <option value="">Choose…</option>
                {DEMO_ROLES.map((r) => <option key={r}>{r}</option>)}
              </select>
            </Field>
          </div>
          <Field group label="Size of your engineering team" error={errors.teamSize}>
            <div className="flex flex-wrap gap-1.5">
              {DEMO_TEAM_SIZES.map((s) => (
                <button key={s} type="button" aria-pressed={form.teamSize === s} onClick={() => setForm((f) => ({ ...f, teamSize: f.teamSize === s ? "" : s }))} className={cn("h-8 rounded-full px-3 text-[13px] ring-1 ring-inset transition-all", form.teamSize === s ? "bg-azure-600 text-white ring-azure-600" : "text-slate-700 ring-slate-300 hover:ring-azure-400")}>{s}</button>
              ))}
            </div>
          </Field>
          <Field group label="What would you like to see?">
            <div className="flex flex-wrap gap-1.5">
              {DEMO_INTERESTS.map((i) => {
                const on = interests.includes(i);
                return (
                  <button key={i} type="button" aria-pressed={on} onClick={() => setInterests((xs) => (on ? xs.filter((x) => x !== i) : [...xs, i]))} className={cn("inline-flex h-8 items-center gap-1 rounded-full px-3 text-[12.5px] ring-1 ring-inset transition-all", on ? "bg-iq-50 text-iq-800 ring-iq-400" : "text-slate-700 ring-slate-300 hover:ring-iq-400")}>
                    {on && <Icon name="check" className="h-3.5 w-3.5" />}
                    {i}
                  </button>
                );
              })}
            </div>
          </Field>
          <Field label="Anything we should know? (optional)">
            <textarea value={form.message} onChange={set("message")} rows={3} placeholder="For example: we release weekly across 40 services and our CAB is manual." className={cn(field, "h-auto border-slate-300 py-2")} />
          </Field>
          {/* Leave empty: a field people don't see, to catch bots */}
          <input tabIndex={-1} autoComplete="off" aria-hidden value={form.website} onChange={set("website")} name="website" className="absolute -left-[9999px] h-0 w-0 opacity-0" />
          {serverError && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-[13px] text-red-700">{serverError}</p>}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <p className="text-[12px] text-slate-500">We only use these details to arrange your demo.</p>
            <button type="submit" disabled={state === "sending"} className="inline-flex h-11 items-center gap-2 rounded-lg bg-azure-600 px-5 text-[14.5px] font-semibold text-white shadow-md shadow-azure-600/30 transition-all hover:-translate-y-0.5 hover:bg-azure-700 disabled:opacity-60">
              {state === "sending" ? "Sending…" : "Request my demo"}
              <Icon name="send" className="h-4 w-4" />
            </button>
          </div>
        </form>
      )}
    </dialog>
  );
}

function Field({ label, error, group, children }: { label: string; error?: string; group?: boolean; children: React.ReactNode }) {
  const inner = (
    <>
      {group ? <span>{label}</span> : label}
      {children}
      {error && <span className="text-[12px] font-normal text-red-600">{error}</span>}
    </>
  );
  // A group of buttons can't sit inside a <label>: clicking the text would press the first one.
  return group ? <div role="group" aria-label={label} className="grid gap-1 text-[12.5px] font-medium text-slate-700">{inner}</div> : <label className="grid gap-1 text-[12.5px] font-medium text-slate-700">{inner}</label>;
}
