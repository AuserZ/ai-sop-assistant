import { expect, type Locator, type Page } from "@playwright/test";
import { z } from "zod";

// S18: Admin gains Chat Log; SOP Drafting stays hidden from primary navigation.
export const staffPrimaryMenus = ["Chat", "SOP Documents"];
export const adminPrimaryMenus = ["Chat", "SOP Documents", "User Management", "Chat Log"];

// The desktop sidebar appends a numeric count badge to some menu labels.
const navigationCountBadgeSuffix = /\d+$/;

export async function primaryNavigationLabels(page: Page): Promise<string[]> {
  // Pages render a signed-out/loading card before the app shell, so wait for the menu itself.
  const links = page.getByRole("navigation", { name: "Primary" }).getByRole("link");
  await expect(links.first()).toBeVisible();
  const labels = await links.allTextContents();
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
  const savedHeading = dialog.getByRole("heading", { name: "Upload saved", exact: true });
  try {
    await expect(savedHeading).toBeVisible({ timeout: savedTimeoutMs });
  } catch (failure) {
    const dialogText = await dialog.innerText({ timeout: 1_000 }).catch(() => "<dialog not present>");
    throw new Error(`Upload dialog never showed "Upload saved". Dialog text: ${dialogText}`, { cause: failure });
  }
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
