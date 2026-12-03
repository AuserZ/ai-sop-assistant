# Enhancement PRD — Remove Flagged Review Items from Verification UI

**Status:** User-requested local enhancement specification · **Date:** 3 December 2026 · **Branch:** `prod/vps-baseline`

> **Specification Authority:** This document records a follow-up enhancement requested by the product owner on 3 December 2026. It is subordinate to the approved baseline [AI SOP Assistant — Technical Product Req.md](<../AI SOP Assistant — Technical Product Req.md>) and [PRD AI SOP Assistant.pdf](<../PRD AI SOP Assistant.pdf>). It does **not** amend, replace, or supersede either protected PRD, and all P0 invariants (`D3`, `U4`, `ADR 17`) and PRD Section 16 open gates remain in force.

---

## 1. Problem Statement & Purpose

In the Admin SOP verification workspace (`/documents/[id]/verify`), the `Flagged review items` panel (`aria-label="Verification issues"`) currently displays automated extraction notes such as `DOCX_PREVIEW_PAGINATION_NOTE` and `TABLE_STRUCTURE_REVIEW` with individual checkboxes and page-jump links.

In practice, this panel adds unnecessary review friction and UI noise:

1. **Redundant notices:** DOCX preview pagination is already explained directly above the PDF preview canvas (`DOCX derivative PDF preview: page breaks are approximate...`), and OCR accuracy / numeric verification is already reinforced by the OCR caution banner, inline numeric/unit highlighting, and the mandatory explicit confirmation checkbox.
2. **Non-blocking checkboxes create ambiguity:** Checking individual flagged review items is optional on `POST /api/documents/[id]/verify`, yet presenting checkboxes implies Admins must tick every item before approving.
3. **Orphaned counts across document views:** Once the `Flagged review items` section is removed from `/documents/[id]/verify`, showing `X issues` / `X review notes` / `Issues: X total (Y resolved)` in the Audit history tab, SOP Library diagnostics, and Upload status summary would point Admins to items that no longer appear in the UI.

---

## 2. Goals & Non-Goals

### Goals
- Remove the `Flagged review items` panel and its dead selection state (`selectedIssueIds`, `toggleIssue`, `severityLabel`, `resolvedIssueIds` submission) from `ReviewWorkspace` (`/documents/[id]/verify`).
- Remove redundant issue-count labels from the Audit history tab, SOP Library Admin diagnostics, and Upload status summary so document UI copy stays consistent.
- Preserve every existing manual verification, security, and snapshot-binding control (`explicitConfirmation`, mandatory rejection notes, Admin-only RBAC, snapshot concurrency checks, inline quantity/search highlighting, OCR warning banner, DOCX derivative preview banner, and atomic activation/rejection/reprocess).
- Keep the database schema, ingestion pipeline, deletion cleanup, and backend API DTOs backward-compatible with **zero schema migrations**.

### Non-Goals (Out of Scope)
- Dropping `app.sop_verification_issues` or altering applied Drizzle migrations (`0004`–`0008`).
- Removing issue extraction in `src/server/ingestion/extract.ts` or audit `issue_summary` persistence in `app.sop_verification_records` / `app.audit_events`.
- Removing optional `resolvedIssueIds` validation from `POST /api/documents/[id]/verify` or `issues` / `issueCount` fields from existing backend JSON DTOs.
- Auto-approving SOPs, weakening Admin RBAC, or changing RAG retrieval/validation rules.

---

## 3. Roles & Access Control Matrix

No authorization rules are relaxed. All existing `U4` / `D3` / `ADR 17` boundaries remain enforced server-side:

| Surface / Operation | Anonymous | Active Staff | Active Admin | Deactivated Account |
| --- | --- | --- | --- | --- |
| `GET /documents/[id]/verify` UI | Sign-in prompt | `"Only Admins can verify SOPs."` | Streamlined verification workspace (no `Flagged review items` panel) | Sign-in prompt |
| `GET /api/documents/[id]/review` | `401` | `403` | `200` JSON (`private, no-store`) | `401` |
| `POST /api/documents/[id]/verify` | `401` | `403` | `200` (requires `explicitConfirmation: true`, snapshot match, and notes for `REJECT`) | `401` |
| `POST /api/documents/[id]/reprocess` | `401` | `403` | `200` (requires `expectedSha256`) | `401` |

---

## 4. Functional Requirements

> Requirement IDs below (`ENH-VER-*`) track this enhancement independently from canonical PRD IDs (`C1`–`C7`, `D1`–`D7`, `U1`–`U6`).

- **ENH-VER-1 (Remove Flagged Review Items panel):** Remove the `Flagged review items ({issues.length})` container (`aria-label="Verification issues"`), its checkboxes (`input[id^='issue-']`), severity badges, issue codes, and per-issue page buttons from `src/components/verification/review-workspace.tsx`. Remove the associated dead client state (`selectedIssueIds`, `toggleIssue`, `severityLabel`) and omit `resolvedIssueIds` from the browser `POST /api/documents/[id]/verify` payload.
- **ENH-VER-2 (Clean orphaned issue-count UI copy):**
  - In `ReviewWorkspace` Audit history tab, render `Reviewer: {entry.reviewerName} · Pipeline: {entry.pipelineVersion}` without `· Issues: X total (Y resolved)`.
  - In `LibraryPanel` Admin diagnostics (`src/components/documents/library-panel.tsx`), render `{item.diagnostics.pageCount}p · {item.diagnostics.chunkCount} chunks` without `· {item.diagnostics.issueCount} issues`.
  - In `UploadPanel` status summary (`src/components/documents/upload-panel.tsx`), render `{document.summary.pageCount} pages · {document.summary.chunkCount} chunks` (plus `· PDF preview ready` when available) without `· {document.summary.issueCount} review notes`.
- **ENH-VER-3 (Preserve P0 verification controls):** Keep side-by-side PDF/DOCX derivative preview (`PdfPreview` including the DOCX derivative approximate-pagination banner), `Search extracted text` with match counter, `hasOcrPages` warning banner, inline numeric/unit & search highlighting (`HighlightedText` / `splitReviewHighlights`), `Extracted pages` / `Chunks` / `Audit history` tabs, mandatory `explicitConfirmation` checkbox, mandatory rejection reason notes, and `Approve and activate SOP` / `Reject extraction` / `Reprocess document` flows intact.
- **ENH-VER-4 (Zero migration & API backward compatibility):** Keep `app.sop_verification_issues`, `app.sop_verification_records.issue_summary`, ingestion issue generation, deletion cleanup, `GET /api/documents/[id]/review`, and `POST /api/documents/[id]/verify` (with optional `resolvedIssueIds`) unchanged.

---

## 5. Data Model & API Impact

- **Database migrations:** None. Existing tables, constraints, triggers, and least-privilege `sop_runtime` grants remain untouched.
- **API contracts:** Unchanged. `POST /api/documents/[id]/verify` already defines `resolvedIssueIds` as optional (`z.array(z.uuid()).max(200).optional()`); omitting it from the browser UI continues to record full `issueSummary` in `app.sop_verification_records` and `app.audit_events`.

---

## 6. Security, Integrity & Regression Guardrails

1. **Manual verification invariant preserved:** No document can become `ACTIVE` without explicit Admin confirmation (`explicitConfirmation: true`), snapshot hash/job/pipeline/attempt match, and complete pages/chunks/embeddings.
2. **RBAC unchanged:** Staff and anonymous users remain blocked from `/documents/[id]/verify`, `/api/documents/[id]/review`, `/api/documents/[id]/preview`, `/api/documents/[id]/verify`, and `/api/documents/[id]/reprocess`.
3. **No dead code or regressions:** Remove all unused client helpers/state in `review-workspace.tsx` so `eslint --max-warnings 0` and `tsc --noEmit` remain clean.

---

## 7. Acceptance Criteria & Verification

| Check | Requirement | Expected Result |
| --- | --- | --- |
| Contract & highlight unit tests | `ENH-VER-1`, `ENH-VER-3`, `ENH-VER-4` | `tests/unit/verification.test.ts` confirms `verifyDocumentInput` accepts `APPROVE` and `REJECT` payloads without `resolvedIssueIds`, preserves backward compatibility with `resolvedIssueIds`, and preserves `splitReviewHighlights` quantity/search spans. |
| Static checks & build | All | `npm.cmd run check:prd`, `npm.cmd run lint`, `npm.cmd run typecheck`, `npm.cmd test`, and `npx.cmd next build --webpack` pass with 0 errors and 0 warnings. |
| Browser E2E (Playwright) | `ENH-VER-1`, `ENH-VER-2`, `ENH-VER-3` | `tests/e2e/verification.spec.ts` verifies a rich DOCX with backend issues renders **0** `Flagged review items` headings, **0** `[aria-label="Verification issues"]` containers, and **0** `input[id^='issue-']` checkboxes, while DOCX preview, page switching, explicit confirmation, approval to `ACTIVE`, and Staff `403` denial all pass. |
| Baseline integrity | `AGENTS.md` | `node .codex/scripts/check-prd-integrity.mjs` passes with both original PRDs unchanged. |
