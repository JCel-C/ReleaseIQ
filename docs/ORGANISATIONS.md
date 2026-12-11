# Organisations, plans and the platform console

Release Steward can host many organisations on one deployment. Each organisation's data is visible only to its own members.

## Isolation

An organisation is one workspace. Everything it adds is stored under the owner's user id:
- repositories, pull requests, releases and assessments;
- approvals, policies and the audit log;
- the team, connectors, Entra settings and pipeline runs.

Every query is scoped to the signed-in viewer's workspace (`withUser` → `user.id`, see `lib/team.ts`). Members are resolved to exactly one workspace: GitHub members by username, Microsoft members by their confirmed Entra account. `tests/org.test.mts` checks that one organisation's read models never return another's rows, even when both connect the same GitHub repository.

## Sign-up (self-service)

1. Home page `/` → **Start free trial** (`/signup`) → **Continue with GitHub**. The owner needs GitHub to connect repositories.
2. A new person who isn't on anyone's team and has no organisation is sent to `/onboarding` to name it. That creates the organisation on a **14-day free trial** (`organisation.created` in its audit log).
3. Next they connect repositories, then add their team. Approvers can be added by work email and sign in with Microsoft (see `docs/ENTRA.md`).

Workspaces created before organisations existed get one automatically (named after the owner, on a 14-day trial) the first time they're opened.

Everyone who opens the site lands on the welcome page at `/` (`/welcome` redirects there). Signed-in people get an **Open dashboard** button; the dashboard itself is at `/dashboard`. **Try the demo** opens `/demo` and the other screens with the Contoso Bank sample data. The sample people are role labels such as "Security Lead (SL)", never names.

The home page is interactive (`components/landing/`): the governance map in the hero tours the four leaders (CIO, CTO, CISO, CRO) until someone picks one, and lights up the pillars (governance, risk, compliance, audit) and tools that matter to them; pick a pillar to see how it works, or point at a tool to see what Release Steward reads from it. Copy lives in `components/landing/content.ts`.

Every top-menu item opens its own public overview page (never a screen inside the app), all built from the same blocks (`components/landing/Overview.tsx`) with long-form copy in `components/landing/overviews.ts`:

- **Platform**: `/product/governance`, `/product/risk`, `/product/compliance`, `/product/audit`. Each has something to try: a release gate to play with, an illustrative risk score, the real built-in methodology definitions, and a real SHA-256 hash chain you can tamper with.
- **Solutions**: `/solutions/cio`, `/solutions/cto`, `/solutions/ciso`, `/solutions/cro`, with a before/after switch and the questions each leader can answer.
- **Resources**: `/resources/demo` (a tour of the live demo before you open it), `/resources/faq` (the Help and FAQ without links into the app or the self-hosting section), `/pricing` (plans, a plan finder and a comparison) and `/resources/integrations`.

A test in `tests/pages.test.mts` fails if a menu item points at an app screen.

**Request a demo** (header, hero, map, Enterprise plan, closing banner) opens a short form. Requests are stored in `demo_requests` (`lib/demoRequests.ts`, public `POST /api/demo-requests`, at most three per email address a day, a hidden field catches bots) and appear at the top of the platform console, where `PLATFORM_ADMINS` mark them contacted or closed (`PATCH /api/platform/demo-requests/:id`).

## Plans and limits (`lib/org.ts`)

| Plan | Repositories | People |
|---|---|---|
| Free trial (14 days) | 3 | 5 |
| Team | 10 | 25 |
| Business | 50 | 200 |
| Enterprise | unlimited | unlimited |

- **Limits** are checked when repositories are connected (only new ones count) and when people are added (by GitHub username or work email). Going over returns HTTP 402 with a message pointing to the Organisation page.
- **Read-only:** when the trial has ended, or Release Steward has suspended the organisation:
  - everything stays readable;
  - every change (non-GET API call) returns 402, except signing in or out, the organisation and plan-request endpoints, the repository picker and marking notifications read;
  - background and webhook syncs are skipped.
- **Banner:** above every page of the app, in the last 7 days of the trial, and whenever the organisation is read-only.
- **Organisation page** (`/organisation`): name (admins can rename it), plan, trial countdown, usage against limits, and **Request** buttons for Team, Business or Enterprise. A request is stored on the organisation, audited (`organisation.plan_requested`) and shown in the platform console. Billing is manual for now: you invoice the customer and set the plan in the console. Card payments can be added later without changing the data.

### Paying by card

With Stripe set up, admins subscribe to Team or Business on the Organisation page and the plan changes as soon as the payment goes through; a lapsed subscription makes the organisation read-only like an ended trial. See `docs/BILLING.md`.

### Leaving Release Steward

Admins can download all of the organisation's data at any time, and the owner can delete the organisation (14 days' grace, read-only meanwhile, cancellable). See `docs/DATA_RIGHTS.md`.

## Platform console (`/platform`)

Only for the people listed in `PLATFORM_ADMINS` (GitHub usernames or Microsoft work emails, comma separated) in `.env.local`. Everyone else gets a 404.

At the top, an **Overview** (`lib/platformOverview.ts`: `summarizeOverview` is pure; `overviewInputs` and `repositoriesByOwner` read the database) shows:
- organisations in total, split into on trial, paying, trial ended, suspended and being deleted;
- monthly recurring revenue from live Stripe subscriptions (yearly prices ÷ 12, from `priceList`), with the number of paying organisations invoiced outside Stripe (Enterprise, or a plan set by hand). It shows "—" until Stripe is connected;
- repositories connected and people in total;
- new sign-ups in the last 30 and 7 days;
- releases and pull requests assessed in the last 30 days, and how many organisations had at least one;
- trials ending in the next 7 days, listed with the owner and their repositories, so you know who to contact.

It lists every organisation with:
- owner and plan;
- usage against limits;
- trial days left and status;
- any plan request;
- creation date and last activity;
- its repositories, expandable: name, public or private, assessments in the last 30 days and last sync. Only names are shown, never code or assessment content.

Actions:
- change the plan (granting a requested plan clears the request);
- **Extend trial 14 days**;
- **Suspend** / **Reactivate**.

Each action is written to that organisation's audit log as "Release Steward (your login)". The console never shows an organisation's own data.

| Route | |
|---|---|
| `GET /api/org` | your organisation, plan state and the plans |
| `POST /api/org` | `{ name }`: create your organisation (sign-up) |
| `PATCH /api/org` | `{ name }`: rename (admins) |
| `POST /api/org/request` | `{ plan }`: ask for a plan (admins) |
| `GET /api/platform/orgs` | every organisation (platform admins) |
| `PATCH /api/platform/orgs/:id` | `{ plan?, status?, extendTrialDays? }` (platform admins) |

Code: `lib/org.ts`, `lib/server/platform.ts`, `components/org/*`, pages `app/(public)/{welcome,signup,onboarding,signin}` and `app/(app)/{demo,organisation,platform}`. The app's pages live in the `app/(app)` route group (with the app shell); public pages are in `app/(public)` (without it).
