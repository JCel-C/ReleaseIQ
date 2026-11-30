"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/format";
import { useLive } from "../live/LiveProvider";
import { Icon } from "../ui/Icon";
import { Markdown } from "./Markdown";

interface Message {
  role: "user" | "assistant";
  content: string;
  status?: string; // what the agent is looking up right now
  pending?: boolean;
  error?: string;
}

const GENERAL = [
  "What needs my attention today?",
  "Which open PRs are highest risk, and why?",
  "Which changes are blocked by a policy gate?",
  "How has release risk trended over the last 12 weeks?",
];
const ON_RELEASE = [
  "Summarise the risk of this release",
  "What's blocking this from shipping?",
  "What would lower the risk?",
  "Have similar releases caused incidents?",
];

/** Parse one Server-Sent Events chunk sequence; returns leftover partial text. */
function drain(buffer: string, onEvent: (type: string, data: Record<string, unknown>) => void): string {
  const parts = buffer.split("\n\n");
  const rest = parts.pop() ?? "";
  for (const part of parts) {
    let type = "message";
    let data = "";
    for (const line of part.split("\n")) {
      if (line.startsWith("event:")) type = line.slice(6).trim();
      else if (line.startsWith("data:")) data += line.slice(5).trim();
    }
    if (!data) continue;
    try {
      onEvent(type, JSON.parse(data));
    } catch {
      /* ignore malformed chunk */
    }
  }
  return rest;
}

/** Top-bar "Ask ReleaseIQ" button and its chat panel. */
export function AskReleaseIQ() {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  // On phones the panel covers the page: close it when a link in an answer is followed.
  useEffect(() => {
    if (window.innerWidth < 640) setOpen(false);
  }, [pathname]);
  return (
    <>
      <button
        onClick={() => setOpen((v) => !v)}
        aria-label="Ask ReleaseIQ"
        aria-expanded={open}
        aria-controls="ask-releaseiq"
        className={cn("flex h-8 items-center gap-1.5 rounded-md px-2.5 text-[12px] font-medium ring-1 ring-inset ring-iq-400/30 transition-colors", open ? "bg-iq-500/30 text-white" : "bg-iq-500/15 text-iq-200 hover:bg-iq-500/25")}
      >
        <Icon name="sparkles" className="h-3.5 w-3.5" />
        <span className="hidden sm:inline">Ask ReleaseIQ</span>
      </button>
      {open && <AskPanel onClose={() => setOpen(false)} />}
    </>
  );
}

function AskPanel({ onClose }: { onClose: () => void }) {
  const { session } = useLive();
  const pathname = usePathname();
  const [messages, setMessages] = useState<Message[]>(() => loadChat());
  const [input, setInput] = useState("");
  const abortRef = useRef<AbortController | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const busy = messages.some((m) => m.pending);
  const onReleasePage = /^\/releases\/[^/]+$/.test(pathname ?? "");
  const suggestions = onReleasePage ? ON_RELEASE : GENERAL;

  useEffect(() => {
    inputRef.current?.focus();
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
    saveChat(messages);
  }, [messages]);
  useEffect(() => {
    return () => abortRef.current?.abort();
  }, []);

  const patchLast = (fn: (m: Message) => Message) => setMessages((ms) => ms.map((m, i) => (i === ms.length - 1 ? fn(m) : m)));

  const ask = useCallback(
    async (question: string) => {
      const q = question.trim();
      if (!q || busy) return;
      const history = messages.filter((m) => !m.error && m.content).map((m) => ({ role: m.role, content: m.content }));
      setMessages((ms) => [...ms, { role: "user", content: q }, { role: "assistant", content: "", pending: true, status: "Thinking" }]);
      setInput("");
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      try {
        const res = await fetch("/api/assistant", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ question: q, history, page: window.location.pathname + window.location.search }),
          signal: ctrl.signal,
        });
        if (!res.ok || !res.body) {
          const body = await res.json().catch(() => ({}));
          throw new Error(body.error ?? `Request failed (${res.status})`);
        }
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf = drain(buf + dec.decode(value, { stream: true }), (type, data) => {
            if (type === "text") patchLast((m) => ({ ...m, content: m.content + String(data.text ?? ""), status: undefined }));
            else if (type === "status") patchLast((m) => ({ ...m, status: String(data.text ?? "") }));
            else if (type === "error") patchLast((m) => ({ ...m, error: String(data.message ?? "Something went wrong.") }));
          });
        }
        patchLast((m) => ({ ...m, pending: false, status: undefined, error: m.error ?? (m.content ? undefined : "No answer came back. Try again.") }));
      } catch (e) {
        if (ctrl.signal.aborted) patchLast((m) => ({ ...m, pending: false, status: undefined, error: m.content ? undefined : "Stopped." }));
        else patchLast((m) => ({ ...m, pending: false, status: undefined, error: e instanceof Error ? e.message : "Something went wrong." }));
      } finally {
        abortRef.current = null;
      }
    },
    [busy, messages],
  );

  const retry = () => {
    const lastUser = [...messages].reverse().find((m) => m.role === "user");
    if (!lastUser) return;
    setMessages((ms) => ms.slice(0, -2));
    setTimeout(() => ask(lastUser.content), 0);
  };
  const reset = () => {
    abortRef.current?.abort();
    setMessages([]);
    inputRef.current?.focus();
  };

  const signedOut = session !== undefined && !session.user;

  return (
    <aside id="ask-releaseiq" role="dialog" aria-label="Ask ReleaseIQ" className="fixed inset-x-0 bottom-0 top-12 z-40 flex flex-col border-l border-slate-200 bg-white text-slate-900 shadow-2xl sm:left-auto sm:w-[440px]">
      <header className="flex items-center gap-2.5 border-b border-slate-100 px-4 py-3">
        <span className="flex h-7 w-7 items-center justify-center rounded-md bg-gradient-to-br from-iq-500 to-azure-600 text-white"><Icon name="sparkles" className="h-3.5 w-3.5" /></span>
        <div className="min-w-0 flex-1">
          <div className="text-[13.5px] font-semibold">Ask ReleaseIQ</div>
          <div className="truncate text-[11px] text-slate-500">Answers from your releases, PRs, policies and history</div>
        </div>
        {messages.length > 0 && (
          <button onClick={reset} className="flex h-7 items-center gap-1 rounded-md px-2 text-[12px] text-slate-600 hover:bg-slate-100" title="Start a new conversation">
            <Icon name="plus" className="h-3.5 w-3.5" /> New
          </button>
        )}
        <button onClick={onClose} className="flex h-7 w-7 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100" aria-label="Close">
          <Icon name="x" className="h-4 w-4" />
        </button>
      </header>

      <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4">
        {signedOut ? (
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-[13px] text-slate-600">
            <p className="font-medium text-slate-900">Sign in to use Ask ReleaseIQ</p>
            <p className="mt-1">It answers from your organisation&apos;s release data, so you need to be signed in with GitHub.</p>
            <Link href="/connect" onClick={onClose} className="mt-3 inline-flex h-8 items-center rounded-md bg-azure-600 px-3 text-[12px] font-medium text-white hover:bg-azure-700">Sign in with GitHub</Link>
          </div>
        ) : messages.length === 0 ? (
          <div>
            <p className="text-[13px] leading-relaxed text-slate-600">
              Ask about risk, approvals, policy gates, incidents or trends. Answers cite the releases and PRs they come from{onReleasePage ? ", and “this release” means the one you're looking at" : ""}.
            </p>
            <div className="mt-3 space-y-1.5">
              {suggestions.map((s) => (
                <button key={s} onClick={() => ask(s)} className="flex w-full items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-left text-[13px] text-slate-700 hover:border-iq-300 hover:bg-iq-50/50">
                  <Icon name="sparkles" className="h-3.5 w-3.5 shrink-0 text-iq-600" />
                  {s}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((m, i) =>
            m.role === "user" ? (
              <div key={i} className="ml-auto w-fit max-w-[85%] whitespace-pre-wrap rounded-lg rounded-br-sm bg-azure-600 px-3 py-2 text-[13px] text-white">{m.content}</div>
            ) : (
              <div key={i} className="flex gap-2">
                <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-gradient-to-br from-iq-500 to-azure-600 text-white"><Icon name="sparkles" className="h-3 w-3" /></span>
                <div className="min-w-0 flex-1 space-y-2">
                  {m.content && <Markdown text={m.content} />}
                  {m.pending && m.status && (
                    <div className="flex items-center gap-2 text-[12px] text-slate-500">
                      <span className="inline-flex gap-1"><span className="h-1.5 w-1.5 animate-bounce rounded-full bg-iq-500" /><span className="h-1.5 w-1.5 animate-bounce rounded-full bg-iq-500 [animation-delay:120ms]" /><span className="h-1.5 w-1.5 animate-bounce rounded-full bg-iq-500 [animation-delay:240ms]" /></span>
                      {m.status}…
                    </div>
                  )}
                  {m.error && (
                    <div className="flex items-start gap-2 rounded-md bg-red-50 px-3 py-2 text-[12px] text-red-700 ring-1 ring-inset ring-red-200">
                      <Icon name="alert" className="mt-px h-3.5 w-3.5 shrink-0" />
                      <span className="flex-1">{m.error}</span>
                      {i === messages.length - 1 && <button onClick={retry} className="font-medium underline">Retry</button>}
                    </div>
                  )}
                </div>
              </div>
            ),
          )
        )}
        <div ref={endRef} />
      </div>

      {!signedOut && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            ask(input);
          }}
          className="border-t border-slate-100 p-3"
        >
          <div className="flex items-end gap-2 rounded-lg border border-slate-200 px-3 py-2 focus-within:border-azure-500 focus-within:ring-2 focus-within:ring-azure-100">
            <textarea
              ref={inputRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  ask(input);
                }
              }}
              rows={1}
              maxLength={2000}
              placeholder={onReleasePage ? "Ask about this release…" : "Ask about your releases…"}
              className="max-h-32 min-h-[22px] flex-1 resize-none bg-transparent text-[13px] outline-none placeholder:text-slate-400"
            />
            {busy ? (
              <button type="button" onClick={() => abortRef.current?.abort()} className="text-[12px] font-medium text-slate-500 hover:text-slate-800">Stop</button>
            ) : (
              <button type="submit" disabled={!input.trim()} className="text-azure-600 hover:text-azure-800 disabled:text-slate-300" aria-label="Send"><Icon name="send" /></button>
            )}
          </div>
          <p className="mt-1.5 text-[10.5px] text-slate-400">Read-only: it explains, it doesn&apos;t approve or change anything. Questions are recorded in the audit trail.</p>
        </form>
      )}
    </aside>
  );
}

// Keep the conversation while moving between pages in this tab (per-viewer convenience only).
const KEY = "releaseiq.ask.v1";
function loadChat(): Message[] {
  try {
    const raw = sessionStorage.getItem(KEY);
    const v = raw ? (JSON.parse(raw) as Message[]) : [];
    return Array.isArray(v) ? v.filter((m) => !m.pending) : [];
  } catch {
    return [];
  }
}
function saveChat(ms: Message[]) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(ms.filter((m) => !m.pending).slice(-30)));
  } catch {
    /* storage unavailable */
  }
}
