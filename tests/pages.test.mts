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

test("the home page keeps the way in: log in, request a demo, the live demo", () => {
  const home = readFileSync("app/(public)/page.tsx", "utf8");
  assert.match(home, /Please log in/);
  assert.match(home, /Continue to your dashboard/);
  assert.match(home, /href="\/demo"/);
  assert.match(readFileSync("app/(public)/layout.tsx", "utf8"), /RequestDemoDialog/, "one demo dialog for every public page");
});

test("every top-menu item opens a public overview page, never a screen inside the app", async () => {
  const header = readFileSync("components/landing/SiteHeader.tsx", "utf8");
  const hrefs = [...header.matchAll(/href: "([^"]+)"/g)].map((m) => m[1]);
  assert.equal(hrefs.length, 12, "Platform, Solutions and Resources: four items each");
  const { ROLES, PILLARS } = await import("../components/landing/content.ts");
  const { PILLAR_PAGES, ROLE_PAGES } = await import("../components/landing/overviews.ts");
  for (const href of hrefs) {
    assert.doesNotMatch(href, /#/, `${href} should be its own page, not an anchor`);
    const product = href.match(/^\/product\/([a-z]+)$/);
    const solution = href.match(/^\/solutions\/([a-z]+)$/);
    if (product) {
      assert.ok(PILLAR_PAGES[product[1]] && PILLARS.some((p: { id: string }) => p.id === product[1]), `${href} has no content`);
      assert.ok(statSync("app/(public)/product/[pillar]/page.tsx").isFile());
    } else if (solution) {
      assert.ok(ROLE_PAGES[solution[1]] && ROLES.some((r: { id: string }) => r.id === solution[1]), `${href} has no content`);
      assert.ok(statSync("app/(public)/solutions/[role]/page.tsx").isFile());
    } else {
      assert.ok(statSync(`app/(public)${href}/page.tsx`, { throwIfNoEntry: false }), `${href} must be a public page under app/(public)`);
    }
    assert.ok(!statSync(`app/(app)${href}/page.tsx`, { throwIfNoEntry: false }), `${href} is an app screen`);
  }
  // Every pillar and role has an overview page.
  for (const p of PILLARS) assert.ok(PILLAR_PAGES[p.id], `no overview for ${p.id}`);
  for (const r of ROLES) assert.ok(ROLE_PAGES[r.id], `no overview for ${r.id}`);
});

test("no escaped characters like \\u2019 in JSX text props (they show up literally on screen)", () => {
  const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : /\.tsx$/.test(n) ? [p] : [];
  });
  for (const f of [...files("app"), ...files("components")]) {
    assert.doesNotMatch(readFileSync(f, "utf8"), /\w+="[^"{}]*\\u[0-9a-fA-F]{4}[^"]*"/, `${f} has a \\u escape inside a JSX attribute string`);
  }
});
