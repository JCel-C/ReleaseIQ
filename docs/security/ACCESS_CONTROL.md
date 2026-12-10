# Access control policy

Who can reach customer data and the systems that run Release Steward, and how that access is granted, reviewed and removed.

## Principles

- **Least privilege:** people get the access their work needs, no more, and lose it when the need ends.
- **Named accounts only:** no shared logins. Every action is attributable (Release Steward's audit log records platform actions as `Release Steward (<login>)`).
- **MFA everywhere:** on every system below, no exceptions.
- **Secrets aren't shared through chat or email:** they live in `.env.local` on the server and in the team's password manager.

## Customers' access (inside Release Steward)

Customers control their own organisation:

| Who | Can |
|---|---|
| Owner (who signed up) | Everything an admin can, plus delete the organisation |
| Admins | Repositories, policies, team and roles, connectors, methodologies, billing, data export |
| Members | See the organisation's data; approve in the roles they hold (segregation of duties applies) |

Everyone signs in with GitHub or Microsoft plus MFA; sessions end after 30 minutes idle and 12 hours at most. Admins add and remove people on the Team page; Microsoft members are checked against the customer's own directory.

## Release Steward's own access (operating the service)

| System | Gives access to | Who may have it | Control |
|---|---|---|---|
| Azure subscription (resource group `rg-releaseiq-prod`: VM, data disk, Key Vault, backup storage) | Database, backups, all settings | Service owner (Owner role) | Entra ID account with MFA; no inbound ports; Key Vault and storage by role only (no keys); Owner kept to named people; Activity log reviewed quarterly |
| GitHub `production` environment | Deploy, roll back, restore on the VM (OIDC, no stored password) | Service owner as required reviewer | Every run needs approval; only `main` and `v*` tags may deploy |
| Desktop PC (until moving day, then development only) | A copy of the database, backups, `.env.local` | Service owner | Disk encryption (BitLocker), OS account with a strong password and MFA/Windows Hello, screen lock, no other users |
| `PLATFORM_ADMINS` | Platform console: every organisation's name, plan, usage; plan changes, suspension, MFA resets, data export, deletion | Service owner, named support staff | Listed by login in `.env.local`; every action audited in the organisation's log |
| GitHub (JCel-C/ReleaseIQ) | Source code, CI, releases, the GitHub App (its private key and client secret) and the older OAuth App | Engineers | Organisation/account MFA; branch protection on `main` (PR + passing checks); admin only for the owner |
| Cloudflare | DNS, tunnel, TLS | Service owner | MFA; tunnel token only in `.env.local` |
| Stripe | Customers' billing details (not card numbers) | Service owner, finance | MFA; restricted API key for the app |
| Microsoft Entra app registrations (customers') | Customers' directories | Customers only | Release Steward holds only the client secret each customer enters, encrypted |
| Password manager | All of the above secrets | Service owner (+ one named backup person) | MFA; emergency access configured |
| Backup copies (`BACKUP_HOST_DIR`, e.g. OneDrive) | Encrypted database copies | Service owner | Account MFA; backups are encrypted with `BACKUP_KEY` |

Support staff don't get database or server access. Customer data is looked at only to answer that customer's request or to handle an incident, and the reason is noted in the support ticket.

## Joiners, movers, leavers

- **Joiner:** the service owner grants access per the table, with MFA set up before first use. Record who, what and why in the access register (the table below).
- **Mover:** review their access against the new role the same week; remove what isn't needed.
- **Leaver:** remove all access **the same day** (GitHub, Cloudflare, Stripe, password manager, `PLATFORM_ADMINS`, the server). If they could see secrets in `.env.local`, rotate them (see `INCIDENT_RESPONSE.md`).

## Quarterly access review

Every quarter, the service owner:

1. Lists who has access to each system in the table and compares it with the register.
2. Removes anything not justified; checks MFA is on for every account.
3. Checks `PLATFORM_ADMINS` and the GitHub collaborators.
4. Reads the Platform console actions in a sample of organisations' audit logs for anything unexpected.
5. Records the date, the result and any changes in the register.

## Access register

| Person | System | Access | Granted | Reason | Last reviewed |
|---|---|---|---|---|---|
| _service owner_ | All | Admin | _date_ | Runs the service | _date_ |
