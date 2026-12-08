import { expect, type Locator, type Page } from "@playwright/test";
import { z } from "zod";

// S18: Admin gains Chat Log; SOP Drafting stays hidden from primary navigation.
export const staffPrimaryMenus = ["Chat", "SOP Documents"];
export const adminPrimaryMenus = ["Chat", "SOP Documents", "User Management", "Chat Log"];

// The desktop sidebar appends a numeric count badge to some menu labels.
const navigationCountBadgeSuffix = /\d+$/;

export async function primaryNavigationLabels(page: Page): Promise<string[]> {
  const labels = await page
    .getByRole("navigation", { name: "Primary" })
    .getByRole("link")
    .allTextContents();
  return labels.map((label) => label.replace(navigationCountBadgeSuffix, "").trim());
}

export function primaryNavigationLink(page: Page, label: string): Locator {
  return page
    .getByRole("navigation", { name: "Primary" })
    .getByRole("link", { name: new RegExp(`^${label}\\s*\\d*$`) });
}

export async function openUploadDialog(page: Page): Promise<Locator> {
  await page.getByRole("button", { name: "Upload SOP", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "SOP upload" });
  await expect(dialog.getByRole("heading", { name: "Upload SOP", exact: true })).toBeVisible();
  return dialog;
}

export type SyntheticUpload = {
  readonly title: string;
  readonly fileName: string;
  readonly mimeType: string;
  readonly bytes: Buffer;
};

export async function submitUploadInDialog(
  page: Page,
  dialog: Locator,
  upload: SyntheticUpload,
  savedTimeoutMs = 30_000,
): Promise<string> {
  await dialog.getByLabel("Title", { exact: true }).fill(upload.title);
  await dialog.getByLabel("SOP file", { exact: true }).setInputFiles({
    name: upload.fileName,
    mimeType: upload.mimeType,
    buffer: upload.bytes,
  });
  await dialog.getByRole("button", { name: "Upload", exact: true }).click();
  await expect(dialog.getByRole("heading", { name: "Upload saved", exact: true })).toBeVisible({
    timeout: savedTimeoutMs,
  });
  const documentId = new URL(page.url()).searchParams.get("document");
  expect(z.uuid().safeParse(documentId).success).toBe(true);
  return documentId!;
}

export async function uploadPdfFromLibrary(
  page: Page,
  title: string,
  fileName: string,
  bytes: Buffer,
): Promise<string> {
  await page.goto("/documents");
  const dialog = await openUploadDialog(page);
  return submitUploadInDialog(page, dialog, { title, fileName, mimeType: "application/pdf", bytes });
}

export async function openDocumentActions(page: Page, title: string): Promise<void> {
  await page.getByRole("button", { name: `Actions for ${title}`, exact: true }).click();
}
