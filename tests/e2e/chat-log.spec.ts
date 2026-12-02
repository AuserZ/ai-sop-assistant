import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { z } from "zod";

const rawFixture = z
  .object({
    baseURL: z.literal("http://127.0.0.1:3000"),
    password: z.string(),
    admin: z.object({ id: z.string().optional(), email: z.email() }),
    staff: z.object({ id: z.string().optional(), email: z.email() }),
    usersAdmin: z.object({ id: z.string().optional(), email: z.email() }).optional(),
    usersStaff: z.object({ id: z.string().optional(), email: z.email() }).optional(),
  })
  .parse(
    JSON.parse(readFileSync(".local-secrets/browser-fixtures/s02-browser-fixture.json", "utf8")),
  );

const fixture = {
  ...rawFixture,
  admin: rawFixture.usersAdmin ?? rawFixture.admin,
  staff: rawFixture.usersStaff ?? rawFixture.staff,
};

async function signInApi(page: Page, role: "admin" | "staff") {
  const response = await page.request.post("/api/auth/sign-in/email", {
    headers: { Origin: fixture.baseURL },
    data: { email: fixture[role].email, password: fixture.password },
  });
  expect(response.status()).toBe(200);
}

test("S18 hides SOP Drafting menu and enforces Admin-only Chat Log UI, search/tabs, answer expansion, CSV export, and mobile bounds", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.name));

  // 1. Staff sees only Chat and SOP Documents, never SOP Drafting or Chat Log, and is denied /chat-log UI + APIs.
  await page.setViewportSize({ width: 1280, height: 800 });
  await signInApi(page, "staff");
  await page.goto("/chat-log");

  await expect(page.getByRole("main").getByRole("alert")).toHaveText("Admin access required.");
  await expect(page.getByTestId("chat-log-table")).toHaveCount(0);

  const staffNavLinks = await page
    .locator("aside")
    .getByRole("navigation", { name: "Primary" })
    .getByRole("link")
    .allTextContents();
  expect(staffNavLinks.map((text) => text.replace(/\d+$/, "").trim())).toEqual([
    "Chat",
    "SOP Documents",
  ]);

  expect((await page.request.get("/api/chat-log")).status()).toBe(403);
  expect((await page.request.get("/api/chat-log/export")).status()).toBe(403);

  // 2. Admin sees Chat, SOP Documents, User Management, and Chat Log (no SOP Drafting).
  await signInApi(page, "admin");

  const entryAnsweredId = randomUUID();
  const entryNoSopId = randomUUID();
  const xssQuestion = "<img src=x onerror=window.__s18Xss=1> Wet floor in warehouse";

  const mockEntries = [
    {
      id: entryAnsweredId,
      conversationId: randomUUID(),
      askedAt: new Date().toISOString(),
      askedBy: {
        id: "staff-e2e",
        name: "Dewi Lestari",
        email: "dewi@example.invalid",
        role: "STAFF",
      },
      question: xssQuestion,
      result: "ANSWERED",
      answer: "1. Place a wet floor cone.\n2. Report to supervisor immediately.",
      sourceTitles: ["Incident & Safety Reporting"],
      sources: [
        {
          documentId: randomUUID(),
          sopTitle: "Incident & Safety Reporting",
          section: "Section 2.1",
          pageStart: 2,
          pageEnd: 2,
        },
      ],
    },
    {
      id: entryNoSopId,
      conversationId: randomUUID(),
      askedAt: new Date(Date.now() - 86_400_000).toISOString(),
      askedBy: {
        id: "admin-e2e",
        name: "Rina Hartono",
        email: "rina@example.invalid",
        role: "ADMIN",
      },
      question: "Can we give a 10% discount to loyalty members?",
      result: "NO_SOP",
      answer: "No SOP found for this question",
      sourceTitles: [],
      sources: [],
    },
  ];

  // Confirm live Admin API responds 200 before intercepting deterministic UI display fixtures.
  const liveAdminApi = await page.request.get("/api/chat-log");
  expect(liveAdminApi.status()).toBe(200);
  expect(liveAdminApi.headers()["cache-control"]).toBe("private, no-store");

  await page.route("**/api/chat-log?*", async (route) => {
    const url = new URL(route.request().url());
    const result = url.searchParams.get("result") ?? "ALL";
    const q = (url.searchParams.get("q") ?? "").toLowerCase();
    const matchedByQuery = mockEntries.filter((entry) => {
      if (!q) return true;
      return (
        entry.question.toLowerCase().includes(q) ||
        entry.askedBy.name.toLowerCase().includes(q) ||
        entry.askedBy.email.toLowerCase().includes(q)
      );
    });
    const filtered = matchedByQuery.filter(
      (entry) => result === "ALL" || entry.result === result,
    );
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        entries: filtered,
        summary: {
          totalQuestions: matchedByQuery.length,
          answeredCount: matchedByQuery.filter((entry) => entry.result === "ANSWERED").length,
          noSopCount: matchedByQuery.filter((entry) => entry.result === "NO_SOP").length,
          failedCount: 0,
          pendingCount: 0,
        },
        nextCursor: null,
      }),
    });
  });

  await page.route("**/api/chat-log", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        entries: mockEntries,
        summary: {
          totalQuestions: 2,
          answeredCount: 1,
          noSopCount: 1,
          failedCount: 0,
          pendingCount: 0,
        },
        nextCursor: null,
      }),
    });
  });

  await page.goto("/chat-log");
  await expect(page.getByRole("heading", { level: 1, name: "Chat Log" })).toBeVisible();
  await expect(page.getByTestId("chat-log-summary")).toHaveText(
    "2 questions · 1 answered · 1 without an SOP",
  );

  const adminNavLinks = await page
    .locator("aside")
    .getByRole("navigation", { name: "Primary" })
    .getByRole("link")
    .allTextContents();
  expect(adminNavLinks.map((text) => text.replace(/\d+$/, "").trim())).toEqual([
    "Chat",
    "SOP Documents",
    "User Management",
    "Chat Log",
  ]);
  expect(adminNavLinks.some((label) => label.includes("SOP Drafting"))).toBe(false);

  // 3. Expand row to view ANSWER GIVEN drawer and verify XSS-safe rendering.
  await page.getByTestId(`chat-log-row-${entryAnsweredId}`).click();
  const detail = page.getByTestId(`chat-log-detail-${entryAnsweredId}`);
  await expect(detail).toBeVisible();
  await expect(detail).toContainText("Answer Given");
  await expect(detail).toContainText("1. Place a wet floor cone.");
  await expect(detail).toContainText("Incident & Safety Reporting · Section 2.1 · p. 2");
  expect(
    await page.evaluate(() => (window as unknown as { __s18Xss?: unknown }).__s18Xss),
  ).toBeUndefined();

  // 4. Filter tabs switch between All, Answered, and No SOP found; search and Clear update summary & rows.
  await page.getByTestId("chat-log-tab-no_sop").click();
  await expect(page.getByTestId(`chat-log-row-${entryNoSopId}`)).toBeVisible();
  await expect(page.getByTestId(`chat-log-row-${entryAnsweredId}`)).toHaveCount(0);

  await page.getByTestId("chat-log-tab-all").click();
  await expect(page.getByTestId(`chat-log-row-${entryAnsweredId}`)).toBeVisible();

  await page.getByLabel("Search questions or people", { exact: true }).fill("Dewi");
  await page.getByRole("button", { name: "Search chat log", exact: true }).click();
  await expect(page.getByTestId("chat-log-summary")).toHaveText(
    "1 question · 1 answered · 0 without an SOP",
  );
  await expect(page.getByTestId(`chat-log-row-${entryAnsweredId}`)).toBeVisible();
  await expect(page.getByTestId(`chat-log-row-${entryNoSopId}`)).toHaveCount(0);

  // Switching to an empty filtered tab disables Export CSV cleanly.
  await page.getByTestId("chat-log-tab-no_sop").click();
  await expect(page.getByTestId("export-chat-log-csv")).toBeDisabled();

  await page.getByRole("button", { name: "Clear", exact: true }).click();
  await page.getByTestId("chat-log-tab-all").click();
  await expect(page.getByTestId("chat-log-summary")).toHaveText(
    "2 questions · 1 answered · 1 without an SOP",
  );

  // 5. Verify UI Export CSV click triggers /api/chat-log/export and live export headers are hardened.
  const exportRequestPromise = page.waitForRequest((req) =>
    req.url().includes("/api/chat-log/export"),
  );
  await page.getByTestId("export-chat-log-csv").click();
  const exportRequest = await exportRequestPromise;
  expect(exportRequest.method()).toBe("GET");

  const csvResponse = await page.request.get("/api/chat-log/export");
  expect(csvResponse.status()).toBe(200);
  expect(csvResponse.headers()["content-type"]).toContain("text/csv");
  expect(csvResponse.headers()["x-content-type-options"]).toBe("nosniff");
  expect(csvResponse.headers()["cache-control"]).toBe("private, no-store");

  // 6. Verify 320px mobile layout has zero horizontal overflow and >= 44px touch targets.
  await page.setViewportSize({ width: 320, height: 667 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
    ),
  ).toBe(true);
  for (const button of await page.getByRole("button").all()) {
    const box = await button.boundingBox();
    if (box) {
      expect(box.height).toBeGreaterThanOrEqual(44);
    }
  }

  expect(pageErrors).toEqual([]);
});
