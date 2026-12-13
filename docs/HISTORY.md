# Release history and work log

What shipped, when, and what is still open. Newest first. Add an entry with every release tag.

## 11 December 2026

### Released
| Version | What changed | PRs |
|---|---|---|
| v1.2.4 | **User guide** at `/resources/user-guide`: 17 chapters, a reading path for each role, printable as a PDF; linked from the Resources menu, the footer and the in-app Help page | #58 |
| v1.2.3 | **Pricing per person** in USD, ZAR and GBP, with a calculator on `/pricing` (Team $29 / R529 / £23, at least 3 people; Business $24 / R439 / £19, at least 20; Enterprise from $19 / R349 / £15, quoted; yearly = 11 months). Stripe checkout bills per person and team changes resize the subscription. **Demo request emails**: the team is notified at hello@ (Reply-To set to the person) and the person gets a thank-you | #56, #57 |
| v1.2.2 | **Contact addresses** (hello@, support@, billing@releasesteward.com) in the footer, Help and Organisation pages | #55 |
| v1.2.1 | **Azure wording** on the Platform console; the sync check no longer fails on a customer's revoked GitHub token | #54 |
| (in v1.2.1) | **Platform console overview figures**; docs moved to releasesteward.com | #52, #53 |

All releases were deployed to Azure (vm-riq-prod) and passed the health check at https://releasesteward.com.

### Settings changed
- GitHub variable `PUBLIC_URL` now points to https://releasesteward.com, so the deploy health check uses the new domain.
- `LEGAL_*` company details (Nodes and Notions, 2026/881511/07) were given as single `set-secrets.ps1 -Set` commands. Check them on `/.well-known/security.txt` and in the footer.

### Still to do
- [x] **Demo request emails:** Microsoft 365 set-up done 13 December (app registration, Exchange scope limiting Mail.Send to hello@, three `MAIL_*` settings in Key Vault; 18 settings after redeploying v1.2.4).
- [ ] **Stripe per-person prices:** create per-unit monthly and yearly prices for Team and Business with ZAR and GBP currency options, point `STRIPE_PRICE_*` at them, give the key write access to Subscription items, and turn off quantity changes in the customer portal (`docs/BILLING.md`). Until then card checkout uses the old flat prices.
- [x] **Production approvals:** required reviewers added to the `production` environment on 13 December.
- [x] **Repository visibility:** kept public on 13 December, because on the Free plan required reviewers and CodeQL need a public repository. `docs/GITHUB_SETUP.md` updated. Revisit with GitHub Pro if the source should be private.
- [ ] **Email:** turn on DKIM for releasesteward.com.
- [ ] **Cloudflare:** remove the old nodesandnotions tunnel route and DNS record.
