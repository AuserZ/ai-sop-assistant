# Development plan by feature sprint

Source: [approved technical PRD](<AI SOP Assistant — Technical Product Req.md>), sections 0, 14–16, and [original product PRD](<PRD AI SOP Assistant.pdf>). This plan does not change either source. Status updated on 23 November 2026.

## Current state

- **Verified sprints (`S01`–`S08`, `S11`–`S13`):**
  - `S01`–`S07` are **VERIFIED** against their recorded candidates ([verification history](docs/verification/history.md)).
  - `S08` (`D4` — closes **Phase 1 exit `S04`–`S08`**), `S11` (runtime/SSE/persistence scope), `S12` (`U1`–`U4`), and `S13` (responsive 3-menu experience) are **VERIFIED** at candidate `61ababf676e224bff7387062ecafdf8032fb7db9` (tree `aed0d3fda5d512eccfcd0296c404f07957d93cf7`, hosted CI [`46019256848`](https://github.com/AuserZ/ai-sop-assistant/actions/runs/46019256848) + `paddleocr` [`46017116217`](https://github.com/AuserZ/ai-sop-assistant/actions/runs/46017116217), [S08-S16-security.md](docs/verification/S08-S16-security.md) **PASS 7/7 CLOSED**, [pre-v01-qa.md](docs/verification/pre-v01-qa.md) **PASS 0 defects**).
- **Implemented sprints — CI + Security + Pass 2 QA PASS, awaiting external / live-environment gates before `VERIFIED` & `V01` (`S09`, `S10`, `S14`, `S15`, `S16`):**
  - `S09` (`C2`, `ADR 10/23`) — real PG/pgvector dual-branch ACTIVE-only & `SEC-S09-01` verified in CI `46019256848`; **open gate:** live OpenAI reranker/rewrite model IDs & entitlement (ADR 23). [S09.md](docs/verification/S09.md).
  - `S10` (`C2`–`C5`, `ADR 12`) — Tier A synthetic benchmark `50/50` (`100%` valid citations, `0` invented steps) & real PG `answers.test.ts` verified in CI `46019256848`; **open gates:** live OpenAI answer/judge model IDs, rubric/p50/p95 sign-off, and **Tier B live-model 50-question golden benchmark**. [S10.md](docs/verification/S10.md).
  - `S14` (`ADR 13/15`, PRD §§12–14) — `verify-hardening` (`10` manifests), `security-scan-artifacts` (`249` files), `npm audit --omit=dev`, `hardening.test.ts`, `read_only: true` `app`/`migrate`, and `SEC-S14-01`/`SEC-S14-02` verified in CI `46019256848`; **open gates:** real target-VPS load test (`20 MB` / `4 vCPU / 8 GB`) and PRD §16 retention/Admin MFA/company privacy approvals. [S14.md](docs/verification/S14.md).
  - `S15` (`ADR 16`, PRD §13) — `sop_backup` read-only role (`SEC-S15-01`) & live isolated PG18 `backup-drill` (`11/11` steps: PG18/Node24 ABI, encrypted dump, escrow create/verify/recover, isolated restore + `JOB_RECONCILIATION_SQL`, restored `n8n-main`) verified in CI `46019256848`; **open gates:** live offsite R2 backup bucket/upload/alerting, full restored-app `drill.mjs` smoke run, and approved backup retention / key-escrow custody policy. [S15.md](docs/verification/S15.md).
  - `S16` (`ADR 09/14`, PRD §§14/16) — `SEC-S16-01`/`SEC-S16-02` closed & release/backup Compose configs verified in CI `46019256848`; **open gates:** live GHCR digest-pinned build, GitHub `production` manual-approval reviewers, live non-prod VPS deploy/rollback rehearsal, and named Launch/Rollback/Support/Pilot owners. [S16.md](docs/verification/S16.md).
- **Next required stage:** Resolve the PRD §16 external/live gates above (live OpenAI model IDs + Tier B benchmark, live offsite R2 backup + full `drill.mjs`, target-VPS load test + live non-prod VPS deploy/rollback rehearsal, company privacy/retention/MFA/owner approvals), then run **V01** release-candidate verification ([verify-release](.agents/skills/verify-release/SKILL.md)).
- **Standing constraints:** Preserve P0 order, 3-menu cap, protected PRDs, and all PRD section 16 open gates below. Open dev-chain advisory: 4 moderate `esbuild` (`GHSA-67mh-4wv8-2f99`) via `drizzle-kit` (`0` high/critical prod vulns).

## Sprint sequence

Default execution order is S01–S16. Each sprint depends on the VERIFIED predecessor; earlier verified features remain regression dependencies. Missing external decisions may allow reversible scaffolding but never permit marking a provider-dependent feature VERIFIED.

| Sprint | Feature / demonstrable outcome | PRD phase | Primary mapping | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| S01 | Secure application runtime, database and CI foundation | 0 | ADR 01/02/09/14/15 | VERIFIED | [S01.md](docs/verification/S01.md) |
| S02 | Invitation-only sign-in and role authorization | 0 | U2/U4; U3 enforcement | VERIFIED | [S02.md](docs/verification/S02.md) |
| S03 | Durable private workflow jobs and safe progress proof | 0 | ADR 08/19; D3 foundation | VERIFIED | [S03.md](docs/verification/S03.md) |
| S04 | Admin private SOP upload | 1 | D2; D1 upload status; ADR 03 | VERIFIED | [S04.md](docs/verification/S04.md) |
| S05 | SOP extraction, OCR, previews and indexing | 1 | D3; ADR 04/05/11/21/22 | VERIFIED | [S05.md](docs/verification/S05.md) |
| S06 | Assisted verification and revision-bound activation | 1 | D3; ADR 17 | VERIFIED | [S06.md](docs/verification/S06.md) |
| S07 | SOP library search and authorized original access | 1 | D1/D5 | VERIFIED | [S07.md](docs/verification/S07.md) |
| S08 | SOP deletion and reliable unindexing | 1 | D4 | VERIFIED | [S08.md](docs/verification/S08.md) |
| S09 | Verified ACTIVE hybrid retrieval and reranking | 2 | C2; ADR 10/23 | IMPLEMENTED (external gate) | [S09.md](docs/verification/S09.md) |
| S10 | Evidence-validated procedural answers and citations | 2 | C2/C3/C4/C5; ADR 12 | IMPLEMENTED (external gate) | [S10.md](docs/verification/S10.md) |
| S11 | Chat SSE and persisted current-session conversation | 3 | C1–C5; ADR 18/19 | VERIFIED (runtime scope) | [S11.md](docs/verification/S11.md) |
| S12 | Admin user directory and account management | 3 | U1/U2/U3/U4 | VERIFIED | [S12.md](docs/verification/S12.md) |
| S13 | Responsive three-menu experience | 3 | C1/D1/D5/U1/U4; ADR 20 | VERIFIED (runtime scope) | [S13.md](docs/verification/S13.md) |
| S14 | Operational monitoring and security hardening | 4 | ADR 13/15; PRD sections 12–14 | IMPLEMENTED (load/policy gates) | [S14.md](docs/verification/S14.md) |
| S15 | Encrypted backups and verified disaster recovery | 4 | ADR 16; PRD section 13 | IMPLEMENTED (offsite/policy gates) | [S15.md](docs/verification/S15.md) |
| S16 | Approval-gated deployment and rollback capability | 4 | ADR 09/14; PRD sections 14/16 | IMPLEMENTED (rehearsal/owners) | [S16.md](docs/verification/S16.md) |
| S17 | Multi-conversation history (list, reopen, search, rename, soft-archive) | 5 (P1, user-authorized 28 Nov 2026) | C7; ADR 18/20 | IMPLEMENTED (CI/DB/E2E pending) | [S17.md](docs/verification/S17.md) |
| S18 | Hide SOP Drafting menu and add Admin-only Chat Log (`/chat-log`, search, filter, expand, CSV export) | 5 (Enhancement, user-authorized 2 Dec 2026) | ENH-NAV-1/2, ENH-CL-1–8; U4, ADR 18/20 | IMPLEMENTED (CI/Security pending) | [S18.md](docs/verification/S18.md) |
| S19 | Remove Flagged review items panel and orphaned issue-count copy from verification/document UI | 5 (Enhancement, user-authorized 3 Dec 2026) | ENH-VER-1–4; D3, U4, ADR 17 | IMPLEMENTED (E2E/CI/Security pending) | [S19.md](docs/verification/S19.md) |
| S20 | SOP document versioning and replacement (`Update SOP` + read-only previous-version dropdown) | 5 (P1 `D6`, user-authorized 3 Dec 2026) | D6, D6-1–D6-6; D1–D5, C2, U4, ADR 17 | IMPLEMENTED (DB/E2E/CI/Security pending) | [S20.md](docs/verification/S20.md) |
| S21 | Chat reference attachment (file shapes the SOP search query only; answers stay ACTIVE-SOP-grounded) | 5 (Enhancement, user-authorized 8 Dec 2026) | ENH-CHAT-REF-1–5; C2–C5, ADR 10/12/23 | IMPLEMENTED (DB/E2E/QA/CI/Security pending) | [S21.md](docs/verification/S21.md) |
| S22 | Chat attachments: Office files, images and scanned PDFs (vision description; file never stored) | 5 (Enhancement, user-authorized 9 Dec 2026) | ENH-CHAT-REF-6–9; C2–C5 | IMPLEMENTED (E2E/QA/CI/Security pending) | [S22.md](docs/verification/S22.md) |

## Definition of done — applies to every sprint

Status flow: `PLANNED → IN_PROGRESS → IMPLEMENTED → VERIFYING → VERIFIED` (or `BLOCKED` with missing prerequisite). IMPLEMENTED means code exists; VERIFIED means every required acceptance check passed against the recorded revision.

1. Spawn fresh specialist subagents for the sprint; read [sprint preflight checklist](docs/sprint-preflight-checklist.md), inspect actual code/tests/manifests, map requirement IDs/ADRs, and assign bounded ownership (invoke DevOps only if Docker/Compose/CI/runtime files change).
2. Implement the smallest coherent increment with real success/failure automated tests; run `check:prd`, `lint`, `typecheck`, and unit tests cleanly before review.
3. **Pass 1 (Pre-push):** Independent QA reviews the local candidate once, including security preflight & negative-boundary tests (apply `validate-rag` for extraction/retrieval/answer changes). Per user decision (23 Nov 2026), `security-expert` subagent invocation is deferred until all development sprints are completed.
4. Fix findings, push, and wait for hosted CI (single ~12-minute wait unless local Docker or authenticated `gh` is available).
5. **Pass 2 (Single closure pass):** Independent QA verifies the fix diff and green CI run together in one pass and writes a compact table receipt (`Sxx-qa.md`).
6. Run `node .codex/scripts/check-prd-integrity.mjs`, record compact evidence with [the sprint verification template](docs/sprint-verification-template.md) in `docs/verification/Sxx.md`, update `PLANS.md`/`AGENTS.md`, push closure, and recommend `/compact` or a fresh chat before the next sprint.

## Phase 0 — foundation and security

### S01 — secure application runtime and database foundation
**VERIFIED** (`59fa63f`, hosted `44485878184`, [S01.md](docs/verification/S01.md)). **Mapping:** ADR 01/02/09/14/15.
- [x] A clean source copy installs reproducibly and the application build/start smoke test succeeds.
- [x] Fresh database migrations and disposable PostgreSQL/pgvector integration checks pass; n8n credentials cannot modify authoritative application approvals.
- [x] Compose resolves with synthetic configuration; internal services are not publicly exposed and no secret appears in source/client/log output.
- [x] CI runs its declared lint/type/build and initial unit/integration checks; record exact commands and results.

### S02 — invitation-only authentication and authorization
**VERIFIED** (`1ce6fbe` + `964687c`, hosted `44548005713`, live invite confirmed, [S02.md](docs/verification/S02.md)). **Mapping:** U2/U4, U3 enforcement, ADR 06/07.
- [x] Intended-email invitation acceptance works; expired/reused/wrong-email/forged invitations and public signup fail.
- [x] Staff cannot invoke Admin operations, unauthenticated callers are denied, and ownership checks reject cross-user access.
- [x] Deactivation/session revocation prevents subsequent protected actions; stale role/session data cannot retain privileges.
- [x] Authentication cookies, CSRF/rate-limit behavior and invitation email rendering are checked with synthetic data.
- [x] One authorized real invitation was received and accepted; user sign-in and active account/session were confirmed. Injected delivery alone was not used to close this gate.

### S03 — durable private workflow jobs and safe progress proof
**VERIFIED** (`0396cf6`, hosted `44852222243`, [S03.md](docs/verification/S03.md)). **Mapping:** ADR 08/19; D3 job infrastructure.
- [x] Forged, expired, replayed and cross-job callbacks fail; duplicates do not create duplicate transitions/results.
- [x] Worker restart and queue interruption reconcile durable jobs without losing ownership or unbounded retries.
- [x] Captured browser stream contains only allowlisted progress before synthetic validation passes; no arbitrary node output or draft procedural content leaks.
- [x] Browser disconnect/proxy buffering/timeout paths are exercised; n8n editor, Redis and service credentials remain private.

**Phase 0 exit:** S01–S03 VERIFIED.

## Phase 1 — document features

### S04 — Admin private SOP upload
**VERIFIED** (`1ef8521`, hosted `45018939728`, live R2 checks passed, [S04.md](docs/verification/S04.md), [private-uploads.md](docs/private-uploads.md)). **Mapping:** D2, D1 upload-status groundwork, ADR 03.
- [x] Admin valid PDF/DOCX upload succeeds; Staff/anonymous upload and invalid signature/type/size/checksum fail.
- [x] Missing/incomplete or wrong-object finalization cannot create an eligible document or trusted processing result.
- [x] Duplicate finalization/request retries create one logical job; signed upload access expires and cannot target unrelated objects.
- [x] Original files remain private and UPLOADED/PROCESSING documents cannot be Staff evidence.

### S05 — SOP processing, OCR, previews and indexing
**VERIFIED** (`caf0fc7`, hosted `45102843612`, [S05.md](docs/verification/S05.md), [paddleocr-setup.md](docs/paddleocr-setup.md)). **Mapping:** D3, ADR 04/05/11/21/22 + temporary local PaddleOCR follow-up.
- [x] Synthetic native PDF, scanned PDF, mixed pages and DOCX complete with faithful digits/units/tables/section provenance.
- [x] OCR/conversion/embedding failure and malformed/oversized inputs retry only as allowed, then fail safely with restricted diagnostics.
- [x] Duplicate jobs and worker retries do not duplicate chunks; expired file references renew only through authorized backend access.
- [x] No processing result activates a source or exposes it to Staff retrieval. Exported workflow-contract tests and provider compatibility evidence are recorded separately.

### S06 — assisted verification and atomic activation
**VERIFIED** (`14e2d54`, hosted `45122984069`, [S06.md](docs/verification/S06.md)). **Mapping:** ADR 17; D3 activation invariant.
- [x] Admin can approve a valid snapshot and reject questionable text; Staff/worker approval attempts fail.
- [x] Stale hash/job/snapshot, empty chunks, incomplete processing and concurrent changed-state approvals are rejected.
- [x] Reprocessing requires renewed verification; ACTIVE originals cannot be mutated in place. Replacement remains D6/P1.
- [x] Review panels show real data/mappings and audit entries; approval and state updates commit consistently or roll back together.

### S07 — searchable SOP library and original access
**VERIFIED** (`ae644f9`, hosted `45149286306`, [S07.md](docs/verification/S07.md)). **Mapping:** D1/D5 and U4.
- [x] Search/table metadata and original access work for Admin/Staff according to role and current account state.
- [x] Guessed IDs, non-ACTIVE sources, unauthorized previews, expired links and deactivated sessions fail safely.
- [x] Signed link issuance rechecks source status; test/document the residual bearer-access window until link expiry.
- [x] Browser tests cover search, open/download, keyboard operation and usable narrow-screen behavior; no fourth menu is added.

### S08 — deletion and reliable unindexing
**VERIFIED** (`61ababf`, hosted `46019256848`, [S08.md](docs/verification/S08.md), [pre-v01-qa.md](docs/verification/pre-v01-qa.md)). **Mapping:** D4 with C2/C3/D5 integrity.
- [x] Staff/anonymous delete fails; Admin deletion removes eligibility immediately even if storage cleanup fails.
- [x] Duplicate deletion, cleanup retries and worker restarts converge without losing the tombstone or reviving evidence.
- [x] Concurrent extraction/activation/source requests cannot reuse a deleted snapshot; historical source access becomes unavailable.
- [x] Integration checks prove deleted chunks are excluded from eligible data access; S09/S11 later repeat the race through actual retrieval/answer delivery.

**Phase 1 exit:** S04–S08 VERIFIED with native/scanned/mixed PDF/DOCX, OCR failure, job idempotency, revision-bound approval, private source access and deletion/retry-race evidence. No unverified document becomes eligible.

## Phase 2 — evidence retrieval and answers

### S09 — verified ACTIVE hybrid retrieval and reranking
**Outcome:** A query returns ranked original passages only from currently verified ACTIVE SOPs. **Depends on:** S08. **Mapping:** C2, ADR 10/23. **External gate:** actual enabled embedding/reranker model IDs; no silent substitute for ADR 23's selected label.

Development scope:
- Implement semantic pgvector and keyword PostgreSQL full-text queries with identical verified ACTIVE snapshot constraints inside both branches.
- Fuse/deduplicate with RRF; rerank only supplied chunk IDs and retrieve the unchanged original passages afterward.
- Support bounded history as query-rewrite input, never as evidence. Persisted conversation integration follows in S11.
- Begin the versioned 50-question synthetic dataset, supporting-source expectations and agreed scoring/latency rubric; record experiments without treating tuning assumptions as final values.

Verify after development:
- [ ] Each actual database query rejects high-scoring pending/failed/rejected/deleted/stale-snapshot traps before candidate selection.
- [ ] Fusion/deduplication retain correct identity; unknown/duplicate/malformed reranker IDs fail closed and never alter evidence text.
- [ ] Follow-up rewriting still retrieves fresh original evidence; prior answers and injected file instructions cannot act as sources.
- [ ] Delete/reprocess races, provider outage and empty/weak evidence paths behave safely; record real database and mocked-provider contract results separately.

### S10 — validated procedural answers and citations
**Outcome:** Supported questions return faithful cited procedures; unsupported questions get the exact fallback; unsafe drafts are withheld. **Depends on:** S09. **Mapping:** C2/C3/C4/C5, ADR 12. **External gates:** verified answer/judge model access and scoring rubric.

Development scope:
- Generate structured claims and numbered procedural steps solely from retrieved original passages, preserving order, quantities, units, conditions and provenance.
- Add deterministic source-ID/schema/claim/status/quantity checks followed by an independent claim-level LLM judge; fail closed on uncertainty or disagreement.
- Return exactly `No SOP found for this question` with no citations when evidence is insufficient. Provider/transport/internal/check-service failure is a distinct safe service error.
- Keep candidate answers private; resolve citation identity through the backend and recheck source eligibility before accepting any supported result.

Verify after development:
- [ ] Supported answers have correct procedure order and valid supporting document/chunk/title/section mappings, with no invented steps or quantities.
- [ ] Missing/forged citations, incorrect units, dropped conditions, injected instructions, inactive sources and malformed output are rejected.
- [ ] Judge failure/uncertainty/timeout and provider rate-limit/outage never release a candidate or masquerade as evidence absence.
- [ ] Run `validate-rag` and the initial 50-question benchmark: ≥43 correct, 100% valid supporting citations and 0 invented steps in that set; record models/workflows/configuration and stage timings.

**Phase 2 exit:** S09–S10 VERIFIED, including both real search branches, deterministic and independent-judge failures, exact fallback/citation behavior and benchmark evidence. A passing benchmark does not establish universal correctness. Browser SSE integration must still pass S11.

## Phase 3 — chat and complete product experience

### S11 — safe chat SSE and current-session persistence
**VERIFIED (runtime/SSE/persistence scope)** (`61ababf`, hosted `46019256848`, [S11.md](docs/verification/S11.md), [pre-v01-qa.md](docs/verification/pre-v01-qa.md); live OpenAI recheck gated under S09/S10 & V01). **Mapping:** C1–C5, ADR 18/19.
- [x] Capture actual outbound SSE bytes through Next.js/proxy/n8n: no draft procedural content arrives before deterministic checks and judge PASS.
- [x] Repeated requests, reconnect/replay and worker callbacks yield one logical final message; cross-user access is denied.
- [x] Delete/retire/deactivate during a request prevents unauthorized final answer/source release; provider and validation failure expose only safe terminal outcomes.
- [x] Browser tests cover current-session history, follow-ups, valid citations, exact fallback and safe errors; measure progress, first meaningful answer and completion separately.

### S12 — Admin user management
**VERIFIED** (`61ababf`, hosted `46019256848`, [S12.md](docs/verification/S12.md), [pre-v01-qa.md](docs/verification/pre-v01-qa.md); production account recovery & Resend sender domain remain launch/V01 gates). **Mapping:** U1/U2/U3/U4.
- [x] Admin list/invite/role/deactivate/reactivate journeys work with actual persisted state and intended-email invitation rules.
- [x] Staff/anonymous requests and crafted direct API mutations are denied; role changes do not grant stale-session privileges.
- [x] Deactivation blocks protected access during active usage; reactivation restores only currently authorized capabilities.
- [x] Duplicate/expired invitations, invalid input, email failures and audit redaction behave safely; no passwords are emailed.

### S13 — responsive three-menu experience
**VERIFIED (runtime/UI scope)** (`61ababf`, hosted `46019256848`, [S13.md](docs/verification/S13.md), [pre-v01-qa.md](docs/verification/pre-v01-qa.md); live-provider recheck runs in V01). **Mapping:** C1/D1/D5/U1/U4, ADR 20. **Approved visual spec:** [ui-design-system.md](docs/ui-design-system.md) (Option 1 · Clinical Precision, approved 23 Nov 2026).
- [x] Playwright journeys cover invite/login, Admin upload→review→activate, Staff find/chat/download, Admin delete and user deactivation.
- [x] Desktop/mobile layouts and keyboard use work without inaccessible actions, clipped essential content or a fourth menu.
- [x] Navigation visibility and direct-route/API tests agree on current roles; user-controlled content is sanitized.
- [x] Recheck SSE, citations and current-session persistence through the finished UI; no placeholder controls or fake metrics imply completion.

**Phase 3 exit:** S11–S13 VERIFIED; all 14 original P0 feature IDs have working user journeys and test evidence. Full-system release acceptance still requires Phase 4 and final verification.

## Phase 4 — operational capabilities

### S14 — monitoring and security hardening
**Outcome:** Operators can detect failures and the integrated system enforces tested private service/data boundaries. **Depends on:** S13. **Mapping:** ADR 13/15; PRD sections 12–14.

Development scope:
- Complete redacted structured Pino logging, request/job/trace correlation, stage/usage/OCR metrics and queue/resource/disk/DB/provider monitoring.
- Harden rate limits, scoped credentials, private ports/networks, callback replay protection, execution-data pruning and conversion resource/outbound restrictions.
- Add focused adversarial checks, dependency/image scans and bounded-concurrency/load tests; validate initial file/page/VPS/concurrency assumptions.
- Implement approved retention/deletion/MFA policy where required after decisions are recorded; do not invent policy defaults or a compliance certification.

Verify after development:
- [ ] Injection, forged sources, cross-user/role attacks, SSRF/file-reference abuse, malicious conversion inputs and webhook replay cannot bypass controls.
- [ ] Logs/client bundles/workflow exports/CI artifacts contain no passages, prompts, secrets or signed URLs; execution pruning is exercised.
- [ ] Provider/DB/worker faults yield safe failures, bounded retries, observable diagnostics and recovery behavior.
- [ ] Load/security results identify resource limits and remaining risks; unresolved mandatory policy/provider gates block release acceptance.

### S15 — encrypted backups and verified recovery
**Outcome:** Application/n8n state and private document access can be recovered in an isolated drill. **Depends on:** S14. **Mapping:** ADR 16; PRD section 13. **External gates:** offsite provider/recovery configuration, retention policy and protected key access.

Development scope:
- Schedule encrypted logical dumps of application and n8n databases every six hours to private offsite storage; verify success/upload and failure alerting.
- Securely escrow the original n8n encryption key and required secret/configuration bindings; document original/preview object recovery policy.
- Build an isolated restore runbook including pgvector, n8n credentials, transient Redis/job reconciliation and synthetic functional smoke checks.
- Document the monthly restore drill procedure. Thirty-day retention, six-hour potential loss and four-to-eight-hour recovery remain policy/provisional values until reviewed/measured as applicable.

Verify after development:
- [ ] Backup artifacts are decryptable, private and offsite; failed dump/encryption/upload triggers an actionable safe alert.
- [ ] An isolated restore recovers both databases, pgvector and n8n credentials using the original key; object access works.
- [ ] Restored synthetic auth/upload/verification/retrieval/chat and ACTIVE-only/stream-safety checks pass; duplicate/stale queued jobs reconcile.
- [ ] Record artifacts, restore timing and any data-loss/recovery gaps without claiming unmeasured guarantees; do not overwrite production to test recovery.

### S16 — controlled deployment and rollback
**Outcome:** A versioned release can be deployed and rolled back through a reviewed approval-gated process. **Depends on:** S15. **Mapping:** ADR 09/14; PRD sections 14/16.

Development scope:
- Build immutable images and reviewed n8n JSON artifacts; pin deployed versions and record schema/configuration compatibility.
- Implement GitHub Actions deployment with a manual production approval gate, protected secrets and reviewed migrations.
- Provide health/functional smoke checks, deployment failure handling and a retained known-good version; distinguish image rollback from schema/data recovery.
- Rehearse deployment/rollback on an authorized synthetic non-production environment. Production release remains dependent on the final candidate verification below and the separate approval gate.

Verify after development:
- [ ] Build/deploy artifacts are immutable and traceable to code/workflow/schema/configuration versions; CI failure prevents promotion.
- [ ] The production job cannot bypass manual approval; credentials are scoped/redacted and internal services stay private.
- [ ] Non-production deploy smoke checks and rollback rehearsal pass, including migration compatibility and synthetic checked-answer SSE.
- [ ] Launch/rollback/support owners and runbook actions are identified; changed artifacts or migrations trigger relevant re-verification.

**Phase 4 development exit:** S14–S16 VERIFIED. Proceed to V01; development completion alone does not mean the release candidate or pilot has been accepted.

## Verification after all development — V01 release candidate

**Status:** NOT RUN. **Prerequisites:** S01–S16 VERIFIED; exact candidate commit/images/workflows/schema/configuration identified; all mandatory real-provider/privacy/operational gates resolved with evidence. Use [verify-release](.agents/skills/verify-release/SKILL.md) and record a candidate-specific report after execution.

- [ ] Run the implemented lint/type/build, unit, disposable PostgreSQL/pgvector integration, workflow-contract, Playwright and relevant security suites against the complete candidate. A skipped mandatory suite blocks acceptance.
- [ ] Demonstrate all 14 P0 requirements C1–C5, D1–D5 and U1–U4 end to end with synthetic evidence. Verify both query branches are ACTIVE-only and no user/document/chat/webhook bypass exists.
- [ ] Recheck byte-level stream safety, source/citation revocation, duplicate jobs/messages, OCR/conversion failure, malformed reranking and judge failure across real runtime boundaries. No answer before deterministic checks and independent judge PASS.
- [ ] Run the frozen 50-question golden benchmark on the actual configured candidate models/workflows: at least 43/50 correct, 100% valid supporting citations and 0 invented procedural steps. Record per-case judgments and dataset/model/configuration versions.
- [ ] Record first progress, first meaningful validated answer, completion and agreed p50/p95. Assess the under-30-second business goal and 3-second-start/10-second-finish technical targets; progress does not count as answer start. Missed targets remain visible and cannot be silently waived.
- [ ] Verify live-provider entitlement/compatibility and source access with authorized synthetic data; mocked-only evidence cannot close those gates. Before company data, record privacy/residency/no-training approval and applicable provider controls.
- [ ] Confirm isolated backup restore and deployment/rollback evidence still applies to the candidate; rerun affected checks after relevant changes.
- [ ] Confirm pilot/support/launch/rollback owners, sender-domain/account recovery, retention/backup policy and other section 16 decisions are recorded. Recheck original PRD hashes.

## Verification after authorized launch — V02 pilot acceptance

**Status:** NOT RUN. **Prerequisites:** V01 PASS, required manual deployment approval, identified pilot team/owner/date, approved real-data processing and passing post-deployment smoke checks.

- [ ] Run protected production health/functional smoke checks within the authorized scope; confirm current source availability, access controls and safe answer delivery.
- [ ] Observe the pilot against the agreed rubric, latency measures and support process. Record actual problems and re-open relevant feature verification when fixes change behavior.
- [ ] Measure weekly active pilot staff against the agreed eligible pilot roster and observation window; target at least 60%. Owner must define measurement/retention before collection; no analytics dashboard or fourth menu is implied.
- [ ] Record product/QA/security/operations acceptance and unresolved risks with owners. Do not claim universal correctness from benchmark or pilot results.

## Phase 5 — deferred feature backlog & authorized P1 sprints

Only by explicit user authorization, plan and implement P1 sprints without amending the protected PRDs or waiving open P0/`V01` external gates. `C6` thumbs feedback, `D6` immutable file replacement/reverification, and `U5` password-reset enhancements remain unscheduled P1 backlog; `D7` owner/review metadata and `U6` SSO remain P2. Excluded integrations, AI SOP drafting, formal approval chains, dashboards and native apps remain out of scope.

### S17 — multi-conversation history (reopen, paginate, search, rename, soft-archive)
**Status:** `IMPLEMENTED` (explicitly authorized by user on 28 November 2026, Scope 3; local checks, `next build --webpack`, and Pass 1 QA **PASS** 5/5 findings closed in [S17.md](docs/verification/S17.md); `test:db`, Playwright E2E, hosted CI, Security review, and Pass 2 QA pending before `VERIFIED`). **Depends on:** `S11`, `S13`. **Mapping:** `C7` (P1), preserving `C1`–`C5`, `U4`, `ADR 18/19/20`.

Development scope:
- Add Drizzle migration `0008_chat_conversation_archive.sql` with nullable `archived_at`, active owner index, immutability/no-new-user-turn DB triggers, and least-privilege `GRANT UPDATE (archived_at)` for `sop_runtime` (preserving job/audit history until PRD §16 retention policy is finalized).
- Extend `GET /api/chat/conversations` with keyset cursor pagination (`limit`, `cursor`) and escaped title search (`q`), filtering `archived_at IS NULL`; add owner-scoped `PATCH /api/chat/conversations/[id]` (rename) and `DELETE /api/chat/conversations/[id]` (soft-archive) with CSRF origin checks, rate limits, bounded body parsing, and redacted audit events.
- Add Clinical Precision conversation history rail (desktop) and slide-over drawer (mobile) inside `/chat` without adding a fourth primary menu; support reopen/switch with race-safe SSE/fetch aborting, `New chat`, search, `Load more`, inline rename, soft-archive confirmation, and live citation availability recheck.

Verify after development:
- [ ] One user creates, lists (newest-first with pagination & search), reopens, switches, renames, and soft-archives multiple conversations; archived threads cannot be reopened or appended to.
- [ ] Cross-user list/detail/rename/archive attempts return `404`; deactivated accounts return `401`; CSRF/rate-limit/invalid-input checks fail safely.
- [ ] Switching conversations mid-stream aborts cleanly without cross-conversation message bleed; reopened follow-ups still use fresh `ACTIVE`-only retrieval and mark deleted SOP citations `Source unavailable`.
- [ ] Desktop & `320px` mobile layouts keep zero horizontal overflow, `>= 44px` interactive targets, keyboard accessibility, XSS-safe titles, and strictly `<= 3` primary nav menus.

### S18 — hide SOP Drafting menu and add Admin-only Chat Log
**Status:** `IMPLEMENTED` (explicitly requested by user on 2 December 2026; local `check:prd`, `lint`, `typecheck`, `npm test` 31/31 files / 208/208 tests, `next build --webpack`, Pass 1 Independent QA **PASS** 6/6 closed, live PG18 `tests/integration/chat-log.test.ts` 3/3 **PASS**, and live Playwright `tests/e2e/chat-log.spec.ts` 1/1 **PASS** in [S18.md](docs/verification/S18.md); hosted CI, Security review, and Pass 2 QA pending before `VERIFIED`). **Depends on:** `S11`, `S12`, `S13`. **Spec:** [chat-log-enhancement-prd.md](docs/chat-log-enhancement-prd.md). **Mapping:** `ENH-NAV-1/2`, `ENH-CL-1`–`ENH-CL-8`, preserving `U4`, `C1`–`C5`, `ADR 18/20`.

Development scope:
- **Navigation (`ENH-NAV-1/2`):** Hide `SOP Drafting` from primary desktop/mobile navigation and remove sidebar draft-count subscription in `AppShell`; add Admin-only `Chat Log` (`/chat-log`) with `PixelChatLogIcon` after `User Management`. Staff strictly sees `Chat` and `SOP Documents`.
- **Backend APIs (`ENH-CL-1`–`ENH-CL-7`, zero migration):** Add `src/server/chat/log-contracts.ts`, `log-service.ts`, `log-http.ts`, and `GET /api/chat-log` + `GET /api/chat-log/export` backed by existing `app.chat_messages`, `app.chat_message_sources`, `app.auth_users`, `app.workflow_jobs`, and `app.audit_events`. Enforce `requireCurrentAccount`, `requireRole(actor, "ADMIN")`, transactional `lockCurrentAdmin`, durable rate limits (`chatLogRead` 120/60s, `chatLogExport` 20/60s), strict query/cursor validation, escaped `ILIKE` search, formula-injection-safe RFC 4180 CSV export, `Cache-Control: private, no-store`, and redacted logging/auditing (zero prompts/answers/search queries logged).
- **Frontend UI (`ENH-CL-1`–`ENH-CL-8`):** Build `/chat-log` (`ChatLogPanel` + typed Zod client) with live summary subtitle (`N questions · X answered · Y without an SOP`), `Search questions or people`, `Export CSV >`, segmented filter tabs (`All`, `Answered`, `No SOP found` with count badges), expandable rows (`TIME`, `ASKED BY`, `QUESTION`, `RESULT`, `SOURCE`) with the `ANSWER GIVEN` drawer, keyset `Load more` pagination, and explicit `Admin access required.` guard for Staff.
- **Tests:** Update `tests/unit/shell.test.ts` and add `tests/unit/chat-log.test.ts` (RBAC 401/403, strict query/cursor validation, CSV formula neutralization, timestamp formatting); add live DB integration (`tests/integration/chat-log.test.ts`) and browser E2E checks before closing `S18`.

Verify after development:
- [ ] `SOP Drafting` does not appear in desktop or mobile primary navigation for Admin or Staff; `Chat Log` appears exclusively for Admin.
- [ ] Anonymous requests to `/api/chat-log` and `/api/chat-log/export` return `401`; Staff requests return `403`; deactivated/demoted Admin sessions fail immediately via `lockCurrentAdmin`; Staff visiting `/chat-log` sees `Admin access required.`.
- [ ] Admin sees prompts from all users (newest-first) with accurate summary counts, working search (`question`/`name`/`email`), result tabs (`All`/`Answered`/`No SOP found`), expandable `ANSWER GIVEN` + citation provenance, and keyset `Load more` pagination.
- [ ] `Export CSV` downloads a formula-injection-neutralized RFC 4180 CSV (`X-Content-Type-Options: nosniff`, `Cache-Control: private, no-store`) and writes a redacted `chat_log.exported` audit event without prompt/answer/query content.
- [ ] Pass 1 QA, PostgreSQL integration (`test:db`), Playwright E2E (`test:browser`), independent Security review, and hosted CI pass; PRD Section 16 chat privacy/retention approval remains tracked before production real-data rollout.

### S19 — remove Flagged review items panel from verification UI
**Status:** `IMPLEMENTED` (explicitly requested by user on 3 December 2026; local `check:prd`, `lint`, `typecheck`, `npm test` 31/31 files / 208/208 tests, `next build --webpack`, and Pass 1 Independent QA **PASS** 4/4 closed in [S19.md](docs/verification/S19.md); live `test:db`, Playwright `test:browser`, hosted CI, Security review, and Pass 2 QA pending before `VERIFIED`). **Depends on:** `S06`, `S07`. **Spec:** [verification-remove-flagged-items-prd.md](docs/verification-remove-flagged-items-prd.md). **Mapping:** `ENH-VER-1`–`ENH-VER-4`, preserving `D3`, `U4`, `ADR 17`.

Development scope:
- **Verification workspace (`ENH-VER-1`, `ENH-VER-3`):** Remove the `Flagged review items` container (`aria-label="Verification issues"`), issue checkboxes, severity badges, issue codes, and dead client state (`selectedIssueIds`, `toggleIssue`, `severityLabel`, `resolvedIssueIds` submission) from `src/components/verification/review-workspace.tsx`. Preserve PDF/DOCX derivative preview, OCR warning banner, inline numeric/unit & search highlights, explicit confirmation, rejection notes, and Admin approval/rejection/reprocess controls.
- **Document UI copy (`ENH-VER-2`):** Remove orphaned issue-count labels from the Audit history tab (`Issues: X total (Y resolved)`), `src/components/documents/library-panel.tsx` (`X issues`), and `src/components/documents/upload-panel.tsx` (`X review notes`).
- **Zero migration & backward compatibility (`ENH-VER-4`):** Keep `app.sop_verification_issues`, `app.sop_verification_records.issue_summary`, ingestion extraction, deletion cleanup, and backend API DTOs/optional `resolvedIssueIds` intact.
- **Tests:** Update `tests/unit/verification.test.ts` (verify `APPROVE`/`REJECT` contract without `resolvedIssueIds`, backward compatibility with `resolvedIssueIds`, and `splitReviewHighlights`) and `tests/e2e/verification.spec.ts` (align modal upload selectors, assert zero `Flagged review items` / `Verification issues` / `input[id^='issue-']` nodes on rich DOCX, verify cleaned upload/audit/library copy, and confirm DOCX extracted-page/quantity-highlight inspection, approval to `ACTIVE`, and Staff `403` denial).

Verify after development:
- [ ] Rich DOCX and PDF documents on `/documents/[id]/verify` render zero `Flagged review items` panels, `Verification issues` containers, or `input[id^='issue-']` checkboxes.
- [ ] Audit history, SOP Library diagnostics, and Upload status summary show clean page/chunk metadata without orphaned issue/review-note counts.
- [ ] Admin can still preview PDF/DOCX derivatives, search/highlight extracted text, reject with notes, reprocess, and explicitly confirm/approve to `ACTIVE`; Staff/anonymous requests remain denied (`403`/`401`).
- [ ] `check:prd`, `lint`, `typecheck`, `npm test`, `next build --webpack`, Pass 1 QA, and available live verification checks pass with both protected PRDs unchanged.

### S20 — SOP document versioning and replacement (`D6`)
**Status:** `IMPLEMENTED` (explicitly requested by user on 3 December 2026; local `check:prd`, `lint`, `typecheck`, `npm test` 31/31 files / 210/210 tests, `next build --webpack`, and Pass 1 Independent QA **PASS** 5/5 closed in [S20.md](docs/verification/S20.md); live `test:db`, Playwright `test:browser`, hosted CI, Security review, and Pass 2 QA pending before `VERIFIED`). **Depends on:** `S06`, `S07`, `S08`, `S09`. **Spec:** [document-versioning-prd.md](docs/document-versioning-prd.md). **Mapping:** `D6` (`D6-1`–`D6-6`), preserving `C2`–`C5`, `D1`–`D5`, `U4`, `ADR 17`.

Development scope:
- **Database (`D6-1`):** Add Drizzle migration `0009_document_versioning.sql` (`replaces_document_id` on `document_upload_intents`; `version_group_id`, `version_number`, `replaces_document_id`, `superseded_by_document_id`, `superseded_at`, and `SUPERSEDED` status on `sop_documents`; backfill existing rows to `v1`; unique `(version_group_id, version_number)`, one `ACTIVE` per group, and one in-flight draft per group indexes; trigger enforcement preventing `SUPERSEDED` reactivation or out-of-order activation; least-privilege `GRANT UPDATE (superseded_by_document_id, superseded_at)`).
- **Backend services & APIs (`D6-2`–`D6-5`):** Extend `POST /api/documents/upload-init` and finalization (`POST /api/documents/[id]/process`) with optional `replacesDocumentId` (Admin-only, `ACTIVE` target, no concurrent in-flight replacement). Update `verifyDocument` (`APPROVE`) to atomically retire the previous `ACTIVE` version to `SUPERSEDED` and activate the latest version in one transaction; block `verify`/`reprocess`/`replace` on `SUPERSEDED` versions (`409 DOCUMENT_SUPERSEDED`). Update `GET /api/documents` to hide `SUPERSEDED` rows from top-level results while attaching read-only `previousVersions` (ordered newest-first) and Admin `pendingReplacement` metadata. Update `/source` and `/source/content` so Staff can open/download `SUPERSEDED` versions only while their version group has a live `ACTIVE` SOP. Keep both RAG SQL branches and chat citation checks strictly `ACTIVE`-only.
- **Frontend UI (`D6-6`):** Add Admin-only `Update New Version` button (opening the replacement upload modal with `replacesDocumentId`) and the read-only Version History dropdown inside `/documents/[id]/verify` header (with `Inspect`, `Open`, `Download` and zero switch/reactivate controls); keep the read-only Version History dropdown on versioned `/documents` rows for Admin & Staff as well, plus version/replacement/superseded banners in `/documents/[id]/verify`.
- **Tests:** Add/update unit (`tests/unit/documents.test.ts`, `library.test.ts`, `verification.test.ts`, `document-service.test.ts`), DB integration (`tests/integration/versioning.test.ts`), and browser E2E (`tests/e2e/versioning.spec.ts`) tests covering lifecycle, RBAC, trigger enforcement, ACTIVE-only retrieval, and dropdown/update UX.

Verify after development:
- [ ] Admin can click `Update SOP` on an `ACTIVE` SOP to upload v2; v1 remains `ACTIVE` until v2 is manually verified and approved.
- [ ] Approving v2 atomically activates v2 (`ACTIVE`) and retires v1 (`SUPERSEDED`); semantic/keyword retrieval and citations immediately use only v2 and exclude v1.
- [ ] Both Admin and Staff see a single row for the SOP with a read-only version dropdown showing v2 (Active · Latest) and v1 (Previous) with Open/Download and no control or API/DB path to switch back to v1.
- [ ] Staff/anonymous replacement uploads return `403`/`401`; concurrent in-flight replacements return `409`; deleting the active latest version never reactivates any `SUPERSEDED` version and blocks Staff access to its history.
- [ ] `check:prd`, `lint`, `typecheck`, `npm test`, `next build --webpack`, Pass 1 QA, and available live DB/browser checks pass with both protected PRDs unchanged.

### S21 — chat reference attachment (question context only)
**Status:** `IMPLEMENTED` (user-authorized 8 Dec 2026, option "Upload as question context"; local checks PASS; `test:db`, E2E, QA, Security and hosted CI pending). **Mapping:** `ENH-CHAT-REF-1`–`5`, preserving `C2`–`C5`. Details and open gates (company approval for sending attachment text to OpenAI, retention) in [S21.md](docs/verification/S21.md).

### S22 — Office, image and scanned PDF chat attachments
**Status:** `IMPLEMENTED` (user-authorized 9 Dec 2026; user confirmed `gpt-6-luna` for all roles, privacy approval for sending attachment images/text to OpenAI, 5 MB limit, and that files are not kept). **Mapping:** `ENH-CHAT-REF-6`–`9`, preserving `C2`–`C5`. Details in [S22.md](docs/verification/S22.md).

## Requirement map

| Priority | IDs | Sprint / verification mapping |
| --- | --- | --- |
| P0 | C1 | S11/S13; V01 |
| P0 | C2 | S06/S08/S09/S10/S11; V01 |
| P0 | C3 | S07/S10/S11; V01 |
| P0 | C4 | S10/S11; V01 |
| P0 | C5 | S05/S10/S11; V01 |
| P0 | D1 | S04/S07/S13; V01 |
| P0 | D2 | S04/S05; V01 |
| P0 | D3 | S03/S05/S06; V01 |
| P0 | D4 | S08 with S09/S11 regressions; V01 |
| P0 | D5 | S07/S10/S13; V01 |
| P0 | U1 | S12/S13; V01 |
| P0 | U2 | S02/S12; V01 |
| P0 | U3 | S02/S12 with S11 revocation regressions; V01 |
| P0 | U4 | S02/S12/S13 and every protected feature; V01 |
| P1 deferred | C6, C7, D6, U5 | Phase 5; no scheduled sprint |
| P2 deferred | D7, U6 | No implementation milestone authorized |

## Open gates — preserved from technical PRD section 16

| Gate | Owner / required evidence |
| --- | --- |
| Company approval for confidential OpenAI/OCR processing, privacy, residency, and no model training | Product/Security approval and provider controls before real SOPs |
| Pilot team, owner, launch date, document types and languages | Product owner confirmation |
| Cloudflare R2 configuration and object recovery | Selected 21–22 Nov 2026; private config, public URL off/no custom domains, live synthetic object/browser/original-byte checks PASS (disabled dev-domain probe unobserved due expired TLS). Jurisdiction, company policy and object recovery remain open |
| OpenAI balance, exact reranker/answer/judge models and entitlements | Embedding follow-up 22 Nov: `text-embedding-3-small`/1,536 dims verified (`200`, 17 tokens, 1,536 finite values). Balance and reranker/answer/judge choices/access remain open |
| OCR provider, limits and table quality | Temporary local PaddleOCR Docker setup approved 22 Nov; production provider/languages/table acceptance remain open (Google processor/region gates apply if resumed) |
| Queue Mode progress/SSE bridge | RESOLVED by VERIFIED S03 (signed callbacks, durable PG events, bounded Next.js SSE); production load/latency remains later work |
| Scoring rubric and p50/p95 versus latency targets | Product/QA agreement and measurement |
| Chat/audit deletion, retention, backup expiry, Admin MFA | Security/Product policy (proposed 90-day audit / 30-day backup not approved policy) |
| Account recovery and Resend sender domain | Product/Engineering operational decision |
| File/page limits, VPS sizing, worker/OCR concurrency | Load-test evidence (20 MB and 4 vCPU/8 GB are assumptions) |

## Recording progress

Keep `PLANS.md` compact (archive finished sprint narrative in `docs/verification/Sxx.md` and [history.md](docs/verification/history.md)). Record requirement IDs, exact candidate SHAs, commands/results, residual limits, and open gates in `docs/verification/Sxx.md` using [sprint-verification-template.md](docs/sprint-verification-template.md). Keep protected PRDs and baseline hashes unchanged.
