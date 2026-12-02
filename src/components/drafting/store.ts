import { z } from "zod";

export const sopDraftSchema = z.object({
  id: z.string(),
  title: z.string(),
  documentCode: z.string(),
  purpose: z.string(),
  scope: z.string(),
  responsibilities: z.string(),
  steps: z.array(z.string()),
  safetyNotes: z.string(),
  photoNames: z.array(z.string()),
  photoCount: z.number().int().min(0),
  createdByName: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  status: z.enum(["DRAFT", "PUBLISHED"]),
  publishedDocumentId: z.string().optional(),
});

export type SopDraft = z.infer<typeof sopDraftSchema>;

export const sopDraftsChangedEvent = "sop-drafts-changed";

function storageKeyForUser(userId: string): string {
  return `ai-sop-drafts:v1:${userId}`;
}

export function listSopDrafts(userId: string): SopDraft[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(storageKeyForUser(userId));
    if (!raw) return [];
    const parsed = z.array(sopDraftSchema).safeParse(JSON.parse(raw));
    if (!parsed.success) return [];
    return [...parsed.data].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  } catch {
    return [];
  }
}

function persistSopDrafts(userId: string, drafts: SopDraft[]) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(storageKeyForUser(userId), JSON.stringify(drafts));
    window.dispatchEvent(new Event(sopDraftsChangedEvent));
  } catch {
    // Ignore storage quota or private-browsing failures.
  }
}

export function upsertSopDraft(userId: string, draft: SopDraft): SopDraft[] {
  const existing = listSopDrafts(userId).filter((entry) => entry.id !== draft.id);
  const next = [draft, ...existing].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  persistSopDrafts(userId, next);
  return next;
}

export function removeSopDraft(userId: string, draftId: string): SopDraft[] {
  const next = listSopDrafts(userId).filter((entry) => entry.id !== draftId);
  persistSopDrafts(userId, next);
  return next;
}

export function markSopDraftPublished(
  userId: string,
  draftId: string,
  publishedDocumentId: string,
): SopDraft[] {
  const now = new Date().toISOString();
  const next = listSopDrafts(userId).map((entry) =>
    entry.id === draftId
      ? {
          ...entry,
          status: "PUBLISHED" as const,
          publishedDocumentId,
          updatedAt: now,
        }
      : entry,
  );
  persistSopDrafts(userId, next);
  return next;
}
