import { z } from "zod";
import type {
  ChatLogEntryDto,
  ChatLogEntryResult,
  ChatLogResponseDto,
  ChatLogResultFilter,
  ChatLogSourceDto,
  ChatLogSummaryDto,
} from "@/server/chat/log-contracts";

export const chatLogSourceSchema = z.object({
  documentId: z.string().min(1),
  sopTitle: z.string(),
  section: z.string(),
  pageStart: z.number().int().nullable(),
  pageEnd: z.number().int().nullable(),
});

export const chatLogEntrySchema = z.object({
  id: z.string().min(1),
  conversationId: z.string().min(1),
  askedAt: z.string(),
  askedBy: z.object({
    id: z.string().min(1),
    name: z.string(),
    email: z.string(),
    role: z.enum(["ADMIN", "STAFF"]),
  }),
  question: z.string(),
  result: z.enum(["ANSWERED", "NO_SOP", "FAILED", "PENDING"]),
  answer: z.string().nullable(),
  sourceTitles: z.array(z.string()),
  sources: z.array(chatLogSourceSchema),
});

export const chatLogSummarySchema = z.object({
  totalQuestions: z.number().int().nonnegative(),
  answeredCount: z.number().int().nonnegative(),
  noSopCount: z.number().int().nonnegative(),
  failedCount: z.number().int().nonnegative(),
  pendingCount: z.number().int().nonnegative(),
});

export const chatLogResponseSchema = z.object({
  entries: z.array(chatLogEntrySchema),
  summary: chatLogSummarySchema,
  nextCursor: z.string().nullable(),
});

export type ChatLogFilterState = {
  q?: string;
  result?: ChatLogResultFilter;
  limit?: number;
  cursor?: string;
};

export type {
  ChatLogEntryDto,
  ChatLogEntryResult,
  ChatLogResponseDto,
  ChatLogResultFilter,
  ChatLogSourceDto,
  ChatLogSummaryDto,
};

const errorMessages: Record<string, string> = {
  UNAUTHENTICATED: "Your session has ended. Sign in again.",
  FORBIDDEN: "Admin access required.",
  INVALID_INPUT: "Check the search or filter values and try again.",
  RATE_LIMITED: "Too many requests. Wait a moment and try again.",
};

export class ChatLogRequestError extends Error {
  constructor(
    public readonly code: string,
    public readonly status: number,
  ) {
    super(errorMessages[code] ?? "Chat log is temporarily unavailable. Try again.");
  }
}

async function readErrorCode(response: Response): Promise<string> {
  const payload: unknown = await response.json().catch(() => null);
  const parsed = z.object({ error: z.object({ code: z.string() }) }).safeParse(payload);
  if (parsed.success) return parsed.data.error.code;
  if (response.status === 401) return "UNAUTHENTICATED";
  if (response.status === 403) return "FORBIDDEN";
  if (response.status === 429) return "RATE_LIMITED";
  return "SERVICE_UNAVAILABLE";
}

function buildFilterQueryString(filters: ChatLogFilterState): string {
  const params = new URLSearchParams();
  const trimmed = filters.q?.trim() ?? "";
  if (trimmed) params.set("q", trimmed);
  if (filters.result && filters.result !== "ALL") params.set("result", filters.result);
  if (filters.limit !== undefined) params.set("limit", String(filters.limit));
  if (filters.cursor) params.set("cursor", filters.cursor);
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

export async function fetchChatLog(
  filters: ChatLogFilterState = {},
  signal?: AbortSignal,
): Promise<ChatLogResponseDto> {
  const response = await fetch(`/api/chat-log${buildFilterQueryString(filters)}`, {
    method: "GET",
    credentials: "same-origin",
    cache: "no-store",
    signal,
  });

  if (!response.ok) {
    throw new ChatLogRequestError(await readErrorCode(response), response.status);
  }

  const parsed = chatLogResponseSchema.safeParse(await response.json());
  if (!parsed.success) {
    throw new ChatLogRequestError("SERVICE_UNAVAILABLE", 503);
  }
  return parsed.data;
}

export async function downloadChatLogCsv(
  filters: Pick<ChatLogFilterState, "q" | "result"> = {},
  signal?: AbortSignal,
): Promise<{ filename: string; blob: Blob }> {
  const response = await fetch(`/api/chat-log/export${buildFilterQueryString(filters)}`, {
    method: "GET",
    credentials: "same-origin",
    cache: "no-store",
    signal,
  });

  if (!response.ok) {
    throw new ChatLogRequestError(await readErrorCode(response), response.status);
  }

  const disposition = response.headers.get("content-disposition") ?? "";
  const match = /filename="([^"]+)"/.exec(disposition);
  const filename = match?.[1] ?? `chat-log-${new Date().toISOString().slice(0, 10)}.csv`;
  const blob = await response.blob();
  return { filename, blob };
}

export function formatChatLogTimestamp(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso.slice(0, 16);

  const timeText = new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);

  const sameDay = (left: Date, right: Date) =>
    left.getFullYear() === right.getFullYear() &&
    left.getMonth() === right.getMonth() &&
    left.getDate() === right.getDate();

  if (sameDay(date, now)) {
    return `Today, ${timeText}`;
  }

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (sameDay(date, yesterday)) {
    return `Yesterday, ${timeText}`;
  }

  const dateText =
    date.getFullYear() === now.getFullYear()
      ? new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" }).format(date)
      : new Intl.DateTimeFormat("en-US", {
          month: "short",
          day: "numeric",
          year: "numeric",
        }).format(date);

  return `${dateText}, ${timeText}`;
}
