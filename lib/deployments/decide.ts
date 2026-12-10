/**
 * What Release Steward answers when a GitHub environment asks whether a deployment may go ahead.
 * Pure and deterministic: the matched change's gate, the workspace's settings and the clock are passed in.
 *
 *   gate Compliant      approve (all policies pass and the required approvals are in)
 *   gate Blocked        reject, naming the blocking policies
 *   gate Needs action   wait; re-checked whenever an approval, policy or assessment changes
 *   no matching change  wait a few minutes for a sync, then reject (or approve, if the workspace says so)
 *   waited too long     reject
 */

export interface ProtectionSettings {
  enabled: boolean;
  environments: string[]; // empty = every environment
  unknownChanges: "reject" | "approve";
  maxWaitHours: number;
}

export const DEFAULT_PROTECTION: ProtectionSettings = { enabled: false, environments: [], unknownChanges: "reject", maxWaitHours: 24 };

export interface MatchedChange {
  label: string; // "v2.4.0" / "PR #42"
  repository: string;
  url: string; // Release Details on Release Steward
  gate: "Compliant" | "Needs action" | "Blocked";
  riskScore: number;
  riskLevel: string;
  recommendation: string;
  blocking: string[]; // names of blocking policies
  actions: string[]; // what's still needed (policy details), for a waiting deployment
  pendingRoles: string[];
}

export interface DeploymentDecision {
  state: "approved" | "rejected" | "waiting";
  comment: string;
}

/** Minutes to wait for a sync to pick up a commit Release Steward hasn't seen yet. */
export const UNKNOWN_GRACE_MINUTES = 10;
const MAX_COMMENT = 1000; // GitHub allows 1024

const clip = (s: string) => (s.length <= MAX_COMMENT ? s : `${s.slice(0, MAX_COMMENT - 1)}…`);
const join = (xs: string[]) => (xs.length <= 3 ? xs.join(", ") : `${xs.slice(0, 3).join(", ")} and ${xs.length - 3} more`);

export function protects(settings: ProtectionSettings, environment: string): boolean {
  return settings.enabled && (!settings.environments.length || settings.environments.some((e) => e.toLowerCase() === environment.toLowerCase()));
}

export function decideDeployment(input: { settings: ProtectionSettings; environment: string; change: MatchedChange | null; waitedMinutes: number }): DeploymentDecision {
  const { settings, environment, change, waitedMinutes } = input;
  if (!settings.enabled) return { state: "approved", comment: "Release Steward deployment protection is turned off for this workspace, so Release Steward doesn't hold deployments." };
  if (!protects(settings, environment)) return { state: "approved", comment: `Release Steward doesn't decide for the "${environment}" environment (it isn't in the workspace's protected environments).` };
  const timedOut = waitedMinutes >= settings.maxWaitHours * 60;

  if (!change) {
    if (waitedMinutes < UNKNOWN_GRACE_MINUTES) return { state: "waiting", comment: "Release Steward hasn't seen this commit yet; waiting for the repository to sync." };
    return settings.unknownChanges === "approve"
      ? { state: "approved", comment: "Release Steward couldn't match this commit to a release or pull request it has assessed. The workspace allows unmatched deployments." }
      : { state: "rejected", comment: "Release Steward couldn't match this commit to a release or pull request it has assessed, so it can't confirm the change was approved. Deploy a release or the head of an assessed pull request, or ask an admin to allow unmatched deployments." };
  }

  const head = `${change.label} in ${change.repository}: risk ${change.riskScore}/100 (${change.riskLevel}), ${change.recommendation}.`;
  if (change.gate === "Compliant") return { state: "approved", comment: clip(`Steward approved: ${head} All policies pass and the required approvals are in. ${change.url}`) };
  if (change.gate === "Blocked") return { state: "rejected", comment: clip(`Steward blocked this deployment: ${head} Blocked by ${join(change.blocking)}. ${change.url}`) };
  if (timedOut) return { state: "rejected", comment: clip(`Steward rejected this deployment after waiting ${settings.maxWaitHours} hours: ${head} Still needed: ${join(change.pendingRoles.length ? change.pendingRoles.map((r) => `${r} approval`) : change.actions)}. Re-run the job once it's done. ${change.url}`) };
  return { state: "waiting", comment: clip(`Waiting for ${change.pendingRoles.length ? `approval from ${join(change.pendingRoles)}` : join(change.actions) || "the policy gate"}: ${head} ${change.url}`) };
}

/** Validates the callback GitHub sends and returns the workflow run id, or null. */
export function parseCallbackUrl(url: unknown, fullName: string): number | null {
  if (typeof url !== "string" || url.length > 300) return null;
  const m = url.match(/^https:\/\/api\.github\.com\/repos\/([A-Za-z0-9_.-]{1,100})\/([A-Za-z0-9_.-]{1,100})\/actions\/runs\/(\d{1,15})\/deployment_protection_rule$/);
  if (!m || m[1].startsWith(".") || m[2].startsWith(".") || `${m[1]}/${m[2]}`.toLowerCase() !== fullName.toLowerCase()) return null;
  const id = Number(m[3]);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

/**
 * The callback URL to answer on, rebuilt from GitHub's fixed API host and the checked parts of the stored URL, so
 * nothing outside api.github.com can ever be requested. Null when the stored URL isn't a valid callback.
 */
export function callbackTarget(url: unknown): string | null {
  if (typeof url !== "string" || url.length > 300) return null;
  const m = url.match(/^https:\/\/api\.github\.com\/repos\/([A-Za-z0-9_.-]{1,100})\/([A-Za-z0-9_.-]{1,100})\/actions\/runs\/(\d{1,15})\/deployment_protection_rule$/);
  if (!m || m[1].startsWith(".") || m[2].startsWith(".")) return null;
  return `https://api.github.com/repos/${encodeURIComponent(m[1])}/${encodeURIComponent(m[2])}/actions/runs/${Number(m[3])}/deployment_protection_rule`;
}

/** Validates settings from the Organisation page. */
export function parseSettings(input: Record<string, unknown>, before: ProtectionSettings): ProtectionSettings | string {
  const next = { ...before, environments: [...before.environments] };
  if (input.enabled !== undefined) {
    if (typeof input.enabled !== "boolean") return "enabled must be true or false";
    next.enabled = input.enabled;
  }
  if (input.environments !== undefined) {
    if (!Array.isArray(input.environments) || input.environments.length > 20) return "List up to 20 environments";
    const envs = input.environments.map((e) => (typeof e === "string" ? e.trim() : ""));
    if (envs.some((e) => !/^[\w .-]{1,100}$/.test(e))) return "Environment names use letters, digits, spaces, dots, dashes and underscores";
    next.environments = [...new Set(envs)];
  }
  if (input.unknownChanges !== undefined) {
    if (input.unknownChanges !== "reject" && input.unknownChanges !== "approve") return "unknownChanges must be reject or approve";
    next.unknownChanges = input.unknownChanges;
  }
  if (input.maxWaitHours !== undefined) {
    const h = input.maxWaitHours;
    if (typeof h !== "number" || !Number.isInteger(h) || h < 1 || h > 720) return "Wait between 1 and 720 hours (30 days, GitHub's limit)";
    next.maxWaitHours = h;
  }
  return next;
}
