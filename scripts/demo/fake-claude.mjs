// Simulated Claude API for the demo recording ONLY. There is no API key in the demo; the app is
// pointed here with ANTHROPIC_BASE_URL. It speaks the Messages API streaming protocol (SSE):
// turn 1 answers with tool_use calls (get_overview + get_governance, or get_change for the
// release on screen); turn 2 builds a text answer from the tool_result JSON the app sends back,
// citing releases with markdown links that came from the tool results.
//
// The narration says so: "Recorded with a simulated model response; with a real API key the
// answer comes from Claude." Never put a real key in the demo environment.
//
//   node scripts/demo/fake-claude.mjs [port]

import { createServer } from "node:http";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let seq = 0;

function textOf(content) {
  if (typeof content === "string") return content;
  return (content ?? []).filter((b) => b.type === "text").map((b) => b.text).join("\n");
}

/** Decide the tool calls for a new question. */
function planTools(question) {
  const page = question.match(/on the ReleaseIQ page \/releases\/([\w-]+)/)?.[1];
  const q = question.split("<context>")[0].toLowerCase();
  if (page && /\bthis\b/.test(q)) return [{ name: "get_change", input: { id: page } }];
  if (/attention|today|priorit/.test(q)) return [{ name: "get_overview", input: {} }, { name: "get_governance", input: {} }];
  return [{ name: "get_overview", input: {} }];
}

const link = (label, href) => (href ? `[${label}](${href})` : label);
const short = (change) => change.replace(/^[^/\s]+\//, ""); // "contoso-bank/payments-api PR #87" → "payments-api PR #87"
const reason = (detail) => detail.split(/[:.]/)[0].trim(); // first clause of a policy detail
const roles = (list) => (list.length > 3 ? `${list.slice(0, 3).join(", ")} and ${list.length - 3} more` : list.join(", "));
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;

/** Build the answer from the tool results (only facts and links that are in them). */
function answer(results) {
  const ov = results.get("get_overview");
  const gov = results.get("get_governance");
  const ch = results.get("get_change");

  if (ch && !ch.notFound) {
    const a = ch.assessment;
    const name = short(`${ch.repository} ${a.tag}`);
    const gate = ch.policyGate;
    const pending = ch.approvals.filter((x) => x.status === "pending");
    const rejected = ch.approvals.filter((x) => x.status === "rejected");
    const lines = [];
    if (gate.status === "Compliant" && !pending.length) {
      lines.push(`**Nothing is blocking ${link(name, ch.link)}.** It scores ${a.risk.score}/100 (${a.risk.level}) and every enabled policy passes.`);
    } else {
      const hardFirst = gate.issues.filter((i) => i.outcome === "blocked").map((i) => reason(i.detail));
      lines.push(`**${link(name, ch.link)} is ${gate.status === "Blocked" ? "blocked" : "not ready to ship yet"}${hardFirst.length ? `: ${hardFirst.join("; ").toLowerCase()}` : ""}.** It scores ${a.risk.score}/100 (${a.risk.level}).`);
      lines.push("");
      const hard = gate.issues.filter((i) => i.outcome === "blocked");
      if (hard.length) {
        lines.push("**Policy gate**");
        for (const i of hard) lines.push(`- **${i.policy}**: ${i.detail}`);
        lines.push("");
      }
      if (rejected.length || pending.length) {
        lines.push("**Approvals**");
        for (const r of rejected) lines.push(`- ${r.role}: rejected by ${r.decidedBy}${r.comment ? `: "${r.comment}"` : ""}`);
        if (pending.length) lines.push(`- Still waiting for ${roles(pending.map((p) => p.role))}`);
        lines.push("");
      }
    }
    const drivers = a.riskDrivers.filter((d) => d.points > 0).slice(0, 3);
    if (drivers.length) lines.push(`**Why the risk is ${a.risk.score}/100:** ${drivers.map((d) => `${d.factor.toLowerCase()} (+${Math.round(d.points)})`).join(", ")}.`, "");
    if (a.recommendation.conditions.length) {
      lines.push("**What would unblock it**");
      for (const c of a.recommendation.conditions.slice(0, 3)) lines.push(`- ${c}`);
    }
    return lines.join("\n");
  }

  if (ov) {
    const lines = [];
    const blocked = gov?.needsAttention.filter((x) => x.gate === "Blocked") ?? [];
    const pending = gov?.pendingApprovals ?? [];
    const changesWaiting = new Set(pending.map((p) => p.change)).size;
    lines.push(`**${plural(blocked.length, "change")} ${blocked.length === 1 ? "is" : "are"} blocked by policy, and ${plural(changesWaiting, "change")} ${changesWaiting === 1 ? "is" : "are"} waiting for approval.** Start with the highest-risk open pull requests.`);
    lines.push("");
    if (blocked.length) {
      lines.push("**Blocked by policy**");
      for (const b of blocked.slice(0, 4)) lines.push(`- ${link(short(b.change), b.link)}: ${b.issues.slice(0, 2).map((i) => reason(i.split(": ").slice(1).join(": ") || i)).join("; ")}`);
      lines.push("");
    }
    const prs = ov.highestRiskOpenPrs.slice(0, 3);
    if (prs.length) {
      lines.push("**Highest-risk open PRs**");
      for (const p of prs) lines.push(`- ${link(`${p.repository.split("/").pop()} ${p.label}`, p.link)}: ${p.risk}/100 ${p.level}, ${p.decision.toLowerCase()}${p.mainDriver ? `; main driver ${p.mainDriver.toLowerCase()}` : ""}`);
      lines.push("");
    }
    if (pending.length) {
      const byChange = new Map();
      for (const p of pending) byChange.set(p.change, { link: p.link, roles: [...(byChange.get(p.change)?.roles ?? []), p.role] });
      const top = [...byChange].slice(0, 3);
      lines.push("**Waiting for approval**");
      for (const [change, v] of top) lines.push(`- ${link(short(change), v.link)}: ${roles(v.roles)}`);
      if (byChange.size > top.length) lines.push(`- …and ${plural(byChange.size - top.length, "more change")} on the Approvals page`);
    }
    return lines.join("\n");
  }
  return "I couldn't find that in your ReleaseIQ data. Try asking about a release, a pull request, approvals or trends.";
}

function sse(res, type, data) {
  res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
}

async function stream(res, body, blocks, stopReason) {
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive", "request-id": `req_demo_${++seq}` });
  sse(res, "message_start", { message: { id: `msg_demo_${seq}`, type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1200, output_tokens: 1 } } });
  for (const [index, b] of blocks.entries()) {
    if (b.type === "tool_use") {
      sse(res, "content_block_start", { index, content_block: { type: "tool_use", id: b.id, name: b.name, input: {} } });
      sse(res, "content_block_delta", { index, delta: { type: "input_json_delta", partial_json: JSON.stringify(b.input) } });
      await sleep(150);
    } else {
      sse(res, "content_block_start", { index, content_block: { type: "text", text: "" } });
      // Stream word by word at a readable pace
      for (const piece of b.text.match(/\S+\s*|\s+/g) ?? []) {
        sse(res, "content_block_delta", { index, delta: { type: "text_delta", text: piece } });
        await sleep(28);
      }
    }
    sse(res, "content_block_stop", { index });
  }
  sse(res, "message_delta", { delta: { stop_reason: stopReason, stop_sequence: null }, usage: { output_tokens: 180 } });
  sse(res, "message_stop", {});
  res.end();
}

export function startFakeClaude(port = 0) {
  const server = createServer((req, res) => {
    if (req.method !== "POST" || !req.url.startsWith("/v1/messages")) {
      res.writeHead(404, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ type: "error", error: { type: "not_found_error", message: "Demo stand-in only serves POST /v1/messages" } }));
    }
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", async () => {
      const body = JSON.parse(raw);
      if (process.env.FAKE_CLAUDE_DEBUG) console.error(JSON.stringify(body.messages.map((m) => ({ role: m.role, content: typeof m.content === "string" ? m.content.slice(0, 80) : m.content.map((c) => ({ ...c, content: typeof c.content === "string" ? c.content.slice(0, 60) : c.content, text: c.text?.slice(0, 40) })) }))));
      const msgs = body.messages ?? [];
      const last = msgs.at(-1);
      const toolResults = Array.isArray(last?.content) ? last.content.filter((b) => b.type === "tool_result") : [];
      await sleep(400); // a little "thinking" time
      if (!toolResults.length) {
        const calls = planTools(textOf(last?.content)).map((c, i) => ({ type: "tool_use", id: `toolu_demo_${seq}_${i}`, ...c }));
        return stream(res, body, calls, "tool_use");
      }
      // Map tool_use ids (previous assistant turn) to names, then parse the results
      const prev = msgs.at(-2);
      const names = new Map((Array.isArray(prev?.content) ? prev.content : []).filter((b) => b.type === "tool_use").map((b) => [b.id, b.name]));
      const results = new Map();
      for (const r of toolResults) {
        const text = typeof r.content === "string" ? r.content : textOf(r.content);
        try {
          results.set(names.get(r.tool_use_id), JSON.parse(text));
        } catch {
          /* tool error text: ignore */
        }
      }
      return stream(res, body, [{ type: "text", text: answer(results) }], "end_turn");
    });
  });
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve({ server, port: server.address().port })));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { port } = await startFakeClaude(Number(process.argv[2] ?? 0));
  console.log(`[fake-claude] simulated Messages API on http://127.0.0.1:${port} (demo only)`);
}
