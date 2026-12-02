# End-to-End Retrieval & Chat Turn Flow

This document details the end-to-end architecture, sequential flow, and component interactions across the **Frontend (FE)**, **Backend (Next.js Monolith)**, **n8n Orchestration (Redis Queue Mode)**, **PostgreSQL / pgvector**, and **External AI Providers (LLMs / Embeddings)** for the AI SOP Assistant.

---

## 1. High-Level Architecture Topology

```mermaid
flowchart TD
    subgraph Client["Frontend (Browser / Next.js Client)"]
        UI["Chat Workspace UI"]
        SSEListener["SSE Event Listener<br/>(/api/chat/messages or /api/chat/jobs/:id/events)"]
        CitationViewer["Original SOP Source Viewer<br/>(Short-lived HMAC URL)"]
    end

    subgraph Backend["Next.js Modular Monolith (Backend)"]
        AuthGuard["Auth & RBAC Guard<br/>(Better Auth + lockActiveOwner)"]
        JobManager["Workflow Job Manager<br/>(app.workflow_jobs)"]
        InternalAPI["Internal Chat Callback API<br/>(/api/internal/chat/:jobId/*)"]
        
        subgraph StageHandlers["Chat Turn Stage Handlers"]
            H_Claim["Stage 1: claimChatStage"]
            H_Retrieve["Stage 2: retrieveChatStage"]
            H_Generate["Stage 3: generateChatStage"]
            H_Validate["Stage 4: validateChatStage"]
            H_Fail["Stage 5: failChatStage"]
        end
        
        SSEHub["Durable SSE Event Dispatcher<br/>(app.workflow_job_events)"]
        SourceSigner["HMAC Source Link Signer<br/>(/api/documents/:id/source)"]
    end

    subgraph N8N["n8n Orchestration (Queue Mode)"]
        Webhook["Webhook Trigger<br/>POST /webhook/sop-s11-chat-v1"]
        RedisQ["Redis Work Queue"]
        Worker["n8n Execution Worker"]
    end

    subgraph Database["PostgreSQL 16 + pgvector"]
        JobsTable[("app.workflow_jobs<br/>(state, step, lease)")]
        ArtifactsTable[("app.chat_turn_artifacts<br/>(ephemeral unvalidated draft)")]
        ChunksTable[("app.sop_chunks<br/>(pgvector + GIN tsvector)")]
        MessagesTable[("app.chat_messages<br/>(validated durable history)")]
        NonceTable[("app.workflow_nonce_receipts<br/>(anti-replay tokens)")]
    end

    subgraph AIProviders["External AI Services (OpenAI / Configured LLMs)"]
        QueryRewriter["Query Rewrite Model<br/>(Standalone query)"]
        Embedder["Embedding Model<br/>(text-embedding-3-small)"]
        Reranker["Reranking Model<br/>(Scoring known candidate IDs)"]
        AnswerGen["Answer Generator LLM<br/>(Structured claims & citations)"]
        LLMJudge["Independent LLM Judge<br/>(Adversarial support verification)"]
    end

    subgraph Storage["Private Object Storage (S3 / Cloudflare R2)"]
        SOPStore["Encrypted SOP Documents<br/>(Original PDFs / DOCX derivatives)"]
    end

    %% Client Interactions
    UI -->|"1. POST /api/chat/messages"| AuthGuard
    AuthGuard -->|"2. Create job & emit accepted"| JobManager
    JobManager -->|"3. Signed JWT Dispatch"| Webhook
    UI <-->|"Stream progress events"| SSEListener
    SSEHub -.->|"SSE Frames"| SSEListener
    CitationViewer <-->|"Fetch signed bytes"| SourceSigner
    SourceSigner <-->|"Serve private PDF"| SOPStore

    %% n8n Coordination
    Webhook --> RedisQ
    RedisQ --> Worker
    Worker -->|"Callback JWT (step 1)"| InternalAPI
    Worker -->|"Callback JWT (step 2)"| InternalAPI
    Worker -->|"Callback JWT (step 3)"| InternalAPI
    Worker -->|"Callback JWT (step 4)"| InternalAPI
    Worker -.->|"On timeout/error"| H_Fail

    %% Internal Callbacks Routing
    InternalAPI --> H_Claim
    InternalAPI --> H_Retrieve
    InternalAPI --> H_Generate
    InternalAPI --> H_Validate
    InternalAPI --> H_Fail

    %% Database Operations
    H_Claim <--> JobsTable
    H_Retrieve <--> ChunksTable
    H_Retrieve --> ArtifactsTable
    H_Generate <--> ArtifactsTable
    H_Validate --> MessagesTable
    H_Validate -.->|"Delete ephemeral draft"| ArtifactsTable
    InternalAPI <--> NonceTable

    %% AI Pipeline
    H_Retrieve --> QueryRewriter
    H_Retrieve --> Embedder
    H_Retrieve --> Reranker
    H_Generate --> AnswerGen
    H_Validate --> LLMJudge

    %% SSE Events
    H_Claim --> SSEHub
    H_Retrieve --> SSEHub
    H_Generate --> SSEHub
    H_Validate --> SSEHub
```

---

## 2. End-to-End Sequence Diagram

```mermaid
sequenceDiagram
    autonumber
    actor User as User (Browser FE)
    participant NextChat as Next.js Chat API<br/>(/api/chat/messages)
    participant DB as PostgreSQL + pgvector
    participant N8N as n8n (Queue Mode)
    participant IntAPI as Internal Callback API<br/>(/api/internal/chat)
    participant LLM as External AI Providers<br/>(OpenAI / LLMs)
    participant SSE as SSE Streamer<br/>(/events)
    participant S3 as Storage (R2 / S3)

    %% Step 1: User Request & Dispatch
    Note over User, NextChat: Phase 1: Request & Asynchronous Dispatch
    User->>NextChat: POST /api/chat/messages { conversationId, message, requestKey }
    NextChat->>DB: Verify session, rate limit (60/60s), lockActiveOwner
    NextChat->>DB: INSERT INTO workflow_jobs (state='QUEUED', step=1)
    NextChat->>N8N: POST /webhook/sop-s11-chat-v1 (17-claim RS256 JWT)
    NextChat-->>User: 200 SSE Stream Opened (event: "accepted")

    %% Step 2: n8n Worker Claim
    Note over N8N, IntAPI: Phase 2: Claim Stage (Step 1)
    N8N->>IntAPI: POST /api/internal/chat/:jobId/claim (RS256 JWT)
    IntAPI->>DB: Validate nonce, verify lease, UPDATE workflow_jobs (state='RUNNING', step=1)
    IntAPI->>DB: INSERT workflow_job_events (event: "planning")
    DB-->>SSE: Push "planning" frame
    SSE-->>User: SSE event: "planning"
    IntAPI-->>N8N: 200 { ok: true, terminal: false }

    %% Step 3: Retrieval & Rerank
    Note over N8N, LLM: Phase 3: Hybrid Retrieval & Rerank (Step 2)
    N8N->>IntAPI: POST /api/internal/chat/:jobId/retrieve (RS256 JWT)
    IntAPI->>DB: Verify lease & step=2; fetch recent 6-10 conversation turns
    IntAPI->>LLM: 1. Rewrite conversation history -> standalone search query
    LLM-->>IntAPI: Standalone query string
    IntAPI->>LLM: 2. Generate embedding (text-embedding-3-small)
    LLM-->>IntAPI: Query vector embedding
    par Hybrid Search in PostgreSQL
        IntAPI->>DB: pgvector cosine similarity (<=>) on ACTIVE verified chunks
        IntAPI->>DB: Full-text search (tsvector @@ websearch_to_tsquery) on ACTIVE chunks
    end
    IntAPI->>IntAPI: Reciprocal Rank Fusion (RRF) deduplication (top 10-20 candidates)
    IntAPI->>LLM: 3. Rerank candidate IDs with prompt
    LLM-->>IntAPI: Ordered list of top 4-6 known passage IDs
    IntAPI->>DB: INSERT chat_turn_artifacts (retrievalPayload: passages, standaloneQuery)
    IntAPI->>DB: UPDATE workflow_jobs (step=3, stage='generating')
    IntAPI->>DB: INSERT workflow_job_events (event: "generating")
    DB-->>SSE: Push "generating" frame
    SSE-->>User: SSE event: "generating"
    IntAPI-->>N8N: 200 { ok: true, terminal: false }

    %% Step 4: Answer Generation
    Note over N8N, LLM: Phase 4: Candidate Generation (Step 3)
    N8N->>IntAPI: POST /api/internal/chat/:jobId/generate (RS256 JWT)
    IntAPI->>DB: Verify lease & step=3; read retrievalPayload from chat_turn_artifacts
    IntAPI->>LLM: Generate answer candidate (standalone query + verified passages only)
    alt Insufficient Evidence in Passages
        LLM-->>IntAPI: candidate status: "no_evidence"
        IntAPI->>DB: commitNoEvidenceTurn() -> "No SOP found for this question"
        IntAPI->>DB: UPDATE workflow_jobs (state='COMPLETED', step=5)
        IntAPI->>DB: INSERT workflow_job_events (event: "no_evidence")
        DB-->>SSE: Push "no_evidence" frame
        SSE-->>User: SSE event: "no_evidence" (Exact fallback text)
        IntAPI-->>N8N: 200 { ok: true, terminal: true }
    else Valid Evidence Found
        LLM-->>IntAPI: Structured candidate (claims, procedural steps, citation IDs)
        IntAPI->>DB: UPDATE chat_turn_artifacts (candidatePayload: claims, isProcedural)
        IntAPI->>DB: UPDATE workflow_jobs (step=4, stage='validating')
        IntAPI->>DB: INSERT workflow_job_events (event: "validating")
        DB-->>SSE: Push "validating" frame
        SSE-->>User: SSE event: "validating"
        IntAPI-->>N8N: 200 { ok: true, terminal: false }
    end

    %% Step 5: Validation & LLM Judge
    Note over N8N, LLM: Phase 5: Deterministic Checks & LLM Judge (Step 4)
    N8N->>IntAPI: POST /api/internal/chat/:jobId/validate (RS256 JWT)
    IntAPI->>DB: Verify lease & step=4; read retrievalPayload and candidatePayload
    IntAPI->>IntAPI: Deterministic check: schema, units, numbers, citation ID membership
    alt Deterministic Check Fails
        IntAPI->>DB: commitChatJobFailure("VALIDATION_DETERMINISTIC_FAILED")
        IntAPI-->>N8N: 200 { ok: true, terminal: true }
    else Deterministic Check Passes
        IntAPI->>LLM: Independent LLM Judge: claim-by-claim support verification
        LLM-->>IntAPI: Judge verdict: PASSED (or FAILED)
        alt Judge Rejects Grounding
            IntAPI->>DB: commitNoEvidenceTurn() or commitChatJobFailure()
            IntAPI-->>N8N: 200 { ok: true, terminal: true }
        else Judge Accepts Grounding
            IntAPI->>DB: Re-verify live ACTIVE status of cited SOPs
            IntAPI->>DB: INSERT INTO chat_messages (role='assistant', answer, citations)
            IntAPI->>DB: DELETE FROM chat_turn_artifacts (purge unvalidated drafts)
            IntAPI->>DB: UPDATE workflow_jobs (state='COMPLETED', step=5)
            IntAPI->>DB: INSERT workflow_job_events (event: "completed", payload: answer + citations)
            DB-->>SSE: Push "completed" frame
            SSE-->>User: SSE event: "completed" with validated answer & citations
            IntAPI-->>N8N: 200 { ok: true, terminal: true }
        end
    end

    %% Step 6: User Interacts with Citations
    Note over User, S3: Phase 6: Secure Source Inspection
    User->>NextChat: GET /api/documents/:id/source?page=2&section=3.1
    NextChat->>DB: Verify active session, check document status='ACTIVE'
    NextChat-->>User: 200 { source: { url: "/api/documents/:id/source/content?token=...", ttl: 60s } }
    User->>NextChat: GET /api/documents/:id/source/content?token=...
    NextChat->>NextChat: Verify HMAC signature, expiry (<60s), and account binding
    NextChat->>S3: Stream private document bytes (PDF)
    NextChat-->>User: Binary PDF stream (rendered in side drawer)
```

---

## 3. Core Architectural Guards & Guarantees

| Boundary | Enforcement Mechanism | Security & Integrity Rule |
| :--- | :--- | :--- |
| **Browser $\leftrightarrow$ Backend** | Better Auth session + CSRF origin check + rate limiter (`60/60s`) | No browser client ever speaks directly to n8n, Redis, or external LLMs. |
| **Backend $\leftrightarrow$ n8n** | RS256 asymmetric JWT signing + single-use `jti` in `app.workflow_nonce_receipts` | Dispatches and callbacks cannot be spoofed, tampered with, or replayed. |
| **PostgreSQL Search** | SQL filter `WHERE d.status = 'ACTIVE' AND c.snapshot_id = d.active_snapshot_id` | Never retrieves from unverified, rejected, processing, or deleted SOP snapshots. |
| **Procedural Answers** | Stored in `chat_turn_artifacts` during generation; released only after Step 4 validation | **Zero raw procedural tokens are streamed** before deterministic checks and LLM judge pass. |
| **No-Evidence Fallback** | Hard-coded string: `"No SOP found for this question"` | Emitted with `sources: []` whenever passages lack evidence or judge rejects grounding. |
| **Document Citations** | Backend HMAC-SHA256 tokens (`sourceLinkTtlSeconds = 60`) bound to session `accountId` | No persistent public S3/R2 URLs. Document access expires in 60s and rechecks active status on fetch. |
| **Worker Concurrency** | Row locks (`FOR UPDATE`) + run leases (`runLeaseUntil`) | Prevents duplicate worker execution, race conditions, or zombie lease resurrection. |

---

## 4. End-to-End Data Flow Diagram (DFD)

The following diagram traces the **exact data elements and payloads** as they transform and move between processes and data stores from initial user keystroke to chat completion:

```mermaid
flowchart TD
    %% Entities
    User(["👤 User (Browser)"]):::entity
    LLM(["🤖 External AI / LLMs<br/>(OpenAI / Configured)"]):::entity

    %% Processes
    P1["P1: Ingest & Authorize<br/>(POST /api/chat/messages)"]:::process
    P2["P2: Workflow Dispatcher<br/>(Sign & Trigger)"]:::process
    P3["P3: n8n & Redis Task Queue<br/>(Queue Mode Ticker)"]:::process
    P4["P4: Hybrid Retrieval & Rerank<br/>(retrieveChatStage)"]:::process
    P5["P5: Candidate Generation<br/>(generateChatStage)"]:::process
    P6["P6: Grounding & Validation<br/>(validateChatStage)"]:::process
    P7["P7: SSE Streamer & Delivery<br/>(/api/chat/jobs/:id/events)"]:::process

    %% Data Stores
    D1[("D1: app.chat_messages<br/>(Durable Chat History)")]:::store
    D2[("D2: app.workflow_jobs<br/>(Job State & Leases)")]:::store
    D3[("D3: app.sop_chunks<br/>(Embeddings & SOP Chunks)")]:::store
    D4[("D4: app.chat_turn_artifacts<br/>(Ephemeral Unvalidated Drafts)")]:::store
    D5[("D5: Redis Queue<br/>(Internal n8n Task Queue)")]:::store

    %% Data Flows
    User -->|"1. User Input:<br/>{ question, conversationId, requestKey }<br/>+ Auth Session Cookie"| P1

    P1 -->|"2. Write User Message:<br/>{ id, role: 'user', content: question,<br/>requestKey, ownerId }"| D1

    P1 -->|"3. Initialize Job:<br/>{ id: jobId, state: 'QUEUED',<br/>inputHash: sha256(question), attemptId }"| D2

    D2 -.->|"4. Polled / Triggered Job"| P2

    P2 -->|"5. Empty Payload + Signed JWT Claims:<br/>Body: {}<br/>JWT: { jobId, conversationId, requestKey, attemptId }"| P3

    P3 <-->|"6. Enqueue / Dequeue Task Trigger:<br/>{ executionId, workflow: 's11-chat-v1' }"| D5

    P3 -->|"7. Tick Step 2 Callback:<br/>POST /internal/chat/:jobId/retrieve<br/>Body: {} + Signed Token"| P4

    D1 -.->|"8. Read Recent 6-10 Turns History"| P4

    P4 <-->|"9. Query Rewrite & Embed:<br/>In: question + history<br/>Out: standaloneQuery + vector[1536]"| LLM

    P4 <-->|"10. Hybrid Search (ACTIVE Only):<br/>Query: vector <=> embedding<br/>& tsvector @@ query<br/>Out: candidate passages"| D3

    P4 <-->|"11. Rerank Candidates:<br/>In: standaloneQuery + candidate passages<br/>Out: ordered top passage IDs"| LLM

    P4 -->|"12. Save Retrieval Payload:<br/>{ standaloneQuery, passages: [top 4-6 chunks] }"| D4

    P4 -->|"13. Update Job State:<br/>{ step: 3, stage: 'generating' }"| D2

    P3 -->|"14. Tick Step 3 Callback:<br/>POST /internal/chat/:jobId/generate<br/>Body: {} + Signed Token"| P5

    D4 -.->|"15. Read retrievalPayload"| P5

    P5 <-->|"16. Answer Candidate Generation:<br/>In: standaloneQuery + passages only<br/>Out: { claims, isProcedural, citations }<br/>OR status: 'no_evidence'"| LLM

    P5 -->|"17. Save Candidate Payload:<br/>{ claims, isProcedural, answerModel }"| D4

    P5 -->|"18. Update Job State:<br/>{ step: 4, stage: 'validating' }"| D2

    P3 -->|"19. Tick Step 4 Callback:<br/>POST /internal/chat/:jobId/validate<br/>Body: {} + Signed Token"| P6

    D4 -.->|"20. Read retrievalPayload + candidatePayload"| P6

    P6 <-->|"21. Independent Judge Verification:<br/>In: claim-by-claim text vs passage text<br/>Out: verdict { passed: true/false }"| LLM

    P6 -->|"22. Write Validated Assistant Message:<br/>{ role: 'assistant', content: answerText,<br/>isProcedural, citations, validation: 'PASSED' }"| D1

    P6 -.->|"23. Purge Ephemeral Drafts:<br/>DELETE WHERE jobId = :jobId"| D4

    P6 -->|"24. Mark Job Complete:<br/>{ state: 'COMPLETED', step: 5 }"| D2

    D2 -.->|"25. Listen / Poll Job Events"| P7

    P7 -->|"26. Intermediate SSE Progress:<br/>event: accepted | retrieving | generating | validating"| User

    P7 -->|"27. Final Terminal SSE Message:<br/>event: completed<br/>{ answer, isProcedural, sources: [...] }<br/>-- OR --<br/>event: no_evidence<br/>{ message: 'No SOP found for this question', sources: [] }"| User

    %% Styling
    classDef entity fill:#e0f2fe,stroke:#0369a1,stroke-width:2px,color:#0c4a6e;
    classDef process fill:#fef3c7,stroke:#d97706,stroke-width:2px,color:#78350f;
    classDef store fill:#f1f5f9,stroke:#475569,stroke-width:2px,color:#0f172a;
```

### Detailed Payload Breakdown by Stage

| Stage / Hop | Sender $\rightarrow$ Receiver | Actual Data Transferred | Privacy / Security Rule |
| :--- | :--- | :--- | :--- |
| **1. Submit** | User $\rightarrow$ Next.js | `{ question, conversationId?, requestKey }` | Authenticated via session cookie, max 16 KB, rate limit `60/60s`. |
| **2. Persist User Msg** | Next.js $\rightarrow$ `chat_messages` | `{ id, ownerId, conversationId, role: 'user', content: question, requestKey }` | Stored in PostgreSQL with unique request key constraint. |
| **3. Dispatch** | Next.js $\rightarrow$ n8n Webhook | **Body: `{}`**, Header: `Bearer <RS256_JWT>` with `{ jobId, conversationId, requestKey, attemptId }` | **Zero user text or PII in payload**. Replay-protected nonce. |
| **4. Task Queue** | n8n $\rightarrow$ Redis | Internal execution metadata & trigger state | Redis holds only worker task triggers, never SOP contents. |
| **5. Query Rewrite** | Next.js $\rightarrow$ LLM | Last 6–10 turns + current question | Resolves coreferences into a standalone query. |
| **6. Embedding & Search** | Next.js $\rightarrow$ Embedding & DB | Standalone query $\rightarrow$ vector[1536]; cosine search against `sop_chunks` | Strictly filtered to `status = 'ACTIVE'` chunks only. |
| **7. Rerank** | Next.js $\rightarrow$ LLM | Standalone query + text of candidate passages | Reranker scores and orders known candidate IDs. |
| **8. Candidate Draft** | Next.js $\rightarrow$ LLM $\rightarrow$ `chat_turn_artifacts` | LLM returns `{ claims, isProcedural, citations }` | Stored in ephemeral staging table; **never streamed to user**. |
| **9. LLM Judge** | Next.js $\rightarrow$ Independent LLM | Claim-by-claim assertion vs exact source passages | Adversarial verification: rejects hallucinated numbers, units, or steps. |
| **10. Terminal Commit** | Next.js $\rightarrow$ `chat_messages` & `chat_turn_artifacts` | Commit assistant message to `chat_messages`; **delete** row in `chat_turn_artifacts` | Draft answers are scrubbed immediately upon completion or failure. |
| **11. Final SSE Stream** | Next.js $\rightarrow$ User Browser | `event: completed` `{ answer, isProcedural, sources: [...] }` OR `event: no_evidence` `{ message: 'No SOP found for this question' }` | Procedural text released only after passing all deterministic checks and the LLM judge. |

