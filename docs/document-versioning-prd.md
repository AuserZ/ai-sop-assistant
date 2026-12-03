# Feature PRD — SOP Document Versioning & Replacement (`D6`)

**Status:** User-requested feature specification · **Date:** 3 December 2026 · **Branch:** `prod/vps-baseline`

> **Specification Authority:** This document records a follow-up feature specification requested by the product owner on 3 December 2026, implementing canonical P1 requirement **`D6`** ("Replace SOP with new version — separate immutable replacement and re-verification"). It is subordinate to the approved baseline [AI SOP Assistant — Technical Product Req.md](<../AI SOP Assistant — Technical Product Req.md>) and [PRD AI SOP Assistant.pdf](<../PRD AI SOP Assistant.pdf>). It does **not** amend, replace, or supersede either protected PRD, and all P0 invariants (`C2`–`C5`, `D1`–`D5`, `U4`, `ADR 17`) and PRD Section 16 open gates remain in force.

---

## 1. Problem Statement & Purpose

Operational SOPs evolve over time (for example, `SOP Handling Customer` gets revised procedures, thresholds, or escalation steps). Currently, replacing an active SOP requires an Admin to delete the existing SOP and upload a separate new document:

1. **Service gap during replacement:** Deleting the current `ACTIVE` SOP immediately removes it from Staff library access and AI Chat retrieval while the new version is still being extracted, OCR'd, and manually verified.
2. **Loss of version continuity:** Uploading a separate document leaves no structured link between the new SOP and its superseded predecessors.
3. **No version history visibility:** Staff and Admins cannot inspect earlier versions of an SOP in one place without cluttering the library with duplicate rows or risking old versions being accidentally reactivated or retrieved by RAG.

---

## 2. Goals & Non-Goals

### Goals
- Provide an Admin-only **Update SOP** action on any `ACTIVE` SOP so Admins can upload a replacement file (`PDF` or `DOCX`, up to 20 MB) linked to that SOP's version lineage instead of deleting and re-uploading from scratch.
- Preserve **immutable originals and zero-downtime replacement (`D6`, PRD §5):**
  - Never mutate an `ACTIVE` `sop_documents` row in place.
  - Keep the current `ACTIVE` version live for Staff and AI Chat retrieval while the new version undergoes ingestion (`UPLOADED` → `PROCESSING` → `PENDING_VERIFICATION`) and manual Admin verification.
  - When an Admin approves the new version, atomically activate the new version (`ACTIVE`) and retire the previous active version (`SUPERSEDED`) in a single database transaction.
- Provide a **read-only Version History dropdown** on each versioned SOP row in `/documents` so both Admin and Staff users can view previous (`SUPERSEDED`) versions and open/download their original files for reference.
- Enforce **strict latest-only active policy (no rollback / no switching to previous versions):**
  - Only the latest verified version in an SOP's version family can be `ACTIVE`.
  - Previous (`SUPERSEDED`) versions can **never** be switched back to `ACTIVE` or modified — enforced in PostgreSQL constraints/triggers, server APIs, and UI (no restore/activate control).
  - Both RAG retrieval SQL branches (semantic + keyword) and citation validation continue to accept **only** `status = 'ACTIVE'` snapshots; `SUPERSEDED` versions are immediately excluded from AI answers.

### Non-Goals (Out of Scope)
- Rolling back or switching active status to a previous (`SUPERSEDED`) version (explicitly prohibited by product requirement).
- Text diffing / side-by-side comparison between two SOP versions.
- Multi-level approval chains, scheduled future effective dates, or department-scoped versioning.
- Adding a fourth top-level navigation menu (keep existing navigation structure).
- Changing or relaxing PRD Section 16 open gates or P0 RAG grounding/judge invariants.

---

## 3. Roles & Access Control Matrix

All authorization rules are enforced server-side (`requireCurrentAccount`, `requireRole`, `lockCurrentAdmin`, `lockCurrentUser`) and backed by PostgreSQL triggers/grants:

| Surface / Operation | Anonymous | Active Staff | Active Admin | Deactivated Account |
| --- | --- | --- | --- | --- |
| `POST /api/documents/upload-init` (with `replacesDocumentId`) | `401` | `403` | `202`/`200` (only when target is `ACTIVE` and no in-flight replacement exists) | `401` |
| `POST /api/documents/[id]/process` (finalize replacement) | `401` | `403` | `202`/`200` (creates new immutable `v(N+1)` row in same `version_group_id`) | `401` |
| `POST /api/documents/[id]/verify` (approve `v(N+1)`) | `401` | `403` | `200` (atomically retires prior `ACTIVE` → `SUPERSEDED` and activates `v(N+1)` → `ACTIVE`) | `401` |
| `POST /api/documents/[id]/verify` or `/reprocess` on `SUPERSEDED` | `401` | `403` | `409 DOCUMENT_SUPERSEDED` | `401` |
| `GET /api/documents` | `401` | `200` (`ACTIVE` latest rows + previously-verified `SUPERSEDED` history in dropdown; never sees unverified drafts) | `200` (non-`SUPERSEDED` rows + `previousVersions` dropdown + `pendingReplacement` indicator) | `401` |
| `GET /api/documents/[id]/source` & `/source/content` on `SUPERSEDED` | `401` | `200` **only if** `version_group_id` currently has a live `ACTIVE` version; otherwise `404` | `200` (any non-`DELETED` version) | `401` |
| `DELETE /api/documents/[id]` on `ACTIVE` or `SUPERSEDED` | `401` | `403` | `202`/`200` (tombstones target; never reactivates any `SUPERSEDED` version) | `401` |
| RAG retrieval & chat citations | N/A | Only `status = 'ACTIVE'` latest version | Only `status = 'ACTIVE'` latest version | Blocked |

---

## 4. Functional Requirements

> Requirement IDs below (`D6-*`) detail canonical requirement **`D6`** without modifying the protected PRD baselines.

- **D6-1 (Immutable Version Lineage Schema & Database Invariants):**
  - Add migration `0009_document_versioning.sql` extending `app.document_upload_intents` (`replaces_document_id`) and `app.sop_documents` (`version_group_id`, `version_number`, `replaces_document_id`, `superseded_by_document_id`, `superseded_at`, and `SUPERSEDED` status).
  - Backfill existing rows with `version_group_id = id` and `version_number = 1`.
  - Enforce in PostgreSQL:
    - Unique `(version_group_id, version_number)`.
    - Partial unique index: at most **one** `ACTIVE` document per `version_group_id`.
    - Partial unique index: at most **one** in-flight (`UPLOADED`, `PROCESSING`, `PENDING_VERIFICATION`) document per `version_group_id`.
    - `CHECK` constraints binding v1 vs replacement lineage (`version_number >= 1`) and `SUPERSEDED` metadata (must have `superseded_by_document_id`, `superseded_at`, `verified_by`, `verified_at`, and cleared `active_*` columns).
    - Trigger `enforce_sop_document_activation()` forbids reactivating or modifying `SUPERSEDED` rows (except Admin `SUPERSEDED` → `DELETED`), forbids activating any version older than an already-`ACTIVE`/`SUPERSEDED` version in the same group, and allows `ACTIVE` → `SUPERSEDED` **only** when a newer `PENDING_VERIFICATION` version in the same group has a matching fresh `APPROVED` verification record.
    - Least-privilege `sop_runtime` grants: grant `UPDATE (superseded_by_document_id, superseded_at)` only; keep `version_group_id`, `version_number`, and `replaces_document_id` non-updatable after insert.
- **D6-2 (Admin Replacement Upload Flow):**
  - Extend `POST /api/documents/upload-init` to accept optional `replacesDocumentId` (UUID).
  - Validate server-side that the target document exists, is `ACTIVE`, and has no in-flight (`UPLOADED`/`PROCESSING`/`PENDING_VERIFICATION`) replacement in its `version_group_id`; reject otherwise with `404 NOT_FOUND`, `409 DOCUMENT_NOT_ACTIVE_FOR_REPLACEMENT`, or `409 REPLACEMENT_ALREADY_PENDING`.
  - Include `replacesDocumentId` in idempotency `inputHash` and immutable upload-intent trigger.
  - On `POST /api/documents/[id]/process` finalization, lock the target `ACTIVE` document and its version group, re-verify eligibility, assign `version_number = MAX(version_number) + 1`, link `version_group_id` and `replaces_document_id`, and queue normal n8n ingestion while leaving the current `ACTIVE` version undisturbed.
- **D6-3 (Atomic Verification Switchover & No-Rollback Enforcement):**
  - On `POST /api/documents/[id]/verify` (`APPROVE`): inside a single PostgreSQL transaction, lock the pending document and any `ACTIVE` document in the same `version_group_id` in deterministic ID order, verify no newer version is already `ACTIVE`/`SUPERSEDED`, insert the `APPROVED` verification record, atomically transition the prior `ACTIVE` version to `SUPERSEDED` (clearing `active_*` fields and recording `superseded_by_document_id` + `superseded_at`), and transition the new version to `ACTIVE`.
  - Record redacted audit events for both activation (`document.verification_approved`) and retirement (`document.version_superseded`).
  - Explicitly reject verification, reprocessing, or replacement targeting a `SUPERSEDED` version (`409 DOCUMENT_SUPERSEDED` / `409 DOCUMENT_NOT_ACTIVE_FOR_REPLACEMENT`).
  - If a replacement draft is `REJECTED`, `FAILED`, or `DELETED`, the previous `ACTIVE` version stays `ACTIVE` and Admin may retry or upload a subsequent replacement (`v(N+2)`).
  - If an Admin deletes the latest `ACTIVE` version, it becomes `DELETED` and **no** previous `SUPERSEDED` version is ever reactivated.
- **D6-4 (RAG Retrieval & Citation Integrity):**
  - Semantic and keyword retrieval queries remain strictly `status = 'ACTIVE'` with valid `active_job_id` bindings; `SUPERSEDED` chunks are excluded immediately on commit.
  - In-flight chat turns citing a version that transitions to `SUPERSEDED` fail closed (`SOURCE_ELIGIBILITY_REVOKED`) during `resolveVerifiedCitations`.
  - Historical chat citations pointing to a `SUPERSEDED` version report `available: false` (`UNAVAILABLE`), preserving PRD §5.
- **D6-5 (Library Listing & Authorized Version Access):**
  - `GET /api/documents` hides `SUPERSEDED` rows from the main table and attaches `previousVersions` (ordered newest-first by `versionNumber`) to their parent document row, plus `versionGroupId`, `versionNumber`, `replacesDocumentId`, and (for Admins on `ACTIVE` rows) `pendingReplacement`.
  - `GET /api/documents/[id]/source` and `/source/content` allow Admin access to any non-`DELETED` version, and allow Staff access to `ACTIVE` documents as well as `SUPERSEDED` versions whose `version_group_id` currently has a live `ACTIVE` version.
- **D6-6 (SOP Verification & Library UI — `Update New Version` Button & Version History Dropdown):**
  - On `/documents/[id]/verify`, render the Admin **`Update New Version`** button (for `ACTIVE` SOPs without a pending replacement) and the **Version History dropdown** right inside the document header card.
  - Clicking **`Update New Version`** opens the replacement upload modal inside `/documents/[id]/verify`, pre-filled with the current SOP's title and clear explanation that the current version remains `ACTIVE` until the new version is verified.
  - Display the version label (`v{N}`) on SOP rows and in `/documents/[id]/verify`; render the keyboard-accessible read-only **Version History dropdown** inside `/documents/[id]/verify` (showing `ACTIVE` latest + all `SUPERSEDED` previous versions with `Inspect`, `Open`, and `Download` actions) as well as on versioned rows in `/documents` (for both Admin and Staff) with **zero** switch/restore/activate controls.
  - On `/documents/[id]/verify`, display a replacement notice when reviewing a pending update (`Approving activates vN and retires the previous active version`) and a read-only banner when viewing a `SUPERSEDED` version.

---

## 5. Data Model & API Summary

### Database (`drizzle/0009_document_versioning.sql`)
- `app.document_upload_intents`: add `replaces_document_id uuid REFERENCES app.sop_documents(id)`.
- `app.sop_documents`:
  - `version_group_id uuid NOT NULL`
  - `version_number integer NOT NULL DEFAULT 1`
  - `replaces_document_id uuid REFERENCES app.sop_documents(id)`
  - `superseded_by_document_id uuid REFERENCES app.sop_documents(id)`
  - `superseded_at timestamptz`
  - `status` expanded to include `'SUPERSEDED'`

### API Contracts
- `POST /api/documents/upload-init`: optional `replacesDocumentId?: string (uuid)` in request body; `DocumentUploadDto` adds `versionGroupId`, `versionNumber`, `replacesDocumentId`.
- `GET /api/documents`: `DocumentLibraryItemDto` adds `versionGroupId`, `versionNumber`, `replacesDocumentId`, `pendingReplacement` (Admin-only), and `previousVersions: DocumentVersionHistoryItemDto[]`.
- `GET /api/documents/[id]/review`: `ReviewDocumentDto` adds `versionGroupId`, `versionNumber`, `replacesDocumentId`, `supersededByDocumentId`, `supersededAt`.
- `GET /api/health/ops`: `documentsByStatus` includes `SUPERSEDED: number`.

---

## 6. Security, Integrity & Regression Guardrails

1. **No in-place mutation of `ACTIVE` SOPs:** Every replacement creates a fresh immutable `document_upload_intents` + `sop_documents` + `workflow_jobs` record with its own SHA-256 checksum, storage key, extraction pages, chunks, and verification audit record.
2. **No silent activation:** Uploading a new version never activates it automatically; Admin manual review and explicit confirmation remain mandatory (`ADR 17`).
3. **No reactivation of previous versions:** PostgreSQL triggers, `verifyDocument`, `reprocessDocument`, and UI all block switching back to any `SUPERSEDED` version.
4. **Staff boundary preserved:** Staff never sees unverified replacement drafts (`UPLOADED`/`PROCESSING`/`PENDING_VERIFICATION`/`REJECTED`/`FAILED`), never gets replacement mutation access (`403`), and loses access to `SUPERSEDED` history immediately if the active SOP is deleted.
5. **No secret or passage leakage:** All new audit events (`document.version_superseded`, replacement metadata on `document.upload_initialized` / `document.upload_accepted` / `document.verification_approved`) record only IDs, version numbers, and statuses.

---

## 7. Acceptance Criteria & Verification

| Check | Requirement | Expected Result |
| --- | --- | --- |
| Unit tests | `D6-1`–`D6-6` | Contract validation for `replacesDocumentId`, `SUPERSEDED` status, error code mappings (`DOCUMENT_SUPERSEDED`, `DOCUMENT_NOT_ACTIVE_FOR_REPLACEMENT`, `REPLACEMENT_ALREADY_PENDING`), client schemas, and ops status counts. |
| DB integration tests (`test:db`) | `D6-1`–`D6-5` | Real PostgreSQL tests verify migration `0009`, replacement upload/finalization, concurrent replacement conflict (`409`), atomic v1→v2 activation switchover, `SUPERSEDED` reactivation rejection at both service and raw-SQL trigger levels, `ACTIVE`-only semantic/keyword retrieval excluding `SUPERSEDED` v1, Staff `previousVersions` visibility & source download while active (and `404` after deletion), and Staff `403` denial on replacement upload. |
| Browser E2E (`test:browser`) | `D6-6` | Playwright verifies Admin clicks `Update SOP` on an `ACTIVE` SOP, uploads v2, verifies v1 stays active until v2 is approved, approves v2 to `ACTIVE`, confirms single library row with version dropdown showing `v2 (Active)` + `v1 (Previous)` read-only (no switch/activate button), confirms Staff sees the dropdown and can open/download previous version without seeing any Update/Switch controls, and confirms 320px mobile reflow has zero overflow. |
| Static checks & build | All | `check:prd`, `lint`, `typecheck`, `npm test`, and `npx next build --webpack` pass cleanly with protected PRDs unchanged. |
