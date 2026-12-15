// Secret scanner for the repository (CI and `npm run scan:secrets`). Plain JavaScript, Node built-ins
// only. It looks for the kinds of credentials Release Steward handles, so a token pasted into code, a
// test or a doc is caught before it is merged. GitHub's own secret scanning and push protection
// are on for this repository too; this is the second net, and it also covers Release Steward's own
// formats (tunnel tokens, .env.local).
//
// A line that really must contain a matching value (a documented fake) can end with the comment
// `riq-allow-secret`.

export const RULES = [
  { id: "github-token", label: "GitHub token", re: /\b(gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{60,})\b/ },
  { id: "stripe-live-key", label: "Stripe live secret key", re: /\b[rs]k_live_[A-Za-z0-9]{20,}\b/ },
  { id: "stripe-webhook-secret", label: "Stripe webhook signing secret", re: /\bwhsec_[A-Za-z0-9]{32,}\b/ },
  { id: "aws-access-key", label: "AWS access key id", re: /\b(AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { id: "private-key", label: "Private key", re: /-----BEGIN (RSA |EC |DSA |OPENSSH |ENCRYPTED )?PRIVATE KEY-----/ },
  { id: "slack-webhook", label: "Slack webhook URL", re: /hooks\.slack\.com\/services\/T[A-Z0-9]+\/B[A-Z0-9]+\/[A-Za-z0-9]{20,}/ },
  { id: "teams-webhook", label: "Teams / Power Automate webhook URL", re: /https:\/\/[a-z0-9.-]+\.(webhook\.office\.com|logic\.azure\.com)[^\s"'`]*sig=[A-Za-z0-9%_-]{20,}/ },
  { id: "discord-webhook", label: "Discord webhook URL", re: /discord(app)?\.com\/api\/webhooks\/\d+\/[A-Za-z0-9_-]{40,}/ },
  { id: "releaseiq-upload-token", label: "Release Steward test upload token", re: /\briq_up_[A-Za-z0-9_-]{40,}/ },
  { id: "anthropic-api-key", label: "Anthropic API key", re: /\bsk-ant-(api|admin)\d{2}-[A-Za-z0-9_-]{40,}/ },
  { id: "openai-api-key", label: "OpenAI API key", re: /\bsk-(proj|svcacct|admin)-[A-Za-z0-9_-]{40,}/ },
  { id: "cloudflare-tunnel-token", label: "Cloudflare tunnel token", re: /\beyJhIjoi[A-Za-z0-9+/=_-]{60,}/ },
  { id: "env-secret", label: "Secret value in an env assignment", re: /^\s*(SESSION_SECRET|WEBHOOK_SECRET|BACKUP_KEY|GITHUB_CLIENT_SECRET|TUNNEL_TOKEN|STRIPE_SECRET_KEY|STRIPE_WEBHOOK_SECRET|ANTHROPIC_API_KEY)\s*=\s*["']?[A-Za-z0-9+/=_.-]{24,}/ },
];

const ALLOW = "riq-allow-secret";
/** Published example values (AWS documentation keys and the like) are not secrets. */
const KNOWN_FAKE = /EXAMPLE(KEY)?$|^AKIAIOSFODNN7EXAMPLE$/;
/** Files that must never be committed, whatever they contain. */
const FORBIDDEN = [/(^|\/)\.env(\.local|\.production|\.development)?$/, /(^|\/)\.env\.[^/]*\.local$/, /\.(pem|p12|pfx|key)$/];
const SKIP = [/^package-lock\.json$/, /\.(png|jpe?g|gif|ico|webp|woff2?|ttf|zip|riqbak|db)$/i];

/** Findings in one file's text: [{ file, line, rule, label, excerpt }]. Pure. */
export function scanText(file, text) {
  const findings = [];
  if (FORBIDDEN.some((r) => r.test(file))) findings.push({ file, line: 0, rule: "forbidden-file", label: "File that holds secrets (.env.local, keys) must not be committed", excerpt: "" });
  if (SKIP.some((r) => r.test(file))) return findings;
  const lines = text.split(/\r?\n/);
  lines.forEach((l, i) => {
    if (l.includes(ALLOW)) return;
    for (const r of RULES) {
      const m = l.match(r.re);
      if (m && !KNOWN_FAKE.test(m[0])) findings.push({ file, line: i + 1, rule: r.id, label: r.label, excerpt: redact(m[0]) });
    }
  });
  return findings;
}

/** Show enough to find it, never the whole value. */
export const redact = (s) => (s.length <= 12 ? "****" : `${s.slice(0, 8)}…${s.slice(-2)} (${s.length} chars)`);
