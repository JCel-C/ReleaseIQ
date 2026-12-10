import type { DatabaseSync } from "node:sqlite";
import { scrub } from "./errors";

/**
 * Alerts to a chat webhook (ALERT_WEBHOOK_URL): Slack, Microsoft Teams (Workflows or the older
 * connectors), Discord, or anything that accepts JSON. Formatting is pure; sending is throttled per
 * key (ALERT_THROTTLE_MINUTES, default 60) and never throws: monitoring must not break the app.
 */
export type Severity = "critical" | "warning" | "info" | "resolved";

export interface Alert {
  key: string; // throttling key, e.g. "check:backup", "error:<fingerprint>"
  title: string;
  text: string;
  severity: Severity;
  url?: string | null; // link to open (the platform console)
}

const ICON: Record<Severity, string> = { critical: "🔴", warning: "🟠", info: "🔵", resolved: "✅" };

export type WebhookKind = "slack" | "teams-workflow" | "teams" | "discord" | "generic";

export function webhookKind(url: string): WebhookKind {
  let host = "";
  try {
    host = new URL(url).hostname;
  } catch {
    return "generic";
  }
  if (host === "hooks.slack.com") return "slack";
  if (host.endsWith("discord.com") || host.endsWith("discordapp.com")) return "discord";
  if (host.endsWith(".logic.azure.com") || host.endsWith(".powerplatform.com") || host.endsWith(".powerautomate.com")) return "teams-workflow";
  if (host.endsWith(".webhook.office.com") || host === "outlook.office.com") return "teams";
  return "generic";
}

/** The JSON body for the webhook's kind. */
export function formatAlert(webhookUrl: string, a: Alert): Record<string, unknown> {
  const heading = `${ICON[a.severity]} Release Steward: ${a.title}`;
  const text = scrub(a.text).slice(0, 1500);
  const link = a.url ? `\n${a.url}` : "";
  switch (webhookKind(webhookUrl)) {
    case "slack":
      return { text: `*${heading}*\n${text}${a.url ? `\n<${a.url}|Open the platform console>` : ""}` };
    case "discord":
      return { content: `**${heading}**\n${text}${link}`.slice(0, 1900) };
    case "teams-workflow":
      return {
        type: "message",
        attachments: [
          {
            contentType: "application/vnd.microsoft.card.adaptive",
            content: {
              type: "AdaptiveCard",
              $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
              version: "1.4",
              body: [
                { type: "TextBlock", text: heading, weight: "Bolder", wrap: true },
                { type: "TextBlock", text, wrap: true },
              ],
              ...(a.url ? { actions: [{ type: "Action.OpenUrl", title: "Open the platform console", url: a.url }] } : {}),
            },
          },
        ],
      };
    case "teams":
      return { text: `**${heading}**\n\n${text}${link}` };
    default:
      return { text: `${heading}\n${text}${link}`, title: a.title, severity: a.severity, key: a.key, url: a.url ?? null };
  }
}

export const alertWebhook = () => process.env.ALERT_WEBHOOK_URL?.trim() || null;
const throttleMinutes = () => Math.max(1, Number(process.env.ALERT_THROTTLE_MINUTES ?? 60) || 60);

export interface SendResult {
  sent: boolean;
  reason?: "not-configured" | "throttled" | "failed";
  status?: number;
}

/**
 * Send an alert unless the same key was alerted within the throttle window (`force` skips that:
 * tests and recoveries). Always logged to the console, so `docker compose logs` shows it too.
 */
export async function sendAlert(db: DatabaseSync, a: Alert, o: { now?: number; force?: boolean; fetch?: typeof fetch } = {}): Promise<SendResult> {
  const now = o.now ?? Date.now();
  console.warn(`[releaseiq] alert (${a.severity}) ${a.title}: ${scrub(a.text).split("\n")[0]}`);
  const url = alertWebhook();
  if (!url) return { sent: false, reason: "not-configured" };
  try {
    const key = `alert:${a.key}`;
    const last = db.prepare(`SELECT alerted_at FROM monitor_state WHERE key = ?`).get(key) as unknown as { alerted_at: string | null } | undefined;
    if (!o.force && last?.alerted_at && now - Date.parse(last.alerted_at) < throttleMinutes() * 60_000) return { sent: false, reason: "throttled" };
    const res = await (o.fetch ?? fetch)(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(formatAlert(url, a)), signal: AbortSignal.timeout(10_000) });
    const at = new Date(now).toISOString();
    db.prepare(`INSERT INTO monitor_state (key, state, detail, changed_at, alerted_at) VALUES (?, 'sent', ?, ?, ?) ON CONFLICT(key) DO UPDATE SET detail = excluded.detail, alerted_at = excluded.alerted_at`).run(key, a.title, at, at);
    if (!res.ok) {
      console.warn(`[releaseiq] alert webhook answered ${res.status}`);
      return { sent: false, reason: "failed", status: res.status };
    }
    return { sent: true, status: res.status };
  } catch (e) {
    console.warn(`[releaseiq] alert webhook failed: ${e instanceof Error ? e.message : e}`);
    return { sent: false, reason: "failed" };
  }
}
