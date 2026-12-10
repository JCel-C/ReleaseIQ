# Incident response plan

For anything that threatens the confidentiality, integrity or availability of customer data or of the Release Steward service: a leaked secret, an account taken over, data exposed to the wrong organisation, a vulnerability being exploited, a lost or stolen machine, or an outage.

**Promise to customers (DPA §8):** notify affected customers **without undue delay and within 48 hours** of becoming aware of a breach affecting their personal information, then keep them updated.

## Roles

Release Steward is run by a small team, so one person may hold several roles. Fill in the names and keep this table current (it's reviewed with access every quarter).

| Role | Who | Responsibilities |
|---|---|---|
| Incident lead | _owner of the Release Steward service_ | Declares the incident, decides, keeps the timeline |
| Technical responder | _incident lead or engineer_ | Investigates, contains, fixes, restores |
| Communications | _incident lead_ | Customers, regulator, status updates |
| Legal / privacy adviser | _external counsel_ | Notification duties (POPIA, GDPR), wording |

## Severity

| Level | Examples | Response |
|---|---|---|
| **SEV1** | Customer data exposed or changed by someone unauthorised; production secret leaked publicly; service down with no workaround | Start now, any hour; customers within 48 h (sooner if possible) |
| **SEV2** | Suspected compromise not yet confirmed; one customer's integration broken by us; backups failing for over 24 h | Start the same working day |
| **SEV3** | Vulnerability reported without evidence of exploitation; degraded performance | Normal working hours; fix by the targets in `README.md` |

When in doubt, start at the higher level and lower it later.

## Steps

1. **Detect and declare.** Sources: monitoring alerts (`ALERT_WEBHOOK_URL`), the heartbeat, a customer, a researcher (`SECURITY.md`), GitHub secret scanning or Dependabot. Open an incident log (a private document) with the time you became aware: the 48-hour clock starts here.
2. **Preserve evidence before changing things.** Take a backup now (Actions → Deploy → `backup`; on the desktop `.\deploy\start.ps1 -Backup`), save the logs (`logs`, or `-Logs`), export the affected organisation's audit log (Audit screen or Platform console → Export data), and verify the audit chain. Note times in UTC.
3. **Contain.** Use the playbooks below: rotate the secret, suspend the organisation (Platform console → Suspend: read-only, syncs stop), reset someone's MFA, stop the service if it is itself the risk (Azure portal → VM → Stop; on the desktop `.\deploy\start.ps1 -Stop`).
4. **Assess.** Which organisations, which data (personal information?), which time window. The audit log (who did what, when) and the error groups in the Platform console are the main sources.
5. **Notify** (SEV1, or any personal-information breach):
   - **Customers** affected: within 48 hours, by email to the organisation's owner and admins: what happened, what data and people, what we've done, what they should do, who to contact. Template below.
   - **Regulators**, with counsel: South Africa's Information Regulator under POPIA section 22 "as soon as reasonably possible"; for EU/UK personal data, the supervisory authority within 72 hours (GDPR art. 33). Customers who are controllers notify their own regulators; we give them what they need.
   - **Sub-processors / providers** if their systems are involved (GitHub, Stripe, Cloudflare, the host).
6. **Eradicate and recover.** Fix the cause, deploy, restore from backup if data was damaged (Deploy → `restore`; `docs/AZURE.md`), verify the audit chain, lift suspensions, watch monitoring closely for a week.
7. **Review** within 5 working days: timeline, root cause, what worked, what didn't, actions with owners and dates. Blameless. Share a summary with affected customers.

## Playbooks

### A secret leaked (in a commit, a screenshot, a chat, a log)

Rotate first, investigate second. Secrets live only in `.env.local` (and the password manager).

| Secret | Rotate | Side effects |
|---|---|---|
| `GITHUB_CLIENT_SECRET` | GitHub → Settings → Developer settings → OAuth App → Generate new secret; update `.env.local`; restart | None for users |
| `WEBHOOK_SECRET` | New random value in `.env.local`; restart (webhooks are re-registered with the new secret on start) | Deliveries in flight fail and are caught up by the next sync |
| `SESSION_SECRET` | New value; restart | Everyone is signed out. Stored connector tokens can't be decrypted: users reconnect GitHub, Jira/Azure DevOps, CI/CD and Entra. Backups made with the old value need the old value (keep it in the password manager, marked retired) unless `BACKUP_KEY` is set |
| `BACKUP_KEY` | New value; restart; take a backup | Old backups still need the old key: keep it until they've rolled off (14 backups) |
| `TUNNEL_TOKEN` | Cloudflare Zero Trust → Tunnels → refresh token; update `.env.local`; restart | Brief outage |
| `STRIPE_SECRET_KEY` | Stripe → Developers → API keys → roll key; update; restart | None |
| `STRIPE_WEBHOOK_SECRET` | Stripe → Webhooks → endpoint → roll secret; update; restart | None |
| `ALERT_WEBHOOK_URL` / `HEARTBEAT_URL` | Regenerate in Slack/Teams/Discord or Healthchecks.io | None |
| A customer's connector token | Ask the customer to revoke it at the provider; they reconnect in Release Steward | Their syncs pause until reconnected |

If it was pushed to GitHub, GitHub push protection normally blocks it. If it got through, rotating is what matters: removing it from history doesn't un-leak it.

### An account taken over

- **A customer's member:** the organisation's admin removes the person (Team), or Release Steward resets their MFA (Platform console). Ask the customer to secure the GitHub or Microsoft account itself. Review that organisation's audit log for the window.
- **A platform admin:** remove them from `PLATFORM_ADMINS`, restart, rotate every secret they could see, review the audit log for `Release Steward (…)` actions.

### Data visible to the wrong organisation

SEV1. Suspend the organisations involved if exposure is ongoing, find the query that leaked (isolation is enforced per query; `tests/org.test.mts` and `tests/privacy.test.mts` show the pattern), fix with a test that reproduces it, then notify both organisations.

### Malicious or vulnerable dependency

Pin or remove the version (`package.json` overrides), rebuild and deploy, check the Dependabot/CodeQL alerts, and check whether the code ran in production (which version, since when). If it could reach secrets, rotate them.

### Lost or stolen machine

If it held `.env.local`, backups or a signed-in session: rotate every secret above, revoke the machine's GitHub/Cloudflare/Stripe sessions, and restore service elsewhere from the off-machine backup copy (`BACKUP_HOST_DIR`).

### Outage

Run Deploy → `status` and `check` (or the VM's Run command in the Azure portal: `/opt/releaseiq/riq.sh status`), the Cloudflare tunnel status, then logs. A bad release: Deploy → `rollback`. If the database is damaged, restore the latest verified backup. Tell customers if it lasts more than 30 minutes during business hours.

## Customer notification template

> **Subject: Security incident affecting your Release Steward organisation**
>
> On [date, time UTC] we became aware that [what happened, in plain words]. It affected [which data: e.g. pull request titles and approval records] for [time window]. [Personal information involved: e.g. GitHub usernames and email addresses of commit authors / none.]
>
> We have [contained it: e.g. rotated the credentials, fixed the fault] and [are investigating / have confirmed the cause]. We have no evidence of [misuse] / We are aware of [misuse].
>
> What you should do: [e.g. nothing / reconnect your Jira connector / review your audit log for the window].
>
> We will update you by [date]. Contact [security contact] with any questions.

## Testing this plan

Once a year, walk through one playbook end to end (for example: rotate `WEBHOOK_SECRET` and `STRIPE_WEBHOOK_SECRET`, restore a backup on a spare machine) and update this document with what you learned.
