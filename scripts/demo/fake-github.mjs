// A fake GitHub REST API for the demo: answers the calls ReleaseIQ's importer, live sync and
// PR scoring make, from a world state (world.mjs). Used in-process by seed.mts and, through
// fake-github-preload.mjs, inside the running app for the live-scoring scene. No network.

import { readFileSync } from "node:fs";

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

/**
 * @param {() => any} getState returns the current world state (re-read on every call, so the
 *   recorder can change it while the app runs)
 * @param {typeof fetch} realFetch fetch for everything that isn't api.github.com
 */
export function makeFakeFetch(getState, realFetch = globalThis.fetch) {
  return async function fakeFetch(input, init) {
    const href = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    let url;
    try {
      url = new URL(href);
    } catch {
      return realFetch(input, init);
    }
    if (url.hostname !== "api.github.com") return realFetch(input, init);
    const method = (init?.method ?? (typeof input === "object" && "method" in input ? input.method : "GET")).toUpperCase();
    const state = getState();
    const path = url.pathname;
    const paged = Number(url.searchParams.get("page") ?? 1) > 1;
    if (path === "/user") return json(state.user);
    if (path === "/user/repos") return json(paged ? [] : Object.values(state.repos).map((r) => r.repo));
    const m = path.match(/^\/repos\/([^/]+\/[^/]+)(\/.*)?$/);
    if (!m) return json({ message: "Not Found" }, 404);
    const r = state.repos[m[1]];
    if (!r) return json({ message: "Not Found" }, 404);
    const rest = m[2] ?? "";
    let x;
    if (method !== "GET") {
      if (rest === "/hooks" && method === "POST") return json({ id: 1, active: true, events: [], config: {} }, 201);
      return json({ message: "Not supported by the demo" }, 422);
    }
    if (rest === "") return json(r.repo);
    if (rest === "/pulls") return json(paged ? [] : r.pulls);
    if (rest === "/commits") return json(paged ? [] : r.commits);
    if (rest === "/releases") return json(paged ? [] : r.releases);
    if (rest === "/releases/latest") return r.releases[0] ? json(r.releases[0]) : json({ message: "Not Found" }, 404);
    if (rest === "/hooks") return json(r.hooks ?? []);
    if ((x = rest.match(/^\/pulls\/(\d+)$/))) {
      const p = r.pulls.find((p) => p.number === Number(x[1]));
      return p ? json(p) : json({ message: "Not Found" }, 404);
    }
    if ((x = rest.match(/^\/pulls\/(\d+)\/commits$/))) return json(paged ? [] : r.prCommits[x[1]] ?? []);
    if ((x = rest.match(/^\/contents\/(.+)$/))) {
      const f = r.files[decodeURIComponent(x[1])];
      return f ? json(f) : json({ message: "Not Found" }, 404);
    }
    return json({ message: "Not Found" }, 404);
  };
}

/** Fake fetch that re-reads the state file on every call. */
export function fileBackedFakeFetch(statePath, realFetch = globalThis.fetch) {
  return makeFakeFetch(() => JSON.parse(readFileSync(statePath, "utf8")), realFetch);
}
