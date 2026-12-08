import { createHash, generateKeyPairSync, randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { databaseUrl } from "../../src/server/db/config";
import * as schema from "../../src/server/db/schema";
import type { CurrentAccount } from "../../src/server/auth/authorization";
import {
  authorizeDocumentSource,
  deleteDocument,
  finalizeDocumentUpload,
  initializeDocumentUpload,
  listDocuments,
  readDocumentSourceContent,
  reconcileDocumentDeletions,
  resolveDocumentCitationAvailability,
} from "../../src/server/documents/service";
import { resolveVerifiedCitations } from "../../src/server/answers/citations";
import type { DocumentStorage, StoredObject } from "../../src/server/documents/storage";
import {
  chunkIngestionStage,
  claimIngestionStage,
  completeIngestionStage,
  embedIngestionStage,
  extractIngestionStage,
} from "../../src/server/ingestion/service";
import {
  ingestionWorkflowVersion,
  type IngestionCallbackClaims,
  type IngestionCallbackPurpose,
} from "../../src/server/jobs/contracts";
import { embedTexts } from "../../src/server/ingestion/embeddings";
import { searchKeywordActiveChunks, searchSemanticActiveChunks } from "../../src/server/retrieval/search";
import { reprocessDocument, verifyDocument } from "../../src/server/verification/service";
import { seedSyntheticAccount, seedSyntheticSession } from "../fixtures/auth";
import { syntheticPdf } from "../fixtures/document-files";

const connection = postgres(databaseUrl("runtime"), { max: 8 });
const database = drizzle(connection, { schema });
const workerEnv = {
  CONVERSION_URL: "http://convert-worker:8092",
  PADDLEOCR_URL: "http://paddleocr:8091",
  SOP_LOCAL_EMBEDDING_FIXTURE_ENABLED: "1",
  AUTH_BASE_URL: "http://127.0.0.1:3000",
};
const dispatchKeys = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});

let adminAccount: CurrentAccount;
let staffAccount: CurrentAccount;

class MemoryStorage implements DocumentStorage {
  objects = new Map<string, StoredObject>();
  async authorizeUpload(object: { mimeType: string; sizeBytes: number; uploadExpiresAt: Date }) {
    return {
      url: "http://127.0.0.1/synthetic-only",
      method: "PUT" as const,
      headers: { "Content-Type": object.mimeType, "If-None-Match": "*" as const },
      sizeBytes: object.sizeBytes,
      expiresAt: object.uploadExpiresAt.toISOString(),
    };
  }
  async read(key: string) {
    return this.objects.get(key) ?? null;
  }
  async create(key: string, object: StoredObject) {
    if (this.objects.has(key)) throw new Error("PreconditionFailed");
    this.objects.set(key, { bytes: Buffer.from(object.bytes), contentType: object.contentType });
  }
  async delete(key: string) {
    this.objects.delete(key);
  }
}

function makeClaims(
  job: typeof schema.workflowJobs.$inferSelect,
  purpose: IngestionCallbackPurpose,
  executionId: string,
): IngestionCallbackClaims {
  const now = Math.floor(Date.now() / 1000);
  return {
    v: 1,
    workflow: ingestionWorkflowVersion,
    jobId: job.id,
    documentId: job.documentId!,
    sourceSha256: job.sourceSha256!,
    pipelineVersion: job.pipelineVersion!,
    attemptId: job.attemptId,
    attemptNumber: job.attemptNumber,
    dispatchNonce: job.dispatchNonce,
    jti: `${job.attemptId}:${executionId}:${purpose}:${randomUUID().slice(0, 8)}`,
    iat: now,
    nbf: now,
    exp: now + 30,
    iss: "sop-n8n",
    aud: "sop-app",
    purpose,
    method: "POST",
    path: `/api/internal/ingestion/${job.id}/${purpose}`,
    executionId,
  };
}

function pdfWorkerFetch(extractedText: string): typeof fetch {
  return vi.fn<typeof fetch>(async (input) => {
    const url = String(input);
    if (url.endsWith("/pdf/inspect-and-extract")) {
      return Response.json({
        result: "PASS",
        pageCount: 1,
        pages: [
          {
            pageIndex: 1,
            nativeText: extractedText,
            imageCount: 0,
            maxImagePixels: 0,
          },
        ],
      });
    }
    throw new Error(`Unexpected worker URL: ${url}`);
  });
}

async function uploadAndExtract(params: {
  storage: MemoryStorage;
  title: string;
  fileName: string;
  bytes: Buffer;
  extractedText: string;
  replacesDocumentId?: string;
}) {
  const sha256 = createHash("sha256").update(params.bytes).digest("hex");
  const init = await initializeDocumentUpload(
    adminAccount,
    {
      requestKey: randomUUID(),
      title: params.title,
      fileName: params.fileName,
      mimeType: "application/pdf",
      sizeBytes: params.bytes.byteLength,
      sha256,
      ...(params.replacesDocumentId ? { replacesDocumentId: params.replacesDocumentId } : {}),
    },
    database,
    params.storage,
    500_000_000,
  );

  const [intent] = await database
    .select()
    .from(schema.documentUploadIntents)
    .where(eq(schema.documentUploadIntents.id, init.document.id));
  params.storage.objects.set(intent.stagingKey, {
    bytes: Buffer.from(params.bytes),
    contentType: "application/pdf",
  });

  const finalized = await finalizeDocumentUpload(adminAccount, init.document.id, database, params.storage);
  const [job] = await database
    .select()
    .from(schema.workflowJobs)
    .where(eq(schema.workflowJobs.documentId, finalized.document.id));
  await database
    .update(schema.workflowJobs)
    .set({ dispatchCount: 1 })
    .where(eq(schema.workflowJobs.id, job.id));
  const [dispatched] = await database
    .select()
    .from(schema.workflowJobs)
    .where(eq(schema.workflowJobs.id, job.id));

  const execId = `exec-s20-${randomUUID().slice(0, 8)}`;
  const claimed = await claimIngestionStage(makeClaims(dispatched, "claim", execId), {
    database,
    privateKey: dispatchKeys.privateKey,
  });
  await extractIngestionStage(makeClaims(dispatched, "extract", execId), claimed.fileRefToken, {
    database,
    storage: params.storage,
    fetchImpl: pdfWorkerFetch(params.extractedText),
    env: workerEnv,
    privateKey: dispatchKeys.privateKey,
  });
  await chunkIngestionStage(makeClaims(dispatched, "chunk", execId), { database });
  await embedIngestionStage(makeClaims(dispatched, "embed", execId), {
    database,
    env: workerEnv,
  });
  await completeIngestionStage(makeClaims(dispatched, "complete", execId), { database });

  const [doc] = await database
    .select()
    .from(schema.sopDocuments)
    .where(eq(schema.sopDocuments.id, finalized.document.id));
  return doc;
}

async function approveDocument(doc: typeof schema.sopDocuments.$inferSelect) {
  return verifyDocument(
    adminAccount,
    doc.id,
    {
      decision: "APPROVE",
      expectedSha256: doc.sha256,
      expectedJobId: doc.processedJobId!,
      expectedPipelineVersion: doc.processedPipelineVersion!,
      expectedAttemptId: doc.processedAttemptId!,
      explicitConfirmation: true,
    },
    database,
  );
}

beforeAll(async () => {
  adminAccount = await seedSyntheticSession(database, await seedSyntheticAccount(database, "ADMIN"));
  staffAccount = await seedSyntheticSession(database, await seedSyntheticAccount(database, "STAFF"));
});

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(async () => {
  await connection.end();
});

describe("S20/D6 SOP document versioning, atomic replacement switchover, and no-rollback enforcement", () => {
  it("replaces an ACTIVE SOP atomically, excludes SUPERSEDED versions from RAG, blocks reactivation at service and DB trigger levels, and exposes read-only version history", async () => {
    const storage = new MemoryStorage();
    const tag = `S20-${randomUUID().slice(0, 8)}`;
    const title = `${tag} SOP Handling Customer`;

    // 1. Upload and activate v1.
    const v1Bytes = syntheticPdf(1024);
    const v1Doc = await uploadAndExtract({
      storage,
      title,
      fileName: "sop-handling-customer-v1.pdf",
      bytes: v1Bytes,
      extractedText: `Section 1 ${tag} Escalation\n1. Reply within 24 hours with token ${tag}V1ONLY.`,
    });
    expect(v1Doc.versionNumber).toBe(1);
    expect(v1Doc.versionGroupId).toBe(v1Doc.id);
    await approveDocument(v1Doc);

    // 2. Staff cannot initiate a replacement upload (403).
    const v2Bytes = syntheticPdf(1088);
    await expect(
      initializeDocumentUpload(
        staffAccount,
        {
          requestKey: randomUUID(),
          title,
          fileName: "sop-handling-customer-v2.pdf",
          mimeType: "application/pdf",
          sizeBytes: v2Bytes.byteLength,
          sha256: createHash("sha256").update(v2Bytes).digest("hex"),
          replacesDocumentId: v1Doc.id,
        },
        database,
        storage,
        500_000_000,
      ),
    ).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });

    // 3. Admin uploads v2 replacing v1; while v2 is PENDING_VERIFICATION, v1 remains ACTIVE.
    const v2Doc = await uploadAndExtract({
      storage,
      title,
      fileName: "sop-handling-customer-v2.pdf",
      bytes: v2Bytes,
      extractedText: `Section 1 ${tag} Escalation\n1. Reply within 4 hours with token ${tag}V2LATEST.`,
      replacesDocumentId: v1Doc.id,
    });
    expect(v2Doc.versionGroupId).toBe(v1Doc.id);
    expect(v2Doc.versionNumber).toBe(2);
    expect(v2Doc.replacesDocumentId).toBe(v1Doc.id);
    expect(v2Doc.status).toBe("PENDING_VERIFICATION");

    // Concurrent second replacement while v2 is in-flight fails closed with 409 REPLACEMENT_ALREADY_PENDING.
    await expect(
      initializeDocumentUpload(
        adminAccount,
        {
          requestKey: randomUUID(),
          title,
          fileName: "sop-handling-customer-v3-conflict.pdf",
          mimeType: "application/pdf",
          sizeBytes: v2Bytes.byteLength,
          sha256: createHash("sha256").update(v2Bytes).digest("hex"),
          replacesDocumentId: v1Doc.id,
        },
        database,
        storage,
        500_000_000,
      ),
    ).rejects.toMatchObject({ code: "REPLACEMENT_ALREADY_PENDING", status: 409 });

    // While v2 is still pending, Staff sees ONLY v1 ACTIVE (never pending v2), and Admin sees pendingReplacement on v1.
    const staffBeforeApprove = await listDocuments(staffAccount, { q: tag }, database);
    expect(staffBeforeApprove.items).toHaveLength(1);
    expect(staffBeforeApprove.items[0]?.id).toBe(v1Doc.id);
    expect(staffBeforeApprove.items[0]?.previousVersions).toEqual([]);

    const adminBeforeApprove = await listDocuments(adminAccount, { q: tag }, database);
    const adminV1Row = adminBeforeApprove.items.find((item) => item.id === v1Doc.id);
    expect(adminV1Row?.pendingReplacement).toEqual({
      id: v2Doc.id,
      versionNumber: 2,
      status: "PENDING_VERIFICATION",
    });

    // 4. Capture v1's active passage snapshot before supersession so we can verify D6-4 mid-flight revocation.
    const v1ActiveHits = await searchKeywordActiveChunks(`${tag}V1ONLY`, { database });
    expect(v1ActiveHits).toHaveLength(1);
    const v1CapturedPassage = {
      ...v1ActiveHits[0]!,
      semanticRank: null,
      rrfScore: 1,
      rerankScore: 1,
    };

    // Admin approves v2 -> atomically activates v2 and supersedes v1.
    const approvedV2 = await approveDocument(v2Doc);
    expect(approvedV2.document.status).toBe("ACTIVE");
    expect(approvedV2.document.versionNumber).toBe(2);

    // D6-4: In-flight chat turn citing v1 fails closed with SOURCE_ELIGIBILITY_REVOKED once v1 is SUPERSEDED.
    const midFlightCitationCheck = await resolveVerifiedCitations(
      [{ text: "Reply within 24 hours.", stepNumber: 1, chunkIds: [v1CapturedPassage.chunkId] }],
      [v1CapturedPassage],
      { database },
    );
    expect(midFlightCitationCheck).toEqual({ ok: false, reason: "SOURCE_ELIGIBILITY_REVOKED" });

    const [v1After] = await database
      .select()
      .from(schema.sopDocuments)
      .where(eq(schema.sopDocuments.id, v1Doc.id));
    expect(v1After.status).toBe("SUPERSEDED");
    expect(v1After.supersededByDocumentId).toBe(v2Doc.id);
    expect(v1After.supersededAt).not.toBeNull();
    expect(v1After.activeJobId).toBeNull();

    // 5. Audit event recorded for supersession.
    const [supersededAudit] = await database
      .select()
      .from(schema.auditEvents)
      .where(
        and(
          eq(schema.auditEvents.action, "document.version_superseded"),
          eq(schema.auditEvents.targetId, v1Doc.id),
        ),
      );
    expect(supersededAudit?.outcome).toBe("superseded");

    // 6. Both RAG SQL branches return ONLY v2 and completely exclude SUPERSEDED v1.
    // The hyphenated tag tokenizes to `s20 | <uuid>v1only` (OR), so ACTIVE v2 legitimately matches `s20`.
    const v1KeywordHits = await searchKeywordActiveChunks(`${tag}V1ONLY`, { database });
    expect(v1KeywordHits.some((hit) => hit.documentId === v1Doc.id)).toBe(false);
    expect(v1KeywordHits.some((hit) => hit.text.includes(`${tag}V1ONLY`))).toBe(false);
    const v2KeywordHits = await searchKeywordActiveChunks(`${tag}V2LATEST`, { database });
    expect(v2KeywordHits.some((hit) => hit.documentId === v2Doc.id)).toBe(true);
    expect(v2KeywordHits.some((hit) => hit.documentId === v1Doc.id)).toBe(false);

    const { vectors } = await embedTexts([`${tag}V1ONLY Reply within 24 hours`], { env: workerEnv });
    const semanticHits = await searchSemanticActiveChunks(vectors[0]!, { database, limit: 20 });
    expect(semanticHits.some((hit) => hit.documentId === v1Doc.id)).toBe(false);

    // Historical chat citation availability marks SUPERSEDED v1 as unavailable (PRD §5).
    expect(await resolveDocumentCitationAvailability(staffAccount, v1Doc.id, database)).toEqual({
      available: false,
      documentId: v1Doc.id,
      reason: "UNAVAILABLE",
    });
    expect(await resolveDocumentCitationAvailability(staffAccount, v2Doc.id, database)).toMatchObject({
      available: true,
      documentId: v2Doc.id,
      status: "ACTIVE",
    });

    // 7. Cannot switch back to or modify SUPERSEDED v1 (service AND PostgreSQL trigger).
    await expect(
      verifyDocument(
        adminAccount,
        v1Doc.id,
        {
          decision: "APPROVE",
          expectedSha256: v1After.sha256,
          expectedJobId: v1After.processedJobId!,
          expectedPipelineVersion: v1After.processedPipelineVersion!,
          expectedAttemptId: v1After.processedAttemptId!,
          explicitConfirmation: true,
        },
        database,
      ),
    ).rejects.toMatchObject({ code: "DOCUMENT_SUPERSEDED", status: 409 });

    await expect(
      reprocessDocument(adminAccount, v1Doc.id, { expectedSha256: v1After.sha256 }, database),
    ).rejects.toMatchObject({ code: "DOCUMENT_SUPERSEDED", status: 409 });

    await expect(
      initializeDocumentUpload(
        adminAccount,
        {
          requestKey: randomUUID(),
          title,
          fileName: "replace-old-v1.pdf",
          mimeType: "application/pdf",
          sizeBytes: v2Bytes.byteLength,
          sha256: createHash("sha256").update(v2Bytes).digest("hex"),
          replacesDocumentId: v1Doc.id,
        },
        database,
        storage,
        500_000_000,
      ),
    ).rejects.toMatchObject({ code: "DOCUMENT_NOT_ACTIVE_FOR_REPLACEMENT", status: 409 });

    await expect(
      connection`
        update app.sop_documents
           set status = 'ACTIVE',
               active_job_id = processed_job_id,
               active_pipeline_version = processed_pipeline_version,
               active_attempt_id = processed_attempt_id,
               superseded_by_document_id = null,
               superseded_at = null
         where id = ${v1Doc.id}
      `,
    ).rejects.toMatchObject({ code: "23514" });

    // Q-S20-3 & least-privilege grant checks: sop_runtime cannot alter version lineage or DELETE SUPERSEDED chunks.
    await expect(
      connection`update app.sop_documents set version_number = 99 where id = ${v1Doc.id}`,
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      connection`delete from app.sop_chunks where document_id = ${v1Doc.id}`,
    ).rejects.toMatchObject({ code: "23514" });

    // 8. Library hides SUPERSEDED rows from top-level and exposes previousVersions newest-first to both Admin and Staff.
    const staffAfterApprove = await listDocuments(staffAccount, { q: tag }, database);
    expect(staffAfterApprove.items).toHaveLength(1);
    expect(staffAfterApprove.items[0]?.id).toBe(v2Doc.id);
    expect(staffAfterApprove.items[0]?.versionNumber).toBe(2);
    expect(staffAfterApprove.items[0]?.previousVersions).toHaveLength(1);
    expect(staffAfterApprove.items[0]?.previousVersions[0]).toMatchObject({
      id: v1Doc.id,
      versionNumber: 1,
      status: "SUPERSEDED",
    });

    const adminAfterApprove = await listDocuments(adminAccount, { q: tag }, database);
    expect(adminAfterApprove.items).toHaveLength(1);
    expect(adminAfterApprove.items[0]?.id).toBe(v2Doc.id);
    expect(adminAfterApprove.items[0]?.previousVersions).toHaveLength(1);

    // 9. Staff can open/download SUPERSEDED v1 while v2 is ACTIVE.
    const v1Source = await authorizeDocumentSource(
      staffAccount,
      v1Doc.id,
      { disposition: "attachment" },
      database,
    );
    const v1Token = new URL(`http://127.0.0.1${v1Source.source.url}`).searchParams.get("token")!;
    const v1Content = await readDocumentSourceContent(
      staffAccount,
      v1Doc.id,
      { token: v1Token },
      database,
      storage,
    );
    expect(v1Content.bytes.equals(v1Bytes)).toBe(true);

    // 10. Rejected v3 leaves v2 ACTIVE and allows uploading v4 -> v4 replaces v2 -> previousVersions is [v2, v1].
    const v3Bytes = syntheticPdf(1152);
    const v3Doc = await uploadAndExtract({
      storage,
      title,
      fileName: "sop-handling-customer-v3-bad.pdf",
      bytes: v3Bytes,
      extractedText: `Section 1 ${tag} Bad OCR draft`,
      replacesDocumentId: v2Doc.id,
    });
    expect(v3Doc.versionNumber).toBe(3);
    await verifyDocument(
      adminAccount,
      v3Doc.id,
      {
        decision: "REJECT",
        expectedSha256: v3Doc.sha256,
        expectedJobId: v3Doc.processedJobId!,
        expectedPipelineVersion: v3Doc.processedPipelineVersion!,
        expectedAttemptId: v3Doc.processedAttemptId!,
        explicitConfirmation: true,
        notes: "Rejected synthetic draft to verify v2 remains active.",
      },
      database,
    );

    const v4Bytes = syntheticPdf(1216);
    const v4Doc = await uploadAndExtract({
      storage,
      title,
      fileName: "sop-handling-customer-v4.pdf",
      bytes: v4Bytes,
      extractedText: `Section 1 ${tag} Final v4\n1. Reply within 2 hours.`,
      replacesDocumentId: v2Doc.id,
    });
    expect(v4Doc.versionNumber).toBe(4);
    await approveDocument(v4Doc);

    const staffAfterV4 = await listDocuments(staffAccount, { q: tag }, database);
    expect(staffAfterV4.items).toHaveLength(1);
    expect(staffAfterV4.items[0]?.id).toBe(v4Doc.id);
    expect(staffAfterV4.items[0]?.previousVersions.map((item) => item.versionNumber)).toEqual([2, 1]);

    // 11. Deleting active v4 NEVER reactivates v2 or v1 and immediately revokes Staff source access to SUPERSEDED versions.
    await deleteDocument(adminAccount, v4Doc.id, database);
    const [v2AfterDelete] = await database
      .select({ status: schema.sopDocuments.status })
      .from(schema.sopDocuments)
      .where(eq(schema.sopDocuments.id, v2Doc.id));
    expect(v2AfterDelete.status).toBe("SUPERSEDED");

    const staffAfterDelete = await listDocuments(staffAccount, { q: tag }, database);
    expect(staffAfterDelete.items).toHaveLength(0);

    await expect(
      authorizeDocumentSource(staffAccount, v1Doc.id, { disposition: "inline" }, database),
    ).rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });
    await expect(
      readDocumentSourceContent(staffAccount, v1Doc.id, { token: v1Token }, database, storage),
    ).rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });

    // 12. Admin can explicitly delete a SUPERSEDED version and reconcile its artifacts while preserving lineage metadata.
    const deletedV1 = await deleteDocument(adminAccount, v1Doc.id, database);
    expect(deletedV1.document.status).toBe("DELETED");
    const cleanup = await reconcileDocumentDeletions(database, storage, { documentIds: [v1Doc.id] });
    expect(cleanup.completed).toBe(1);
    const [v1Tombstone] = await database
      .select({
        status: schema.sopDocuments.status,
        supersededByDocumentId: schema.sopDocuments.supersededByDocumentId,
        supersededAt: schema.sopDocuments.supersededAt,
      })
      .from(schema.sopDocuments)
      .where(eq(schema.sopDocuments.id, v1Doc.id));
    expect(v1Tombstone.status).toBe("DELETED");
    expect(v1Tombstone.supersededByDocumentId).toBe(v2Doc.id);
    expect(v1Tombstone.supersededAt).not.toBeNull();
  });
});
