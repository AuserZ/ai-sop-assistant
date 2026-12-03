import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { z } from "zod";
import { syntheticPdf } from "../fixtures/document-files";

const fixture = z
  .object({
    baseURL: z.literal("http://127.0.0.1:3000"),
    password: z.string(),
    admin: z.object({ email: z.email() }),
    staff: z.object({ email: z.email() }),
  })
  .parse(JSON.parse(readFileSync(".local-secrets/browser-fixtures/s02-browser-fixture.json", "utf8")));

async function signIn(page: Page, role: "admin" | "staff" = "admin") {
  const response = await page.request.post("/api/auth/sign-in/email", {
    headers: { Origin: fixture.baseURL },
    data: { email: fixture[role].email, password: fixture.password },
  });
  expect(response.status()).toBe(200);
}

async function waitForPendingVerification(page: Page, documentId: string) {
  await expect
    .poll(
      async () => {
        const res = await page.request.get(`/api/documents/${documentId}`);
        if (!res.ok()) return null;
        return (await res.json()).document?.status ?? null;
      },
      { timeout: 120_000, intervals: [500, 1000, 2000] },
    )
    .toBe("PENDING_VERIFICATION");
}

test("S20/D6 Admin updates an active SOP with a new version and Admin/Staff inspect read-only previous versions in dropdown", async ({
  page,
}) => {
  test.setTimeout(240_000);
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.name));

  const tag = `S20-${randomUUID().slice(0, 8)}`;
  const sopTitle = `${tag} SOP Handling Customer`;
  const v1Bytes = syntheticPdf(1024);
  const v2Bytes = syntheticPdf(1088);

  // 1. Admin uploads and activates v1.
  await signIn(page, "admin");
  await page.goto("/documents");
  await page.getByRole("button", { name: "Upload SOP", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "SOP upload" });
  await dialog.getByLabel("Title", { exact: true }).fill(sopTitle);
  await dialog.getByLabel("SOP file", { exact: true }).setInputFiles({
    name: "sop-handling-customer-v1.pdf",
    mimeType: "application/pdf",
    buffer: v1Bytes,
  });
  await dialog.getByRole("button", { name: "Upload", exact: true }).click();
  await expect(dialog.getByRole("heading", { name: "Upload saved", exact: true })).toBeVisible({
    timeout: 30_000,
  });
  const v1Id = new URL(page.url()).searchParams.get("document")!;
  expect(z.uuid().safeParse(v1Id).success).toBe(true);
  await waitForPendingVerification(page, v1Id);

  await page.goto(`/documents/${v1Id}/verify`);
  await expect(page.getByTestId("document-version-badge")).toHaveText("v1");
  await page.getByLabel(/I compared the original preview/).check();
  await page.getByRole("button", { name: "Approve and activate SOP", exact: true }).click();
  await expect(page.getByTestId("document-status-badge")).toHaveText("ACTIVE", { timeout: 15_000 });

  // 2. Inside /documents/{v1Id}/verify, Admin sees the version dropdown and clicks "Update New Version".
  await expect(page.getByTestId("verify-version-dropdown-trigger")).toBeVisible();
  await expect(page.getByTestId("update-new-version-button")).toHaveText("Update New Version");
  await page.getByTestId("update-new-version-button").click();

  const updateDialog = page.getByRole("dialog", { name: "Update New Version" });
  await expect(updateDialog.getByRole("heading", { name: "Update New Version", exact: true })).toBeVisible();
  await expect(updateDialog.getByTestId("replace-sop-banner")).toContainText("current v1");
  await expect(updateDialog.getByLabel("Title", { exact: true })).toHaveValue(sopTitle);
  await updateDialog.getByLabel("SOP file", { exact: true }).setInputFiles({
    name: "sop-handling-customer-v2.pdf",
    mimeType: "application/pdf",
    buffer: v2Bytes,
  });
  await updateDialog.getByRole("button", { name: "Upload new version", exact: true }).click();
  await expect(updateDialog.getByRole("heading", { name: "New version uploaded", exact: true })).toBeVisible({
    timeout: 30_000,
  });

  const reviewLink = updateDialog.getByRole("link", { name: "Review and verify", exact: true });
  await expect(reviewLink).toBeVisible({ timeout: 120_000 });
  const v2Href = await reviewLink.getAttribute("href");
  const v2Id = v2Href?.match(/^\/documents\/([^/]+)\/verify$/)?.[1] ?? "";
  expect(z.uuid().safeParse(v2Id).success).toBe(true);
  expect(v2Id).not.toBe(v1Id);
  await reviewLink.click();
  await expect(page).toHaveURL(new RegExp(`/documents/${v2Id}/verify$`));

  // 3. Admin verifies v2 — sees replacement activation notice and approves.
  await expect(page.getByTestId("document-version-badge")).toHaveText("v2");
  await expect(page.getByTestId("replacement-activation-notice")).toContainText("Version 2 update");
  await page.getByLabel(/I compared the original preview/).check();
  await page.getByRole("button", { name: "Approve and activate SOP", exact: true }).click();
  await expect(page.getByTestId("document-status-badge")).toHaveText("ACTIVE", { timeout: 15_000 });

  // 4. Inside /documents/{v2Id}/verify, Admin opens the version dropdown and sees v2 (ACTIVE) + v1 (SUPERSEDED) read-only.
  await page.getByTestId("verify-version-dropdown-trigger").click();
  const verifyDropdown = page.getByTestId("verify-version-dropdown-menu");
  await expect(verifyDropdown).toBeVisible();
  await expect(verifyDropdown.getByTestId(`verify-version-current-${v2Id}`)).toContainText("v2 · Latest");
  await expect(verifyDropdown.getByTestId(`verify-version-item-${v1Id}`)).toContainText("SUPERSEDED");
  await expect(verifyDropdown.getByRole("button", { name: /activate|restore|switch/i })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(verifyDropdown).toHaveCount(0);

  // 5. Admin returns to SOP Library: single row (v2 ACTIVE) with read-only version dropdown showing v2 + v1.
  await page.goto("/documents");
  await page.getByLabel("Search SOP title", { exact: true }).fill(tag);
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await expect(page.getByTestId(`library-row-${v2Id}`)).toBeVisible();
  await expect(page.getByTestId(`library-row-${v1Id}`)).toHaveCount(0);
  await expect(page.getByTestId(`library-version-${v2Id}`)).toHaveText("v2");

  // 6. Staff sees the single ACTIVE v2 row, opens dropdown, and downloads read-only v1.
  await signIn(page, "staff");
  await page.goto("/documents");
  await page.getByLabel("Search SOP title", { exact: true }).fill(tag);
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await expect(page.getByTestId(`library-row-${v2Id}`)).toBeVisible();

  await page.getByTestId(`version-dropdown-trigger-${v2Id}`).click();
  const staffDropdown = page.getByTestId(`version-dropdown-menu-${v2Id}`);
  await expect(staffDropdown).toBeVisible();
  await expect(staffDropdown).toContainText("cannot be reactivated");
  await expect(staffDropdown.getByRole("button", { name: /activate|restore|switch/i })).toHaveCount(0);

  const downloadResponsePromise = page.waitForResponse(
    (response) =>
      response.url().includes(`/api/documents/${v1Id}/source/content?token=`) &&
      response.request().method() === "GET",
  );
  await staffDropdown.getByRole("button", { name: `Download v1 of ${sopTitle}`, exact: true }).click();
  const downloadResponse = await downloadResponsePromise;
  expect(downloadResponse.status()).toBe(200);
  expect(downloadResponse.headers()["content-disposition"]).toContain("sop-handling-customer-v1.pdf");

  // 6. Narrow 320px viewport has zero horizontal overflow even with the version dropdown open, and Escape closes it.
  await page.setViewportSize({ width: 320, height: 720 });
  await page.getByTestId(`version-dropdown-trigger-${v2Id}`).click();
  await expect(page.getByTestId(`version-dropdown-menu-${v2Id}`)).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth),
  ).toBe(true);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId(`version-dropdown-menu-${v2Id}`)).toHaveCount(0);
  expect(pageErrors).toEqual([]);
});
