import { and, asc, desc, eq, inArray, isNull, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import {
  lockCurrentAdmin,
  requireRole,
  type AuthTransaction,
  type CurrentAccount,
} from "../auth/authorization";
import { AuthFailure } from "../auth/errors";
import { getDatabase } from "../db/client";
import {
  auditEvents,
  authUsers,
  chatMessageSources,
  chatMessages,
  workflowJobs,
} from "../db/schema";
import type { JobDatabase } from "../jobs/service";
import { logEvent } from "../observability";
import {
  chatLogBounds,
  encodeChatLogCursor,
  formatChatLogCsv,
  normalizeChatLogSearch,
  type ChatLogCursor,
  type ChatLogEntryDto,
  type ChatLogEntryResult,
  type ChatLogResponseDto,
  type ChatLogResultFilter,
  type ChatLogSourceDto,
  type ChatLogSummaryDto,
} from "./log-contracts";

const assistantMessages = alias(chatMessages, "assistant_msg");

function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

function resolveEntryResult(
  assistantValidationStatus: "USER_INPUT" | "PASSED" | "NO_EVIDENCE" | null,
  jobState: "QUEUED" | "RUNNING" | "COMPLETED" | "FAILED" | "WAITING_FOR_PIPELINE" | null,
): ChatLogEntryResult {
  if (assistantValidationStatus === "PASSED") return "ANSWERED";
  if (assistantValidationStatus === "NO_EVIDENCE") return "NO_SOP";
  if (jobState === "FAILED") return "FAILED";
  return "PENDING";
}

function buildSearchCondition(query: string): SQL | null {
  if (query.length === 0) return null;
  const pattern = `%${escapeLikePattern(query)}%`;
  return sql`(${chatMessages.content} ilike ${pattern} escape '\\' or ${authUsers.name} ilike ${pattern} escape '\\' or ${authUsers.email} ilike ${pattern} escape '\\')`;
}

function buildResultCondition(resultFilter: ChatLogResultFilter): SQL | null {
  if (resultFilter === "ANSWERED") {
    return eq(assistantMessages.validationStatus, "PASSED");
  }
  if (resultFilter === "NO_SOP") {
    return eq(assistantMessages.validationStatus, "NO_EVIDENCE");
  }
  return null;
}

async function queryChatLogEntries(
  transaction: AuthTransaction,
  options: {
    query: string;
    resultFilter: ChatLogResultFilter;
    limit: number;
    cursor?: ChatLogCursor;
  },
): Promise<{ entries: ChatLogEntryDto[]; nextCursor: string | null }> {
  const conditions: SQL[] = [eq(chatMessages.role, "user")];
  const searchCondition = buildSearchCondition(options.query);
  if (searchCondition) conditions.push(searchCondition);

  const resultCondition = buildResultCondition(options.resultFilter);
  if (resultCondition) conditions.push(resultCondition);

  if (options.cursor) {
    conditions.push(
      sql`(${chatMessages.createdAt}, ${chatMessages.id}) < (${options.cursor.createdAt}::timestamptz, ${options.cursor.id}::uuid)`,
    );
  }

  const rows = await transaction
    .select({
      id: chatMessages.id,
      conversationId: chatMessages.conversationId,
      askedAt: chatMessages.createdAt,
      cursorCreatedAt: sql<string>`to_char(${chatMessages.createdAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
      question: chatMessages.content,
      askedById: authUsers.id,
      askedByName: authUsers.name,
      askedByEmail: authUsers.email,
      askedByRole: authUsers.role,
      assistantId: assistantMessages.id,
      assistantContent: assistantMessages.content,
      assistantValidationStatus: assistantMessages.validationStatus,
      jobState: workflowJobs.state,
    })
    .from(chatMessages)
    .innerJoin(authUsers, eq(authUsers.id, chatMessages.ownerId))
    .leftJoin(
      assistantMessages,
      and(
        eq(assistantMessages.ownerId, chatMessages.ownerId),
        eq(assistantMessages.requestKey, chatMessages.requestKey),
        eq(assistantMessages.role, "assistant"),
      ),
    )
    .leftJoin(workflowJobs, eq(workflowJobs.id, chatMessages.jobId))
    .where(and(...conditions))
    .orderBy(desc(chatMessages.createdAt), desc(chatMessages.id))
    .limit(options.limit + 1);

  const hasMore = rows.length > options.limit;
  const pageRows = hasMore ? rows.slice(0, options.limit) : rows;
  const lastRow = pageRows[pageRows.length - 1];

  const passedAssistantIds = pageRows
    .filter((row) => row.assistantId !== null && row.assistantValidationStatus === "PASSED")
    .map((row) => row.assistantId as string);

  const sourcesByMessageId = new Map<string, ChatLogSourceDto[]>();
  const sourceTitlesByMessageId = new Map<string, string[]>();

  if (passedAssistantIds.length > 0) {
    const sourceRows = await transaction
      .select({
        messageId: chatMessageSources.messageId,
        documentId: chatMessageSources.documentId,
        sopTitle: chatMessageSources.sopTitle,
        sectionPath: chatMessageSources.sectionPath,
        pageStart: chatMessageSources.pageStart,
        pageEnd: chatMessageSources.pageEnd,
      })
      .from(chatMessageSources)
      .where(inArray(chatMessageSources.messageId, passedAssistantIds))
      .orderBy(asc(chatMessageSources.citationOrder));

    for (const source of sourceRows) {
      const list = sourcesByMessageId.get(source.messageId) ?? [];
      list.push({
        documentId: source.documentId,
        sopTitle: source.sopTitle,
        section: source.sectionPath,
        pageStart: source.pageStart,
        pageEnd: source.pageEnd,
      });
      sourcesByMessageId.set(source.messageId, list);

      const titles = sourceTitlesByMessageId.get(source.messageId) ?? [];
      if (!titles.includes(source.sopTitle)) {
        titles.push(source.sopTitle);
        sourceTitlesByMessageId.set(source.messageId, titles);
      }
    }
  }

  const entries: ChatLogEntryDto[] = pageRows.map((row) => {
    const result = resolveEntryResult(row.assistantValidationStatus, row.jobState);
    const sources = row.assistantId ? (sourcesByMessageId.get(row.assistantId) ?? []) : [];
    const sourceTitles = row.assistantId
      ? (sourceTitlesByMessageId.get(row.assistantId) ?? [])
      : [];

    return {
      id: row.id,
      conversationId: row.conversationId,
      askedAt: row.askedAt.toISOString(),
      askedBy: {
        id: row.askedById,
        name: row.askedByName,
        email: row.askedByEmail,
        role: row.askedByRole,
      },
      question: row.question,
      result,
      answer: row.assistantContent ?? null,
      sourceTitles,
      sources,
    };
  });

  return {
    entries,
    nextCursor:
      hasMore && lastRow
        ? encodeChatLogCursor({ createdAt: lastRow.cursorCreatedAt, id: lastRow.id })
        : null,
  };
}

async function queryChatLogSummary(
  transaction: AuthTransaction,
  query: string,
): Promise<ChatLogSummaryDto> {
  const conditions: SQL[] = [eq(chatMessages.role, "user")];
  const searchCondition = buildSearchCondition(query);
  if (searchCondition) conditions.push(searchCondition);

  const [counts] = await transaction
    .select({
      totalQuestions: sql<number>`count(*)::int`,
      answeredCount: sql<number>`count(*) filter (where ${assistantMessages.validationStatus} = 'PASSED')::int`,
      noSopCount: sql<number>`count(*) filter (where ${assistantMessages.validationStatus} = 'NO_EVIDENCE')::int`,
      failedCount: sql<number>`count(*) filter (where ${isNull(assistantMessages.id)} and ${workflowJobs.state} = 'FAILED')::int`,
      pendingCount: sql<number>`count(*) filter (where ${isNull(assistantMessages.id)} and (${workflowJobs.state} is null or ${workflowJobs.state} <> 'FAILED'))::int`,
    })
    .from(chatMessages)
    .innerJoin(authUsers, eq(authUsers.id, chatMessages.ownerId))
    .leftJoin(
      assistantMessages,
      and(
        eq(assistantMessages.ownerId, chatMessages.ownerId),
        eq(assistantMessages.requestKey, chatMessages.requestKey),
        eq(assistantMessages.role, "assistant"),
      ),
    )
    .leftJoin(workflowJobs, eq(workflowJobs.id, chatMessages.jobId))
    .where(and(...conditions));

  return {
    totalQuestions: counts?.totalQuestions ?? 0,
    answeredCount: counts?.answeredCount ?? 0,
    noSopCount: counts?.noSopCount ?? 0,
    failedCount: counts?.failedCount ?? 0,
    pendingCount: counts?.pendingCount ?? 0,
  };
}

export async function listAdminChatLog(
  actor: CurrentAccount,
  options: {
    database?: JobDatabase;
    query?: string;
    resultFilter?: ChatLogResultFilter;
    limit?: number;
    cursor?: ChatLogCursor;
  } = {},
): Promise<ChatLogResponseDto> {
  requireRole(actor, "ADMIN");
  let normalizedQuery: string;
  try {
    normalizedQuery = normalizeChatLogSearch(options.query);
  } catch {
    throw new AuthFailure("INVALID_INPUT", 400);
  }

  const resultFilter: ChatLogResultFilter = options.resultFilter ?? "ALL";
  const limit = Math.max(
    1,
    Math.min(options.limit ?? chatLogBounds.defaultLimit, chatLogBounds.maximumLimit),
  );
  const database = options.database ?? getDatabase();

  const response = await database.transaction(async (transaction) => {
    await lockCurrentAdmin(actor, transaction);
    const summary = await queryChatLogSummary(transaction, normalizedQuery);
    const page = await queryChatLogEntries(transaction, {
      query: normalizedQuery,
      resultFilter,
      limit,
      cursor: options.cursor,
    });
    return {
      entries: page.entries,
      summary,
      nextCursor: page.nextCursor,
    };
  });

  logEvent("info", "chat_log.listed", {
    resultFilter,
    hasSearchQuery: normalizedQuery.length > 0,
    rowCount: response.entries.length,
  });

  return response;
}

export async function exportAdminChatLogCsv(
  actor: CurrentAccount,
  options: {
    database?: JobDatabase;
    query?: string;
    resultFilter?: ChatLogResultFilter;
  } = {},
): Promise<{ csv: string; rowCount: number }> {
  requireRole(actor, "ADMIN");
  let normalizedQuery: string;
  try {
    normalizedQuery = normalizeChatLogSearch(options.query);
  } catch {
    throw new AuthFailure("INVALID_INPUT", 400);
  }

  const resultFilter: ChatLogResultFilter = options.resultFilter ?? "ALL";
  const database = options.database ?? getDatabase();

  const exported = await database.transaction(async (transaction) => {
    await lockCurrentAdmin(actor, transaction);
    const page = await queryChatLogEntries(transaction, {
      query: normalizedQuery,
      resultFilter,
      limit: chatLogBounds.maximumExportRows,
    });
    const csv = formatChatLogCsv(page.entries);

    await transaction.insert(auditEvents).values({
      actorId: actor.id,
      action: "chat_log.exported",
      targetId: null,
      outcome: "exported",
      metadata: {
        resultFilter,
        hasSearchQuery: normalizedQuery.length > 0,
        rowCount: page.entries.length,
      },
    });

    return { csv, rowCount: page.entries.length };
  });

  logEvent("info", "chat_log.exported", {
    resultFilter,
    hasSearchQuery: normalizedQuery.length > 0,
    rowCount: exported.rowCount,
  });

  return exported;
}
