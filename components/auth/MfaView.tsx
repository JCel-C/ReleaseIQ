"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/format";
import { Icon } from "../ui/Icon";

type Step = "loading" | "setup" | "codes" | "verify";

/**
 * The second step of every login without Microsoft MFA: set up an authenticator app (first time:
 * QR code, first code, recovery codes) or enter its 6-digit code (or a recovery code).
 */
export function MfaView({ enrolled, name, method }: { enrolled: boolean; name: string; method: "github" | "microsoft" }) {
  const [step, setStep] = useState<Step>(enrolled ? "verify" : "loading");
  const [setup, setSetup] = useState<{ secret: string; account: string; qr: string } | null>(null);
  const [code, setCode] = useState("");
  const [recovery, setRecovery] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [codes, setCodes] = useState<string[]>([]);
  const [next, setNext] = useState("/dashboard");
  const [saved, setSaved] = useState(false);
  const started = useRef(false);

  useEffect(() => {
    if (enrolled || started.current) return;
    started.current = true;
    fetch("/api/auth/mfa/setup", { method: "POST" })
      .then(async (r) => {
        const b = await r.json().catch(() => null);
        if (!r.ok) {
          setErr(b?.error ?? "Couldn't start the set-up");
          if (r.status === 401) setTimeout(() => (window.location.href = "/signin"), 1500);
          return;
        }
        setSetup(b);
        setStep("setup");
      })
      .catch(() => setErr("Couldn't reach Release Steward"));
  }, [enrolled]);

  const send = async (url: string, body: unknown) => {
    setBusy(true);
    setErr(null);
    const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const b = (await r?.json().catch(() => null)) as { error?: string; next?: string; recoveryCodes?: string[]; recoveryCodesLeft?: number | null } | null;
    setBusy(false);
    if (!r?.ok) {
      setErr(b?.error ?? "Something went wrong");
      setCode("");
      if (r?.status === 401) setTimeout(() => (window.location.href = "/signin"), 1800);
      return null;
    }
    return b;
  };
  const confirm = async () => {
    const b = await send("/api/auth/mfa/confirm", { code });
    if (!b) return;
    setCodes(b.recoveryCodes ?? []);
    setNext(b.next ?? "/dashboard");
    setStep("codes");
  };
  const verify = async () => {
    const b = await send("/api/auth/mfa/verify", recovery ? { recoveryCode: code } : { code });
    if (b) window.location.href = b.next ?? "/dashboard";
  };
  const logout = async () => {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => null);
    window.location.href = "/signin";
  };
  const download = () => {
    const blob = new Blob([`Release Steward recovery codes for ${name}\nEach code works once. Keep them somewhere safe.\n\n${codes.join("\n")}\n`], { type: "text/plain" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "releasesteward-recovery-codes.txt";
    a.click();
  };

  const codeInput = (onSubmit: () => void, label: string) => (
    <form className="mt-4 space-y-3" onSubmit={(e) => { e.preventDefault(); onSubmit(); }}>
      <label className="block">
        <span className="text-[12.5px] font-medium text-slate-700">{label}</span>
        <input
          value={code}
          onChange={(e) => setCode(recovery ? e.target.value : e.target.value.replace(/\D/g, "").slice(0, 6))}
          inputMode={recovery ? "text" : "numeric"}
          autoComplete="one-time-code"
          autoFocus
          placeholder={recovery ? "xxxxx-xxxxx" : "123456"}
          aria-label={label}
          className={cn("mt-1 h-12 w-full rounded-md border border-slate-300 px-3 text-center font-mono outline-none focus:border-azure-500 focus:ring-2 focus:ring-azure-100", recovery ? "text-[16px] tracking-wider" : "text-[22px] tracking-[0.4em]")}
        />
      </label>
      {err && <p role="alert" className="text-[13px] text-red-600">{err}</p>}
      <button type="submit" disabled={busy || (recovery ? code.trim().length < 10 : code.length !== 6)} className="inline-flex h-11 w-full items-center justify-center rounded-md bg-azure-600 px-4 text-[14px] font-medium text-white hover:bg-azure-700 disabled:opacity-50">{busy ? "Checking…" : "Verify and continue"}</button>
    </form>
  );

  return (
    <div className="flex min-h-[calc(100vh-8rem)] items-start justify-center px-4 py-10 sm:items-center">
      <div className="w-full max-w-[460px] rounded-xl bg-white p-6 shadow-sm ring-1 ring-slate-200 sm:p-8">
        <div className="flex items-center gap-2 text-azure-700"><Icon name="shield" className="h-5 w-5" /><span className="text-[12px] font-semibold uppercase tracking-wider">Multi-factor authentication</span></div>

        {step === "loading" && <p className="mt-4 text-[13px] text-slate-600">{err ?? "Preparing your set-up…"}</p>}

        {step === "setup" && setup && (
          <>
            <h1 className="mt-2 text-[21px] font-semibold tracking-tight text-slate-900">Set up your authenticator app</h1>
            <p className="mt-1 text-[13px] text-slate-600">Hi {name.split(" ")[0]}. Release Steward protects every login with a second step. Scan this code with Microsoft Authenticator, Google Authenticator, Authy or 1Password, then enter the 6-digit code it shows.</p>
            <div className="mt-4 flex flex-col items-center gap-3 sm:flex-row sm:items-start">
              <div className="h-[196px] w-[196px] shrink-0 rounded-md bg-white p-1 ring-1 ring-slate-200" role="img" aria-label="QR code for your authenticator app" dangerouslySetInnerHTML={{ __html: setup.qr }} />
              <div className="text-[12px] text-slate-600">
                <p>Can&apos;t scan? Add an account manually with this key:</p>
                <p className="mt-1 break-all rounded bg-slate-50 px-2 py-1.5 font-mono text-[12.5px] tracking-wider text-slate-900 ring-1 ring-inset ring-slate-200">{setup.secret.match(/.{1,4}/g)?.join(" ")}</p>
                <p className="mt-1.5">Account: {setup.account}<br />Type: time-based</p>
              </div>
            </div>
            {codeInput(confirm, "6-digit code from the app")}
          </>
        )}

        {step === "codes" && (
          <>
            <h1 className="mt-2 text-[21px] font-semibold tracking-tight text-slate-900">Save your recovery codes</h1>
            <p className="mt-1 text-[13px] text-slate-600">If you lose your phone, each of these codes lets you log in once. They won&apos;t be shown again.</p>
            <ol className="mt-4 grid grid-cols-2 gap-2 rounded-md bg-slate-50 p-3 font-mono text-[13.5px] text-slate-900 ring-1 ring-inset ring-slate-200">
              {codes.map((c) => <li key={c}>{c}</li>)}
            </ol>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" onClick={download} className="inline-flex h-9 items-center gap-1.5 rounded-md bg-white px-3 text-[13px] font-medium text-slate-700 ring-1 ring-inset ring-slate-300 hover:bg-slate-50"><Icon name="download" className="h-3.5 w-3.5" />Download</button>
              <button type="button" onClick={() => navigator.clipboard?.writeText(codes.join("\n")).catch(() => null)} className="inline-flex h-9 items-center gap-1.5 rounded-md bg-white px-3 text-[13px] font-medium text-slate-700 ring-1 ring-inset ring-slate-300 hover:bg-slate-50"><Icon name="file" className="h-3.5 w-3.5" />Copy</button>
            </div>
            <label className="mt-4 flex items-center gap-2 text-[13px] text-slate-700">
              <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} className="h-4 w-4 accent-azure-600" />
              I&apos;ve saved my recovery codes somewhere safe
            </label>
            <button type="button" disabled={!saved} onClick={() => (window.location.href = next)} className="mt-4 inline-flex h-11 w-full items-center justify-center rounded-md bg-azure-600 px-4 text-[14px] font-medium text-white hover:bg-azure-700 disabled:opacity-50">Continue to Release Steward</button>
          </>
        )}

        {step === "verify" && (
          <>
            <h1 className="mt-2 text-[21px] font-semibold tracking-tight text-slate-900">Verify it&apos;s you</h1>
            <p className="mt-1 text-[13px] text-slate-600">
              {method === "github" ? "Signed in with GitHub" : "Signed in with Microsoft"} as {name}. {recovery ? "Enter one of your recovery codes." : "Enter the 6-digit code from your authenticator app."}
            </p>
            {codeInput(verify, recovery ? "Recovery code" : "6-digit code")}
            <button type="button" onClick={() => { setRecovery(!recovery); setCode(""); setErr(null); }} className="mt-3 text-[13px] font-medium text-azure-700 hover:underline">
              {recovery ? "Use my authenticator app instead" : "Lost your phone? Use a recovery code"}
            </button>
            <p className="mt-1 text-[12px] text-slate-500">No codes left? Ask your Release Steward admin to reset your multi-factor authentication.</p>
          </>
        )}

        <p className="mt-6 border-t border-slate-100 pt-4 text-[12.5px] text-slate-500">Not you? <button type="button" onClick={logout} className="font-medium text-azure-700 hover:underline">Log out</button>{method === "github" ? " and choose another GitHub account on the next screen." : null}</p>
      </div>
    </div>
  );
}
