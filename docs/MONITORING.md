# Monitoring and alerts

Release Steward watches itself and tells you when something needs attention, before a customer does. Everything runs inside the app (`lib/monitoring/`), with no third-party error service: error details stay in your own database.

## What it watches

| Check | Fails when | Alert |
|---|---|---|
| **Public URL** | `PUBLIC_URL/api/health` can't be reached twice in a row (the tunnel dropped, DNS, Cloudflare) | critical |
| **Backups** | The last backup failed, or there's none from the last two intervals | critical |
| **GitHub sync** | A repository's last 3 syncs all failed for a platform reason (GitHub unavailable, an error in Release Steward). Repositories whose owner's GitHub access was revoked or expired are listed with the owner's login but don't fail the check: only that customer can fix it by reconnecting GitHub. The owner is emailed once and the team gets one alert when that starts (`lib/live/syncHealth.ts`) | warning |
| **Error rate** | `ERROR_SPIKE_THRESHOLD` (default 20) or more errors in 10 minutes | critical |
| **New error** | An error is seen for the first time, or a resolved one comes back | warning |

Checks run every 5 minutes (`MONITOR_INTERVAL_SECONDS`). An alert goes out when a check **starts** failing and again when it **recovers**, not every 5 minutes in between. The same alert key is sent at most once an hour (`ALERT_THROTTLE_MINUTES`).

**Errors** come from three places:
- uncaught server errors (Next.js `onRequestError` in `instrumentation.ts`)
- API errors caught by `withUser`
- uncaught errors in people's browsers (`components/monitoring/ErrorReporter.tsx` → `POST /api/monitoring/errors`, rate limited)

They are grouped by fingerprint, so one bug is one row with a count. Tokens, keys, JWTs, email addresses and secrets in URLs are removed before anything is stored or sent. Groups unseen for 90 days are deleted.

## Set up alerts (5 minutes)

Create an incoming webhook in your chat tool and put its URL in `.env.local` (desktop) or in Key Vault with `deploy\azure\set-secrets.ps1 -Set "ALERT_WEBHOOK_URL=…"` and redeploy (Azure):

```
ALERT_WEBHOOK_URL=https://hooks.slack.com/services/…
```

- **Slack:** Apps → Incoming Webhooks → Add to a channel.
- **Microsoft Teams:** in the channel, **Workflows** → "Post to a channel when a webhook request is received". The older "Incoming Webhook" connector URLs also work.
- **Discord:** Channel settings → Integrations → Webhooks.
- **Anything else:** receives JSON `{ text, title, severity, key, url }`.

Run `.\deploy\start.ps1`, then **Platform console → Monitoring → Send test alert**.

## Set up the heartbeat (when the PC itself is off)

The app can't tell you it's down when it isn't running. The heartbeat inverts that: Release Steward pings an outside service every 5 minutes, and the service alerts you (email, SMS, Slack) when the pings stop. This covers the PC being off or asleep, Docker stopping, the app crashing, or the internet going down.

1. Create a free check at [Healthchecks.io](https://healthchecks.io) (or a Better Stack / UptimeRobot heartbeat). Set the period to 5 minutes and the grace time to 10.
2. Put its ping URL in `.env.local`: `HEARTBEAT_URL=https://hc-ping.com/<uuid>`
3. Run `.\deploy\start.ps1`. The Platform console shows the last ping.

**Optional:** an outside uptime monitor on `https://<your-host>/api/health` (UptimeRobot, Better Stack, Cloudflare Health Checks) also catches the tunnel being down when the PC is fine. The app's own Public URL check catches that too, if alerts are set up.

## Where to look

- **Platform console → Monitoring:** the alert channel and heartbeat, each check's state, and open errors. Click an error for its stack. **Resolved** hides it until it happens again (then it alerts again).
- `.\deploy\start.ps1 -Check` notes whether alerts and the heartbeat are configured.
- `docker compose logs releaseiq | findstr alert` lists every alert, sent or not.

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `ALERT_WEBHOOK_URL` | – | Slack / Teams / Discord / JSON webhook for alerts |
| `HEARTBEAT_URL` | – | Pinged every check round; an outside service alerts when it stops |
| `MONITOR_INTERVAL_SECONDS` | 300 | How often the checks run (minimum 60) |
| `ALERT_THROTTLE_MINUTES` | 60 | The same alert at most this often |
| `ERROR_SPIKE_THRESHOLD` | 20 | Errors in 10 minutes that count as a spike |

The platform console words its hints for where it runs: `deploy/azure/compose.yml` sets `RELEASEIQ_HOSTING=azure` (`lib/hosting.ts`), so it says Key Vault and redeploy there, and `.env.local` and restart on the desktop.
