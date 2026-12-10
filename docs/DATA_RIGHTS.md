# Data export and organisation deletion

Customers can take all their data with them and delete their organisation themselves, as the Terms, Privacy Policy and Data Processing Agreement promise. Code: `lib/privacy/`.

## Download all data

**Organisation page → Your data → Download all data** (admins), or **Platform console → Export data** (Release Steward, e.g. after a contract ends). The ZIP holds:

| File | What |
|---|---|
| `data/<table>.json` | Every record, one file per kind (repositories, pull requests, commits, releases, assessments and their explanations, approvals, policies, incidents, team, settings, connectors, pipeline runs, work items, legal acceptances, billing, …) |
| `audit-log.csv` | The organisation's audit log with its hash chain |
| `manifest.json` | SHA-256 and size of every file, row counts |
| `README.txt` | What's in the archive |

Left out: encrypted secrets (GitHub tokens, connector tokens, client secrets, authenticator keys, recovery codes) and sign-in sessions. Every download is in the audit log.

## Delete the organisation

1. The **owner** chooses **Delete organisation…** and types the organisation's name.
2. The organisation becomes **read-only** for **14 days** (`DELETION_GRACE_DAYS`); a red banner shows the date on every page. Stripe is told not to renew. Any admin can **cancel**, which restores everything and turns renewal back on.
3. When the date passes, the scheduler (every 15 minutes) deletes it:
   - removes Release Steward's webhooks from the organisation's GitHub repositories,
   - ends the Stripe subscription,
   - deletes every row of the organisation in one transaction, including its people's accounts (members who also belong to another organisation, or are platform admins, keep theirs), and fails rather than leave anything behind,
   - erases its audit events (see below) and records an `organisation.deleted` event,
   - alerts Release Steward (`ALERT_WEBHOOK_URL`).

   GitHub and Stripe calls are best effort: a failure is recorded as a warning and never stops the deletion.
4. Encrypted backups containing the organisation roll off within the backup retention: 14 on the server, 30 days in the off-site copy on Azure (plus a 7-day recovery window), so at most 40 days. The legal pages promise this; change them before lengthening any retention.

Platform admins can schedule a deletion with a shorter grace period, cancel one, or **Delete now** (typing the name again). The Platform console keeps a short record of deletions (organisation name, date, counts; no one's name).

## The audit log after a deletion

The audit log is one hash chain across all organisations, so removing events would normally break verification for everyone. When an organisation is deleted, each of its events is removed and only its chain link (`id`, `prev_hash`, `hash`, no content) is kept in `audit_erasures`. The `organisation.deleted` event records a SHA-256 digest of those links. `verifyAuditChain` walks events and links together and checks each digest, so it still proves nothing else was changed, and the Audit screen notes how many events were removed this way.

## Adding a table

Every table that stores customer data must be listed in `lib/privacy/scope.ts` (or, if it holds no customer data, in `UNSCOPED_TABLES`). `tests/privacy.test.mts` fails otherwise, and the deletion refuses to finish if rows are left behind.
