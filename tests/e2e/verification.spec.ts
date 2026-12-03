import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { z } from "zod";
import { syntheticPdf, syntheticRichDocx } from "../fixtures/document-files";

const fixture = z.object({
  baseURL: z.literal("http://127.0.0.1:3000"),
  password: z.string(),
  admin: z.object({ email: z.email() }),
  staff: z.object({ email: z.email() }),
}).parse(JSON.parse(readFileSync(".local-secrets/browser-fixtures/s02-browser-fixture.json", "utf8")));

async function signIn(page: Page, role: "admin" | "staff" = "admin") {
  const response = await page.request.post("/api/auth/sign-in/email", {
    headers: { Origin: fixture.baseURL },
    data: { email: fixture[role].email, password: fixture.password },
  });
  expect(response.status()).toBe(200);
}

async function uploadAndWaitForReview(
  page: Page,
  title: string,
  name: string,
  mimeType: string,
  buffer: Buffer,
) {
  await page.goto("/documents");
  await page.getByRole("button", { name: "Upload SOP", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "SOP upload" });
  await expect(dialog.getByRole("heading", { name: "Upload SOP", exact: true })).toBeVisible();
  await dialog.getByLabel("Title", { exact: true }).fill(title);
  await dialog.getByLabel("SOP file", { exact: true }).setInputFiles({ name, mimeType, buffer });
  await dialog.getByRole("button", { name: "Upload", exact: true }).click();
  await expect(dialog.getByRole("heading", { name: "Upload saved", exact: true })).toBeVisible({ timeout: 30_000 });

  const documentId = new URL(page.url()).searchParams.get("document");
  expect(z.uuid().safeParse(documentId).success).toBe(true);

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

  const reviewLink = dialog.getByRole("link", { name: "Review and verify", exact: true });
  if (!(await reviewLink.isVisible())) {
    await dialog.getByRole("button", { name: "Refresh status", exact: true }).click();
  }
  await expect(reviewLink).toBeVisible();
  const uploadStatus = dialog.locator("[aria-label='Upload status']");
  await expect(uploadStatus).toContainText(/\d+ pages · \d+ chunks/);
  await expect(uploadStatus).not.toContainText(/review notes/i);

  await reviewLink.click();
  await expect(page).toHaveURL(new RegExp(`/documents/${documentId}/verify$`));
  return documentId!;
}

test("S06/S19 Admin assisted verification workspace: PDF zoom/reject/reprocess/approve, DOCX derivative without flagged-items box, 320px reflow and Staff denial", async ({ page }) => {
  test.setTimeout(210_000);
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.name));

  await signIn(page, "admin");
  const pdfId = await uploadAndWaitForReview(
    page,
    "Synthetic S06 Verification PDF",
    "s06-verify-flow.pdf",
    "application/pdf",
    syntheticPdf(),
  );

  await expect(page.getByTestId("document-status-badge")).toHaveText("PENDING_VERIFICATION");

  expect((await page.request.get("/pdf.worker.min.mjs")).status()).toBe(200);
  const canvas = page.locator("canvas[aria-label^='PDF preview canvas']");
  await expect(canvas).toBeVisible({ timeout: 30_000 });
  await expect(canvas).toHaveAttribute("data-rendered-zoom", "100", { timeout: 30_000 });
  await expect(page.getByText("Page 1 of 1", { exact: true })).toBeVisible();

  const initialWidth = (await canvas.boundingBox())?.width ?? 0;
  expect(initialWidth).toBeGreaterThan(0);
  await page.getByRole("button", { name: "Zoom in", exact: true }).click();
  await expect(page.getByText("125%", { exact: true })).toBeVisible();
  await expect(canvas).toHaveAttribute("data-rendered-zoom", "125", { timeout: 30_000 });
  const zoomedWidth = (await canvas.boundingBox())?.width ?? 0;
  expect(zoomedWidth).toBeGreaterThan(initialWidth);
  await page.getByRole("button", { name: "Reset zoom", exact: true }).click();
  await expect(page.getByText("100%", { exact: true })).toBeVisible();

  await page.getByLabel("Search extracted text", { exact: true }).fill("Synthetic SOP");
  await expect(page.getByText(/1 match/, { exact: false })).toBeVisible();
  await page.getByRole("tab", { name: /^Chunks/ }).click();
  await expect(page.getByText("Synthetic SOP upload fixture", { exact: false })).toBeVisible();
  await page.getByLabel("Search extracted text", { exact: true }).fill("");

  await page.setViewportSize({ width: 320, height: 720 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  await page.setViewportSize({ width: 1280, height: 800 });

  await page.getByLabel(/I compared the original preview/).check();
  await page.getByLabel("Verification notes (required to reject)", { exact: true }).fill("Rejecting first pass to test controlled reprocessing.");
  await page.getByRole("button", { name: "Reject extraction", exact: true }).click();
  await expect(page.getByTestId("document-status-badge")).toHaveText("REJECTED", { timeout: 15_000 });

  await page.getByRole("tab", { name: /^Audit history/ }).click();
  await expect(page.getByText("REJECTED (PENDING_VERIFICATION → REJECTED)", { exact: true })).toBeVisible();
  await expect(page.getByText("Rejecting first pass to test controlled reprocessing.", { exact: true }).first()).toBeVisible();

  await page.getByRole("button", { name: "Reprocess document", exact: true }).click();
  await expect(page.getByTestId("document-status-badge")).toHaveText("PENDING_VERIFICATION", { timeout: 120_000 });

  await page.getByLabel(/I compared the original preview/).check();
  await page.getByLabel("Verification notes (required to reject)", { exact: true }).fill("Approved after renewed extraction check.");
  await page.getByRole("button", { name: "Approve and activate SOP", exact: true }).click();
  await expect(page.getByTestId("document-status-badge")).toHaveText("ACTIVE", { timeout: 15_000 });
  await expect(page.getByRole("button", { name: "Reprocess document", exact: true })).toHaveCount(0);

  await page.getByRole("tab", { name: /^Audit history/ }).click();
  const historyPanel = page.locator("#review-tabpanel-history");
  await expect(page.getByText("APPROVED (PENDING_VERIFICATION → ACTIVE)", { exact: true })).toBeVisible();
  await expect(page.getByText("REJECTED (PENDING_VERIFICATION → REJECTED)", { exact: true })).toBeVisible();
  await expect(historyPanel).toContainText(/Reviewer: .+ · Pipeline: .+/);
  await expect(historyPanel).not.toContainText(/Issues:\s*\d+\s*total/i);
  await expect(historyPanel).not.toContainText(/\(\d+\s*resolved\)/i);

  await page.setViewportSize({ width: 320, height: 720 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  await page.setViewportSize({ width: 1280, height: 800 });

  const docxId = await uploadAndWaitForReview(
    page,
    "Synthetic S06 Verification DOCX",
    "s06-verify-rich.docx",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    syntheticRichDocx(),
  );
  await expect(page.getByText(/DOCX derivative PDF preview: page breaks are approximate/i)).toBeVisible();
  const docxCanvas = page.locator("canvas[aria-label^='PDF preview canvas']");
  await expect(docxCanvas).toBeVisible({ timeout: 30_000 });
  await expect
    .poll(async () => docxCanvas.evaluate((element: HTMLCanvasElement) => element.width > 0 && element.height > 0))
    .toBe(true);

  const docxReviewResponse = await page.request.get(`/api/documents/${docxId}/review`);
  expect(docxReviewResponse.status()).toBe(200);
  const docxReviewPayload = await docxReviewResponse.json();
  expect(Array.isArray(docxReviewPayload.issues) && docxReviewPayload.issues.length >= 2).toBe(true);

  await expect(page.getByText(/Flagged review items/i)).toHaveCount(0);
  await expect(page.locator("[aria-label='Verification issues']")).toHaveCount(0);
  await expect(page.locator("input[id^='issue-']")).toHaveCount(0);

  await page.getByRole("tab", { name: /^Extracted pages/ }).click();
  await page.getByRole("button", { name: /^Page 1 \(docx_section_flow\)$/ }).click();
  const quantityMarks = page
    .locator("#review-tabpanel-pages mark[title='Verify numeric value or unit against the original preview']")
    .filter({ hasText: "2.75 bar" });
  await expect(quantityMarks.first()).toBeVisible();

  await page.getByLabel(/I compared the original preview/).check();
  await page.getByRole("button", { name: "Approve and activate SOP", exact: true }).click();
  await expect(page.getByTestId("document-status-badge")).toHaveText("ACTIVE", { timeout: 15_000 });

  await page.goto("/documents");
  const docxDiagnostics = page.getByTestId(`library-diagnostics-${docxId}`);
  await expect(docxDiagnostics).toBeVisible({ timeout: 15_000 });
  await expect(docxDiagnostics).toContainText(/\d+p · \d+ chunks/);
  await expect(docxDiagnostics).not.toContainText(/\d+\s*issues/i);

  await signIn(page, "staff");
  for (const id of [pdfId, docxId]) {
    expect((await page.request.get(`/api/documents/${id}/review`)).status()).toBe(403);
    expect((await page.request.get(`/api/documents/${id}/preview`)).status()).toBe(403);
    expect(
      (
        await page.request.post(`/api/documents/${id}/verify`, {
          headers: { Origin: fixture.baseURL },
          data: {},
        })
      ).status(),
    ).toBe(403);
    expect(
      (
        await page.request.post(`/api/documents/${id}/reprocess`, {
          headers: { Origin: fixture.baseURL },
          data: {},
        })
      ).status(),
    ).toBe(403);
  }

  await page.goto(`/documents/${pdfId}/verify`);
  await expect(page.getByText("Only Admins can verify SOPs.", { exact: true })).toBeVisible();
  expect(pageErrors).toEqual([]);
});
