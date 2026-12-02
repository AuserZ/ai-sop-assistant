import { describe, expect, it } from "vitest";
import { formatChatLogTimestamp } from "../../src/components/chat-log/client";
import type { CurrentAccount } from "../../src/server/auth/authorization";
import { AuthFailure } from "../../src/server/auth/errors";
import {
  decodeChatLogCursor,
  encodeChatLogCursor,
  formatChatLogCsv,
  sanitizeCsvCell,
  type ChatLogEntryDto,
  type ChatLogResponseDto,
} from "../../src/server/chat/log-contracts";
import {
  handleExportAdminChatLogCsv,
  handleGetAdminChatLog,
} from "../../src/server/chat/log-http";
import type { JobDatabase } from "../../src/server/jobs/service";

const fakeDatabase = {} as JobDatabase;
const noopRateLimit = async () => undefined;

const adminAccount: CurrentAccount = {
  id: "admin-1",
  name: "Rina Hartono",
  email: "rina@example.invalid",
  role: "ADMIN",
  sessionId: "sess-admin",
  sessionExpiresAt: new Date("2027-01-01T00:00:00Z"),
};

const staffAccount: CurrentAccount = {
  id: "staff-1",
  name: "Dewi Lestari",
  email: "dewi@example.invalid",
  role: "STAFF",
  sessionId: "sess-staff",
  sessionExpiresAt: new Date("2027-01-01T00:00:00Z"),
};

const sampleEntries: ChatLogEntryDto[] = [
  {
    id: "550e8400-e29b-41d4-a716-446655440001",
    conversationId: "550e8400-e29b-41d4-a716-446655440100",
    askedAt: "2026-12-02T03:42:00.000Z",
    askedBy: {
      id: "staff-1",
      name: "Dewi Lestari",
      email: "dewi@example.invalid",
      role: "STAFF",
    },
    question: "A colleague slipped on a wet floor in the warehouse. What do I do?",
    result: "ANSWERED",
    answer: "1. Ensure the area is safe.\n2. Report the incident to your supervisor.",
    sourceTitles: ["Incident & Safety Reporting"],
    sources: [
      {
        documentId: "550e8400-e29b-41d4-a716-446655440200",
        sopTitle: "Incident & Safety Reporting",
        section: "Section 2.1",
        pageStart: 2,
        pageEnd: 2,
      },
    ],
  },
  {
    id: "550e8400-e29b-41d4-a716-446655440002",
    conversationId: "550e8400-e29b-41d4-a716-446655440101",
    askedAt: "2026-12-02T02:15:00.000Z",
    askedBy: {
      id: "admin-1",
      name: "Rina Hartono",
      email: "rina@example.invalid",
      role: "ADMIN",
    },
    question: "=HYPERLINK(\"https://evil.invalid\") Can we give a 10% discount?",
    result: "NO_SOP",
    answer: "No SOP found for this question",
    sourceTitles: [],
    sources: [],
  },
];

describe("Admin Chat Log RBAC, contracts, CSV sanitization, and timestamps", () => {
  it("rejects anonymous (401) and STAFF (403) callers on both list and export endpoints", async () => {
    const anonymousList = await handleGetAdminChatLog(new Request("http://127.0.0.1:3000/api/chat-log"), {
      database: fakeDatabase,
      requireAccountImpl: async () => {
        throw new AuthFailure("UNAUTHENTICATED", 401);
      },
      consumeRateLimitImpl: noopRateLimit,
    });
    expect(anonymousList.status).toBe(401);

    const anonymousExport = await handleExportAdminChatLogCsv(
      new Request("http://127.0.0.1:3000/api/chat-log/export"),
      {
        database: fakeDatabase,
        requireAccountImpl: async () => {
          throw new AuthFailure("UNAUTHENTICATED", 401);
        },
        consumeRateLimitImpl: noopRateLimit,
      },
    );
    expect(anonymousExport.status).toBe(401);

    const staffList = await handleGetAdminChatLog(new Request("http://127.0.0.1:3000/api/chat-log"), {
      database: fakeDatabase,
      requireAccountImpl: async () => staffAccount,
      consumeRateLimitImpl: noopRateLimit,
    });
    expect(staffList.status).toBe(403);
    expect(await staffList.json()).toEqual({ error: { code: "FORBIDDEN" } });

    const staffExport = await handleExportAdminChatLogCsv(
      new Request("http://127.0.0.1:3000/api/chat-log/export"),
      {
        database: fakeDatabase,
        requireAccountImpl: async () => staffAccount,
        consumeRateLimitImpl: noopRateLimit,
      },
    );
    expect(staffExport.status).toBe(403);
    expect(await staffExport.json()).toEqual({ error: { code: "FORBIDDEN" } });
  });

  it("validates query parameters strictly and rejects duplicate keys, unknown keys, control chars, and bad cursors", async () => {
    const invalidUrls = [
      "http://127.0.0.1:3000/api/chat-log?result=INVALID",
      "http://127.0.0.1:3000/api/chat-log?q=a&q=b",
      "http://127.0.0.1:3000/api/chat-log?unknown=1",
      "http://127.0.0.1:3000/api/chat-log?limit=0",
      "http://127.0.0.1:3000/api/chat-log?limit=101",
      "http://127.0.0.1:3000/api/chat-log?limit=abc",
      "http://127.0.0.1:3000/api/chat-log?cursor=not-a-valid-cursor",
      `http://127.0.0.1:3000/api/chat-log?q=${encodeURIComponent("bad\u0007query")}`,
      `http://127.0.0.1:3000/api/chat-log?q=${"x".repeat(101)}`,
    ];

    for (const url of invalidUrls) {
      const response = await handleGetAdminChatLog(new Request(url), {
        database: fakeDatabase,
        requireAccountImpl: async () => adminAccount,
        consumeRateLimitImpl: noopRateLimit,
      });
      expect(response.status).toBe(400);
    }

    const badExportParam = await handleExportAdminChatLogCsv(
      new Request("http://127.0.0.1:3000/api/chat-log/export?limit=10"),
      {
        database: fakeDatabase,
        requireAccountImpl: async () => adminAccount,
        consumeRateLimitImpl: noopRateLimit,
      },
    );
    expect(badExportParam.status).toBe(400);
  });

  it("returns private no-store JSON for ADMIN list requests and sanitized CSV attachment for export", async () => {
    const expectedPayload: ChatLogResponseDto = {
      entries: sampleEntries,
      summary: {
        totalQuestions: 2,
        answeredCount: 1,
        noSopCount: 1,
        failedCount: 0,
        pendingCount: 0,
      },
      nextCursor: null,
    };

    let receivedQuery = "";
    let receivedResult = "";
    const listResponse = await handleGetAdminChatLog(
      new Request("http://127.0.0.1:3000/api/chat-log?q=warehouse&result=ANSWERED&limit=25"),
      {
        database: fakeDatabase,
        requireAccountImpl: async () => adminAccount,
        consumeRateLimitImpl: noopRateLimit,
        listChatLogImpl: async (_actor, opts) => {
          receivedQuery = opts?.query ?? "";
          receivedResult = opts?.resultFilter ?? "";
          return expectedPayload;
        },
      },
    );

    expect(listResponse.status).toBe(200);
    expect(listResponse.headers.get("cache-control")).toBe("private, no-store");
    expect(receivedQuery).toBe("warehouse");
    expect(receivedResult).toBe("ANSWERED");
    expect(await listResponse.json()).toEqual(expectedPayload);

    const exportResponse = await handleExportAdminChatLogCsv(
      new Request("http://127.0.0.1:3000/api/chat-log/export?result=ALL"),
      {
        database: fakeDatabase,
        requireAccountImpl: async () => adminAccount,
        consumeRateLimitImpl: noopRateLimit,
        exportChatLogImpl: async () => ({
          csv: formatChatLogCsv(sampleEntries),
          rowCount: sampleEntries.length,
        }),
      },
    );

    expect(exportResponse.status).toBe(200);
    expect(exportResponse.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(exportResponse.headers.get("cache-control")).toBe("private, no-store");
    expect(exportResponse.headers.get("x-content-type-options")).toBe("nosniff");
    expect(exportResponse.headers.get("content-disposition")).toMatch(
      /^attachment; filename="chat-log-\d{4}-\d{2}-\d{2}\.csv"$/,
    );

    const body = await exportResponse.text();
    expect(body).toContain("Time (UTC),Asked By,Email,Role,Question,Result,Source,Answer Given");
    expect(body).toContain("Incident & Safety Reporting");
    expect(body).toContain("'=HYPERLINK(\"\"https://evil.invalid\"\") Can we give a 10% discount?");
  });

  it("round-trips valid keyset cursors and rejects tampered cursors", () => {
    const encoded = encodeChatLogCursor({
      createdAt: "2026-12-02T03:42:00.123456Z",
      id: "550e8400-e29b-41d4-a716-446655440001",
    });
    expect(decodeChatLogCursor(encoded)).toEqual({
      createdAt: "2026-12-02T03:42:00.123456Z",
      id: "550e8400-e29b-41d4-a716-446655440001",
    });

    expect(decodeChatLogCursor("")).toBeNull();
    expect(decodeChatLogCursor("invalid!chars")).toBeNull();
    expect(
      decodeChatLogCursor(
        Buffer.from(
          JSON.stringify({
            createdAt: "2026-02-31T00:00:00Z",
            id: "550e8400-e29b-41d4-a716-446655440001",
          }),
          "utf8",
        ).toString("base64url"),
      ),
    ).toBeNull();
  });

  it("neutralizes spreadsheet formula injection (including leading whitespace/newlines) and properly quotes commas/newlines in CSV cells", () => {
    expect(sanitizeCsvCell("=1+1")).toBe("'=1+1");
    expect(sanitizeCsvCell(" =1+1")).toBe("' =1+1");
    expect(sanitizeCsvCell("\t=1+1")).toBe("'\t=1+1");
    expect(sanitizeCsvCell("\r=1+1")).toBe("\"'\n=1+1\"");
    expect(sanitizeCsvCell("\n=1+1")).toBe("\"'\n=1+1\"");
    expect(sanitizeCsvCell("\r\n+2+3")).toBe("\"'\n+2+3\"");
    expect(sanitizeCsvCell("+cmd|' /C calc'!A0")).toBe("'+cmd|' /C calc'!A0");
    expect(sanitizeCsvCell("-2+3")).toBe("'-2+3");
    expect(sanitizeCsvCell("@SUM(A1:A2)")).toBe("'@SUM(A1:A2)");
    expect(sanitizeCsvCell("Normal, \"quoted\"\ntext")).toBe("\"Normal, \"\"quoted\"\"\ntext\"");
  });

  it("formats Today, Yesterday, and older dates cleanly for the Chat Log table", () => {
    const now = new Date(2026, 11, 2, 16, 0, 0);
    const today = new Date(2026, 11, 2, 10, 42, 0).toISOString();
    const yesterday = new Date(2026, 11, 1, 16, 3, 0).toISOString();
    const earlier = new Date(2026, 10, 28, 16, 20, 0).toISOString();
    const lastYear = new Date(2025, 10, 28, 9, 5, 0).toISOString();

    expect(formatChatLogTimestamp(today, now)).toBe("Today, 10:42");
    expect(formatChatLogTimestamp(yesterday, now)).toBe("Yesterday, 16:03");
    expect(formatChatLogTimestamp(earlier, now)).toBe("Nov 28, 16:20");
    expect(formatChatLogTimestamp(lastYear, now)).toBe("Nov 28, 2025, 09:05");
  });
});
