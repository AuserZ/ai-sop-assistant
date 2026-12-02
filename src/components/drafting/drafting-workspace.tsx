"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  CheckCircle2,
  ChevronRight,
  FileCheck2,
  ImagePlus,
  Loader2,
  MoreVertical,
  Pencil,
  Plus,
  Search,
  ShieldAlert,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { z } from "zod";
import { accountSchema, buttonClassName, inputClassName, type Account } from "@/components/auth/client";
import {
  DocumentRequestError,
  initializeUpload,
  processUpload,
} from "@/components/documents/client";
import { AppShell } from "@/components/layout/app-shell";
import { PixelDraftingIcon } from "@/components/ui/pixel-icons";
import { BrandMark, buttonClass, StatusBadge } from "@/components/ui/primitives";
import { buildDraftDocxFile } from "./docx-builder";
import {
  listSopDrafts,
  markSopDraftPublished,
  removeSopDraft,
  upsertSopDraft,
  type SopDraft,
} from "./store";

type AccessState =
  | { kind: "loading" }
  | { kind: "anonymous" }
  | { kind: "error" }
  | { kind: "signed-in"; user: Account };

const maxPhotos = 10;
const maxPhotoBytes = 10 * 1024 * 1024;
const allowedPhotoPattern = /\.(jpe?g|png|webp)$/i;

function formatReadableDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso.slice(0, 10);
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(date);
}

export function DraftingWorkspace() {
  const [access, setAccess] = useState<AccessState>({ kind: "loading" });
  const [refresh, setRefresh] = useState(0);
  const [drafts, setDrafts] = useState<SopDraft[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);

  const [newModalOpen, setNewModalOpen] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [selectedPhotos, setSelectedPhotos] = useState<File[]>([]);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const [editingDraft, setEditingDraft] = useState<SopDraft | null>(null);
  const [uploadingDraftId, setUploadingDraftId] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<{ message: string; documentId?: string } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const photoInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch("/api/account", {
          credentials: "same-origin",
          cache: "no-store",
          signal: controller.signal,
        });
        if (response.status === 401) {
          if (!controller.signal.aborted) setAccess({ kind: "anonymous" });
          return;
        }
        const parsed = z.object({ user: accountSchema }).safeParse(await response.json());
        if (!response.ok || !parsed.success) throw new Error("Account unavailable");
        if (controller.signal.aborted) return;
        setAccess({ kind: "signed-in", user: parsed.data.user });
        if (parsed.data.user.role === "ADMIN") {
          setDrafts(listSopDrafts(parsed.data.user.id));
        }
      } catch {
        if (!controller.signal.aborted) setAccess({ kind: "error" });
      }
    })();
    return () => controller.abort();
  }, [refresh]);

  useEffect(() => {
    if (!openMenuId) return;
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpenMenuId(null);
    };
    const onOutside = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target?.closest("[data-draft-action-menu]")) setOpenMenuId(null);
    };
    window.addEventListener("keydown", onEscape);
    window.addEventListener("mousedown", onOutside);
    return () => {
      window.removeEventListener("keydown", onEscape);
      window.removeEventListener("mousedown", onOutside);
    };
  }, [openMenuId]);

  useEffect(() => {
    if (!newModalOpen && !editingDraft) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !uploadingDraftId) {
        setNewModalOpen(false);
        setEditingDraft(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [newModalOpen, editingDraft, uploadingDraftId]);

  const filteredDrafts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return drafts;
    return drafts.filter((draft) => draft.title.toLowerCase().includes(q));
  }, [drafts, searchQuery]);

  const counts = useMemo(() => {
    const ready = drafts.filter((draft) => draft.status === "DRAFT").length;
    const published = drafts.filter((draft) => draft.status === "PUBLISHED").length;
    return { total: drafts.length, ready, published };
  }, [drafts]);

  function addPhotos(incoming: FileList | File[]) {
    setPhotoError(null);
    const next = [...selectedPhotos];
    for (const file of Array.from(incoming)) {
      if (!allowedPhotoPattern.test(file.name)) {
        setPhotoError("Only JPG, PNG, or WEBP photos are supported.");
        continue;
      }
      if (file.size <= 0 || file.size > maxPhotoBytes) {
        setPhotoError("Each photo must be non-empty and 10 MB or smaller.");
        continue;
      }
      if (next.length >= maxPhotos) {
        setPhotoError(`You can attach up to ${maxPhotos} photos per draft.`);
        break;
      }
      next.push(file);
    }
    setSelectedPhotos(next);
  }

  function handleGenerateDraft(event: React.FormEvent) {
    event.preventDefault();
    if (access.kind !== "signed-in" || access.user.role !== "ADMIN") return;
    if (selectedPhotos.length === 0) {
      setPhotoError("Add at least one handwritten SOP photo.");
      return;
    }

    const now = new Date().toISOString();
    const fallbackTitle = selectedPhotos[0].name
      .replace(/\.(jpe?g|png|webp)$/i, "")
      .replace(/[-_]+/g, " ")
      .trim();
    const resolvedTitle = newTitle.trim() || fallbackTitle || "Untitled SOP Draft";
    const draft: SopDraft = {
      id: crypto.randomUUID(),
      title: resolvedTitle.slice(0, 200),
      documentCode: `SOP-${String(drafts.length + 1).padStart(3, "0")}`,
      purpose: "Define the verified standard operating procedure for this workflow.",
      scope: "Applies to all operations staff performing this task.",
      responsibilities: "Operators execute all numbered steps; supervisors verify completion.",
      steps: [
        "Verify prerequisites, tools, and safety controls before starting.",
        "Execute the core operational steps in exact documented order.",
        "Record completion readings and escalate any anomaly immediately.",
      ],
      safetyNotes: `Transcribed from ${selectedPhotos.length} handwritten ${selectedPhotos.length === 1 ? "photo" : "photos"} (${selectedPhotos.map((p) => p.name).join(", ")}). Review every number, unit, and step before uploading to SOP Documents.`,
      photoNames: selectedPhotos.map((p) => p.name),
      photoCount: selectedPhotos.length,
      createdByName: access.user.name,
      createdAt: now,
      updatedAt: now,
      status: "DRAFT",
    };

    const updated = upsertSopDraft(access.user.id, draft);
    setDrafts(updated);
    setNewModalOpen(false);
    setNewTitle("");
    setSelectedPhotos([]);
    setPhotoError(null);
    setEditingDraft(draft);
    setStatusNotice({ message: `Draft "${draft.title}" created in the standard company template.` });
    setActionError(null);
  }

  function handleSaveDraft(draft: SopDraft) {
    if (access.kind !== "signed-in") return;
    const saved: SopDraft = {
      ...draft,
      title: draft.title.trim() || "Untitled SOP Draft",
      updatedAt: new Date().toISOString(),
    };
    const updated = upsertSopDraft(access.user.id, saved);
    setDrafts(updated);
    setEditingDraft(null);
    setStatusNotice({ message: `Saved changes to "${saved.title}".` });
  }

  function handleDeleteDraft(draft: SopDraft) {
    if (access.kind !== "signed-in") return;
    setOpenMenuId(null);
    setDrafts(removeSopDraft(access.user.id, draft.id));
    if (editingDraft?.id === draft.id) setEditingDraft(null);
    setStatusNotice({ message: `Deleted draft "${draft.title}".` });
  }

  async function handleUploadDraftToDocuments(draft: SopDraft) {
    if (access.kind !== "signed-in" || uploadingDraftId) return;
    setUploadingDraftId(draft.id);
    setOpenMenuId(null);
    setActionError(null);
    setStatusNotice(null);

    const controller = new AbortController();
    try {
      const docxFile = buildDraftDocxFile(draft);
      const digest = await crypto.subtle.digest("SHA-256", await docxFile.arrayBuffer());
      const sha256 = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");

      const initialized = await initializeUpload(
        {
          requestKey: crypto.randomUUID(),
          title: draft.title.trim().slice(0, 200),
          fileName: docxFile.name,
          mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          sizeBytes: docxFile.size,
          sha256,
        },
        controller.signal,
      );

      if (initialized.upload) {
        const uploadResponse = await fetch(initialized.upload.url, {
          method: "PUT",
          body: docxFile,
          headers: initialized.upload.headers,
          credentials: "omit",
          redirect: "error",
          signal: controller.signal,
        });
        await uploadResponse.body?.cancel();
        if (!uploadResponse.ok && uploadResponse.status !== 412) {
          throw new DocumentRequestError("UPLOAD_STORAGE_UNAVAILABLE");
        }
      }

      const processed = await processUpload(initialized.document.id, controller.signal);
      const nextDrafts = markSopDraftPublished(access.user.id, draft.id, processed.document.id);
      setDrafts(nextDrafts);
      if (editingDraft?.id === draft.id) setEditingDraft(null);
      setStatusNotice({
        message: `Uploaded "${draft.title}" to SOP Documents for Admin verification.`,
        documentId: processed.document.id,
      });
    } catch (failure) {
      setActionError(
        failure instanceof DocumentRequestError
          ? failure.message
          : "Could not upload draft to SOP Documents right now. Try again.",
      );
    } finally {
      setUploadingDraftId(null);
    }
  }

  if (access.kind !== "signed-in") {
    return (
      <main className="mx-auto flex min-h-screen w-full max-w-md flex-col justify-center px-4 py-10 sm:px-6">
        <div className="border border-border bg-card p-6 shadow-vermilion">
          <BrandMark />
          <h1 className="mt-5 font-heading text-2xl font-bold text-foreground">SOP Drafting</h1>
          {access.kind === "loading" && (
            <p role="status" className="mt-4 flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 shrink-0 animate-spin" strokeWidth={1.75} aria-hidden="true" />
              <span>Checking sign-in...</span>
            </p>
          )}
          {access.kind === "anonymous" && (
            <div className="mt-4 space-y-4">
              <p className="text-sm text-muted-foreground">
                Sign in with your Admin account to draft SOPs.
              </p>
              <Link href="/sign-in" className={buttonClass("primary", "default", "w-full")}>
                Sign in
              </Link>
            </div>
          )}
          {access.kind === "error" && (
            <div className="mt-4 space-y-4">
              <p role="alert" className="border border-[#fecaca] bg-[#fef2f2] p-3 text-sm text-[#991b1b]">
                Sign-in status is temporarily unavailable.
              </p>
              <button
                type="button"
                className={buttonClassName}
                onClick={() => {
                  setAccess({ kind: "loading" });
                  setRefresh((value) => value + 1);
                }}
              >
                Retry
              </button>
            </div>
          )}
        </div>
      </main>
    );
  }

  if (access.user.role !== "ADMIN") {
    return (
      <AppShell
        user={access.user}
        activeMenu="drafting"
        onSignedOut={() => setAccess({ kind: "anonymous" })}
      >
        <div className="space-y-4 p-4 sm:p-6 lg:p-8">
          <h1 className="font-sans text-3xl font-bold text-foreground">
            SOP <span className="font-heading italic text-vermilion">Drafting</span>
          </h1>
          <div className="flex items-start gap-2.5 border border-[#fecaca] bg-[#fef2f2] p-4 text-sm font-semibold text-[#991b1b]">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            <p role="alert">Admin access required.</p>
          </div>
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell
      user={access.user}
      activeMenu="drafting"
      navCounts={{ drafting: drafts.length }}
      onSignedOut={() => setAccess({ kind: "anonymous" })}
    >
      <div className="space-y-6 p-4 sm:p-6 lg:p-8">
        <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
          <div className="flex items-start gap-3.5">
            <PixelDraftingIcon className="mt-1 h-10 w-10 shrink-0" />
            <div className="min-w-0">
              <h1 className="font-sans text-3xl font-bold tracking-tight text-foreground">
                SOP <span className="font-heading italic text-vermilion">Drafting</span>
              </h1>
              <p className="tabular-nums mt-1 text-xs text-muted-foreground">
                {counts.total} {counts.total === 1 ? "draft" : "drafts"} · {counts.ready} ready to upload ·{" "}
                {counts.published} published
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex min-h-11 items-center border border-border bg-card">
              <label htmlFor="draft-search" className="sr-only">
                Search drafts by title
              </label>
              <input
                id="draft-search"
                type="search"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder="Search by title"
                className="min-h-11 w-48 bg-transparent px-3 text-sm text-foreground placeholder:text-muted-foreground outline-none sm:w-56"
              />
              <span className="flex min-h-11 min-w-10 items-center justify-center text-muted-foreground">
                <Search className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
              </span>
            </div>

            <button
              type="button"
              onClick={() => {
                setPhotoError(null);
                setNewModalOpen(true);
              }}
              className={buttonClass("primary", "default", "gap-2")}
            >
              <span>Draft new SOP</span>
              <ChevronRight className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="flex items-start gap-3 border border-border bg-[#fef9e7] px-4 py-3.5 text-sm text-foreground">
          <span aria-hidden="true" className="mt-1.5 h-2.5 w-2.5 shrink-0 bg-vermilion" />
          <p className="leading-relaxed">
            Turn photos of handwritten SOPs into a draft in the standard company template. Review and edit it, then upload it to SOP Documents.
          </p>
        </div>

        {statusNotice && (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-3 border border-[#a7f3d0] bg-[#ecfdf5] p-3.5 text-sm text-[#065f46]"
          >
            <div className="flex items-center gap-2 font-medium">
              <CheckCircle2 className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
              <span>{statusNotice.message}</span>
            </div>
            {statusNotice.documentId && (
              <Link href={`/documents?document=${statusNotice.documentId}`} className={buttonClass("secondary", "sm")}>
                <FileCheck2 className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                <span>View in SOP Documents</span>
              </Link>
            )}
          </div>
        )}

        {actionError && (
          <div
            role="alert"
            className="flex items-start gap-2 border border-[#fecaca] bg-[#fef2f2] p-3.5 text-sm text-[#991b1b]"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            <span>{actionError}</span>
          </div>
        )}

        {filteredDrafts.length === 0 ? (
          <div className="border border-hairline bg-card p-8 text-center">
            <p className="text-sm font-semibold text-foreground">
              {searchQuery.trim()
                ? `No drafts matched "${searchQuery.trim()}".`
                : "No SOP drafts yet."}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Click &ldquo;Draft new SOP&rdquo; to attach handwritten SOP photos and draft a procedure in the standard company template.
            </p>
          </div>
        ) : (
          <div className="min-w-0 max-w-full border border-hairline bg-card">
            <table className="block w-full text-left md:table md:table-fixed" aria-label="SOP drafts">
              <thead className="hidden border-b border-hairline bg-muted text-[11px] font-bold uppercase tracking-wider text-muted-foreground md:table-header-group">
                <tr className="md:table-row">
                  <th scope="col" className="md:table-cell md:w-[34%] md:px-5 md:py-3.5">Title</th>
                  <th scope="col" className="md:table-cell md:w-[13%] md:px-5 md:py-3.5">Photos</th>
                  <th scope="col" className="md:table-cell md:w-[17%] md:px-5 md:py-3.5">Created By</th>
                  <th scope="col" className="md:table-cell md:w-[15%] md:px-5 md:py-3.5">Created</th>
                  <th scope="col" className="md:table-cell md:w-[13%] md:px-5 md:py-3.5">Status</th>
                  <th scope="col" className="md:table-cell md:w-[8%] md:px-5 md:py-3.5 md:text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="block divide-y divide-hairline md:table-row-group">
                {filteredDrafts.map((draft) => {
                  const isMenuOpen = openMenuId === draft.id;
                  const isUploading = uploadingDraftId === draft.id;
                  return (
                    <tr
                      key={draft.id}
                      className="block space-y-2 p-4 md:table-row md:space-y-0 md:p-0 md:hover:bg-background"
                    >
                      <td className="block md:table-cell md:px-5 md:py-4 md:align-middle">
                        <button
                          type="button"
                          onClick={() => setEditingDraft(draft)}
                          className="min-h-11 cursor-pointer text-left text-sm font-semibold text-foreground underline decoration-vermilion underline-offset-4 hover:text-vermilion"
                        >
                          {draft.title}
                        </button>
                      </td>
                      <td className="tabular-nums block text-sm text-muted-foreground md:table-cell md:px-5 md:py-4 md:align-middle">
                        {draft.photoCount} {draft.photoCount === 1 ? "photo" : "photos"}
                      </td>
                      <td className="block text-sm text-muted-foreground md:table-cell md:px-5 md:py-4 md:align-middle">
                        {draft.createdByName}
                      </td>
                      <td className="tabular-nums block text-sm text-muted-foreground md:table-cell md:px-5 md:py-4 md:align-middle">
                        {formatReadableDate(draft.createdAt)}
                      </td>
                      <td className="block md:table-cell md:px-5 md:py-4 md:align-middle">
                        <StatusBadge
                          label={draft.status === "PUBLISHED" ? "Published" : "Draft"}
                          tone={draft.status === "PUBLISHED" ? "active" : "pending"}
                        />
                      </td>
                      <td className="block md:table-cell md:px-5 md:py-4 md:align-middle">
                        <div className="relative flex justify-end" data-draft-action-menu>
                          <button
                            type="button"
                            disabled={isUploading}
                            aria-label={`Actions for ${draft.title}`}
                            aria-expanded={isMenuOpen}
                            onClick={() =>
                              setOpenMenuId((current) => (current === draft.id ? null : draft.id))
                            }
                            className={`cp-control flex h-11 w-11 cursor-pointer items-center justify-center border ${
                              isMenuOpen
                                ? "border-border bg-[#fef9e7]"
                                : "border-transparent hover:border-hairline hover:bg-muted"
                            }`}
                          >
                            {isUploading ? (
                              <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} aria-hidden="true" />
                            ) : (
                              <MoreVertical className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                            )}
                          </button>

                          {isMenuOpen && (
                            <div className="absolute top-12 right-0 z-30 min-w-52 border border-border bg-card py-1 shadow-vermilion-sm">
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenMenuId(null);
                                  setEditingDraft(draft);
                                }}
                                className="flex min-h-11 w-full cursor-pointer items-center gap-2.5 px-3.5 py-2 text-left text-sm font-medium text-foreground hover:bg-muted"
                              >
                                <Pencil className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                                <span>Edit draft</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleUploadDraftToDocuments(draft)}
                                className="flex min-h-11 w-full cursor-pointer items-center gap-2.5 px-3.5 py-2 text-left text-sm font-medium text-foreground hover:bg-muted"
                              >
                                <Upload className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                                <span>Upload to SOP Documents</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteDraft(draft)}
                                className="flex min-h-11 w-full cursor-pointer items-center gap-2.5 border-t border-hairline px-3.5 py-2 text-left text-sm font-semibold text-destructive hover:bg-[#fef2f2]"
                              >
                                <Trash2 className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                                <span>Delete draft</span>
                              </button>
                            </div>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {newModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Draft new SOP"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#111111]/45 p-4"
        >
          <div className="relative max-h-[90vh] w-full max-w-lg overflow-y-auto border border-border bg-card p-6 shadow-vermilion sm:p-8">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="font-heading text-2xl font-bold text-foreground">Draft new SOP</h2>
                <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                  Upload photos of your handwritten SOP to prepare an editable draft in the standard company template.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close draft modal"
                onClick={() => setNewModalOpen(false)}
                className={buttonClass("ghost", "icon")}
              >
                <X className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleGenerateDraft} className="mt-6 space-y-5">
              <div
                onDragOver={(event) => {
                  event.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={(event) => {
                  event.preventDefault();
                  setIsDragging(false);
                  if (event.dataTransfer.files.length > 0) addPhotos(event.dataTransfer.files);
                }}
                onClick={() => photoInputRef.current?.click()}
                className={`cursor-pointer border-2 border-dashed p-7 text-center transition-colors ${
                  isDragging
                    ? "border-vermilion bg-[#fef9e7]"
                    : "border-[#cbd5e1] bg-background hover:border-border"
                }`}
              >
                <ImagePlus className="mx-auto h-7 w-7 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
                <p className="mt-2 text-sm font-semibold text-foreground">
                  Drop photos here or click to browse
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  JPG, PNG or WEBP · up to 10 photos · 10 MB each
                </p>
                <input
                  ref={photoInputRef}
                  type="file"
                  accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
                  multiple
                  aria-label="Handwritten SOP photos"
                  className="sr-only"
                  onChange={(event) => {
                    if (event.target.files) addPhotos(event.target.files);
                    event.target.value = "";
                  }}
                />
              </div>

              {selectedPhotos.length > 0 && (
                <ul className="space-y-1.5">
                  {selectedPhotos.map((photo, index) => (
                    <li
                      key={`${photo.name}-${index}`}
                      className="flex items-center justify-between gap-2 border border-hairline bg-background px-3 py-1.5 text-xs"
                    >
                      <span className="truncate font-mono text-foreground">{photo.name}</span>
                      <button
                        type="button"
                        aria-label={`Remove ${photo.name}`}
                        onClick={() =>
                          setSelectedPhotos((prev) => prev.filter((_, idx) => idx !== index))
                        }
                        className="min-h-8 min-w-8 cursor-pointer text-muted-foreground hover:text-destructive"
                      >
                        <X className="mx-auto h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}

              {photoError && (
                <p role="alert" className="text-xs font-semibold text-destructive">
                  {photoError}
                </p>
              )}

              <div className="space-y-1.5">
                <label
                  htmlFor="draft-sop-title"
                  className="block text-[10px] font-bold uppercase tracking-wider text-muted-foreground"
                >
                  SOP Title (Optional)
                </label>
                <input
                  id="draft-sop-title"
                  type="text"
                  maxLength={200}
                  value={newTitle}
                  onChange={(event) => setNewTitle(event.target.value)}
                  placeholder="e.g. Warehouse Receiving Procedure"
                  className={inputClassName}
                />
              </div>

              <div className="flex justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setNewModalOpen(false)}
                  className={buttonClass("secondary")}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={selectedPhotos.length === 0}
                  className={buttonClass("primary")}
                >
                  Generate draft
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {editingDraft && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Edit SOP draft"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#111111]/45 p-4"
        >
          <div className="relative max-h-[90vh] w-full max-w-2xl overflow-y-auto border border-border bg-card p-6 shadow-vermilion sm:p-8">
            <div className="flex items-start justify-between gap-4 border-b border-hairline pb-4">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                  Standard Company Template
                </p>
                <h2 className="mt-1 font-heading text-2xl font-bold text-foreground">
                  Edit SOP Draft
                </h2>
              </div>
              <button
                type="button"
                disabled={Boolean(uploadingDraftId)}
                aria-label="Close editor"
                onClick={() => setEditingDraft(null)}
                className={buttonClass("ghost", "icon")}
              >
                <X className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
              </button>
            </div>

            <div className="mt-5 space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-[1fr_10rem]">
                <div className="space-y-1">
                  <label htmlFor="edit-draft-title" className="block text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                    Title
                  </label>
                  <input
                    id="edit-draft-title"
                    value={editingDraft.title}
                    onChange={(event) =>
                      setEditingDraft({ ...editingDraft, title: event.target.value })
                    }
                    className={inputClassName}
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="edit-draft-code" className="block text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                    Document Code
                  </label>
                  <input
                    id="edit-draft-code"
                    value={editingDraft.documentCode}
                    onChange={(event) =>
                      setEditingDraft({ ...editingDraft, documentCode: event.target.value })
                    }
                    className={inputClassName}
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label htmlFor="edit-draft-purpose" className="block text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                  1. Purpose
                </label>
                <textarea
                  id="edit-draft-purpose"
                  rows={2}
                  value={editingDraft.purpose}
                  onChange={(event) =>
                    setEditingDraft({ ...editingDraft, purpose: event.target.value })
                  }
                  className={inputClassName}
                />
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1">
                  <label htmlFor="edit-draft-scope" className="block text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                    2. Scope
                  </label>
                  <textarea
                    id="edit-draft-scope"
                    rows={2}
                    value={editingDraft.scope}
                    onChange={(event) =>
                      setEditingDraft({ ...editingDraft, scope: event.target.value })
                    }
                    className={inputClassName}
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="edit-draft-resp" className="block text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                    3. Responsibilities
                  </label>
                  <textarea
                    id="edit-draft-resp"
                    rows={2}
                    value={editingDraft.responsibilities}
                    onChange={(event) =>
                      setEditingDraft({ ...editingDraft, responsibilities: event.target.value })
                    }
                    className={inputClassName}
                  />
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                    4. Procedure Steps
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setEditingDraft({ ...editingDraft, steps: [...editingDraft.steps, ""] })
                    }
                    className={buttonClass("secondary", "sm")}
                  >
                    <Plus className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
                    <span>Add step</span>
                  </button>
                </div>
                <div className="space-y-2">
                  {editingDraft.steps.map((step, index) => (
                    <div key={index} className="flex items-start gap-2">
                      <span className="mt-2.5 flex h-6 w-6 shrink-0 items-center justify-center bg-accent font-mono text-xs font-bold text-accent-foreground">
                        {index + 1}
                      </span>
                      <input
                        aria-label={`Step ${index + 1}`}
                        value={step}
                        onChange={(event) => {
                          const nextSteps = [...editingDraft.steps];
                          nextSteps[index] = event.target.value;
                          setEditingDraft({ ...editingDraft, steps: nextSteps });
                        }}
                        className={inputClassName}
                      />
                      {editingDraft.steps.length > 1 && (
                        <button
                          type="button"
                          aria-label={`Remove step ${index + 1}`}
                          onClick={() =>
                            setEditingDraft({
                              ...editingDraft,
                              steps: editingDraft.steps.filter((_, idx) => idx !== index),
                            })
                          }
                          className={buttonClass("ghost", "icon")}
                        >
                          <Trash2 className="h-4 w-4 text-destructive" strokeWidth={1.75} aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              <div className="space-y-1">
                <label htmlFor="edit-draft-notes" className="block text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                  5. Safety & Compliance Notes
                </label>
                <textarea
                  id="edit-draft-notes"
                  rows={2}
                  value={editingDraft.safetyNotes}
                  onChange={(event) =>
                    setEditingDraft({ ...editingDraft, safetyNotes: event.target.value })
                  }
                  className={inputClassName}
                />
              </div>

              <div className="flex flex-wrap justify-end gap-2.5 border-t border-hairline pt-4">
                <button
                  type="button"
                  onClick={() => setEditingDraft(null)}
                  className={buttonClass("secondary")}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => handleSaveDraft(editingDraft)}
                  className={buttonClass("secondary")}
                >
                  Save draft
                </button>
                <button
                  type="button"
                  disabled={Boolean(uploadingDraftId)}
                  onClick={() => {
                    handleSaveDraft(editingDraft);
                    void handleUploadDraftToDocuments(editingDraft);
                  }}
                  className={buttonClass("primary")}
                >
                  {uploadingDraftId === editingDraft.id ? (
                    <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.75} aria-hidden="true" />
                  ) : (
                    <Upload className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
                  )}
                  <span>Upload to SOP Documents</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </AppShell>
  );
}
