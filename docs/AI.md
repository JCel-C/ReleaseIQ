# AI analysis

Release Steward's scores, recommendations and policy gates come from its deterministic engine. The AI analysis ("Ask Steward") adds to them with a large language model from the provider **each organisation chooses, with its own key**: Anthropic (Claude), OpenAI, or Microsoft Azure OpenAI. Release Steward has no key of its own for customers, so the usage is billed to the customer's account with their provider. It reads everything Release Steward already knows about one release or pull request and writes:

- **A brief**: a headline, a short summary, the main risks, concrete recommendations (before merge, before deploy, after deploy), questions for the reviewer, and what the record doesn't show.
- **Answers** to questions people ask about the change, such as "What could break for customers?" or "Which stories in this epic aren't in this release?".

The panel appears on Release Details and AI Analysis.

## What the model sees: the record

`lib/assistant/context.ts` builds the record of the change. It's a pure function, so the same inputs always give the same text. That keeps the prompt-cache prefix stable for follow-up questions. Every item has a label:

| Label | What |
|---|---|
| `F1…` | Risk factors behind the score (largest first), with their rationale and evidence |
| `C1…` | Pull requests in the change, with the work items they reference |
| `W1…` | Linked work items and their parents (epics → stories → tasks/bugs), with status |
| `P1…` | CI/CD runs, failed stages, and the environments the change reached |
| `G1…` | Policies that block, warn or need action |
| `A1…` | Approvals for this assessment |
| `S1…` | Similar past releases, with outcomes, incidents and lessons |
| `K1` | Cost of failure |

The record also carries the assessment (risk, confidence, impact, blast radius, rollback, recommendation, signals) and the methodology conformance. Each section is capped, so the record stays bounded on large releases.

The record contains titles, descriptions, results and GitHub usernames. **No source code is sent.**

## Grounding and safety

- **Citations are checked.** Claude cites labels for every risk, recommendation and answer, and Release Steward drops any label that isn't in the record (`keepKnown`). Citation chips in the UI link to the work item or pipeline run.
- **The record is data, not instructions.** The system prompt tells Claude to ignore instructions inside PR titles, descriptions or branch names. The question goes in its own tagged block.
- **Advisory only.** AI output never feeds back into risk scores, recommendations, policy results or approvals. Keep it that way: the engine has to stay deterministic and auditable.
- **Structured outputs.** Briefs and answers use JSON schemas (`lib/assistant/schema.ts`), and the result is cleaned and length-limited before it's stored.
- **Refusals.** For Claude, server-side fallbacks are on (`fallbacks: "default"`), so a request Claude declines on safety grounds is retried on a fallback model. For OpenAI and Azure, a `refusal`, a content-filter stop or a cut-off answer is reported. In every case the user sees a clear message and nothing is stored.
- **Same prompt, every provider.** The system prompt, record, task and JSON schemas are shared; OpenAI and Azure use `response_format: json_schema` with `strict: true`.

## Turning it on: the organisation's own key

An admin goes to **Organisation → AI analysis**:

1. Chooses the provider:

   | Provider | Key from | Model | Calls go to |
   |---|---|---|---|
   | Anthropic (Claude) | console.anthropic.com → API keys | default `claude-opus-5-5`; Sonnet and Haiku suggested | `https://api.anthropic.com` (official SDK) |
   | OpenAI | platform.openai.com → API keys | required, any model with structured outputs | `https://api.openai.com/v1/chat/completions` |
   | Microsoft Azure OpenAI | Azure portal → the resource → Keys and Endpoint | the **deployment name** | `https://<resource>.openai.azure.com/openai/v1/chat/completions` (`api-key` header) |

   Microsoft Copilot has no API other products can use; Azure OpenAI is the Microsoft route.
2. Pastes the key, sets the model (and for Azure the endpoint) and a **daily limit** (briefs + questions per organisation per UTC day, 1–5000, default 200) to keep their provider bill predictable.
3. **Save and test**: Release Steward makes one tiny call with the same request shape as a brief (structured output) and saves only if it works, so a wrong key, model, deployment or region shows up straight away.
4. Turns AI analysis on. It's off by default; the switch can't be turned on without a key.

Leave the key empty to keep the saved one (same provider). **Remove key** stops AI analysis. Saving, changing and removing are audited as `ai.provider.saved` / `ai.provider.removed` with the provider and model; no part of the key (not even its last characters) goes into the audit log.

**The key** is stored in `ai_providers`, encrypted with AES-256-GCM (`SESSION_SECRET`), never returned to the browser and left out of the data export (`key_enc`). If `SESSION_SECRET` changes, the admin saves the key again.

**Where data can go:** Anthropic and OpenAI hosts are fixed. The Azure endpoint must be `https://<name>.openai.azure.com`, `.cognitiveservices.azure.com` or `.services.ai.azure.com` with no port, path or credentials (`parseAzureEndpoint`), and redirects aren't followed, so the server can't be pointed at an arbitrary address. Any `ANTHROPIC_BASE_URL` or `ANTHROPIC_AUTH_TOKEN` in the environment is ignored.

`ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL` and `AI_DAILY_LIMIT` in the environment are no longer used.

## Cost and reuse

- A brief is stored in `ai_requests` and reused while the assessment's `inputHash` and the configured model are unchanged. **Rewrite** forces a new one. When the change is re-assessed, the old brief is marked out of date.
- For Claude the record is sent with `cache_control`; OpenAI and Azure cache a repeated prefix automatically. Questions that follow within a few minutes read it from the cache. Each row stores input, output and cache-read tokens.
- Every call is billed by the provider to the organisation's own account.
- Every brief and question counts towards the daily limit. Failed calls don't count.

## Privacy and audit

- `ai_requests` is customer data: it's in `lib/privacy/scope.ts`, so it's included in the organisation export and removed when the organisation is deleted.
- Each call is audited as `ai.brief.generated` or `ai.question`, with the model and token counts.
- The AI provider is the organisation's own vendor, used with its own key under its own agreement, so it's listed with "Tools you connect" on the sub-processors page rather than as our sub-processor. The privacy policy and security page describe it. `LEGAL_VERSION` was bumped to `2026-12-15.1` for this change.

## Code

| Where | What |
|---|---|
| `lib/assistant/context.ts` | The record, and the citation check |
| `lib/assistant/schema.ts` | JSON schemas, and cleaning of what comes back |
| `lib/assistant/providers.ts` | Providers, default models, Azure endpoint check (pure, shared with the browser) |
| `lib/assistant/keys.ts` | The organisation's key: save (with a test call), remove, decrypt for calls; `callModel` picks the provider |
| `lib/assistant/claude.ts` | System prompt, the Claude call (official SDK), and error mapping |
| `lib/assistant/openai.ts` | OpenAI and Azure OpenAI (Chat Completions with a strict JSON schema, no SDK) |
| `lib/assistant/index.ts` | `aiState`, `subjectContext`, `generateBrief`, `askQuestion`, `assistantFor`, and the daily limit |
| `app/api/assistant/[slug]` | `GET` (state, stored brief, answers), `POST …/brief`, `POST …/ask` |
| `components/live/AssistantPanel.tsx` | The panel |
| `app/api/org/ai` | `GET`, `PUT` (save and test), `DELETE` (remove), admins only |
| `components/org/AiSettings.tsx` | Provider, key, model, endpoint, daily limit, and the on/off switch |
| `tests/assistant.test.mts` | Simulated Anthropic, OpenAI and Azure OpenAI APIs |

The Claude client is pinned to `https://api.anthropic.com` and the organisation's key, and the OpenAI client to `https://api.openai.com` or the checked Azure resource, so data only ever goes to the provider the organisation chose, with its key.
