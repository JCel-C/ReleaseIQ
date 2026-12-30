/**
 * Minimal GitHub REST client (no SDK dependency).
 * Handles pagination via the Link header, rate limits and API errors.
 */

export const GITHUB_API = "https://api.github.com";

export interface GhUser {
  id: number;
  login: string;
  name: string | null;
  email: string | null;
  avatar_url: string;
}

export interface GhRepo {
  id: number;
  name: string;
  full_name: string;
  owner: { login: string };
  description: string | null;
  private: boolean;
  default_branch: string;
  language: string | null;
  html_url: string;
  pushed_at: string | null;
  updated_at: string;
  stargazers_count: number;
  archived: boolean;
}

export interface GhPull {
  id: number;
  number: number;
  title: string;
  body: string | null;
  state: "open" | "closed";
  draft?: boolean;
  user: { login: string } | null;
  head: { ref: string; sha?: string };
  base: { ref: string };
  merge_commit_sha: string | null;
  labels: { name: string }[];
  html_url: string;
  created_at: string;
  updated_at: string;
  closed_at: string | null;
  merged_at: string | null;
}

export interface GhCommit {
  sha: string;
  html_url: string;
  commit: { message: string; author: { name: string; email: string; date: string } | null; committer: { date: string } | null };
  author: { login: string } | null;
  parents: { sha: string }[];
}

export interface GhRelease {
  id: number;
  tag_name: string;
  name: string | null;
  body: string | null;
  draft: boolean;
  prerelease: boolean;
  target_commitish: string;
  author: { login: string } | null;
  html_url: string;
  created_at: string;
  published_at: string | null;
}

export class GitHubError extends Error {
  constructor(
    message: string,
    public status: number,
    public rateLimitResetAt?: string,
  ) {
    super(message);
    this.name = "GitHubError";
  }
}

function nextLink(link: string | null): string | null {
  if (!link) return null;
  const m = link.split(",").find((p) => p.includes('rel="next"'));
  return m ? m.slice(m.indexOf("<") + 1, m.indexOf(">")) : null;
}

export class GitHubClient {
  constructor(private token: string) {}

  private async request(url: string): Promise<Response> {
    const res = await fetch(url.startsWith("http") ? url : `${GITHUB_API}${url}`, {
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${this.token}`,
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "Release Steward",
      },
      cache: "no-store",
    });
    if (!res.ok) {
      const remaining = res.headers.get("x-ratelimit-remaining");
      const reset = res.headers.get("x-ratelimit-reset");
      if ((res.status === 403 || res.status === 429) && remaining === "0") {
        const at = reset ? new Date(Number(reset) * 1000).toISOString() : undefined;
        throw new GitHubError(`GitHub rate limit reached${at ? `, resets at ${at}` : ""}`, res.status, at);
      }
      if (res.status === 401) throw new GitHubError("GitHub token is invalid or was revoked. Please reconnect GitHub.", 401);
      if (res.status === 409) throw new GitHubError("Repository is empty", 409); // e.g. commits on an empty repo
      let detail = "";
      try {
        detail = ((await res.json()) as { message?: string }).message ?? "";
      } catch {}
      throw new GitHubError(`GitHub API ${res.status}${detail ? `: ${detail}` : ""}`, res.status);
    }
    return res;
  }

  /** Write call (webhook management). Throws GitHubError on failure. */
  async send<T>(method: "POST" | "PATCH" | "DELETE", path: string, body?: unknown): Promise<T> {
    const res = await fetch(`${GITHUB_API}${path}`, {
      method,
      headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${this.token}`, "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "Release Steward", "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
    });
    if (!res.ok) {
      let detail = "";
      try {
        const j = (await res.json()) as { message?: string; errors?: { message?: string }[] };
        detail = [j.message, ...(j.errors ?? []).map((e) => e.message)].filter(Boolean).join("; ");
      } catch {}
      throw new GitHubError(`GitHub API ${res.status}${detail ? `: ${detail}` : ""}`, res.status);
    }
    return (res.status === 204 ? undefined : await res.json()) as T;
  }

  async get<T>(path: string): Promise<T> {
    return (await this.request(path)).json() as Promise<T>;
  }

  /** Follow Link headers until `max` items are collected. */
  async paginate<T>(path: string, max: number): Promise<T[]> {
    const out: T[] = [];
    let url: string | null = path + (path.includes("?") ? "&" : "?") + "per_page=100";
    while (url && out.length < max) {
      const res = await this.request(url);
      const page = (await res.json()) as T[];
      out.push(...page);
      if (page.length === 0) break;
      url = nextLink(res.headers.get("link"));
    }
    return out.slice(0, max);
  }

  user() {
    return this.get<GhUser>("/user");
  }

  repos(max = 500) {
    return this.paginate<GhRepo>("/user/repos?sort=pushed&affiliation=owner,collaborator,organization_member", max);
  }

  repo(fullName: string) {
    return this.get<GhRepo>(`/repos/${fullName}`);
  }

  pulls(fullName: string, max: number) {
    return this.paginate<GhPull>(`/repos/${fullName}/pulls?state=all&sort=updated&direction=desc`, max);
  }

  commits(fullName: string, max: number, sha?: string) {
    return this.paginate<GhCommit>(`/repos/${fullName}/commits${sha ? `?sha=${encodeURIComponent(sha)}` : ""}`, max);
  }

  /** A file's text on a ref, or null if it doesn't exist (404). Files over 1 MB are skipped. */
  async fileContent(fullName: string, path: string, ref?: string): Promise<{ sha: string; content: string } | null> {
    try {
      const f = await this.get<{ type: string; sha: string; size: number; encoding?: string; content?: string }>(
        `/repos/${fullName}/contents/${path.split("/").map(encodeURIComponent).join("/")}${ref ? `?ref=${encodeURIComponent(ref)}` : ""}`,
      );
      if (f.type !== "file" || f.encoding !== "base64" || !f.content || f.size > 1_000_000) return null;
      return { sha: f.sha, content: Buffer.from(f.content, "base64").toString("utf8") };
    } catch (e) {
      if (e instanceof GitHubError && (e.status === 404 || e.status === 409)) return null;
      throw e;
    }
  }

  releases(fullName: string, max: number) {
    return this.paginate<GhRelease>(`/repos/${fullName}/releases`, max);
  }
}

/** A person's login token. `expiresIn` and `refreshToken` come with GitHub App logins (docs/GITHUB_INTEGRATION.md). */
export interface UserToken {
  accessToken: string;
  tokenType: string;
  scopes: string;
  /** Seconds the access token lasts (GitHub App logins: 8 hours). */
  expiresIn?: number;
  refreshToken?: string;
  /** Seconds the refresh token lasts (6 months). */
  refreshExpiresIn?: number;
}

type TokenResponse = { access_token?: string; token_type?: string; scope?: string; expires_in?: number; refresh_token?: string; refresh_token_expires_in?: number; error?: string; error_description?: string };

const toUserToken = (d: TokenResponse): UserToken => ({
  accessToken: d.access_token!,
  tokenType: d.token_type ?? "bearer",
  scopes: d.scope ?? "",
  ...(d.expires_in ? { expiresIn: Number(d.expires_in) } : {}),
  ...(d.refresh_token ? { refreshToken: d.refresh_token } : {}),
  ...(d.refresh_token_expires_in ? { refreshExpiresIn: Number(d.refresh_token_expires_in) } : {}),
});

/** Swap a refresh token for a new pair. 401 = GitHub refused the refresh token, so the person has to log in again. */
export async function renewUserToken(opts: { clientId: string; clientSecret: string; refreshToken: string }): Promise<UserToken> {
  const res = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json", "User-Agent": "Release Steward" },
    body: JSON.stringify({ client_id: opts.clientId, client_secret: opts.clientSecret, grant_type: "refresh_token", refresh_token: opts.refreshToken }),
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
  });
  const data = (await res.json().catch(() => ({}))) as TokenResponse;
  if (res.ok && data.access_token) return toUserToken(data);
  if (data.error === "bad_refresh_token") throw new GitHubError("GitHub refused the refresh token", 401);
  throw new GitHubError(`Couldn't renew the GitHub login: ${data.error_description || data.error || `GitHub answered ${res.status}`}`, res.ok ? 502 : res.status === 401 ? 502 : res.status);
}

/** OAuth code → access token exchange. */
export async function exchangeCodeForToken(opts: { clientId: string; clientSecret: string; code: string; redirectUri: string }): Promise<UserToken> {
  const res = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json", "User-Agent": "Release Steward" },
    body: JSON.stringify({ client_id: opts.clientId, client_secret: opts.clientSecret, code: opts.code, redirect_uri: opts.redirectUri }),
    cache: "no-store",
  });
  const data = (await res.json()) as TokenResponse;
  if (!res.ok || !data.access_token) {
    throw new GitHubError(data.error_description || data.error || `Token exchange failed (${res.status})`, res.status || 400);
  }
  return toUserToken(data);
}
