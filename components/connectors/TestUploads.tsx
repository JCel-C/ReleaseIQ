"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { cn } from "@/lib/format";
import { ago } from "../live/parts";
import { Button, Card, CardHeader } from "../ui/primitives";

interface TokenRow {
  id: number;
  name: string;
  hint: string;
  created_by: string;
  created_at: string;
  last_used_at: string | null;
}
interface Upload {
  repository: string;
  sha: string;
  suite: string;
  kind: "tests" | "coverage";
  format: string;
  summary: string;
  receivedAt: string;
}

const Code = ({ children }: { children: string }) => <pre className="overflow-x-auto rounded-lg bg-navy-900 px-3.5 py-3 font-mono text-[11.5px] leading-relaxed text-slate-100">{children}</pre>;

/** Upload tokens for CI, the step to add to a pipeline, and the latest uploads. */
export function TestUploads({ tokens, recent, admin, demo, baseUrl }: { tokens: TokenRow[]; recent: Upload[]; admin: boolean; demo: boolean; baseUrl: string }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const endpoint = `${baseUrl.replace(/\/$/, "")}/api/ci/test-results`;

  const create = async () => {
    setBusy(true);
    setMsg(null);
    const r = await fetch("/api/testresults/tokens", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }) }).catch(() => null);
    const b = (await r?.json().catch(() => null)) as { token?: string; error?: string } | null;
    setBusy(false);
    if (!r?.ok || !b?.token) return setMsg({ ok: false, text: b?.error ?? "Couldn't create the token" });
    setCreated(b.token);
    setName("");
    router.refresh();
  };
  const revoke = async (id: number, label: string) => {
    if (!confirm(`Revoke "${label}"? Pipelines using it can no longer upload.`)) return;
    const r = await fetch(`/api/testresults/tokens/${id}`, { method: "DELETE" }).catch(() => null);
    setMsg(r?.ok ? { ok: true, text: `"${label}" revoked.` } : { ok: false, text: "Couldn't revoke the token" });
    router.refresh();
  };

  return (
    <Card>
      <div id="tests" />
      <CardHeader icon="checkCircle" title="Test results and coverage" description="Your pipeline uploads its test report (JUnit XML) and coverage (Cobertura, JaCoCo, LCOV or Istanbul) after the tests run. Failing tests raise a change's risk score and delay it; passing tests with good coverage lower it." />
      <div className="space-y-4 px-5 pb-5 pt-3 text-[13px] text-slate-700">
        {demo && <p className="text-[12.5px] text-slate-500">Demo data: the Contoso Bank releases show sample results. Connect a repository to upload your own.</p>}
        {!demo && (
          <>
            <div>
              <div className="mb-1.5 font-medium text-slate-900">GitHub Actions: add after your test step</div>
              <Code>{`      - name: Upload test results to Release Steward
        if: always()   # also when tests fail
        env:
          RELEASEIQ_TOKEN: \${{ secrets.RELEASEIQ_UPLOAD_TOKEN }}
          SHA: \${{ github.event.pull_request.head.sha || github.sha }}
        run: |
          curl -fsS -X POST -H "Authorization: Bearer $RELEASEIQ_TOKEN" \\
            --data-binary @junit.xml \\
            "${endpoint}?repository=$GITHUB_REPOSITORY&sha=$SHA&suite=unit&run_url=$GITHUB_SERVER_URL/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID"
          curl -fsS -X POST -H "Authorization: Bearer $RELEASEIQ_TOKEN" \\
            --data-binary @coverage/cobertura-coverage.xml \\
            "${endpoint}?repository=$GITHUB_REPOSITORY&sha=$SHA&suite=unit"`}</Code>
              <p className="mt-1.5 text-[12px] text-slate-500">Any CI tool works the same way (Azure Pipelines, Jenkins, GitLab CI, AWS CodeBuild): send the file with the full commit SHA. On pull requests, send the PR&apos;s head commit. Use one <code className="font-mono">suite</code> per test job (unit, integration, e2e); a new upload for the same suite and commit replaces the old one. Reports up to 10 MB; only the numbers and the first failing test names are kept.</p>
            </div>
            {admin ? (
              <div className="space-y-2">
                <div className="font-medium text-slate-900">Upload tokens</div>
                {created && (
                  <div className="rounded-lg bg-emerald-50 px-3.5 py-3 ring-1 ring-inset ring-emerald-200">
                    <div className="text-[12.5px] font-medium text-emerald-900">Copy this token now. It won&apos;t be shown again. Save it as the secret RELEASEIQ_UPLOAD_TOKEN in your CI.</div>
                    <code className="mt-1.5 block select-all break-all rounded bg-white px-2 py-1.5 font-mono text-[12px] text-slate-800 ring-1 ring-inset ring-emerald-200">{created}</code>
                  </div>
                )}
                {tokens.length > 0 && (
                  <ul className="divide-y divide-slate-100 rounded-lg ring-1 ring-inset ring-slate-200">
                    {tokens.map((t) => (
                      <li key={t.id} className="flex flex-wrap items-center gap-2 px-3.5 py-2.5">
                        <span className="font-medium text-slate-900">{t.name}</span>
                        <span className="font-mono text-[11.5px] text-slate-400">…{t.hint}</span>
                        <span className="text-[12px] text-slate-500">by {t.created_by} · {t.last_used_at ? `last used ${ago(t.last_used_at)}` : "never used"}</span>
                        <Button variant="ghost" className="ml-auto" onClick={() => revoke(t.id, t.name)}>Revoke</Button>
                      </li>
                    ))}
                  </ul>
                )}
                <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); void create(); }}>
                  <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="Name, e.g. payments CI" className="h-9 min-w-[220px] flex-1 rounded-lg border border-slate-200 bg-white px-3 text-[13px] outline-none focus:border-azure-300 focus:ring-2 focus:ring-azure-100" />
                  <Button type="submit" variant="primary" icon="plus" disabled={busy || !name.trim()}>{busy ? "Creating…" : "Create upload token"}</Button>
                </form>
                <p className="text-[12px] text-slate-500">A token can upload results for any repository connected to your organisation. It can&apos;t read anything.</p>
              </div>
            ) : (
              <p className="text-[12.5px] text-slate-500">An admin creates the upload token for your pipeline.</p>
            )}
            {msg && <p role="status" className={cn("rounded-md px-3 py-2 ring-1 ring-inset", msg.ok ? "bg-emerald-50 text-emerald-800 ring-emerald-200" : "bg-red-50 text-red-700 ring-red-200")}>{msg.text}</p>}
            <div>
              <div className="mb-1.5 font-medium text-slate-900">Latest uploads</div>
              {recent.length ? (
                <ul className="space-y-1 text-[12.5px]">
                  {recent.map((u, i) => (
                    <li key={i} className="flex flex-wrap gap-x-2 text-slate-600">
                      <span className="font-medium text-slate-800">{u.repository}</span>
                      <span className="font-mono text-slate-400">{u.sha.slice(0, 7)}</span>
                      <span>{u.suite} · {u.summary}</span>
                      <span className="text-slate-400">{ago(u.receivedAt)}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-[12.5px] text-slate-500">Nothing uploaded yet.</p>
              )}
            </div>
          </>
        )}
      </div>
    </Card>
  );
}
