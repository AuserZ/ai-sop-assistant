# Enhancement PRD — Hide SOP Drafting Menu & Admin Chat Log

**Status:** User-requested local enhancement specification · **Date:** 2 December 2026 · **Branch:** `prod/vps-baseline`

> **Specification Authority:** This document records a follow-up enhancement requested by the product owner on 2 December 2026. It is subordinate to the approved baseline [AI SOP Assistant — Technical Product Req.md](<../AI SOP Assistant — Technical Product Req.md>) and [PRD AI SOP Assistant.pdf](<../PRD AI SOP Assistant.pdf>). It does **not** amend, replace, or supersede either protected PRD, and all P0 invariants and PRD Section 16 open gates remain in force.

---

## 1. Problem Statement & Purpose

As employees use AI SOP Assistant to ask operational questions, Administrators need two immediate workflow improvements:

1. **Cleaner navigation without SOP Drafting:** `SOP Drafting` is not part of the active Admin workflow and clutters primary navigation. It should be hidden from the sidebar and mobile navigation menus.
2. **Admin visibility into user prompts and SOP gaps (`Chat Log`):** Administrators currently have no way to review what questions Staff and other users are asking the chatbot, which answers were returned, which SOPs were cited, or which questions returned `No SOP found for this question`. Without this visibility, Admins cannot identify missing SOP documentation, spot recurring operational confusion, or export prompt logs for review.

---

## 2. Goals & Non-Goals

### Goals
- Remove `SOP Drafting` from primary desktop and mobile navigation for all roles.
- Provide an **Admin-only** `Chat Log` menu item and `/chat-log` page showing a reverse-chronological log of all user prompts across the workspace.
- Let Admins quickly see summary totals (`questions`, `answered`, `without an SOP`), search by question text or asker name/email, filter by outcome (`All`, `Answered`, `No SOP found`), expand any row to read the exact answer given and cited SOPs, and export the filtered view as a safe CSV file.
- Enforce strict server-side Admin-only authorization across UI routes and APIs so Staff and unauthenticated users can never view other users' prompts or export chat logs.

### Non-Goals (Out of Scope)
- Analytics charts, time-series dashboards, or BI reporting widgets.
- Editing, deleting, annotating, or replying to user chat messages from the Chat Log.
- Staff visibility into any other user's prompts (Staff retains access strictly to their own conversations under `/chat`).
- Removing the underlying `/drafting` page code (hiding the primary menu item and the `From Draft SOP` tab in the Upload SOP modal are in scope for this enhancement).
- Changing RAG retrieval, answer validation, judge gating, or SSE delivery contracts.

---

## 3. Roles & Access Control Matrix

| Surface / Operation | Anonymous | Active Staff | Active Admin | Deactivated Account |
| --- | --- | --- | --- | --- |
| Primary navigation menu | Redirect / sign-in | `Chat`, `SOP Documents` | `Chat`, `SOP Documents`, `User Management`, `Chat Log` | Denied (`401`) |
| `SOP Drafting` menu item | Hidden | Hidden | Hidden | Hidden |
| `GET /chat-log` UI | Sign-in prompt | `"Admin access required."` alert | Full Chat Log workspace | Sign-in prompt |
| `GET /api/chat-log` | `401 UNAUTHENTICATED` | `403 FORBIDDEN` | `200` JSON (`private, no-store`) | `401 UNAUTHENTICATED` |
| `GET /api/chat-log/export` | `401 UNAUTHENTICATED` | `403 FORBIDDEN` | `200` CSV attachment (`private, no-store`) | `401 UNAUTHENTICATED` |

**Enforcement rule:** Hiding navigation controls is never treated as security. Every API request must re-verify active account status, unexpired session, and `ADMIN` role via `requireCurrentAccount`, `requireRole(actor, "ADMIN")`, and transactional `lockCurrentAdmin`.

---

## 4. Functional Requirements

> Requirement IDs below (`ENH-NAV-*`, `ENH-CL-*`) track this enhancement independently from canonical PRD IDs (`C1`–`C7`, `D1`–`D7`, `U1`–`U6`).

### Navigation
- **ENH-NAV-1 (Hide SOP Drafting):** Remove `SOP Drafting` from `adminNavigation` and `staffNavigation` in desktop sidebar and mobile bottom navigation. Do not fetch or subscribe to local SOP draft counts inside `AppShell`.
- **ENH-NAV-2 (Admin Chat Log menu):** Add `Chat Log` (`/chat-log`) to `adminNavigation` after `User Management` with a crisp pixel-art log icon (`PixelChatLogIcon`), active left-border highlight on `/chat-log` and nested paths, and no count pill in the sidebar. Never render `Chat Log` for `STAFF`.

### Chat Log Workspace (`/chat-log`)
- **ENH-CL-1 (Prompt & outcome listing):** Display all persisted user prompts (`app.chat_messages` where `role = 'user'`) across all users in reverse chronological order (`created_at DESC, id DESC`), paired with their corresponding assistant turn (`PASSED` → `Answered`, `NO_EVIDENCE` → `No SOP found`) and workflow job state (`FAILED` → `Service error`, in-progress → `Processing`).
- **ENH-CL-2 (Live summary metrics):** Show a summary line beneath the `Chat Log` heading displaying total questions, answered count, and no-SOP count matching the active search query (e.g., `14 questions · 10 answered · 4 without an SOP`; append `failed` / `processing` counts only when non-zero).
- **ENH-CL-3 (Search):** Provide a search input (`Search questions or people`, max 100 chars) performing case-insensitive substring matching (with escaped SQL `ILIKE` wildcards) across question text, asker name, and asker email. Support both debounced input updates and explicit form submit / clear.
- **ENH-CL-4 (Result filter tabs):** Provide segmented tabs `All`, `Answered`, and `No SOP found`, each showing its corresponding count badge. Active tab uses high-contrast ink background (`#111111`) with yellow accent count badge (`#F5B82E`); inactive tabs use card background with ink count badges.
- **ENH-CL-5 (Expandable answer drawer):** Each row displays `TIME`, `ASKED BY` (monogram initials badge + full name), `QUESTION`, `RESULT` (`StatusBadge`), `SOURCE` (unique cited SOP titles or `—`), and an expand chevron (`>` / `v`). Clicking the row or its accessible expand button reveals a warm-highlighted `ANSWER GIVEN` card containing the exact assistant response (or safe failure/processing notice), asker email, and cited SOP section/page provenance.
- **ENH-CL-6 (Pagination):** Support keyset cursor pagination (`limit` default 50, max 100) with a `Load more` control so large logs load predictably without offset drift.
- **ENH-CL-7 (CSV export):** Provide an `Export CSV` button that downloads an RFC 4180 CSV (`chat-log-YYYY-MM-DD.csv`) reflecting the current search and result filter, capped at 5,000 rows per export, with columns: `Time (UTC)`, `Asked By`, `Email`, `Role`, `Question`, `Result`, `Source`, `Answer Given`.
- **ENH-CL-8 (Honest states & responsiveness):** Render accessible loading, empty (both zero-data and zero-filter-match), and retryable error states. Maintain `>= 44px` touch targets, keyboard navigation (`aria-expanded`, `aria-controls`, `role="tablist"`), zero raw emojis, and clean desktop-table / mobile-card layouts without horizontal overflow.

---

## 5. Data Model & API Contracts

### Database Usage (No Schema Migration Required)
The feature reads existing PostgreSQL tables using the existing `sop_runtime` privileges:
- `app.chat_messages` (user prompt rows paired with assistant reply rows via unique `(owner_id, request_key, role)`)
- `app.auth_users` (asker `id`, `name`, `email`, `role`)
- `app.workflow_jobs` (linked via `chat_messages.job_id` to distinguish `FAILED` vs `PENDING` when no assistant row exists)
- `app.chat_message_sources` (historical citation snapshot `document_id`, `sop_title`, `section_path`, `page_start`, `page_end`, ordered by `citation_order`)
- `app.audit_events` (redacted `chat_log.exported` audit record on CSV export)

### `GET /api/chat-log`
- **Auth & Limits:** Active `ADMIN` only; rate limits `chat-log-global` (`120/60s`) and `chat-log:read` (`120/60s`).
- **Query parameters (strict, duplicate keys rejected with `400 INVALID_INPUT`):**
  - `q` (optional): trimmed search string, `<= 100` chars, no ASCII control characters.
  - `result` (optional): `ALL` (default) | `ANSWERED` | `NO_SOP`.
  - `limit` (optional): integer `1`–`100` (default `50`).
  - `cursor` (optional): opaque base64url JSON `{ createdAt, id }` keyset cursor.
- **Response (`200 OK`, `Cache-Control: private, no-store`):**
  ```json
  {
    "entries": [
      {
        "id": "uuid",
        "conversationId": "uuid",
        "askedAt": "2026-12-02T03:42:00.000Z",
        "askedBy": {
          "id": "user-id",
          "name": "Rina Hartono",
          "email": "rina@company.example",
          "role": "ADMIN"
        },
        "question": "A colleague slipped on a wet floor in the warehouse. What do I do?",
        "result": "ANSWERED",
        "answer": "1. ...",
        "sourceTitles": ["Incident & Safety Reporting"],
        "sources": [
          {
            "documentId": "uuid",
            "sopTitle": "Incident & Safety Reporting",
            "section": "Section 2.1",
            "pageStart": 2,
            "pageEnd": 2
          }
        ]
      }
    ],
    "summary": {
      "totalQuestions": 14,
      "answeredCount": 10,
      "noSopCount": 4,
      "failedCount": 0,
      "pendingCount": 0
    },
    "nextCursor": "opaque-base64url-or-null"
  }
  ```

### `GET /api/chat-log/export`
- **Auth & Limits:** Active `ADMIN` only; rate limits `chat-log-global` (`120/60s`) and `chat-log:export` (`20/60s`).
- **Query parameters:** `q` and `result` only (rejects unknown or duplicate keys with `400 INVALID_INPUT`).
- **Response (`200 OK`):**
  - `Content-Type: text/csv; charset=utf-8`
  - `Content-Disposition: attachment; filename="chat-log-YYYY-MM-DD.csv"`
  - `Cache-Control: private, no-store`
  - `X-Content-Type-Options: nosniff`

---

## 6. Security, Privacy & Observability Requirements

1. **Zero privilege leakage:** Anonymous requests return `401`, Staff requests return `403`, and deactivated/demoted sessions fail immediately on the next request via transactional `lockCurrentAdmin`.
2. **CSV formula-injection protection:** Any CSV cell beginning with `=`, `+`, `-`, `@`, `\t`, or `\r` (including leading whitespace/tab tricks) MUST be prefixed with a single quote (`'`) before RFC 4180 quoting.
3. **XSS safety:** All user names, emails, prompts, answers, and SOP titles MUST render as escaped React text nodes (never `dangerouslySetInnerHTML`).
4. **Redacted logs & audit trail:** Structured logs (`chat_log.listed`, `chat_log.exported`) and `app.audit_events` (`chat_log.exported`) MUST record only safe metadata (`actorId`, `resultFilter`, `hasSearchQuery`, `rowCount`). Never log prompt text, answer text, or raw search strings.
5. **Privacy & retention governance (PRD Section 16 dependency):** Employee chat visibility and retention/deletion windows remain subject to company privacy and chat-retention policy approval before processing real company/employee data in production.

---

## 7. Acceptance Criteria & Verification

| Check | Requirement | Expected Result |
| --- | --- | --- |
| Navigation RBAC (unit) | `ENH-NAV-1`, `ENH-NAV-2` | Admin sees `Chat`, `SOP Documents`, `User Management`, `Chat Log` (no `SOP Drafting`); Staff sees `Chat`, `SOP Documents` only. |
| API RBAC (unit & DB) | Section 3 | Anonymous → `401`; Staff → `403` on `/api/chat-log` and `/api/chat-log/export`; deactivated Admin → `401`. |
| Input validation (unit) | Section 5 | Invalid `result`, duplicate/unknown query keys, control characters, out-of-range `limit`, and malformed cursors return `400`. |
| CSV safety (unit) | Section 6 | Formula prefixes (`=`, `+`, `-`, `@`), quotes, commas, and newlines are neutralized and RFC 4180 compliant; `X-Content-Type-Options: nosniff` and `Cache-Control: private, no-store` headers set. |
| Live DB & UI E2E | `ENH-CL-1`–`ENH-CL-8` | Admin views Staff & Admin prompts on `/chat-log`, filters by `Answered` / `No SOP found`, searches by question/name/email, expands `ANSWER GIVEN`, paginates, and downloads CSV; Staff visiting `/chat-log` sees `Admin access required.`. |
| Baseline integrity | `AGENTS.md` | `node .codex/scripts/check-prd-integrity.mjs` passes with both original PRDs unchanged. |
