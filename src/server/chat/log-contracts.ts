import { z } from "zod";
import { chatControlCharacterPattern } from "./contracts";

export const chatLogBounds = {
  maximumSearchChars: 100,
  maximumCursorChars: 256,
  defaultLimit: 50,
  maximumLimit: 100,
  maximumExportRows: 5_000,
} as const;

export const chatLogResultFilterSchema = z.enum(["ALL", "ANSWERED", "NO_SOP"]);
export type ChatLogResultFilter = z.infer<typeof chatLogResultFilterSchema>;

export const chatLogEntryResultSchema = z.enum(["ANSWERED", "NO_SOP", "FAILED", "PENDING"]);
export type ChatLogEntryResult = z.infer<typeof chatLogEntryResultSchema>;

const chatLogCursorSchema = z
  .object({
    createdAt: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/)
      .refine((value) => {
        const parsed = Date.parse(value);
        if (Number.isNaN(parsed)) return false;
        const date = new Date(parsed);
        return date.getUTCFullYear() >= 1 && date.toISOString().slice(0, 19) === value.slice(0, 19);
      }, "Invalid calendar timestamp"),
    id: z.uuid(),
  })
  .strict();

export type ChatLogCursor = z.infer<typeof chatLogCursorSchema>;

export function encodeChatLogCursor(cursor: ChatLogCursor): string {
  const validated = chatLogCursorSchema.parse(cursor);
  return Buffer.from(JSON.stringify(validated), "utf8").toString("base64url");
}

export function decodeChatLogCursor(raw: string): ChatLogCursor | null {
  if (!raw || raw.length > chatLogBounds.maximumCursorChars) return null;
  if (!/^[A-Za-z0-9_-]+$/.test(raw)) return null;
  try {
    const parsedJson: unknown = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
    const parsed = chatLogCursorSchema.safeParse(parsedJson);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function normalizeChatLogSearch(raw: string | undefined): string {
  const trimmed = raw?.trim() ?? "";
  if (
    trimmed.length > chatLogBounds.maximumSearchChars ||
    chatControlCharacterPattern.test(trimmed)
  ) {
    throw new Error("INVALID_SEARCH");
  }
  return trimmed;
}

export type ChatLogSourceDto = {
  documentId: string;
  sopTitle: string;
  section: string;
  pageStart: number | null;
  pageEnd: number | null;
};

export type ChatLogEntryDto = {
  id: string;
  conversationId: string;
  askedAt: string;
  askedBy: {
    id: string;
    name: string;
    email: string;
    role: "ADMIN" | "STAFF";
  };
  question: string;
  result: ChatLogEntryResult;
  answer: string | null;
  sourceTitles: string[];
  sources: ChatLogSourceDto[];
};

export type ChatLogSummaryDto = {
  totalQuestions: number;
  answeredCount: number;
  noSopCount: number;
  failedCount: number;
  pendingCount: number;
};

export type ChatLogResponseDto = {
  entries: ChatLogEntryDto[];
  summary: ChatLogSummaryDto;
  nextCursor: string | null;
};

const csvFormulaLeadingPattern = /^\s*[=+\-@]|^[\t\r\n]/;

// Prefix spreadsheet formula triggers (including leading whitespace/newline tricks) so exported prompts cannot execute in Excel/Sheets.
export function sanitizeCsvCell(rawValue: string): string {
  const normalized = rawValue.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const safe = csvFormulaLeadingPattern.test(normalized) ? `'${normalized}` : normalized;
  if (/[",\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function formatChatLogResultLabel(result: ChatLogEntryResult): string {
  switch (result) {
    case "ANSWERED":
      return "Answered";
    case "NO_SOP":
      return "No SOP found";
    case "FAILED":
      return "Service error";
    case "PENDING":
      return "Processing";
  }
}

export function formatChatLogCsv(entries: readonly ChatLogEntryDto[]): string {
  const header = [
    "Time (UTC)",
    "Asked By",
    "Email",
    "Role",
    "Question",
    "Result",
    "Source",
    "Answer Given",
  ];
  const lines = [header.map(sanitizeCsvCell).join(",")];
  for (const entry of entries) {
    const sourceText = entry.sourceTitles.length > 0 ? entry.sourceTitles.join("; ") : "";
    const row = [
      entry.askedAt,
      entry.askedBy.name,
      entry.askedBy.email,
      entry.askedBy.role === "ADMIN" ? "Admin" : "Staff",
      entry.question,
      formatChatLogResultLabel(entry.result),
      sourceText,
      entry.answer ?? "",
    ];
    lines.push(row.map(sanitizeCsvCell).join(","));
  }
  return `${lines.join("\r\n")}\r\n`;
}
