# Legal pages

Release Steward publishes the documents regulated buyers ask for first, at public URLs linked from every page's footer:

| Page | URL |
|---|---|
| Terms of Service | `/legal/terms` |
| Privacy Policy (incl. cookies) | `/legal/privacy` |
| Data Processing Agreement (GDPR Art. 28, POPIA s21) | `/legal/dpa` |
| Sub-processors | `/legal/subprocessors` |
| Security overview and vulnerability reporting | `/legal/security` |
| `security.txt` (RFC 9116) | `/.well-known/security.txt` |

The text lives in `components/legal/content.ts`. It describes what Release Steward actually does (data stored, cookies, retention, security controls); `tests/legal.test.mts` checks the cookie list against the code. Company details come from `.env.local`.

> **Have counsel review these documents before you rely on them.** They are a solid, plain-English starting point written for a B2B SaaS serving regulated customers, not legal advice. Pay particular attention to liability, governing law, and any sector rules your customers bring (for example bank outsourcing requirements).

## Fill in your company details

```
LEGAL_COMPANY_NAME=Nodes & Notions (Pty) Ltd
LEGAL_COMPANY_DETAILS=Registration 2026/000000/07, 1 Example Street, Cape Town, 8001
LEGAL_CONTACT_EMAIL=privacy@yourdomain.com
LEGAL_SECURITY_EMAIL=security@yourdomain.com      # optional, defaults to the contact email
LEGAL_GOVERNING_LAW=South Africa
LEGAL_HOSTING=Servers operated by Nodes & Notions in South Africa
```

Restart (`.\deploy\start.ps1`). Until these are set, the Platform console shows a reminder, and the documents point people to the Request a demo form instead of an email address.

## Acceptance

- **New organisations:** the owner ticks "I agree to the Terms of Service and Data Processing Agreement…" when creating the organisation. `POST /api/org` refuses without it.
- **Existing organisations, and new versions:** the owner sees a banner in the app and accepts with one click. Members don't see it. This works even while the organisation is read-only.
- Each acceptance is stored in `legal_acceptances` (who, version, time, IP) and written to the audit log (`legal.accepted`).

When you change the documents in substance, update `LEGAL_VERSION` and `LEGAL_UPDATED` in `lib/legal.ts`. Every owner is then asked to accept again. The Terms promise 30 days' notice of material changes.

## Contact addresses

Besides the privacy and security contacts above, three addresses are shown to people (`lib/contact.ts`):

| Setting | Default | Shown |
|---|---|---|
| `CONTACT_EMAIL` | hello@releasesteward.com | Site footer ("Contact") |
| `SUPPORT_EMAIL` | support@releasesteward.com | Site footer ("Support"), Help & FAQ in the app and on the public site |
| `BILLING_EMAIL` | billing@releasesteward.com | Organisation page, under Plans |

A self-hosted copy sets its own, or `off` to hide one.
