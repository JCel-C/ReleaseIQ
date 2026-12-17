# Release history and work log

What shipped, when, and what is still open. Newest first. Add an entry with every release tag.

## 17 December 2026

### Released
| Version | What changed | PRs |
|---|---|---|
| v1.2.6 | **Stripe billing hardened and the payment form embedded.** Customers pay in Stripe's secure form on the Organisation page (Checkout Sessions with `ui_mode: "form"`, Stripe.js from js.stripe.com, the CSP and `Permissions-Policy` allow only Stripe's hosts). API version pinned to `2026-11-18.endive`; flexible billing mode; one checkout per organisation, plan and price for 10 minutes (idempotency key). Webhooks fetch the current subscription from Stripe and apply it with the event record in one transaction, so out-of-order or retried events can't leave a wrong plan; plan changes in the customer portal resize seats. Disputes, refunds and early fraud warnings are audited, and disputes and fraud warnings raise an alert. A sandbox with per-person Team and Business prices (USD, ZAR, GBP, monthly and yearly) is set up for testing. The org tests no longer depend on today's date | #64, #65 |

### Settings changed
- **`STRIPE_PUBLISHABLE_KEY`** added (Key Vault). Billing counts as set up only when it is there.
- **`STRIPE_AUTOMATIC_TAX`** removed: tax is now set in Stripe's checkout settings (Checkout Studio).
- **Stripe webhook endpoint:** set its API version to `2026-11-18.endive` and send `checkout.session.completed`, `customer.subscription.*`, `invoice.paid`, `invoice.payment_failed`, `charge.dispute.created`, `charge.refunded` and `radar.early_fraud_warning.created` (`docs/BILLING.md`).
- **Restricted key:** add Charges read (used to find the organisation for dispute, refund and fraud events).

### Still to do
- [ ] **Claim the Stripe sandbox** before 23 December (claim link in the session notes), then roll its test key.
- [ ] **Live Stripe account:** check whether Stripe accepts a South African company (otherwise a supported entity or another provider); describe the business as B2B software subscriptions.
- [ ] **Tax:** choose tax-exclusive or tax-inclusive prices, confirm product tax code `txcd_10103001` (SaaS, business use) with the accountant, and decide whether to collect VAT numbers at checkout.
- [ ] Earlier items still open: Microsoft 365 outbound block (`5.7.708`), the old Cloudflare `releaseiq.nodesandnotions.com` route, and the reply to demo request #6.

## 15 December 2026

### Released
| Version | What changed | PRs |
|---|---|---|
| v1.2.5 | **AI analysis with each organisation's own key**: admins choose Anthropic (Claude), OpenAI or Microsoft Azure OpenAI on Organisation → AI analysis, paste their key, model and daily limit, and **Save and test**. The key is encrypted, never shown again and left out of exports. The server-wide `ANTHROPIC_API_KEY` is no longer used. Legal pages updated (`LEGAL_VERSION` 2026-12-15.1, so owners are asked to accept again). Docs say the repository is public on purpose | #60, #62 |

### Settings changed
- None needed for v1.2.5. `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL` and `AI_DAILY_LIMIT` can be removed from Key Vault if they were ever set.
- **DKIM** turned on for releasesteward.com on 13 December (two `selector*._domainkey` CNAMEs in Cloudflare, DNS only).

### Still to do
- [ ] **Microsoft 365 outbound block:** thank-you emails to outside addresses bounce with `550 5.7.708` (new-tenant restriction). Make sure the subscription is paid, and ask Microsoft support to lift it. Team notices to hello@ work.
- [ ] **Stripe per-person prices** (below).
- [ ] **Cloudflare:** remove the old `releaseiq.nodesandnotions.com` tunnel route and DNS record, after checking that the GitHub App and Stripe webhook URLs use releasesteward.com.
- [ ] Reply by hand to demo request #6, which didn't get its thank-you email.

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
- [x] **Email:** DKIM turned on for releasesteward.com on 13 December.
- [ ] **Cloudflare:** remove the old nodesandnotions tunnel route and DNS record.
