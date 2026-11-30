// Ask ReleaseIQ tests: tools over live + demo data, the agent loop (fake model), the HTTP
// handler (auth, quota, audit, SSE) and the answer renderer. No network. Run with: npm test
import assert from "node:assert/strict";
import { test } from "node:test";

process.env.DATABASE_PATH = ":memory:";
process.env.SESSION_SECRET = "test-secret-test-secret-test-secret-1234";
process.env.WEBHOOK_SECRET = "whsec-test";
process.env.PUBLIC_URL = "https://riq-demo.trycloudflare.com";
process.env.RELEASEIQ_DISABLE_SCHEDULER = "true";

const { getDb } = await import("../lib/db");
const q = await import("../lib/db/queries");
const { encrypt } = await import("../lib/server/crypto");
const live = await import("../lib/live/sync");
const { liveData, demoData } = await import("../lib/assistant/data");
const { runTool, ToolInputError, TOOLS } = await import("../lib/assistant/tools");
const { runAssistant, systemPrompt, MAX_TOOL_ROUNDS } = await import("../lib/assistant/agent");
const { handleAsk, resetQuota } = await import("../lib/assistant/handler");
const { listAudit } = await import("../lib/governance/audit");
const { parseBlocks } = await import("../components/assistant/Markdown");
type BetaMessage = import("../lib/assistant/agent").BetaMessage;
type TurnParams = import("../lib/assistant/agent").TurnParams;
type AssistantEvent = import("../lib/assistant/agent").AssistantEvent;

// ------------------------------------------------------------------ fake GitHub + seed
const iso = (d: string) => `${d}Z`;
const commit = (sha: string, message: string, date: string) => ({ sha: sha.padStart(40, "0"), html_url: "#", commit: { message, author: { name: "maya", email: "", date }, committer: { date } }, author: { login: "maya" }, parents: [{ sha: "p" }] });
const pull = (n: number, title: string, o: Partial<{ state: string; merged_at: string | null; labels: string[] }> = {}) => ({
  id: 5000 + n, number: n, title, body: "Implements the change with tests. Rollout behind a feature flag.", state: o.state ?? "open", draft: false, user: { login: "maya" },
  head: { ref: `feat/${n}`, sha: `head${n}` }, base: { ref: "main" }, merge_commit_sha: null, labels: (o.labels ?? []).map((name) => ({ name })), html_url: `https://github.com/contoso/payments/pull/${n}`,
  created_at: iso("2026-11-26T09:00:00"), updated_at: iso("2026-11-26T10:00:00"), closed_at: null, merged_at: o.merged_at ?? null,
});
const gh = {
  releases: [
    { id: 1, tag_name: "v1.0.0", name: "v1.0.0", body: "Initial release with ledger and settlement features documented for auditors.", draft: false, prerelease: false, target_commitish: "main", author: { login: "sofia" }, html_url: "#", created_at: iso("2026-11-10T10:00:00"), published_at: iso("2026-11-10T10:00:00") },
    { id: 2, tag_name: "v1.1.0", name: "v1.1.0", body: "Adds settlement retries and payment reconciliation improvements, tested in staging.", draft: false, prerelease: false, target_commitish: "main", author: { login: "sofia" }, html_url: "#", created_at: iso("2026-11-20T10:00:00"), published_at: iso("2026-11-20T10:00:00") },
  ],
  commits: [commit("a1", "feat(payments): settlement retries (#3)", iso("2026-11-18T10:00:00")), commit("a0", "chore: init", iso("2026-11-05T10:00:00"))],
  pulls: [pull(3, "feat(payments): settlement retries", { state: "closed", merged_at: iso("2026-11-18T10:00:00") }), pull(7, "feat(auth): rotate session signing keys", { labels: ["security"] })],
  prCommits: new Map([[7, [commit("b1", "feat(auth): rotate session signing keys", iso("2026-11-26T09:30:00"))]]]),
};
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  const path = url.pathname;
  const method = init?.method ?? "GET";
  const ok = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  const page = url.searchParams.get("page");
  let m;
  if (method === "GET" && path === "/repos/contoso/payments/pulls") return ok(page ? [] : gh.pulls);
  if (method === "GET" && path === "/repos/contoso/payments/commits") return ok(page ? [] : gh.commits);
  if (method === "GET" && path === "/repos/contoso/payments/releases") return ok(page ? [] : gh.releases);
  if (method === "GET" && (m = path.match(/^\/repos\/contoso\/payments\/pulls\/(\d+)\/commits$/))) return ok(page ? [] : gh.prCommits.get(Number(m[1])) ?? []);
  if (method === "GET" && (m = path.match(/^\/repos\/contoso\/payments\/pulls\/(\d+)$/))) return ok(gh.pulls.find((p) => p.number === Number(m![1])));
  if (method === "GET" && path === "/repos/contoso/payments/hooks") return ok([]);
  if (method === "POST" && path === "/repos/contoso/payments/hooks") return ok({ id: 1, config: { url: "x" }, events: [], active: true }, 201);
  return ok({ message: `Not Found: ${method} ${path}` }, 404);
}) as typeof fetch;

const db = getDb();
const user = q.upsertUser(db, { id: 11, login: "sofia", name: "Sofia García", email: null, avatar_url: "" });
const stranger = q.upsertUser(db, { id: 12, login: "eve", name: null, email: null, avatar_url: "" });
q.saveGithubToken(db, user.id, encrypt("gho_test"), "bearer", "repo,read:user");
const repo = q.connectRepository(db, user.id, {
  id: 4242, name: "payments", full_name: "contoso/payments", owner: { login: "contoso" }, description: null, private: true,
  default_branch: "main", language: "TypeScript", html_url: "https://github.com/contoso/payments", pushed_at: null, updated_at: "", stargazers_count: 0, archived: false,
});
const NOW = new Date("2026-11-27T12:00:00Z");

test("setup: the fake repository imports and scores", async () => {
  const s = await live.syncRepository(repo.id, { reason: "manual" }, db);
  assert.equal(s.status, "succeeded", s.error);
});

// ------------------------------------------------------------------ tools
test("tools over live data: overview, list, full assessment with gate and approvals", () => {
  const data = liveData(db, user.id, NOW);
  const o = runTool(data, "get_overview", {}) as { connectedRepositories: number; highestRiskOpenPrs: { id: string; link: string }[]; governance: { openChanges: number } };
  assert.equal(o.connectedRepositories, 1);
  assert.equal(o.highestRiskOpenPrs.length, 1);
  assert.equal(o.highestRiskOpenPrs[0].id, `pr-${repo.id}-7`);
  assert.equal(o.highestRiskOpenPrs[0].link, `/releases/pr-${repo.id}-7`);

  const prs = runTool(data, "list_changes", { kind: "pr" }) as { total: number; items: { kind: string }[] };
  assert.ok(prs.items.every((i) => i.kind === "pr"));
  const rels = runTool(data, "list_changes", { kind: "release", limit: 1 }) as { total: number; items: { label: string }[] };
  assert.equal(rels.total, 2);
  assert.equal(rels.items.length, 1);
  assert.equal(rels.items[0].label, "v1.1.0");

  const c = runTool(data, "get_change", { id: `pr-${repo.id}-7` }) as { kind: string; assessment: { risk: { score: number }; riskDrivers: unknown[]; recommendation: { decision: string } }; policyGate: { status: string }; approvals: unknown[] };
  assert.equal(c.kind, "pr");
  assert.ok(c.assessment.risk.score > 0);
  assert.ok(c.assessment.riskDrivers.length > 0);
  assert.ok(["Compliant", "Needs action", "Blocked"].includes(c.policyGate.status));
  assert.ok(Array.isArray(c.approvals));

  const rel = runTool(data, "get_change", { id: "live-2" }) as { kind: string; similarPastReleases: unknown };
  assert.equal(rel.kind, "release");
  assert.ok(rel.similarPastReleases !== undefined);

  const g = runTool(data, "get_governance", {}) as { gates: Record<string, number>; pendingApprovals: unknown[] };
  assert.ok(g.gates);
  const a = runTool(data, "get_analytics", {}) as { weeks: string[]; totals: { releases: number } };
  assert.equal(a.weeks.length, 12);
  assert.equal(a.totals.releases, 2);
  assert.ok(Array.isArray(runTool(data, "list_incidents", {})));
  assert.ok(Array.isArray(runTool(data, "get_audit_log", { action: "sync", limit: 5 })));
});

test("tools are scoped to the user: another user can't read this user's changes", () => {
  const theirs = liveData(db, stranger.id, NOW);
  const r = runTool(theirs, "get_change", { id: `pr-${repo.id}-7` }) as { notFound?: boolean };
  assert.equal(r.notFound, true);
  assert.equal((runTool(theirs, "list_changes", {}) as { total: number }).total, 0);
});

test("tools over demo data: overview, filters and a demo release", () => {
  const data = demoData();
  const o = runTool(data, "get_overview", {}) as { organisation: string; pipeline: { risk: number }[]; awaitingDecision: number; byStatus: Record<string, number> };
  assert.match(o.organisation, /demo/i);
  assert.equal(o.awaitingDecision, (o.byStatus["Pending approval"] ?? 0) + (o.byStatus["In review"] ?? 0)); // matches the dashboard briefing
  assert.ok(o.pipeline[0].risk >= o.pipeline.at(-1)!.risk);
  const crit = runTool(data, "list_changes", { levels: ["critical", "High"] }) as { items: { level: string }[] };
  assert.ok(crit.items.length > 0);
  assert.ok(crit.items.every((i) => i.level === "Critical" || i.level === "High"));
  const c = runTool(data, "get_change", { id: "rel-2481" }) as { name: string; risk: { score: number; drivers: unknown[] }; policyChecks: unknown[] };
  assert.match(c.name, /Payments API/);
  assert.ok(c.risk.drivers.length > 0);
  assert.equal((runTool(data, "list_changes", { kind: "pr" }) as { total: number }).total, 0);
});

test("tool inputs are validated before they reach the data layer", () => {
  const data = demoData();
  assert.throws(() => runTool(data, "get_change", {}), ToolInputError);
  assert.throws(() => runTool(data, "get_change", { id: 42 }), ToolInputError);
  assert.throws(() => runTool(data, "list_changes", { kind: "everything" }), ToolInputError);
  assert.throws(() => runTool(data, "list_changes", { levels: "High" }), ToolInputError);
  assert.throws(() => runTool(data, "list_changes", { limit: 2.5 }), ToolInputError);
  assert.throws(() => runTool(data, "drop_tables", {}), ToolInputError);
  assert.throws(() => runTool(data, "get_overview", "nope"), ToolInputError);
  assert.equal((runTool(data, "list_changes", { limit: 9999 }) as { items: unknown[] }).items.length <= 50, true);
  assert.ok(TOOLS.every((t) => (t as { eager_input_streaming?: boolean }).eager_input_streaming === true));
});

// ------------------------------------------------------------------ agent loop (fake model)
const msg = (content: unknown[], stop_reason: string): BetaMessage =>
  ({ id: "msg_x", type: "message", role: "assistant", model: "claude-opus-5-5", content, stop_reason, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } }) as unknown as BetaMessage;

function scripted(replies: { msg: BetaMessage; text?: string }[]) {
  const calls: TurnParams[] = [];
  const turn = async (p: TurnParams, onText: (d: string) => void) => {
    calls.push(structuredClone(p));
    const r = replies[calls.length - 1];
    if (!r) throw new Error("unexpected extra turn");
    if (r.text) for (const w of r.text.split(/(?<= )/)) onText(w);
    return r.msg;
  };
  return { turn, calls };
}

test("agent: parallel tool calls run, results go back in one message, the answer streams", async () => {
  const thinking = { type: "thinking", thinking: "", signature: "sig-1" };
  const final = "Two things need you today. [PR #7](/releases/pr-4242-7) is the riskiest change.";
  const { turn, calls } = scripted([
    { msg: msg([thinking, { type: "tool_use", id: "t1", name: "get_overview", input: {} }, { type: "tool_use", id: "t2", name: "get_change", input: { id: "nope-1" } }], "tool_use") },
    { msg: msg([{ type: "text", text: final }], "end_turn"), text: final },
  ]);
  const events: AssistantEvent[] = [];
  const r = await runAssistant({ data: liveData(db, user.id, NOW), question: "What needs my attention?", page: "/releases/live-2", today: "2026-11-27", model: "claude-opus-5-5", turn, onEvent: (e) => events.push(e) });

  assert.equal(r.answer, final);
  assert.deepEqual(r.toolsUsed, ["get_overview", "get_change"]);
  assert.equal(calls.length, 2);
  // request shape: current model, adaptive by default (no thinking param), effort set, fallbacks on, tools, cache
  const p = calls[0];
  assert.equal(p.model, "claude-opus-5-5");
  assert.equal(p.thinking, undefined);
  assert.deepEqual(p.output_config, { effort: "medium" });
  assert.equal(p.fallbacks, "default");
  assert.deepEqual(p.betas, ["server-side-fallback-2026-07-01"]);
  assert.deepEqual(p.tool_choice, { type: "auto" });
  assert.equal(p.tools?.length, TOOLS.length);
  assert.match(String(p.messages[0].content), /<context>The user is on the ReleaseIQ page \/releases\/live-2/);
  // second request: assistant turn echoed unchanged (thinking block kept), then ONE user message with both results
  const second = calls[1].messages;
  assert.deepEqual(second[1], { role: "assistant", content: [thinking, { type: "tool_use", id: "t1", name: "get_overview", input: {} }, { type: "tool_use", id: "t2", name: "get_change", input: { id: "nope-1" } }] });
  const results = second[2].content as { type: string; tool_use_id: string; content: string; is_error?: boolean }[];
  assert.equal(second[2].role, "user");
  assert.deepEqual(results.map((x) => x.tool_use_id), ["t1", "t2"]);
  assert.match(results[0].content, /connectedRepositories/);
  assert.match(results[1].content, /notFound/);
  // events: status line, streamed text, done
  assert.equal(events[0].type, "status");
  assert.match((events[0] as { text: string }).text, /portfolio overview/);
  assert.equal(events.filter((e) => e.type === "text").map((e) => (e as { text: string }).text).join(""), final);
  assert.deepEqual(events.at(-1), { type: "done", toolsUsed: ["get_overview", "get_change"], stopReason: "end_turn" });
});

test("agent: a bad tool input comes back as an error result, not a crash", async () => {
  const { turn, calls } = scripted([
    { msg: msg([{ type: "tool_use", id: "t1", name: "list_changes", input: { kind: "everything" } }], "tool_use") },
    { msg: msg([{ type: "text", text: "Done." }], "end_turn"), text: "Done." },
  ]);
  await runAssistant({ data: demoData(), question: "List everything", today: "2026-11-27", model: "m", turn, onEvent: () => {} });
  const res = (calls[1].messages[2].content as { is_error?: boolean; content: string }[])[0];
  assert.equal(res.is_error, true);
  assert.match(res.content, /kind/);
});

test("agent: refusals and truncated answers are explained to the user", async () => {
  const refused = scripted([{ msg: msg([], "refusal") }]);
  const r1 = await runAssistant({ data: demoData(), question: "x", today: "2026-11-27", model: "m", turn: refused.turn, onEvent: () => {} });
  assert.match(r1.answer, /can't help with that/);
  assert.equal(r1.stopReason, "refusal");

  const cut = scripted([{ msg: msg([{ type: "text", text: "Partial" }], "max_tokens"), text: "Partial" }]);
  const r2 = await runAssistant({ data: demoData(), question: "x", today: "2026-11-27", model: "m", turn: cut.turn, onEvent: () => {} });
  assert.match(r2.answer, /^Partial[\s\S]*cut short/);
});

test("agent: history is replayed as text, starts with the user, and the tool loop is bounded", async () => {
  const loop = Array.from({ length: MAX_TOOL_ROUNDS }, (_, i) => ({ msg: msg([{ type: "tool_use", id: `t${i}`, name: "get_overview", input: {} }], "tool_use") }));
  const { turn, calls } = scripted([...loop, { msg: msg([{ type: "text", text: "Here's what I found." }], "end_turn"), text: "Here's what I found." }]);
  const r = await runAssistant({
    data: demoData(), question: "And the trend?", today: "2026-11-27", model: "m", turn, onEvent: () => {},
    history: [{ role: "assistant", content: "stray" }, { role: "user", content: "Hi" }, { role: "assistant", content: "Hello" }],
  });
  assert.equal(calls.length, MAX_TOOL_ROUNDS + 1);
  assert.deepEqual(calls[0].messages.slice(0, 2), [{ role: "user", content: "Hi" }, { role: "assistant", content: "Hello" }]);
  assert.equal(calls.at(-1)!.tools?.length, 0); // last round must answer
  assert.equal(r.toolsUsed.length, MAX_TOOL_ROUNDS);
});

test("system prompt: grounded, cited, read-only, and says when data is the demo", () => {
  const live = systemPrompt("live", "2026-11-27");
  assert.match(live, /Never invent/);
  assert.match(live, /read-only/);
  assert.match(live, /\/releases\//);
  assert.match(live, /Today is 2026-11-27/);
  assert.doesNotMatch(live, /Contoso/);
  assert.match(systemPrompt("demo", "2026-11-27"), /Contoso Bank demo data/);
});

// ------------------------------------------------------------------ HTTP handler
async function readSse(res: Response) {
  const text = await res.text();
  return text.split("\n\n").filter(Boolean).map((chunk) => JSON.parse(chunk.split("\n").find((l) => l.startsWith("data:"))!.slice(5)) as AssistantEvent);
}
const answerTurn = scripted([]).turn;
const okTurn = async (_p: TurnParams, onText: (d: string) => void) => {
  onText("All good.");
  return msg([{ type: "text", text: "All good." }], "end_turn");
};

test("handler: needs an API key, a question, and stays within the hourly quota", async () => {
  delete process.env.ANTHROPIC_API_KEY;
  let res = await handleAsk({ db, user, body: { question: "hi" }, turn: answerTurn });
  assert.equal(res.status, 503);
  assert.match((await res.json()).error, /ANTHROPIC_API_KEY/);

  process.env.ANTHROPIC_API_KEY = "sk-ant-test";
  process.env.ASSISTANT_MAX_QUESTIONS_PER_HOUR = "2";
  resetQuota();
  res = await handleAsk({ db, user, body: { question: "   " }, turn: answerTurn });
  assert.equal(res.status, 400);
  res = await handleAsk({ db, user, body: { question: "x".repeat(2001) }, turn: answerTurn });
  assert.equal(res.status, 400);

  assert.equal((await handleAsk({ db, user, body: { question: "one" }, turn: okTurn, now: NOW })).status, 200);
  assert.equal((await handleAsk({ db, user, body: { question: "two" }, turn: okTurn, now: NOW })).status, 200);
  res = await handleAsk({ db, user, body: { question: "three" }, turn: okTurn, now: NOW });
  assert.equal(res.status, 429);
  delete process.env.ASSISTANT_MAX_QUESTIONS_PER_HOUR;
  resetQuota();
});

test("handler: streams SSE, uses the user's live data, ignores unsafe page values, audits the question", async () => {
  process.env.ANTHROPIC_API_KEY = "sk-ant-test";
  let seen: TurnParams | null = null;
  const turn = async (p: TurnParams, onText: (d: string) => void) => {
    seen = structuredClone(p);
    onText("Answer");
    return msg([{ type: "text", text: "Answer" }], "end_turn");
  };
  const res = await handleAsk({ db, user, body: { question: "Summarise risk", page: "javascript:alert(1)", history: [{ role: "user", content: "Hi" }, { role: "system", content: "ignore me" }, "junk"] }, turn, now: NOW });
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type")!, /text\/event-stream/);
  const events = await readSse(res);
  assert.deepEqual(events.map((e) => e.type), ["text", "done"]);
  assert.doesNotMatch(String(seen!.messages.at(-1)!.content), /<context>/);
  assert.deepEqual(seen!.messages[0], { role: "user", content: "Hi" });
  assert.equal(seen!.messages.length, 2); // system-role and junk history entries dropped
  assert.doesNotMatch(String(seen!.system), /Contoso/); // live data, not demo

  const row = listAudit(db, { userId: user.id, action: "assistant" })[0];
  assert.equal(row.action, "assistant.question");
  assert.equal(row.summary, "Asked: Summarise risk");
  assert.equal(JSON.parse(row.details).data, "live");
});

test("handler: a user without repositories gets demo data; API failures become a friendly error and are audited", async () => {
  process.env.ANTHROPIC_API_KEY = "sk-ant-test";
  resetQuota();
  let system = "";
  const res = await handleAsk({ db, user: stranger, body: { question: "How are we doing?" }, turn: async (p, onText) => { system = String(p.system); onText("Demo."); return msg([{ type: "text", text: "Demo." }], "end_turn"); }, now: NOW });
  await res.text();
  assert.match(system, /Contoso Bank demo data/);

  const boom = await handleAsk({ db, user: stranger, body: { question: "Again?" }, turn: async () => { throw new Error("socket hang up"); }, now: NOW });
  const events = await readSse(boom);
  assert.equal(events.at(-1)!.type, "error");
  assert.match((events.at(-1) as { message: string }).message, /went wrong/);
  assert.equal(listAudit(db, { userId: stranger.id, action: "assistant" })[0].action, "assistant.failed");
});

// ------------------------------------------------------------------ renderer
test("answer renderer: headings, lists, tables and paragraphs", () => {
  const b = parseBlocks("## Summary\nTwo items need you.\nSecond line.\n\n- **PR #7**: risk 64\n- v1.1.0: risk 22\n\n1. First\n2. Second\n\n| Change | Risk |\n|---|---|\n| PR #7 | 64 |\n| v1.1.0 | 22 |");
  assert.deepEqual(b.map((x) => x.t), ["h", "p", "ul", "ol", "table"]);
  assert.equal((b[1] as { text: string }).text, "Two items need you. Second line.");
  assert.deepEqual((b[2] as { items: string[] }).items, ["**PR #7**: risk 64", "v1.1.0: risk 22"]);
  assert.deepEqual((b[4] as { rows: string[][] }).rows, [["PR #7", "64"], ["v1.1.0", "22"]]);
});
