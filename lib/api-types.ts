// Shapes returned by the GitHub integration API (shared by client UI and route handlers).
import type { CommitRow, PullRow, ReleaseRow, RepositorySummary, SyncRunRow, UserRow } from "./db/queries";

export type { CommitRow, PullRow, ReleaseRow, RepositorySummary, SyncRunRow, UserRow };

export interface MeResponse {
  configured: boolean;
  user: UserRow | null;
  github: { scopes: string[]; connectedAt: string } | null;
}

export interface GithubRepoItem {
  githubId: number;
  fullName: string;
  owner: string;
  name: string;
  description: string | null;
  private: boolean;
  archived: boolean;
  language: string | null;
  defaultBranch: string;
  stars: number;
  pushedAt: string | null;
  htmlUrl: string;
  connectedId: number | null;
}

export interface ImportResultResponse {
  result: { runId: number; status: "succeeded" | "failed"; pulls: number; commits: number; releases: number; error?: string; durationMs: number };
  repository: RepositorySummary;
}
