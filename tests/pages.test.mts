// Pages that read the signed-in user must render per request. A page Next.js treats as
// static (e.g. one with generateStaticParams) crashes with a 500 when it reads cookies.
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

function pages(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return name === "api" ? [] : pages(p);
    return name === "page.tsx" ? [p] : [];
  });
}

test("every page that reads the session is force-dynamic and not pre-rendered", () => {
  const sessionPages = pages("app").filter((p) => /liveContext|currentUser/.test(readFileSync(p, "utf8")));
  assert.ok(sessionPages.length >= 7, `found ${sessionPages.length}`);
  for (const p of sessionPages) {
    const src = readFileSync(p, "utf8");
    assert.match(src, /export const dynamic = "force-dynamic"/, `${p} must export dynamic = "force-dynamic"`);
    assert.doesNotMatch(src, /generateStaticParams/, `${p} must not pre-render: it reads cookies`);
  }
});

test("breadcrumbs name the viewer's organisation, never the demo one, outside the demo views", () => {
  const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? (n === "views" ? [] : files(p)) : /\.tsx$/.test(n) ? [p] : [];
  });
  for (const f of [...files("app"), ...files("components")]) {
    assert.doesNotMatch(readFileSync(f, "utf8"), /crumbs=\{\[\{ label: "Contoso Bank"/, `${f} hard-codes the demo organisation in its breadcrumb`);
  }
});

test("the welcome page is the home page; the dashboard lives at /dashboard", () => {
  assert.ok(statSync("app/(public)/page.tsx").isFile(), "/ is the public welcome page");
  assert.match(readFileSync("app/(public)/page.tsx", "utf8"), /Know the risk before you release/);
  assert.match(readFileSync("app/(app)/dashboard/page.tsx", "utf8"), /LiveDashboard/);
  assert.throws(() => statSync("app/(app)/page.tsx"), "no second page for /");
  assert.match(readFileSync("app/(public)/welcome/page.tsx", "utf8"), /redirect\("\/"\)/, "old /welcome links still work");
});
