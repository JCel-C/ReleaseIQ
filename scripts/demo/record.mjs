#!/usr/bin/env node
// Records the ReleaseIQ product demo video from scratch.
//
//   node scripts/demo/record.mjs                 seed → build → record 12 scenes → stitch → captions
//   node scripts/demo/record.mjs --skip-build    reuse the existing production build
//   node scripts/demo/record.mjs --scenes 1,4    record only some scenes (for iterating; no stitch)
//   node scripts/demo/record.mjs --restitch      re-stitch and rewrite captions/narration from the last recording
//
// Output (demo-out/, not committed): releaseiq-demo.mp4 (or the per-scene .webm files if ffmpeg is
// missing), narration.md, captions.srt, contact/ (one PNG per scene + contact-sheet.png), and the
// demo database under data/. Uses no network: GitHub is faked (fake-github*.mjs) and Ask ReleaseIQ
// talks to a local simulated model (fake-claude.mjs). No real keys are involved.

import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { startFakeClaude } from "./fake-claude.mjs";
import { SCENES, speakSeconds, words } from "./script.mjs";
import { applyLiveUpdate, ORG } from "./world.mjs";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const arg = (name) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined);
const OUT = resolve(ROOT, arg("--out") ?? "demo-out");
const ONLY = arg("--scenes")?.split(",").map(Number);
const SKIP_BUILD = process.argv.includes("--skip-build");
const DATA = join(OUT, "data");
const RAW = join(OUT, "raw");
const CONTACT = join(OUT, "contact");
const DOWNLOADS = join(OUT, "downloads");
const W = 1920, H = 1080, FADE = 0.5;
const SESSION_SECRET = "releaseiq-demo-session-secret-not-for-production-use";
const WEBHOOK_SECRET = "releaseiq-demo-webhook-secret";

const log = (m) => console.log(`[record] ${m}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pause = (min = 600, max = 900) => sleep(min + Math.random() * (max - min));
const has = (cmd) => spawnSync("sh", ["-c", `command -v ${cmd}`]).status === 0;
const freePort = () => new Promise((res) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); }); });

// ------------------------------------------------------------------ overlays injected into every page
const OVERLAY = () => {
  const ready = (fn) => (document.body ? fn() : addEventListener("DOMContentLoaded", fn));
  ready(() => {
    const style = document.createElement("style");
    style.textContent = `
      #riq-cursor{position:fixed;left:0;top:0;width:28px;height:28px;margin:-14px 0 0 -14px;border-radius:50%;background:rgba(0,183,168,.28);border:2px solid rgba(0,120,212,.85);box-shadow:0 0 0 4px rgba(255,255,255,.55);z-index:2147483647;pointer-events:none;transition:transform .12s ease, background .12s;}
      #riq-cursor.down{transform:scale(.7);background:rgba(0,120,212,.45)}
      #riq-title{position:fixed;inset:0;z-index:2147483646;pointer-events:none;display:flex;align-items:center;justify-content:center;background:rgba(11,31,58,.78);opacity:0;transition:opacity .45s ease;font-family:Segoe UI,Inter,Arial,sans-serif}
      #riq-title.show{opacity:1}
      #riq-title .card{color:#fff;text-align:center;max-width:1300px;padding:0 40px}
      #riq-title .k{font-size:22px;letter-spacing:.18em;text-transform:uppercase;color:#5fd9ce;font-weight:600}
      #riq-title .t{font-size:66px;font-weight:650;margin-top:14px;letter-spacing:-.01em}
      #riq-title .s{font-size:28px;color:rgba(255,255,255,.75);margin-top:14px}
      #riq-note{position:fixed;left:24px;bottom:24px;z-index:2147483645;pointer-events:none;background:rgba(11,31,58,.9);color:#fff;font:600 17px Segoe UI,Inter,Arial,sans-serif;padding:10px 16px;border-radius:10px;opacity:0;transition:opacity .3s}
      #riq-note.show{opacity:1}`;
    document.head.appendChild(style);
    const cur = document.createElement("div");
    cur.id = "riq-cursor";
    cur.style.transform = "translate(-100px,-100px)";
    document.body.appendChild(cur);
    const pos = { x: -100, y: -100 };
    const place = () => (cur.style.left = pos.x + "px", cur.style.top = pos.y + "px", cur.style.transform = "");
    addEventListener("mousemove", (e) => { pos.x = e.clientX; pos.y = e.clientY; place(); }, true);
    addEventListener("mousedown", () => cur.classList.add("down"), true);
    addEventListener("mouseup", () => cur.classList.remove("down"), true);
    const saved = sessionStorage.getItem("riq-cursor");
    if (saved) { Object.assign(pos, JSON.parse(saved)); place(); }
    addEventListener("pagehide", () => sessionStorage.setItem("riq-cursor", JSON.stringify(pos)));
  });
  window.__riqTitle = (kicker, title, sub) => {
    let el = document.getElementById("riq-title");
    if (!el) { el = document.createElement("div"); el.id = "riq-title"; document.body.appendChild(el); }
    el.innerHTML = `<div class="card"><div class="k"></div><div class="t"></div><div class="s"></div></div>`;
    el.querySelector(".k").textContent = kicker;
    el.querySelector(".t").textContent = title;
    el.querySelector(".s").textContent = sub || "";
    requestAnimationFrame(() => el.classList.add("show"));
  };
  window.__riqHideTitle = () => document.getElementById("riq-title")?.classList.remove("show");
  window.__riqNote = (text) => {
    let el = document.getElementById("riq-note");
    if (!el) { el = document.createElement("div"); el.id = "riq-note"; document.body.appendChild(el); }
    el.textContent = text || "";
    el.classList.toggle("show", !!text);
  };
};

// ------------------------------------------------------------------ helpers used by the scenes
function helpers(page) {
  const ready = async () => {
    await page.waitForLoadState("domcontentloaded");
    await page.locator("header").getByText("Live", { exact: true }).waitFor({ timeout: 20000 }); // hydrated + live stream connected
    await sleep(1500);
  };
  const goto = async (path) => {
    await page.goto(path);
    await ready();
  };
  const moveTo = async (locator, { click = false, steps = 22 } = {}) => {
    await locator.scrollIntoViewIfNeeded();
    const box = await locator.boundingBox();
    if (!box) throw new Error(`not visible: ${locator}`);
    await page.mouse.move(box.x + box.width / 2, box.y + Math.min(box.height / 2, 18), { steps });
    await pause(250, 400);
    if (click) {
      await locator.click();
      await pause();
    }
  };
  const click = (locator) => moveTo(locator, { click: true });
  const type = async (locator, text) => {
    await click(locator);
    await locator.pressSequentially(text, { delay: 75 });
    await pause(400, 600);
  };
  const scrollTo = async (locator, block = "center") => {
    await locator.evaluate((el, b) => el.scrollIntoView({ behavior: "smooth", block: b }), block);
    await sleep(1300);
  };
  const scrollBy = async (dy) => {
    await page.evaluate((y) => window.scrollBy({ top: y, behavior: "smooth" }), dy);
    await sleep(1200);
  };
  const top = async () => {
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "smooth" }));
    await sleep(1000);
  };
  const title = async (kicker, t, sub, ms = 2400) => {
    await page.evaluate(([k, a, b]) => window.__riqTitle(k, a, b), [kicker, t, sub]);
    const at = Date.now();
    await sleep(ms);
    await page.evaluate(() => window.__riqHideTitle());
    await sleep(500);
    return at;
  };
  const note = (text) => page.evaluate((t) => window.__riqNote(t), text);
  const shot = (file) => page.screenshot({ path: file });
  return { ready, goto, moveTo, click, type, scrollTo, scrollBy, top, title, note, shot };
}

// ------------------------------------------------------------------ app lifecycle
function sh(cmd, args, opts = {}) {
  log(`$ ${cmd} ${args.join(" ")}`);
  execFileSync(cmd, args, { cwd: ROOT, stdio: "inherit", ...opts });
}

async function startApp(env, port) {
  const child = spawn("npx", ["next", "start", "-p", String(port)], { cwd: ROOT, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"], detached: true });
  let out = "";
  child.stdout.on("data", (d) => (out += d));
  child.stderr.on("data", (d) => (out += d));
  for (let i = 0; i < 120; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/api/health`);
      if (r.ok) return child;
    } catch {}
    await sleep(500);
  }
  throw new Error(`App didn't start:\n${out}`);
}

// ------------------------------------------------------------------ the recording
async function main() {
  if (!ONLY) for (const d of [RAW, CONTACT, DOWNLOADS]) rmSync(d, { recursive: true, force: true });
  for (const d of [DATA, RAW, CONTACT, DOWNLOADS]) mkdirSync(d, { recursive: true });

  sh("npx", ["tsx", "scripts/demo/seed.mts", "--out", OUT], { env: { ...process.env, SESSION_SECRET } });
  if (!SKIP_BUILD || !existsSync(join(ROOT, ".next", "BUILD_ID"))) sh("npm", ["run", "build"]);

  const facts = JSON.parse(readFileSync(join(DATA, "facts.json"), "utf8"));
  const sessions = JSON.parse(readFileSync(join(DATA, "sessions.json"), "utf8"));
  const statePath = join(DATA, "github-state.json");
  const claude = await startFakeClaude(0);
  const port = await freePort();
  const base = `http://localhost:${port}`;
  const env = {
    NODE_ENV: "production",
    DATABASE_PATH: join(DATA, "releaseiq-demo.db"),
    SESSION_SECRET,
    WEBHOOK_SECRET,
    GITHUB_CLIENT_ID: "demo-client-id",
    GITHUB_CLIENT_SECRET: "demo-client-secret",
    APP_URL: base,
    PUBLIC_URL: "",
    RELEASEIQ_DISABLE_SCHEDULER: "true",
    ANTHROPIC_API_KEY: "demo-not-a-real-key", // never a real key: answers come from fake-claude.mjs
    ANTHROPIC_BASE_URL: `http://127.0.0.1:${claude.port}`,
    DEMO_GITHUB_STATE: statePath,
    NODE_OPTIONS: `--import=${join(ROOT, "scripts/demo/fake-github-preload.mjs")}`,
  };
  log(`app on ${base}, simulated model on :${claude.port}`);
  const app = await startApp(env, port);

  const browser = await chromium.launch();
  const live = {};
  const clips = []; // { scene, file, trim }
  const sceneMeta = {};

  const db = () => {
    const { DatabaseSync } = require("node:sqlite");
    return new DatabaseSync(env.DATABASE_PATH, { readOnly: true });
  };
  const prScore = (number) => db().prepare("SELECT risk_score, risk_level FROM pr_assessments WHERE number = ?").get(number);
  // Facts for the analytics narration, read from the data being shown
  live.topDrivers = db()
    .prepare(`SELECT e.label, SUM(e.points) AS pts FROM assessment_explanations e WHERE e.dimension = 'risk' AND e.points > 0 AND e.rule_key LIKE 'risk.change.%' GROUP BY e.label ORDER BY pts DESC LIMIT 2`)
    .all().map((r) => r.label);
  {
    const names = { success: "successes", hotfixed: "a hotfix", rolled_back: "a rollback", incident: "an incident", degraded: "a degraded release" };
    const rows = db().prepare("SELECT status, COUNT(*) AS n FROM release_outcomes GROUP BY status ORDER BY n DESC").all();
    live.outcomes = rows.map((r) => (r.status === "success" ? `${r.n} successes` : r.n === 1 ? names[r.status] ?? r.status : `${r.n} ${r.status.replace("_", " ")}`)).join(", ").replace(/, ([^,]*)$/, " and $1");
  }

  async function context(login = facts.owner.login, opts = {}) {
    const ctx = await browser.newContext({ viewport: { width: W, height: H }, recordVideo: { dir: RAW, size: { width: W, height: H } }, acceptDownloads: true, ...opts });
    await ctx.addCookies([{ name: "riq_session", value: sessions[login], url: base }]);
    await ctx.addInitScript(OVERLAY);
    const page = await ctx.newPage();
    return { ctx, page, startedAt: Date.now(), h: helpers(page) };
  }

  /** One recorded clip. `run` returns nothing; the clip is trimmed to start at the title card. */
  async function clip(sceneIdx, part, login, run, opts) {
    const s = SCENES[sceneIdx];
    const { ctx, page, startedAt, h } = await context(login, opts);
    page.setDefaultTimeout(20000);
    let markAt = null;
    const mark = (at) => (markAt ??= at);
    try {
      await run({ page, h, mark, s, facts, live, sceneIdx });
    } catch (e) {
      await page.screenshot({ path: join(CONTACT, `ERROR-scene-${String(sceneIdx + 1).padStart(2, "0")}${part}.png`) }).catch(() => {});
      throw e;
    }
    // Hold until the narration for this scene fits (only on its last part)
    if (part !== "a" || !s.multi) {
      const need = (speakSeconds(s.voice(facts, live)) + 1.5) * 1000;
      const elapsed = Date.now() - markAt + (sceneMeta[sceneIdx]?.otherPartsMs ?? 0);
      if (elapsed < need) await sleep(need - elapsed);
    }
    const endAt = Date.now();
    const video = page.video();
    await ctx.close();
    const file = join(RAW, `scene-${String(sceneIdx + 1).padStart(2, "0")}${part}.webm`);
    renameSync(await video.path(), file);
    const trim = Math.max(0, (markAt - startedAt) / 1000 - 0.15);
    clips.push({ scene: sceneIdx, part, file, trim, ms: endAt - markAt });
    sceneMeta[sceneIdx] = { markAt: sceneMeta[sceneIdx]?.markAt ?? markAt, otherPartsMs: (sceneMeta[sceneIdx]?.otherPartsMs ?? 0) + (endAt - markAt) };
    log(`scene ${sceneIdx + 1}${part} ${s.id}: ${((endAt - markAt) / 1000).toFixed(1)}s`);
  }

  const shotPath = (i) => join(CONTACT, `scene-${String(i + 1).padStart(2, "0")}-${SCENES[i].id}.png`);
  const want = (i) => !ONLY || ONLY.includes(i + 1);
  const kick = (i) => `Scene ${i + 1} of ${SCENES.length}`;
  const sidebarCount = async (page, label) => {
    const t = (await page.locator("aside nav").getByRole("link", { name: new RegExp(`^${label}`) }).innerText()).match(/\d+/);
    return t ? Number(t[0]) : 0;
  };
  const evidence = { file: null };

  // 1. Dashboard ------------------------------------------------------------------------------
  if (want(0)) await clip(0, "", undefined, async ({ page, h, mark, s }) => {
    await h.goto(`${base}/`);
    mark(await h.title("ReleaseIQ", s.title, s.subtitle, 3200));
    await h.moveTo(page.getByText("ReleaseIQ briefing"));
    await sleep(2500);
    await h.moveTo(page.getByText("Releases this week"));
    await h.moveTo(page.getByText("Average open risk"));
    await h.moveTo(page.getByText("Pending approvals").first());
    await h.moveTo(page.getByText("Change failure rate").first());
    await h.scrollTo(page.getByText("Open pull requests").first(), "start");
    await h.moveTo(page.getByRole("link", { name: /payments-api\s*PR #87/ }).first());
    await sleep(1500);
    await h.moveTo(page.getByText("Risk distribution"));
    await sleep(1200);
    await h.shot(shotPath(0));
    await h.scrollTo(page.getByText("Recent releases").first(), "start");
    await h.moveTo(page.getByText("Needs attention"));
    await sleep(1500);
    await h.top();
  });

  // 2. Live scoring ---------------------------------------------------------------------------
  if (want(1)) await clip(1, "", undefined, async ({ page, h, mark, s }) => {
    await h.goto(`${base}/`);
    mark(await h.title(kick(1), s.title, s.subtitle));
    const row = page.getByRole("link", { name: /checkout-web\s*PR #133/ }).first();
    await h.scrollTo(page.getByText("Open pull requests").first(), "start");
    await h.moveTo(row);
    live.pr133Before = prScore(133).risk_score;
    await h.note(`checkout-web PR #133: risk ${live.pr133Before}/100 before the push`);
    await sleep(2500);
    // The "developer push": change the fake GitHub, then deliver a signed webhook like GitHub does
    const { state, pr } = applyLiveUpdate(JSON.parse(readFileSync(statePath, "utf8")));
    writeFileSync(statePath, JSON.stringify(state));
    const repo = state.repos[`${ORG}/checkout-web`].repo;
    const body = JSON.stringify({ action: "synchronize", repository: { id: repo.id, default_branch: "main" }, pull_request: pr });
    const sig = `sha256=${createHmac("sha256", WEBHOOK_SECRET).update(body).digest("hex")}`;
    await h.note("A developer pushes to PR #133 → GitHub sends a webhook");
    const res = await fetch(`${base}/api/webhooks/github`, { method: "POST", body, headers: { "content-type": "application/json", "x-github-event": "pull_request", "x-hub-signature-256": sig, "x-github-delivery": "demo-delivery-1" } });
    if (res.status !== 202) throw new Error(`webhook → ${res.status}`);
    await page.getByText(/PR #133 scored \d+\/100/).first().waitFor({ timeout: 20000 });
    const after = prScore(133);
    live.pr133After = after.risk_score;
    live.pr133Level = after.risk_level;
    await sleep(1800); // the table re-renders on the event
    await h.note(`Re-scored live: ${live.pr133Before} → ${live.pr133After}/100, no reload`);
    await h.moveTo(page.getByRole("link", { name: /checkout-web\s*PR #133/ }).first());
    await h.shot(shotPath(1));
    await sleep(2500);
    await h.moveTo(page.getByText("Live activity"));
    await sleep(2000);
    await h.note("");
  });

  // 3. Release details ------------------------------------------------------------------------
  if (want(2)) await clip(2, "", undefined, async ({ page, h, mark, s }) => {
    await h.goto(`${base}${facts.changes["payments-api PR #87"].href}`);
    mark(await h.title(kick(2), s.title, s.subtitle));
    await h.moveTo(page.locator("svg").filter({ hasText: /\d+/ }).first().locator("..")); // risk gauge area
    await h.moveTo(page.getByText("Executive summary"));
    await sleep(1500);
    for (const k of ["Confidence", "Business impact", "Technical impact", "Blast radius", "Rollback"]) await h.moveTo(page.getByText(k, { exact: true }).first(), { steps: 12 });
    await h.shot(shotPath(2));
    await h.scrollTo(page.getByText("Policy gate", { exact: true }).first(), "start");
    await h.moveTo(page.getByText("Policy gate", { exact: true }).first());
    await sleep(1500);
    await h.moveTo(page.getByText("Approvals", { exact: true }).last());
    await sleep(1200);
    await h.scrollTo(page.getByText("Risk contributors"), "start");
    await h.moveTo(page.getByText("Risk contributors"));
    await h.moveTo(page.getByText("Database migrations", { exact: true }).first());
    await sleep(1500);
    await h.scrollTo(page.getByText("What breaks if this release fails"), "start");
    await sleep(2500);
    // Release memory is shown for releases: the last breaking payments release
    await h.goto(`${base}${facts.changes["payments-api v5.0.0"].href}`);
    await h.scrollTo(page.getByText("Similar releases", { exact: true }), "center");
    await h.moveTo(page.getByText("Similar releases", { exact: true }));
    await sleep(3000);
  });

  // 4. Policies -------------------------------------------------------------------------------
  if (want(3)) await clip(3, "", undefined, async ({ page, h, mark, s }) => {
    await h.goto(`${base}/policies`);
    mark(await h.title(kick(3), s.title, s.subtitle));
    const blockedCount = async () => Number((await page.locator("div", { hasText: /^Changes blocked$/ }).first().locator("xpath=following-sibling::div[1]").innerText()).trim());
    live.blockedBefore = await blockedCount();
    await h.moveTo(page.getByText("Changes blocked"));
    await sleep(1200);
    const rule = page.locator("li", { hasText: "Risk within appetite" });
    await h.scrollTo(rule);
    await h.moveTo(rule.getByText("Risk within appetite"));
    const input = rule.getByRole("spinbutton");
    await h.click(input);
    await input.press("Control+a");
    await input.pressSequentially("50", { delay: 150 });
    await pause();
    await h.click(rule.getByRole("button", { name: "Save" }));
    await rule.getByText("Saved · re-evaluated").waitFor();
    await sleep(1500);
    await h.top();
    await page.waitForFunction((n) => {
      const el = [...document.querySelectorAll("div")].find((d) => d.textContent === "Changes blocked");
      return el && Number(el.nextElementSibling?.textContent) !== n;
    }, live.blockedBefore, { timeout: 10000 }).catch(() => {});
    live.blockedAfter = await blockedCount();
    await h.moveTo(page.getByText("Changes blocked"));
    await h.note(`Risk appetite 70 → 50: blocked changes ${live.blockedBefore} → ${live.blockedAfter}`);
    await h.shot(shotPath(3));
    await sleep(3000);
    await h.note("");
    // Put it back
    await h.scrollTo(rule);
    await h.click(input);
    await input.press("Control+a");
    await input.pressSequentially("70", { delay: 150 });
    await h.click(rule.getByRole("button", { name: "Save" }));
    await rule.getByText("Saved · re-evaluated").waitFor();
    await sleep(1500);
  });

  // 5. Approvals and teams (owner, then sam-sec) ----------------------------------------------
  if (want(4)) {
    SCENES[4].multi = true;
    await clip(4, "a", undefined, async ({ page, h, mark, s }) => {
      await h.goto(`${base}/team`);
      mark(await h.title(kick(4), s.title, s.subtitle));
      await h.moveTo(page.getByText("People and roles"));
      await h.moveTo(page.getByText("sam-sec").first());
      await sleep(1200);
      await h.moveTo(page.getByText("dana-dba").first());
      await sleep(1500);
    });
    await clip(4, "b", "sam-sec", async ({ page, h, mark }) => {
      const pr = facts.changes["identity-svc PR #41"].href;
      await h.goto(`${base}${pr}`);
      mark(Date.now());
      await h.note("Signed in as sam-sec (Security)");
      live.samBadgeBefore = await sidebarCount(page, "Approvals");
      const card = page.locator("ul").filter({ has: page.getByText("Security", { exact: true }) }).filter({ hasText: "Waiting for" }).last();
      const security = card.locator("li").filter({ has: page.getByText("Security", { exact: true }) });
      await h.scrollTo(card, "center");
      await h.moveTo(security.getByRole("button", { name: "Approve" }));
      await sleep(800);
      await h.moveTo(card.getByText(/^Waiting for/).first());
      await sleep(1500);
      await h.shot(shotPath(4));
      await h.click(security.getByRole("button", { name: "Approve" }));
      await h.type(security.getByRole("textbox"), "Key rotation reviewed; grace period tested.");
      await h.click(security.getByRole("button", { name: "Confirm approval" }));
      await security.getByText(/^approved$/i).waitFor();
      await sleep(2000);
      await page.waitForFunction((n) => {
        const a = [...document.querySelectorAll("aside nav a")].find((x) => x.textContent.startsWith("Approvals"));
        return a && Number((a.textContent.match(/\d+/) ?? [0])[0]) !== n;
      }, live.samBadgeBefore, { timeout: 10000 }).catch(() => {});
      live.samBadgeAfter = await sidebarCount(page, "Approvals");
      await h.moveTo(page.locator("aside nav").getByRole("link", { name: /^Approvals/ }));
      await h.note(`Approvals badge: ${live.samBadgeBefore} → ${live.samBadgeAfter}`);
      await sleep(2500);
      await h.note("");
      await h.click(page.locator("aside nav").getByRole("link", { name: /^Audit log/ }));
      await h.ready();
      await h.click(page.getByRole("link", { name: "Approvals", exact: true }));
      await h.ready();
      await h.moveTo(page.locator("tbody tr").first());
      await h.note("Recorded under sam-sec, hash-chained");
      await sleep(2500);
      await h.note("");
    });
  }

  // 6. Notifications --------------------------------------------------------------------------
  if (want(5)) await clip(5, "", undefined, async ({ page, h, mark, s }) => {
    await h.goto(`${base}/`);
    mark(await h.title(kick(5), s.title, s.subtitle));
    const bell = page.getByRole("button", { name: /^Notifications/ });
    await h.click(bell);
    const panel = page.getByRole("dialog", { name: "Notifications" });
    await panel.waitFor();
    await h.moveTo(panel.getByText("Needs your attention"));
    await sleep(1500);
    await h.moveTo(panel.getByText("Recent activity"));
    await h.shot(shotPath(5));
    await sleep(1500);
    const mark2 = panel.getByRole("button", { name: "Mark all as read" });
    if (await mark2.count()) await h.click(mark2);
    await sleep(2000);
    await page.keyboard.press("Escape");
  });

  // 7. Services -------------------------------------------------------------------------------
  if (want(6)) await clip(6, "", undefined, async ({ page, h, mark, s }) => {
    await h.goto(`${base}/services`);
    mark(await h.title(kick(6), s.title, s.subtitle));
    const sort = page.getByRole("combobox");
    await h.moveTo(sort);
    await sort.selectOption("name");
    await pause();
    await sort.selectOption("risk");
    await sleep(1200);
    const row = page.getByRole("button", { name: /payments-api/ }).first();
    await h.click(row);
    await h.scrollTo(page.getByText(/^Depends on/).first(), "center");
    await h.moveTo(page.getByText(/^Depends on/).first());
    await sleep(1500);
    await h.moveTo(page.getByText(/^Used by/).first());
    await h.shot(shotPath(6));
    await sleep(2000);
  });

  // 8. Documents ------------------------------------------------------------------------------
  if (want(7)) await clip(7, "", undefined, async ({ page, h, mark, s }) => {
    const rel = facts.changes["payments-api v5.0.0"].href;
    await h.goto(`${base}${rel}`);
    mark(await h.title(kick(7), s.title, s.subtitle));
    await h.click(page.getByRole("button", { name: "Documents" }));
    await sleep(1800);
    const cab = page.getByRole("link", { name: /CAB packet/ });
    await h.moveTo(cab);
    const href = await cab.getAttribute("href");
    await page.goto(new URL(href, base).href); // same tab, so it stays in this scene's video
    await page.waitForLoadState("load");
    await sleep(1200);
    await page.mouse.move(W / 2, 300, { steps: 10 });
    await h.shot(shotPath(7));
    for (const y of [700, 900, 900, 900]) await h.scrollBy(y);
    await sleep(1000);
    await h.goto(`${base}${rel}`);
    await h.click(page.getByRole("button", { name: "Documents" }));
    const [dl] = await Promise.all([page.waitForEvent("download"), h.click(page.getByRole("link", { name: /Audit evidence pack/ }))]);
    evidence.file = dl.suggestedFilename();
    await dl.saveAs(join(DOWNLOADS, evidence.file));
    live.evidenceFile = evidence.file;
    await h.note(`Downloaded ${evidence.file}`);
    await sleep(3000);
    await h.note("");
  });

  // 9. Analytics ------------------------------------------------------------------------------
  if (want(8)) await clip(8, "", undefined, async ({ page, h, mark, s }) => {
    await h.goto(`${base}/analytics`);
    mark(await h.title(kick(8), s.title, s.subtitle));
    await h.moveTo(page.getByText("Risk trend"));
    const chart = page.locator("svg").nth(2);
    if (await chart.count()) {
      const b = await chart.boundingBox();
      if (b) for (let x = 0.1; x <= 0.9; x += 0.2) { await page.mouse.move(b.x + b.width * x, b.y + b.height / 2, { steps: 12 }); await sleep(450); }
    }
    await h.moveTo(page.getByText("Recommendations", { exact: true }));
    await sleep(1200);
    await h.shot(shotPath(8));
    await h.scrollTo(page.getByText("Top risk drivers"), "start");
    await h.moveTo(page.getByText("Top risk drivers"));
    await sleep(1500);
    await h.moveTo(page.getByText("Average risk by repository"));
    await sleep(1500);
  });

  // 10. Ask ReleaseIQ -------------------------------------------------------------------------
  if (want(9)) await clip(9, "", undefined, async ({ page, h, mark, s }) => {
    await h.goto(`${base}/`);
    mark(await h.title(kick(9), s.title, s.subtitle));
    await h.note("Recorded with a simulated model response; with a real API key the answer comes from Claude.");
    const panel = page.locator("#ask-releaseiq");
    const waitAnswer = async (n) => {
      await panel.locator("text=/\\*\\*|blocked|waiting/i").first().waitFor({ timeout: 30000 }).catch(() => {});
      let prev = "";
      for (let i = 0; i < 60; i++) {
        const now = await panel.innerText();
        if (now === prev && !(await panel.getByText(/…$/).count())) break;
        prev = now;
        await sleep(700);
      }
      await panel.locator(".space-y-2").nth(n).waitFor().catch(() => {});
    };
    await h.click(page.getByRole("button", { name: "Ask ReleaseIQ" }));
    await panel.waitFor();
    await h.type(panel.getByRole("textbox"), "What needs my attention today?");
    await page.keyboard.press("Enter");
    await waitAnswer(0);
    await sleep(1500);
    await h.shot(shotPath(9));
    const cite = panel.getByRole("link", { name: /payments-api PR #87/ }).first();
    await h.click(cite);
    await h.ready();
    await sleep(800);
    await h.type(panel.getByRole("textbox"), "What's blocking this from shipping?");
    await page.keyboard.press("Enter");
    await waitAnswer(1);
    await sleep(2500);
    await h.note("");
  });

  // 11. Help ----------------------------------------------------------------------------------
  if (want(10)) await clip(10, "", undefined, async ({ page, h, mark, s }) => {
    await h.goto(`${base}/`);
    mark(await h.title(kick(10), s.title, s.subtitle));
    await h.click(page.getByRole("link", { name: "Help and FAQ" }));
    await h.ready();
    await h.type(page.getByRole("textbox", { name: "Search help" }), "approval");
    await sleep(800);
    const q = page.getByRole("button", { name: /How do I add my team and give people roles\?/ });
    await h.scrollTo(q, "start");
    await h.click(q);
    await sleep(1500);
    await h.shot(shotPath(10));
    await sleep(1500);
  });

  // 12. Closing -------------------------------------------------------------------------------
  if (want(11)) await clip(11, "", undefined, async ({ page, h, mark, s }) => {
    await h.goto(`${base}/`);
    await page.evaluate(([t, sub]) => window.__riqTitle("Know the risk before you release", t, sub), [s.title, "Every change scored and explained · Your policies enforced · The right people signing off · Audit-ready evidence"]);
    mark(Date.now());
    await sleep(2500);
    await h.shot(shotPath(11));
  });

  await browser.close();
  claude.server.close();
  try { process.kill(-app.pid); } catch {}

  writeFileSync(join(OUT, "clips.json"), JSON.stringify({ clips, live }, null, 2));
  if (ONLY) return log(`recorded scenes ${ONLY.join(", ")} → ${RAW} (partial run: no stitch)`);
  await finish(clips, facts, live);
}

// ------------------------------------------------------------------ stitch, captions, narration
const fmt = (t, sep = ",") => {
  const ms = Math.round(t * 1000);
  const h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, s = Math.floor(ms / 1000) % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}${sep}${String(ms % 1000).padStart(3, "0")}`;
};
const mmss = (t) => {
  const r = Math.round(t);
  return `${Math.floor(r / 60)}:${String(r % 60).padStart(2, "0")}`;
};

async function finish(clips, facts, live) {
  let timeline;
  if (has("ffmpeg") && has("ffprobe")) {
    // Normalise each trimmed clip to h264/30fps, then crossfade them together
    const norm = [];
    for (const c of clips) {
      const f = c.file.replace(/\.webm$/, ".mp4");
      execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-ss", c.trim.toFixed(2), "-i", c.file, "-vf", `fps=30,scale=${W}:${H}:flags=lanczos,format=yuv420p`, "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-an", f]);
      const d = Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f]).toString().trim());
      norm.push({ ...c, mp4: f, duration: d });
    }
    let offset = 0;
    timeline = norm.map((c, i) => {
      const start = i === 0 ? 0 : offset;
      offset = start + c.duration - FADE;
      return { ...c, start };
    });
    const inputs = norm.flatMap((c) => ["-i", c.mp4]);
    let filter = "";
    let prev = "[0:v]";
    for (let i = 1; i < norm.length; i++) {
      const out = i === norm.length - 1 ? "[vout]" : `[x${i}]`;
      filter += `${prev}[${i}:v]xfade=transition=fade:duration=${FADE}:offset=${(timeline[i].start).toFixed(3)}${out};`;
      prev = out;
    }
    const outFile = join(OUT, "releaseiq-demo.mp4");
    execFileSync("ffmpeg", ["-y", "-loglevel", "error", ...inputs, "-filter_complex", filter.replace(/;$/, ""), "-map", "[vout]", "-c:v", "libx264", "-preset", "medium", "-crf", "20", "-pix_fmt", "yuv420p", "-movflags", "+faststart", outFile]);
    const total = Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", outFile]).toString().trim());
    log(`video: ${outFile} (${mmss(total)})`);
    // Contact sheet
    const shots = SCENES.map((_, i) => join(CONTACT, `scene-${String(i + 1).padStart(2, "0")}-${SCENES[i].id}.png`)).filter(existsSync);
    if (shots.length) {
      execFileSync("ffmpeg", ["-y", "-loglevel", "error", ...shots.flatMap((p) => ["-i", p]), "-filter_complex", `${shots.map((_, i) => `[${i}:v]scale=640:360[s${i}];`).join("")}${shots.map((_, i) => `[s${i}]`).join("")}xstack=inputs=${shots.length}:layout=${shots.map((_, i) => `${(i % 4) * 640}_${Math.floor(i / 4) * 360}`).join("|")}:fill=white`, "-frames:v", "1", join(CONTACT, "contact-sheet.png")]);
    }
  } else {
    log("ffmpeg not found: keeping the per-scene .webm files in raw/ (not stitched)");
    let t = 0;
    timeline = clips.map((c) => { const start = t; t += c.ms / 1000; return { ...c, start, duration: c.ms / 1000 }; });
  }

  // Scene timings in the final video
  const scenes = SCENES.map((s, i) => {
    const parts = timeline.filter((c) => c.scene === i);
    const start = parts[0].start;
    const end = parts.at(-1).start + parts.at(-1).duration;
    return { ...s, i, start, end, text: s.voice(facts, live) };
  });

  // Captions: each scene's narration, sentence by sentence, paced at the narration speed
  let n = 0;
  const srt = [];
  for (const s of scenes) {
    const sentences = s.text.match(/[^.!?]+[.!?]+["”]?\s*/g)?.map((x) => x.trim()).filter(Boolean) ?? [s.text];
    let t = s.start + 0.6;
    for (const line of sentences) {
      const dur = Math.max(1.6, speakSeconds(line));
      const chunks = line.length > 110 ? splitLine(line) : [line];
      for (const ch of chunks) {
        const d = (dur * ch.length) / line.length;
        srt.push(`${++n}\n${fmt(t)} --> ${fmt(Math.min(t + d, s.end - 0.05))}\n${wrap(ch)}\n`);
        t += d;
      }
    }
  }
  writeFileSync(join(OUT, "captions.srt"), srt.join("\n"));

  // Narration script
  const totalWords = scenes.reduce((a, s) => a + words(s.text), 0);
  const md = [
    "# ReleaseIQ product demo: narration",
    "",
    `Video: \`releaseiq-demo.mp4\` · ${mmss(scenes.at(-1).end)} · ${SCENES.length} scenes · ${totalWords} words of voice-over at about 130 words per minute.`,
    "",
    "Audience: heads of engineering and risk/compliance in banking. Tone: confident, plain English, no jargon.",
    "",
    "> Ask ReleaseIQ (scene 10) was recorded with a simulated model response; with a real API key the answer comes from Claude. The on-screen note says so too.",
    "",
    "All data is fictional (Contoso Bank). Scores, policy names and role names come from the product itself; the numbers below were read from this recording's data.",
    "",
    ...scenes.flatMap((s) => [
      `## ${s.i + 1}. ${s.title} (${mmss(s.start)}–${mmss(s.end)})`,
      "",
      `**On screen:** ${s.onScreen}`,
      "",
      `**Voice-over** (${words(s.text)} words, about ${Math.round(speakSeconds(s.text))} s):`,
      "",
      `> ${s.text}`,
      "",
    ]),
  ].join("\n");
  writeFileSync(join(OUT, "narration.md"), md);
  log(`narration.md (${totalWords} words), captions.srt (${n} cues), contact sheet in ${CONTACT}`);
}

function splitLine(line) {
  const parts = line.split(/(?<=[,;:])\s+/);
  const out = [];
  let cur = "";
  for (const p of parts) {
    if ((cur + " " + p).trim().length > 110 && cur) { out.push(cur.trim()); cur = p; } else cur = `${cur} ${p}`;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}
function wrap(text, max = 55) {
  if (text.length <= max) return text;
  const mid = text.lastIndexOf(" ", Math.ceil(text.length / 2) + 6);
  return mid > 0 ? `${text.slice(0, mid)}\n${text.slice(mid + 1)}` : text;
}

const RESTITCH = process.argv.includes("--restitch");
(RESTITCH
  ? (async () => {
      const { clips, live } = JSON.parse(readFileSync(join(OUT, "clips.json"), "utf8"));
      await finish(clips, JSON.parse(readFileSync(join(DATA, "facts.json"), "utf8")), live);
    })()
  : main()
).catch((e) => {
  console.error(e);
  process.exit(1);
});
