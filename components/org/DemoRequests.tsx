"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { DemoRequest, DemoStatus } from "@/lib/demoRequests";
import { cn } from "@/lib/format";
import { ago } from "../live/parts";
import { Button, Card } from "../ui/primitives";

const BADGE: Record<DemoStatus, string> = { new: "bg-azure-50 text-azure-700 ring-azure-200", contacted: "bg-amber-50 text-amber-800 ring-amber-200", closed: "bg-slate-100 text-slate-600 ring-slate-200" };

/** Demo requests from the home page, for the people who run the platform to follow up. */
export function DemoRequests({ requests, mail }: { requests: (DemoRequest & { workEmail: boolean })[]; mail?: { configured: boolean; notifyTo: string | null; sender: string | null; hint: string } }) {
  const open = requests.filter((r) => r.status !== "closed").length;
  return (
    <div className="mx-auto max-w-[1200px] px-4 pt-5 sm:px-6">
      <Card>
        <div className="flex items-center gap-2 border-b border-slate-100 px-5 py-3">
          <h2 className="text-[14px] font-semibold text-slate-900">Demo requests</h2>
          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">{open} open</span>
        </div>
        {mail && (
          <p className={cn("border-b border-slate-100 px-5 py-2 text-[12px]", mail.configured ? "text-slate-500" : "bg-amber-50/60 text-amber-900")}>
            {mail.configured
              ? <>New requests are emailed to <strong>{mail.notifyTo}</strong>, and the person gets a thank-you email from <strong>{mail.sender}</strong>.</>
              : <>New requests aren&apos;t emailed yet. {mail.hint}.</>}
          </p>
        )}
        <ul className="divide-y divide-slate-100">
          {requests.map((r) => <Row key={r.id} r={r} />)}
          {!requests.length && <li className="px-5 py-6 text-[13px] text-slate-500">No demo requests yet. They arrive from <strong>Request a demo</strong> on the home page.</li>}
        </ul>
      </Card>
    </div>
  );
}

function Row({ r }: { r: DemoRequest & { workEmail: boolean } }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const set = async (status: DemoStatus) => {
    setBusy(true);
    await fetch(`/api/platform/demo-requests/${r.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status }) }).catch(() => null);
    setBusy(false);
    router.refresh();
  };
  return (
    <li className={cn("px-5 py-3.5", r.status === "closed" && "opacity-60")}>
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2 text-[13.5px]">
            <span className="font-semibold text-slate-900">{r.name}</span>
            <span className="text-slate-500">{r.role ? `${r.role}, ` : ""}{r.company}</span>
            <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium capitalize ring-1 ring-inset", BADGE[r.status])}>{r.status}</span>
            {!r.workEmail && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600">personal email</span>}
          </div>
          <div className="mt-0.5 text-[12px] text-slate-500">
            <a href={`mailto:${r.email}?subject=${encodeURIComponent("Your Release Steward demo")}`} className="text-azure-700 hover:underline">{r.email}</a>
            {r.teamSize ? ` · team of ${r.teamSize}` : ""} · {ago(r.createdAt)}{r.handledBy ? ` · ${r.status} by ${r.handledBy}` : ""}
          </div>
          {r.interests.length > 0 && <div className="mt-1.5 flex flex-wrap gap-1">{r.interests.map((i) => <span key={i} className="rounded bg-iq-50 px-1.5 py-0.5 text-[11px] text-iq-800">{i}</span>)}</div>}
          {r.message && <p className="mt-1.5 whitespace-pre-line text-[12.5px] text-slate-700">{r.message}</p>}
        </div>
        <div className="flex flex-wrap gap-1.5">
          {r.status !== "contacted" && r.status !== "closed" && <Button icon="send" disabled={busy} onClick={() => set("contacted")}>Mark contacted</Button>}
          {r.status !== "closed" ? <Button icon="check" disabled={busy} onClick={() => set("closed")}>Close</Button> : <Button icon="refresh" disabled={busy} onClick={() => set("new")}>Reopen</Button>}
        </div>
      </div>
    </li>
  );
}
