# Assessment Delivery

Release Steward produces five deliverables from one assessment:

| # | Format | Audience | Outputs |
|---|---|---|---|
| 1 | **PR comment** | Engineers, reviewers | Markdown (sticky comment on the PR) |
| 2 | **Email summary** | Release managers, stakeholders | `.eml` (text + HTML), HTML, text, JSON |
| 3 | **Executive brief** | CTO, business owners | Printable HTML, Markdown |
| 4 | **CAB packet** | Change Advisory Board | Printable HTML, Markdown |
| 5 | **Audit evidence pack** | Auditors, compliance | ZIP with SHA-256 manifest |

## The assessment is the source of truth

```
imported PRs / commits / releases
        │  Release Intelligence Engine (deterministic)
        ▼
  Assessment  ──► assessment_documents (canonical JSON + sha256)
        │
        ├─► PR comment
        ├─► Email summary
        ├─► Executive brief
        ├─► CAB packet
        └─► Evidence pack (contains assessment.json + all of the above)
```

- Every time the engine saves an assessment, the full `Assessment` is also stored as **one canonical JSON document** (keys sorted) in `assessment_documents`, with its SHA-256.
- Each renderer in `lib/delivery/` is a **pure function** of that document plus presentation context (repository name, links, recipients, a timestamp). No renderer reads the database, calls GitHub or recomputes a score. So the formats cannot disagree with each other.
- Every document carries the same **reference** `RIQ-XXXXXXXX` (the first 8 hex digits of the input hash), and the engine version, narrative version and full input hash.
- The document is **integrity-checked** on every load. If the stored JSON no longer matches its hash, delivery refuses to render.
- Rendering is **deterministic**. The same document and the same timestamp always give byte-identical files, ZIP included (fixed entry order, DOS dates from the timestamp, no compression). The API stamps documents with the assessment's creation time, so repeat downloads are identical.

## The formats

**PR comment**: the verdict, a score table, top contributors, mitigations, conditions as checkboxes, suggested approvals and the full Risk Explanation v2, collapsed. In the GitHub Action it links to the run that holds the other documents.

**Email summary**: subject `[Release Steward] <decision>: <repo> <tag> (risk N/100)`. A short plain-text body and an inline-styled HTML body (safe for Outlook), packaged as an RFC 5322 `multipart/alternative` `.eml` with `X-ReleaseIQ-Reference` and `X-ReleaseIQ-Input-Hash` headers. Release Steward does not send mail; open the `.eml` and forward it, or post the HTML through your own mailer.

**Executive brief**: one page. The decision and bottom line, what's shipping, why, business exposure, what happens if it goes wrong (blast radius and recovery time), and what's needed (conditions and sign-off).

**CAB packet**: a change record in ITIL shape.
- A header with the reference, **change class**, window, links and preparer.
- Ten sections: change summary, scope, risk assessment (all six dimensions plus contributors and mitigations), business impact and control areas, implementation plan (approach, rollout, monitoring, go/no-go), backout plan (triggers, steps, time to recover, point of no return), pre-implementation checklist, an **approval sign-off table**, control observations, and the recommendation.

Change class is derived from the assessment:

| Class | When |
|---|---|
| Emergency | Hotfix / urgent changes detected |
| Standard | Risk < 30, recommendation Approve, rollback complexity < 25 |
| Normal | Everything else |

**Audit evidence pack** (`releaseiq-evidence-<repo>-<tag>-RIQ-XXXXXXXX.zip`):

| File | Contents |
|---|---|
| `README.md` | What the pack is and how to verify it |
| `assessment.json` | The source-of-truth assessment |
| `explanations.csv` | Every rule that fired: dimension, key, points, cap, rationale, evidence |
| `controls.csv` | Control observations with status and evidence |
| `attributed-changes.csv` | PRs and commits attributed to the release |
| `narrative.md` | Risk Explanation v2 (8 sections) |
| `executive-brief.{md,html}`, `cab-packet.{md,html}`, `email-summary.eml`, `pr-comment.md` | The other four formats |
| `manifest.json` | Versions, input hash, decision, and the size and SHA-256 of every file |
| `manifest.sha256` | SHA-256 of `manifest.json` |

To verify: `sha256sum -c` style on Linux/macOS, or `Get-FileHash <file> -Algorithm SHA256` on Windows, against `manifest.json`. CSV cells that start with `=`, `+`, `-` or `@` are prefixed with `'` so they open safely in Excel.

## Getting the documents

**API** (signed-in user, own repositories):

```
GET /api/repositories/:id/releases/:releaseId/deliver
    → reference, versions, document hash and links to each format
GET …/deliver?format=pr-comment
GET …/deliver?format=email&as=eml|html|txt|json&to=cab@bank.com,cto@bank.com
GET …/deliver?format=executive-brief&as=html|md
GET …/deliver?format=cab-packet&as=html|md
GET …/deliver?format=evidence-pack&as=zip|json      (json = the manifest)
    &download=1 forces an attachment
```

If the release has not been assessed yet (or was assessed before documents existed), the first request assesses it and stores the document. Responses carry `X-ReleaseIQ-Input-Hash` and `X-ReleaseIQ-Document-Sha256` headers.

**GitHub Action**: on every PR, `scripts/review-pr.mts` writes all documents to `releaseiq-out/`, and the workflow uploads them as the artifact **`releaseiq-assessment-pr-<number>`** (kept for 90 days). Download it from the workflow run's summary page.

**Code**:

```ts
import { renderAll, renderFormat, buildEvidencePack } from "@/lib/delivery";
import { loadAssessmentDocument } from "@/lib/engine";

const doc = loadAssessmentDocument(db, repositoryId, releaseId)!;
const ctx = { assessment: doc.assessment, repository: doc.repository, generatedAt: doc.createdAt };
renderFormat(ctx, "cab-packet", "html");
```

## Files

| Path | Role |
|---|---|
| `lib/delivery/common.ts` | `DeliveryContext`, reference ID, provenance line, HTML escaping, Markdown → HTML, change class |
| `lib/delivery/formats.ts` | PR comment, email (+ .eml), executive brief, CAB packet |
| `lib/delivery/evidence.ts` | Canonical JSON, CSVs, manifest, evidence pack |
| `lib/delivery/zip.ts` | Dependency-free deterministic ZIP writer and reader |
| `lib/delivery/index.ts` | `renderFormat`, `renderAll`, format registry |
| `lib/engine/store.ts` | `saveAssessment` stores the document; `loadAssessmentDocument` loads and verifies it |
| `tests/delivery.test.mts` | Consistency, .eml structure, escaping, CAB class, ZIP and hashes, determinism, storage and tamper detection |
