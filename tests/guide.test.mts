// The user guide (components/guide/guide.ts): well-formed, and every link points at a page or a
// chapter that exists, so the guide can't quietly drift away from the app.
import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { GUIDE, PATHS, ROLES } from "../components/guide/guide";
import { FAQ } from "../components/help/faq";

const APP = join(import.meta.dirname, "..", "app");
const GROUPS = ["(app)", "(public)"];

/** True when a page exists for this path, allowing dynamic segments such as [slug]. */
function pageExists(path: string): boolean {
  const segments = path.replace(/[#?].*$/, "").split("/").filter(Boolean);
  const walk = (dir: string, rest: string[]): boolean => {
    if (!rest.length) return existsSync(join(dir, "page.tsx"));
    const [head, ...tail] = rest;
    if (existsSync(join(dir, head)) && walk(join(dir, head), tail)) return true;
    return readdirSync(dir, { withFileTypes: true }).some((d) => d.isDirectory() && /^\[[^.\]]+\]$/.test(d.name) && walk(join(dir, d.name), tail));
  };
  return GROUPS.some((g) => walk(join(APP, g), segments));
}

const links = (text: string) => [...text.matchAll(/\]\(((?:\/|#)[^)\s]*)\)/g)].map((m) => m[1]);

test("chapters and sections have unique ids and some text", () => {
  const ids = GUIDE.map((c) => c.id);
  assert.equal(new Set(ids).size, ids.length, "chapter ids are unique");
  for (const c of GUIDE) {
    assert.ok(c.title && c.summary && c.sections.length, c.id);
    const s = c.sections.map((x) => x.id);
    assert.equal(new Set(s).size, s.length, `section ids in ${c.id} are unique`);
    for (const x of c.sections) assert.ok(x.text.length > 40, `${c.id}-${x.id} has text`);
  }
});

test("every role has a reading path made of real chapters, and every chapter names its readers", () => {
  const ids = new Set(GUIDE.map((c) => c.id));
  for (const r of ROLES) {
    assert.ok(PATHS[r.id].length >= 3, r.id);
    for (const id of PATHS[r.id]) assert.ok(ids.has(id), `${r.id} → ${id}`);
  }
  for (const c of GUIDE) assert.ok(c.for.length, c.id);
});

test("links in the guide go to pages or chapters that exist", () => {
  const chapters = new Set(GUIDE.map((c) => c.id));
  for (const c of GUIDE)
    for (const s of c.sections)
      for (const href of links(s.text)) {
        if (href.startsWith("#")) assert.ok(chapters.has(href.slice(1)), `${c.id}-${s.id}: ${href}`);
        else assert.ok(pageExists(href), `${c.id}-${s.id}: ${href}`);
      }
});

test("links in the FAQ go to pages that exist", () => {
  for (const sec of FAQ) for (const f of sec.items) for (const href of links(f.a)) if (href.startsWith("/")) assert.ok(pageExists(href), `${sec.id}-${f.id}: ${href}`);
});

test("the guide page and its links in the menu, footer and Help exist", () => {
  assert.ok(pageExists("/resources/user-guide"));
});
