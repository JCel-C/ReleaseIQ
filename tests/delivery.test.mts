// Assessment Delivery tests: five formats, one source of truth. Run with: npm test
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";

process.env.DATABASE_PATH = ":memory:";
process.env.SESSION_SECRET = "test-secret-test-secret-test-secret-1234";

const { assessPullRequest } = await import("../lib/engine/pr");
const d = await import("../lib/delivery");
const { getDb } = await import("../lib/db");
const q = await import("../lib/db/queries");
const engine = await import("../lib/engine");

const commit = (sha: string, message: string, date: string, login = "maya") => ({ sha: sha.padStart(40, "0"), commit: { message, author: { name: login, date }, committer: { date } }, author: { login }, parents: [{ sha: "p" }] });
const prInput = (title: string, body: string, labels: string[] = [], msgs = ["feat: change"]) => ({
  repository: { fullName: "contoso/payments-api", defaultBranch: "main" },
  pr: { number: 42, title, body, draft: false, user: { login: "maya" }, labels: labels.map((name) => ({ name })), head: { ref: "feat/x", sha: "h" }, base: { ref: "main" }, created_at: "2026-11-24T09:00:00Z", updated_at: "2026-11-24T11:00:00Z" },
  commits: msgs.map((m, i) => commit(`c${i}`, m, "2026-11-24T10:00:00Z")),
  latestRelease: { tag_name: "v1.4.0", name: "v1.4.0", published_at: "2026-11-20T10:00:00Z", created_at: "2026-11-20T10:00:00Z" },
  priorCommits: [commit("p1", "chore: older work", "2026-11-10T10:00:00Z")],
});

const risky = assessPullRequest(prInput("feat(settlement): migrate ledger_entries to partitioned table <script>", "Adds a partitioned ledger table with an expand/contract migration & backfill. Tested in staging.", ["payments"], ["feat: partitioned ledger_entries migration", "test: backfill tests"]) as never);
const ctx = (a = risky) => ({ assessment: a, repository: "contoso/payments-api", generatedAt: "2026-11-29T09:00:00.000Z", links: { pr: "https://github.com/contoso/payments-api/pull/42", run: "https://github.com/contoso/payments-api/actions/runs/7" }, recipients: ["cab@contoso.com"] });
const dec = new TextDecoder();
const text = (c: string | Uint8Array) => (typeof c === "string" ? c : dec.decode(c));
const emlPart = (eml: string, type: string) => {
  const m = eml.split(/\r\n--releasesteward-[0-9a-f]+/).find((p) => p.includes(`Content-Type: ${type}`))!;
  return Buffer.from(m.split("\r\n\r\n")[1].replace(/\s+/g, ""), "base64").toString("utf8");
};

test("one source of truth: every format carries the same reference, input hash, score and decision", () => {
  const c = ctx();
  const a = c.assessment;
  const ref = d.refId(a);
  assert.match(ref, /^RIQ-[0-9A-F]{8}$/);
  const email = d.renderEmail(c);
  const docs = {
    "pr-comment": d.renderPrComment(c),
    "email-text": email.text,
    "email-html": email.html,
    "executive-brief": d.renderExecutiveBrief(c).markdown,
    "cab-packet": d.renderCabPacket(c).markdown,
  };
  for (const [name, body] of Object.entries(docs)) {
    assert.ok(body.includes(ref), `${name} has the reference`);
    assert.ok(body.includes(`${a.risk.score}/100`), `${name} has the risk score`);
    assert.ok(body.includes(a.recommendation.decision), `${name} has the decision`);
    if (name !== "pr-comment") assert.ok(body.includes(a.inputHash), `${name} has the full input hash`);
  }
  assert.ok(email.subject.includes(a.recommendation.decision) && email.subject.includes(`risk ${a.risk.score}/100`));
});

test("email: valid multipart .eml with matching text and HTML parts and provenance headers", () => {
  const c = ctx();
  const e = d.renderEmail(c);
  assert.match(e.eml, /^MIME-Version: 1\.0\r\n/);
  assert.match(e.eml, /\r\nTo: cab@contoso\.com\r\n/);
  assert.match(e.eml, /\r\nDate: Sun, 29 Nov 2026 09:00:00 \+0000\r\n/);
  assert.ok(e.eml.includes(`X-ReleaseIQ-Input-Hash: ${c.assessment.inputHash}`));
  assert.match(e.eml, /Content-Type: multipart\/alternative; boundary="releasesteward-[0-9a-f]{24}"/);
  assert.equal(emlPart(e.eml, "text/plain"), e.text);
  assert.equal(emlPart(e.eml, "text/html"), e.html);
  assert.ok(e.eml.trimEnd().endsWith("--"));
});

test("HTML outputs escape untrusted text from PRs", () => {
  const c = ctx();
  for (const html of [d.renderEmail(c).html, d.renderExecutiveBrief(c).html, d.renderCabPacket(c).html]) {
    assert.ok(!html.includes("<script>"), "no raw <script>");
  }
  assert.ok(d.renderCabPacket(c).html.includes("&lt;script&gt;"));
});

test("CAB packet: change class, sections, approval sign-off rows and backout plan", () => {
  const cab = d.renderCabPacket(ctx()).markdown;
  for (const h of ["## 1. Change summary", "## 3. Risk assessment", "## 5. Implementation plan", "## 6. Backout plan", "## 7. Pre-implementation checklist", "## 8. Approvals", "## 9. Control observations"]) assert.ok(cab.includes(h), h);
  assert.equal(d.changeClass(risky).cls, "Normal");
  for (const ap of risky.narrative.deploymentStrategy.approvals) assert.ok(cab.includes(`| ${ap.role} |`), ap.role);

  const calm = assessPullRequest(prInput("docs: fix typo in contributing guide", "Corrects a typo in the contributing guide. No code changes.", [], ["docs: fix typo"]) as never);
  assert.equal(calm.recommendation.decision, "Approve");
  assert.equal(d.changeClass(calm).cls, "Standard");
  const hot = assessPullRequest(prInput("hotfix: urgent fix for card authorisation timeouts", "Emergency hotfix for card authorisation timeouts in production.", ["hotfix"], ["hotfix: card auth timeouts"]) as never);
  assert.equal(d.changeClass(hot).cls, "Emergency");
});

test("evidence pack: ZIP parses, every file matches its manifest SHA-256, manifest is self-hashed", () => {
  const pack = d.buildEvidencePack(ctx());
  const files = new Map(d.readZip(pack.zip).map((e) => [e.path, e.data]));
  for (const f of ["README.md", "assessment.json", "explanations.csv", "controls.csv", "attributed-changes.csv", "narrative.md", "executive-brief.md", "cab-packet.md", "email-summary.eml", "pr-comment.md", "manifest.json", "manifest.sha256"]) assert.ok(files.has(f), f);
  const manifest = JSON.parse(text(files.get("manifest.json")!));
  assert.equal(manifest.inputHash, risky.inputHash);
  assert.equal(manifest.reference, d.refId(risky));
  for (const f of manifest.files) assert.equal(createHash("sha256").update(files.get(f.path)!).digest("hex"), f.sha256, f.path);
  assert.equal(text(files.get("manifest.sha256")!), `${createHash("sha256").update(files.get("manifest.json")!).digest("hex")}  manifest.json\n`);
  // assessment.json round-trips to the exact assessment
  assert.deepEqual(JSON.parse(text(files.get("assessment.json")!)), JSON.parse(JSON.stringify(risky)));
  // one CSV row per explanation
  assert.equal(text(files.get("explanations.csv")!).trim().split("\r\n").length, risky.explanations.length + 1);
});

test("deterministic: identical assessment → byte-identical documents and archive", () => {
  const a = d.renderAll(ctx());
  const b = d.renderAll(ctx(JSON.parse(JSON.stringify(risky))));
  assert.deepEqual(a.map((f) => f.path), b.map((f) => f.path));
  a.forEach((f, i) => assert.deepEqual(text(f.content), text(b[i].content), f.path));
});

test("renderFormat: defaults, alternatives and rejected encodings", () => {
  const c = ctx();
  assert.equal(d.renderFormat(c, "cab-packet").mime, "text/html; charset=utf-8");
  assert.equal(d.renderFormat(c, "email").mime, "message/rfc822");
  assert.equal(d.renderFormat(c, "evidence-pack").mime, "application/zip");
  assert.equal(JSON.parse(text(d.renderFormat(c, "evidence-pack", "json").content)).inputHash, risky.inputHash);
  assert.throws(() => d.renderFormat(c, "pr-comment", "zip"), /cannot be delivered as zip/);
});

test("CSV cells neutralise formula injection and quote separators; JSON keys are canonical", () => {
  assert.equal(d.toCsv(["a", "b"], [["=HYPERLINK(1)", 'say "hi", ok'], [-3, null]]), `a,b\r\n'=HYPERLINK(1),"say ""hi"", ok"\r\n-3,\r\n`);
  assert.equal(d.canonicalJson({ b: 1, a: { d: 2, c: 3 } }, 0), '{"a":{"c":3,"d":2},"b":1}\n');
});

test("stored document: saved with every assessment, integrity-checked, and auto-created when missing", () => {
  const db = getDb();
  const user = q.upsertUser(db, { id: 9, login: "sofia", name: null, email: null, avatar_url: "" });
  const repo = q.connectRepository(db, user.id, { id: 5001, name: "ledger", full_name: "contoso/ledger", owner: { login: "contoso" }, description: null, private: true, default_branch: "main", language: "TypeScript", html_url: "#", pushed_at: null, updated_at: "", stargazers_count: 0, archived: false });
  q.upsertRelease(db, repo.id, { id: 9001, tag_name: "v2.0.0", name: "v2.0.0", body: "Release notes describing the changes in some detail for auditors.", draft: false, prerelease: false, target_commitish: "main", author: { login: "sofia" }, html_url: "#", created_at: "2026-11-25T10:00:00Z", published_at: "2026-11-25T10:00:00Z" });
  const releaseId = (db.prepare("SELECT id FROM releases WHERE repository_id = ?").get(repo.id) as { id: number }).id;

  // Never assessed → the loader assesses and stores it
  const doc = engine.loadAssessmentDocument(db, repo.id, releaseId)!;
  assert.equal(doc.repository, "contoso/ledger");
  assert.equal(doc.assessment.releaseId, releaseId);
  const stored = engine.getAssessment(db, repo.id, releaseId)!;
  assert.equal(stored.risk.score, doc.assessment.risk.score);
  assert.equal(stored.inputHash, doc.assessment.inputHash);

  // Same document every time; delivery from it is stable
  const again = engine.loadAssessmentDocument(db, repo.id, releaseId)!;
  assert.equal(again.contentSha256, doc.contentSha256);
  const c = { assessment: again.assessment, repository: again.repository, generatedAt: again.createdAt };
  assert.ok(d.renderCabPacket(c).markdown.includes(d.refId(doc.assessment)));

  // Tampering is detected
  db.prepare("UPDATE assessment_documents SET content = replace(content, '\"riskScore\"', '\"riskScore\"') || ' '").run();
  assert.throws(() => engine.loadAssessmentDocument(db, repo.id, releaseId), /integrity check/);

  assert.equal(engine.loadAssessmentDocument(db, repo.id, 999999), null);
});
