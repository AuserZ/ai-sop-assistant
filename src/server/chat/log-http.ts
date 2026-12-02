import { requireCurrentAccount, requireRole } from "../auth/authorization";
import { authErrorResponse, AuthFailure } from "../auth/errors";
import { authLimits, consumeRateLimit } from "../auth/rate-limit";
import { getDatabase } from "../db/client";
import type { JobDatabase } from "../jobs/service";
import {
  chatLogBounds,
  chatLogResultFilterSchema,
  decodeChatLogCursor,
  normalizeChatLogSearch,
  type ChatLogCursor,
  type ChatLogResultFilter,
} from "./log-contracts";
import { exportAdminChatLogCsv, listAdminChatLog } from "./log-service";

function readUniqueSearchParams(request: Request): Record<string, string> {
  const { searchParams } = new URL(request.url);
  const params: Record<string, string> = {};
  for (const [key, value] of searchParams.entries()) {
    if (Object.prototype.hasOwnProperty.call(params, key)) {
      throw new AuthFailure("INVALID_INPUT", 400);
    }
    params[key] = value;
  }
  return params;
}

function parseSharedLogFilters(params: Record<string, string>): {
  query: string;
  resultFilter: ChatLogResultFilter;
} {
  let query: string;
  try {
    query = normalizeChatLogSearch(params.q);
  } catch {
    throw new AuthFailure("INVALID_INPUT", 400);
  }

  let resultFilter: ChatLogResultFilter = "ALL";
  if (params.result !== undefined && params.result !== "") {
    const parsed = chatLogResultFilterSchema.safeParse(params.result.toUpperCase());
    if (!parsed.success) throw new AuthFailure("INVALID_INPUT", 400);
    resultFilter = parsed.data;
  }

  return { query, resultFilter };
}

export async function handleGetAdminChatLog(
  request: Request,
  options: {
    database?: JobDatabase;
    requireAccountImpl?: typeof requireCurrentAccount;
    consumeRateLimitImpl?: typeof consumeRateLimit;
    listChatLogImpl?: typeof listAdminChatLog;
  } = {},
) {
  try {
    const database = options.database ?? getDatabase();
    const requireAccount = options.requireAccountImpl ?? requireCurrentAccount;
    const rateLimit = options.consumeRateLimitImpl ?? consumeRateLimit;
    const listLog = options.listChatLogImpl ?? listAdminChatLog;

    const actor = await requireAccount(request.headers, database);
    requireRole(actor, "ADMIN");
    await rateLimit("chat-log-global", "all", authLimits.global, database);
    await rateLimit("chat-log:read", actor.id, authLimits.chatLogRead, database);

    const params = readUniqueSearchParams(request);
    for (const key of Object.keys(params)) {
      if (key !== "q" && key !== "result" && key !== "limit" && key !== "cursor") {
        throw new AuthFailure("INVALID_INPUT", 400);
      }
    }

    const { query, resultFilter } = parseSharedLogFilters(params);

    let limit: number = chatLogBounds.defaultLimit;
    if (params.limit !== undefined && params.limit !== "") {
      if (!/^\d+$/.test(params.limit)) throw new AuthFailure("INVALID_INPUT", 400);
      limit = Number(params.limit);
      if (limit < 1 || limit > chatLogBounds.maximumLimit) {
        throw new AuthFailure("INVALID_INPUT", 400);
      }
    }

    let cursor: ChatLogCursor | undefined;
    if (params.cursor !== undefined && params.cursor !== "") {
      const decoded = decodeChatLogCursor(params.cursor);
      if (!decoded) throw new AuthFailure("INVALID_INPUT", 400);
      cursor = decoded;
    }

    const response = await listLog(actor, {
      database,
      query,
      resultFilter,
      limit,
      cursor,
    });

    return Response.json(response, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return authErrorResponse(error);
  }
}

export async function handleExportAdminChatLogCsv(
  request: Request,
  options: {
    database?: JobDatabase;
    requireAccountImpl?: typeof requireCurrentAccount;
    consumeRateLimitImpl?: typeof consumeRateLimit;
    exportChatLogImpl?: typeof exportAdminChatLogCsv;
  } = {},
) {
  try {
    const database = options.database ?? getDatabase();
    const requireAccount = options.requireAccountImpl ?? requireCurrentAccount;
    const rateLimit = options.consumeRateLimitImpl ?? consumeRateLimit;
    const exportLog = options.exportChatLogImpl ?? exportAdminChatLogCsv;

    const actor = await requireAccount(request.headers, database);
    requireRole(actor, "ADMIN");
    await rateLimit("chat-log-global", "all", authLimits.global, database);
    await rateLimit("chat-log:export", actor.id, authLimits.chatLogExport, database);

    const params = readUniqueSearchParams(request);
    for (const key of Object.keys(params)) {
      if (key !== "q" && key !== "result") {
        throw new AuthFailure("INVALID_INPUT", 400);
      }
    }

    const { query, resultFilter } = parseSharedLogFilters(params);
    const { csv } = await exportLog(actor, { database, query, resultFilter });
    const dateStamp = new Date().toISOString().slice(0, 10);

    return new Response(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="chat-log-${dateStamp}.csv"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return authErrorResponse(error);
  }
}
