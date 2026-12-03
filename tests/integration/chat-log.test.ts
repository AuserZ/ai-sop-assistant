import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CurrentAccount } from "../../src/server/auth/authorization";
import { AuthFailure } from "../../src/server/auth/errors";
import {
  decodeChatLogCursor,
  exportAdminChatLogCsv,
  listAdminChatLog,
  noEvidenceFallbackMessage,
} from "../../src/server/chat";
import { databaseUrl } from "../../src/server/db/config";
import * as schema from "../../src/server/db/schema";
import { deleteDocument } from "../../src/server/documents/service";
import { seedSyntheticAccount, seedSyntheticSession } from "../fixtures/auth";

const connection = postgres(databaseUrl("runtime"), { max: 4 });
const database = drizzle(connection, { schema });

describe("S18 Admin Chat Log PostgreSQL integration (ENH-CL-1..7, U4)", () => {
  const tag = `S18LOG${randomUUID().slice(0, 6).toUpperCase()}`;
  const seededConversationIds: string[] = [];
  const seededUserIds: string[] = [];
  let seededDocId = "";

  let adminAccount: CurrentAccount;
  let staffAccount: CurrentAccount;
  let tempAdminAccount: CurrentAccount;

  beforeAll(async () => {
    const adminBase = await seedSyntheticAccount(
      database,
      "ADMIN",
      `s18-admin-${tag.toLowerCase()}@example.invalid`,
    );
    const staffBase = await seedSyntheticAccount(
      database,
      "STAFF",
      `s18-staff-${tag.toLowerCase()}@example.invalid`,
    );
    const tempAdminBase = await seedSyntheticAccount(
      database,
      "ADMIN",
      `s18-temp-admin-${tag.toLowerCase()}@example.invalid`,
    );

    await database
      .update(schema.authUsers)
      .set({ name: `Rina ${tag}` })
      .where(eq(schema.authUsers.id, adminBase.id));
    await database
      .update(schema.authUsers)
      .set({ name: `Dewi ${tag}` })
      .where(eq(schema.authUsers.id, staffBase.id));

    adminAccount = {
      ...(await seedSyntheticSession(database, adminBase)),
      name: `Rina ${tag}`,
    };
    staffAccount = {
      ...(await seedSyntheticSession(database, staffBase)),
      name: `Dewi ${tag}`,
    };
    tempAdminAccount = await seedSyntheticSession(database, tempAdminBase);
    seededUserIds.push(adminAccount.id, staffAccount.id, tempAdminAccount.id);

    // Seed one synthetic SOP document record for chat_message_sources foreign key provenance.
    const docId = randomUUID();
    seededDocId = docId;
    const sha256 = "a".repeat(64);
    const now = new Date();
    const future = new Date(Date.now() + 3_600_000);
    await database.insert(schema.documentUploadIntents).values({
      id: docId,
      ownerId: adminAccount.id,
      requestKey: randomUUID(),
      inputHash: sha256,
      title: `${tag} Incident & Safety Reporting`,
      fileName: `${tag.toLowerCase()}-incident.pdf`,
      mimeType: "application/pdf",
      sizeBytes: 1024,
      sha256,
      stagingKey: `staging/${docId}.pdf`,
      finalKey: `originals/${docId}.pdf`,
      reservedBytes: 2048,
      state: "ACCEPTED",
      uploadExpiresAt: future,
      expiresAt: future,
    });
    await database.insert(schema.sopDocuments).values({
      id: docId,
      versionGroupId: docId,
      versionNumber: 1,
      title: `${tag} Incident & Safety Reporting`,
      fileName: `${tag.toLowerCase()}-incident.pdf`,
      mimeType: "application/pdf",
      sizeBytes: 1024,
      sha256,
      originalKey: `originals/${docId}.pdf`,
      uploadedBy: adminAccount.id,
      status: "UPLOADED",
    });

    // Seed 4 cross-user chat turns with deterministic timestamps: ANSWERED, NO_SOP, FAILED, PENDING.
    const [staffConv] = await database
      .insert(schema.chatConversations)
      .values({
        ownerId: staffAccount.id,
        title: `${tag} Staff conversation`,
      })
      .returning();
    const [adminConv] = await database
      .insert(schema.chatConversations)
      .values({
        ownerId: adminAccount.id,
        title: `${tag} Admin conversation`,
      })
      .returning();
    seededConversationIds.push(staffConv.id, adminConv.id);

    const t1 = new Date(now.getTime() - 40_000);
    const t2 = new Date(now.getTime() - 30_000);
    const t3 = new Date(now.getTime() - 20_000);
    const t4 = new Date(now.getTime() - 10_000);

    // Turn 1 (Staff): ANSWERED with citation
    const req1 = randomUUID();
    await database.insert(schema.chatMessages).values({
      conversationId: staffConv.id,
      ownerId: staffAccount.id,
      role: "user",
      content: `${tag} A colleague slipped on a wet floor in the warehouse. What do I do?`,
      requestKey: req1,
      validationStatus: "USER_INPUT",
      isProcedural: false,
      createdAt: t1,
    });
    const [assistant1] = await database
      .insert(schema.chatMessages)
      .values({
        conversationId: staffConv.id,
        ownerId: staffAccount.id,
        role: "assistant",
        content: "1. Secure the wet area.\n2. Report the incident immediately.",
        requestKey: req1,
        validationStatus: "PASSED",
        isProcedural: true,
        createdAt: new Date(t1.getTime() + 1000),
      })
      .returning();
    await database.insert(schema.chatMessageSources).values({
      messageId: assistant1.id,
      documentId: docId,
      chunkId: randomUUID(),
      sopTitle: `${tag} Incident & Safety Reporting`,
      sectionPath: "Section 2.1 Warehouse Slips",
      pageStart: 2,
      pageEnd: 2,
      citationOrder: 0,
    });

    // Turn 2 (Admin): NO_SOP with formula-trigger leading character to verify CSV neutralization
    const req2 = randomUUID();
    await database.insert(schema.chatMessages).values({
      conversationId: adminConv.id,
      ownerId: adminAccount.id,
      role: "user",
      content: `=SUM(A1:A2) ${tag} Can we give a 10% loyalty discount?`,
      requestKey: req2,
      validationStatus: "USER_INPUT",
      isProcedural: false,
      createdAt: t2,
    });
    await database.insert(schema.chatMessages).values({
      conversationId: adminConv.id,
      ownerId: adminAccount.id,
      role: "assistant",
      content: noEvidenceFallbackMessage,
      requestKey: req2,
      validationStatus: "NO_EVIDENCE",
      isProcedural: false,
      createdAt: new Date(t2.getTime() + 1000),
    });

    // Turn 3 (Staff): FAILED job (no assistant message)
    const req3 = randomUUID();
    const [failedJob] = await database
      .insert(schema.workflowJobs)
      .values({
        ownerId: staffAccount.id,
        requestKey: req3,
        inputHash: "b".repeat(64),
        kind: "chat_turn",
        conversationId: staffConv.id,
        state: "FAILED",
        stage: "failed",
        errorCode: "CHAT_WORKFLOW_FAILED",
        errorRetryable: true,
        attemptId: randomUUID(),
        attemptNumber: 1,
        dispatchNonce: randomUUID(),
        dispatchCount: 1,
        dispatchNextAt: future,
        attemptDeadline: future,
      })
      .returning();
    await database.insert(schema.chatMessages).values({
      conversationId: staffConv.id,
      ownerId: staffAccount.id,
      role: "user",
      content: `${tag} Failed turn question for 100%_check`,
      requestKey: req3,
      jobId: failedJob.id,
      validationStatus: "USER_INPUT",
      isProcedural: false,
      createdAt: t3,
    });

    // Turn 4 (Staff): PENDING job (no assistant message)
    const req4 = randomUUID();
    const [pendingJob] = await database
      .insert(schema.workflowJobs)
      .values({
        ownerId: staffAccount.id,
        requestKey: req4,
        inputHash: "c".repeat(64),
        kind: "chat_turn",
        conversationId: staffConv.id,
        state: "QUEUED",
        stage: "accepted",
        attemptId: randomUUID(),
        attemptNumber: 1,
        dispatchNonce: randomUUID(),
        dispatchCount: 0,
        dispatchNextAt: future,
        attemptDeadline: future,
      })
      .returning();
    await database.insert(schema.chatMessages).values({
      conversationId: staffConv.id,
      ownerId: staffAccount.id,
      role: "user",
      content: `${tag} In-progress question`,
      requestKey: req4,
      jobId: pendingJob.id,
      validationStatus: "USER_INPUT",
      isProcedural: false,
      createdAt: t4,
    });
  });

  afterAll(async () => {
    try {
      if (seededConversationIds.length > 0) {
        await database
          .delete(schema.workflowJobs)
          .where(inArray(schema.workflowJobs.conversationId, seededConversationIds))
          .catch(() => undefined);
        await database
          .delete(schema.chatConversations)
          .where(inArray(schema.chatConversations.id, seededConversationIds))
          .catch(() => undefined);
      }
      if (seededDocId) {
        await deleteDocument(adminAccount, seededDocId, database).catch(() => undefined);
      }
      if (seededUserIds.length > 0) {
        await database
          .delete(schema.authSessions)
          .where(inArray(schema.authSessions.userId, seededUserIds))
          .catch(() => undefined);
      }
    } finally {
      await connection.end({ timeout: 5 });
    }
  });

  it("returns cross-user prompts newest-first with summary counts, citations, search, result filters, and keyset pagination", async () => {
    const allPage = await listAdminChatLog(adminAccount, {
      database,
      query: tag,
      resultFilter: "ALL",
      limit: 2,
    });

    expect(allPage.summary).toEqual({
      totalQuestions: 4,
      answeredCount: 1,
      noSopCount: 1,
      failedCount: 1,
      pendingCount: 1,
    });
    expect(allPage.entries).toHaveLength(2);
    expect(allPage.entries[0].result).toBe("PENDING");
    expect(allPage.entries[1].result).toBe("FAILED");
    expect(allPage.nextCursor).not.toBeNull();

    const decoded = decodeChatLogCursor(allPage.nextCursor!);
    expect(decoded).not.toBeNull();

    const secondPage = await listAdminChatLog(adminAccount, {
      database,
      query: tag,
      resultFilter: "ALL",
      limit: 2,
      cursor: decoded!,
    });
    expect(secondPage.entries).toHaveLength(2);
    expect(secondPage.entries[0].result).toBe("NO_SOP");
    expect(secondPage.entries[0].askedBy.name).toBe(`Rina ${tag}`);
    expect(secondPage.entries[0].answer).toBe(noEvidenceFallbackMessage);
    expect(secondPage.entries[1].result).toBe("ANSWERED");
    expect(secondPage.entries[1].askedBy.name).toBe(`Dewi ${tag}`);
    expect(secondPage.entries[1].sourceTitles).toEqual([`${tag} Incident & Safety Reporting`]);
    expect(secondPage.entries[1].sources[0]?.section).toBe("Section 2.1 Warehouse Slips");
    expect(secondPage.nextCursor).toBeNull();

    // Result filter keeps summary consistent while filtering entries.
    const answeredOnly = await listAdminChatLog(adminAccount, {
      database,
      query: tag,
      resultFilter: "ANSWERED",
    });
    expect(answeredOnly.summary.totalQuestions).toBe(4);
    expect(answeredOnly.entries).toHaveLength(1);
    expect(answeredOnly.entries[0].result).toBe("ANSWERED");

    const noSopOnly = await listAdminChatLog(adminAccount, {
      database,
      query: tag,
      resultFilter: "NO_SOP",
    });
    expect(noSopOnly.entries).toHaveLength(1);
    expect(noSopOnly.entries[0].result).toBe("NO_SOP");

    // Search matches asker name and escapes SQL ILIKE wildcards (% and _).
    const byName = await listAdminChatLog(adminAccount, {
      database,
      query: `Dewi ${tag}`,
    });
    expect(byName.entries).toHaveLength(3);

    const wildcardEscaped = await listAdminChatLog(adminAccount, {
      database,
      query: `${tag} Failed turn question for 100%_check`,
    });
    expect(wildcardEscaped.entries).toHaveLength(1);
    expect(wildcardEscaped.entries[0].result).toBe("FAILED");
  });

  it("denies STAFF, deactivated Admins, and demoted Admins via server RBAC and lockCurrentAdmin", async () => {
    await expect(
      listAdminChatLog(staffAccount, { database, query: tag }),
    ).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 } satisfies Partial<AuthFailure>);

    await expect(
      exportAdminChatLogCsv(staffAccount, { database, query: tag }),
    ).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 } satisfies Partial<AuthFailure>);

    // Deactivating an Admin triggers auth_users_revoke_sessions and blocks subsequent queries with 401.
    await database
      .update(schema.authUsers)
      .set({ active: false })
      .where(eq(schema.authUsers.id, tempAdminAccount.id));

    await expect(
      listAdminChatLog(tempAdminAccount, { database, query: tag }),
    ).rejects.toMatchObject({ code: "UNAUTHENTICATED", status: 401 } satisfies Partial<AuthFailure>);

    // Reactivating and demoting to STAFF (even with a re-seeded session) fails lockCurrentAdmin with 403.
    await database
      .update(schema.authUsers)
      .set({ active: true, role: "STAFF" })
      .where(eq(schema.authUsers.id, tempAdminAccount.id));
    const staleRoleSession = await seedSyntheticSession(database, {
      id: tempAdminAccount.id,
      email: tempAdminAccount.email,
      role: "ADMIN",
    });

    await expect(
      listAdminChatLog(staleRoleSession, { database, query: tag }),
    ).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 } satisfies Partial<AuthFailure>);
  });

  it("exports neutralized CSV and writes a redacted audit event without prompt or query text", async () => {
    const exported = await exportAdminChatLogCsv(adminAccount, {
      database,
      query: tag,
      resultFilter: "ALL",
    });

    expect(exported.rowCount).toBe(4);
    expect(exported.csv).toContain("Time (UTC),Asked By,Email,Role,Question,Result,Source,Answer Given");
    expect(exported.csv).toContain(`'=SUM(A1:A2) ${tag} Can we give a 10% loyalty discount?`);
    expect(exported.csv).toContain(`${tag} Incident & Safety Reporting`);

    const [audit] = await database
      .select()
      .from(schema.auditEvents)
      .where(
        and(
          eq(schema.auditEvents.actorId, adminAccount.id),
          eq(schema.auditEvents.action, "chat_log.exported"),
        ),
      )
      .orderBy(desc(schema.auditEvents.createdAt))
      .limit(1);

    expect(audit).toBeDefined();
    expect(audit.outcome).toBe("exported");
    expect(audit.metadata).toEqual({
      resultFilter: "ALL",
      hasSearchQuery: true,
      rowCount: 4,
    });
    expect(JSON.stringify(audit.metadata)).not.toContain(tag);
  });
});
