# AI analysis with Claude

Release Steward's scores, recommendations and policy gates come from its deterministic engine. The AI analysis adds to them with Claude, Anthropic's model. It reads everything Release Steward already knows about one release or pull request and writes:

- **A brief**: a headline, a short summary, the main risks, concrete recommendations (before merge, before deploy, after deploy), questions for the reviewer, and what the record doesn't show.
- **Answers** to questions people ask about the change, such as "What could break for customers?" or "Which stories in this epic aren't in this release?".

The panel appears on Release Details and AI Analysis.

## What Claude sees: the record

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
- **Refusals.** Server-side fallbacks are on (`fallbacks: "default"`), so a request Claude declines on safety grounds is retried on a fallback model. If the answer is still a refusal, or the output is cut off, the user sees a clear message and nothing is stored.

## Turning it on

AI analysis needs two switches:

1. **On the server**: set `ANTHROPIC_API_KEY` in `.env.local`, or in Key Vault on Azure (`set-secrets.ps1` copies it across). Create the key at console.anthropic.com → API keys. Optional settings:
   - `ANTHROPIC_MODEL`: default `claude-opus-5-5`.
   - `AI_DAILY_LIMIT`: briefs and questions per organisation per UTC day. Default 200.
2. **Per organisation**: an admin turns it on under **Organisation → AI analysis**. It's off by default, because it sends change records to Anthropic. The change is audited.

Without the key, the panel says AI isn't set up. With the key but the organisation's switch off, it tells admins where to turn it on.

## Cost and reuse

- A brief is stored in `ai_requests` and reused while the assessment's `inputHash` and the configured model are unchanged. **Rewrite** forces a new one. When the change is re-assessed, the old brief is marked out of date.
- The record is sent with `cache_control`, so questions that follow within a few minutes read it from the prompt cache. Each row stores input, output and cache-read tokens.
- Every brief and question counts towards the daily limit. Failed calls don't count.

## Privacy and audit

- `ai_requests` is customer data: it's in `lib/privacy/scope.ts`, so it's included in the organisation export and removed when the organisation is deleted.
- Each call is audited as `ai.brief.generated` or `ai.question`, with the model and token counts.
- Anthropic is listed on the sub-processors page as used only when an organisation turns AI on, with processing in the United States. The privacy policy and security page describe it. `LEGAL_VERSION` was bumped when this was added.

## Code

| Where | What |
|---|---|
| `lib/assistant/context.ts` | The record, and the citation check |
| `lib/assistant/schema.ts` | JSON schemas, and cleaning of what comes back |
| `lib/assistant/claude.ts` | Configuration, system prompt, the SDK call, and error mapping |
| `lib/assistant/index.ts` | `aiState`, `subjectContext`, `generateBrief`, `askQuestion`, `assistantFor`, and the daily limit |
| `app/api/assistant/[slug]` | `GET` (state, stored brief, answers), `POST …/brief`, `POST …/ask` |
| `components/live/AssistantPanel.tsx` | The panel |
| `components/org/AiSettings.tsx` | The organisation switch |
| `tests/assistant.test.mts` | Simulated Anthropic API |

The SDK client is pinned to `https://api.anthropic.com` and the configured key. Any `ANTHROPIC_BASE_URL` or `ANTHROPIC_AUTH_TOKEN` in the environment is ignored, so data only ever goes to Anthropic with your key.
