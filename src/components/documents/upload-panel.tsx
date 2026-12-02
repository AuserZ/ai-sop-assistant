"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useForm } from "react-hook-form";
import {
  AlertCircle,
  CheckCircle2,
  FileCheck2,
  FileText,
  Loader2,
  RefreshCw,
  UploadCloud,
  X,
} from "lucide-react";
import { z } from "zod";
import type {
  DocumentLibraryResponse,
  DocumentUploadDto,
  UploadInput,
} from "@/server/documents/contracts";
import { accountSchema, buttonClassName, inputClassName, type Account } from "@/components/auth/client";
import { buildDraftDocxFile } from "@/components/drafting/docx-builder";
import {
  listSopDrafts,
  markSopDraftPublished,
  sopDraftsChangedEvent,
  type SopDraft,
} from "@/components/drafting/store";
import { AppShell } from "@/components/layout/app-shell";
import { BrandMark, buttonClass, StatusBadge } from "@/components/ui/primitives";
import {
  DocumentRequestError,
  initializeUpload,
  listLibraryDocuments,
  maximumUploadBytes,
  processingFailureMessage,
  processUpload,
  readUpload,
  uploadFailureMessage,
} from "./client";
import { LibraryPanel } from "./library-panel";

type AccessState =
  | { kind: "loading" }
  | { kind: "anonymous" }
  | { kind: "error" }
  | { kind: "signed-in"; user: Account };
type UploadAttempt = { file: File; input: UploadInput; sourceDraftId?: string };
type UploadModalTab = "file" | "draft";

const uploadTimeoutMilliseconds = 120_000;

function setUploadReference(id?: string) {
  const location = new URL(window.location.href);
  if (id) location.searchParams.set("document", id);
  else location.searchParams.delete("document");
  window.history.replaceState(null, "", `${location.pathname}${location.search}`);
}

export function UploadPanel() {
  const [access, setAccess] = useState<AccessState>({ kind: "loading" });
  const [refresh, setRefresh] = useState(0);
  const [libraryRefresh, setLibraryRefresh] = useState(0);
  const [documentCount, setDocumentCount] = useState<number | null>(null);
  const [initialLibrary, setInitialLibrary] = useState<DocumentLibraryResponse | null>(null);
  const [initialLibraryError, setInitialLibraryError] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [modalTab, setModalTab] = useState<UploadModalTab>("file");
  const [readyDrafts, setReadyDrafts] = useState<SopDraft[]>([]);
  const [selectedDraftId, setSelectedDraftId] = useState<string | null>(null);

  const [file, setFile] = useState<File | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [document, setDocument] = useState<DocumentUploadDto | null>(null);
  const [phase, setPhase] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement | null>(null);
  const attempt = useRef<UploadAttempt | null>(null);
  const activeOperation = useRef<AbortController | null>(null);

  const {
    register,
    handleSubmit,
    getValues,
    setValue,
    reset,
    formState: { errors },
  } = useForm<{ title: string }>({ defaultValues: { title: "" } });
  const busy = phase !== null;

  function applySavedDocument(nextDocument: DocumentUploadDto, sourceDraftId?: string) {
    setDocument(nextDocument);
    setLibraryRefresh((value) => value + 1);
    if (sourceDraftId && access.kind === "signed-in") {
      markSopDraftPublished(access.user.id, sourceDraftId, nextDocument.id);
    }
  }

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
        const result = z.object({ user: accountSchema }).safeParse(await response.json());
        if (!response.ok || !result.success) throw new Error("Account unavailable");
        if (controller.signal.aborted) return;

        const reference = new URL(window.location.href).searchParams.get("document");
        if (reference && result.data.user.role === "ADMIN" && !z.uuid().safeParse(reference).success) {
          setAccess({ kind: "signed-in", user: result.data.user });
          throw new DocumentRequestError("NOT_FOUND");
        }

        const [libraryOutcome, savedOutcome] = await Promise.all([
          listLibraryDocuments({}, controller.signal)
            .then((data) => ({ data, error: null as string | null }))
            .catch((failure: unknown) => ({
              data: null,
              error:
                failure instanceof DocumentRequestError
                  ? failure.message
                  : "The SOP library is temporarily unavailable. Try again.",
            })),
          reference && result.data.user.role === "ADMIN"
            ? readUpload(reference, controller.signal)
            : Promise.resolve(null),
        ]);
        if (controller.signal.aborted) return;
        setInitialLibrary(libraryOutcome.data);
        setInitialLibraryError(libraryOutcome.error);
        if (savedOutcome) {
          setDocument(savedOutcome.document);
          setModalOpen(true);
        }
        setAccess({ kind: "signed-in", user: result.data.user });
      } catch (failure) {
        if (controller.signal.aborted) return;
        if (failure instanceof DocumentRequestError) setError(failure.message);
        else setAccess({ kind: "error" });
      }
    })();
    return () => {
      controller.abort();
      activeOperation.current?.abort();
    };
  }, [refresh]);

  useEffect(() => {
    if (access.kind !== "signed-in" || access.user.role !== "ADMIN") return;
    const userId = access.user.id;
    const syncDrafts = () => {
      const drafts = listSopDrafts(userId).filter((entry) => entry.status === "DRAFT");
      setReadyDrafts(drafts);
      setSelectedDraftId((current) =>
        current && drafts.some((entry) => entry.id === current) ? current : (drafts[0]?.id ?? null),
      );
    };
    syncDrafts();
    window.addEventListener(sopDraftsChangedEvent, syncDrafts);
    return () => window.removeEventListener(sopDraftsChangedEvent, syncDrafts);
  }, [access]);

  useEffect(() => {
    if (!modalOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) {
        setModalOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [modalOpen, busy]);

  async function run(work: (signal: AbortSignal) => Promise<void>) {
    if (activeOperation.current) return;
    const controller = new AbortController();
    activeOperation.current = controller;
    setError(null);
    setPhase("Checking file...");
    try {
      await work(controller.signal);
    } catch (failure) {
      if (controller.signal.aborted) return;
      const code = failure instanceof DocumentRequestError ? failure.code : "UPLOAD_UNAVAILABLE";
      setError(new DocumentRequestError(code).message);
      if (code === "UNAUTHENTICATED") {
        setDocument(null);
        attempt.current = null;
        setAccess({ kind: "anonymous" });
      } else if (code === "FORBIDDEN") {
        setDocument(null);
        attempt.current = null;
        setAccess((current) =>
          current.kind === "signed-in"
            ? { kind: "signed-in", user: { ...current.user, role: "STAFF" } }
            : current,
        );
      }
    } finally {
      if (activeOperation.current === controller) {
        activeOperation.current = null;
        if (!controller.signal.aborted) setPhase(null);
      }
    }
  }

  async function finish(id: string, signal: AbortSignal, sourceDraftId?: string) {
    setPhase("Checking uploaded bytes...");
    try {
      applySavedDocument((await processUpload(id, signal)).document, sourceDraftId);
    } catch (failure) {
      if (failure instanceof DocumentRequestError && failure.code === "UPLOAD_FINALIZING") {
        applySavedDocument((await readUpload(id, signal)).document, sourceDraftId);
      }
      throw failure;
    }
  }

  async function upload(selected: UploadAttempt, signal: AbortSignal) {
    const initialized = await initializeUpload(selected.input, signal);
    if (signal.aborted) return;
    setDocument(initialized.document);
    setUploadReference(initialized.document.id);
    if (initialized.document.uploadStatus === "ACCEPTED") {
      applySavedDocument(initialized.document, selected.sourceDraftId);
      return;
    }
    if (initialized.upload) {
      const authorization = initialized.upload;
      if (authorization.sizeBytes !== selected.file.size) throw new DocumentRequestError("UPLOAD_SIZE_MISMATCH");
      setPhase("Uploading file...");
      const response = await fetch(authorization.url, {
        method: "PUT",
        body: selected.file,
        headers: authorization.headers,
        credentials: "omit",
        redirect: "error",
        signal: AbortSignal.any([signal, AbortSignal.timeout(uploadTimeoutMilliseconds)]),
      });
      await response.body?.cancel();
      if (!response.ok && response.status !== 412) throw new DocumentRequestError("UPLOAD_STORAGE_UNAVAILABLE");
    }
    await finish(initialized.document.id, signal, selected.sourceDraftId);
  }

  function handleSelectedFile(selected: File | null) {
    setFile(selected);
    setFileError(null);
    attempt.current = null;
    if (selected && !getValues("title").trim()) {
      setValue("title", selected.name.replace(/\.(pdf|docx)$/i, "").slice(0, 200));
    }
  }

  function submitFileUpload(values: { title: string }) {
    setFileError(null);
    if (!file || !/\.(pdf|docx)$/i.test(file.name)) {
      setFileError("Choose a PDF or DOCX file.");
      fileInput.current?.focus();
      return;
    }
    if (!file.size || file.size > maximumUploadBytes) {
      setFileError("Choose a nonempty file no larger than 20 MB.");
      fileInput.current?.focus();
      return;
    }
    if (file.name.length > 200 || /[\\/\u0000-\u001f\u007f]/.test(file.name)) {
      setFileError("Use a file name of 200 characters or fewer, without path or control characters.");
      fileInput.current?.focus();
      return;
    }
    const selectedFile = file;
    void run(async (signal) => {
      if (!attempt.current) {
        const digest = await crypto.subtle.digest("SHA-256", await selectedFile.arrayBuffer());
        if (signal.aborted) return;
        attempt.current = {
          file: selectedFile,
          input: {
            requestKey: crypto.randomUUID(),
            title: values.title.trim() || selectedFile.name.replace(/\.(pdf|docx)$/i, "").slice(0, 200),
            fileName: selectedFile.name,
            mimeType: selectedFile.name.toLowerCase().endsWith(".pdf")
              ? "application/pdf"
              : "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            sizeBytes: selectedFile.size,
            sha256: Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join(""),
          },
        };
      }
      await upload(attempt.current, signal);
    });
  }

  function submitDraftUpload() {
    const selectedDraft = readyDrafts.find((entry) => entry.id === selectedDraftId);
    if (!selectedDraft) {
      setError("Select a draft to upload.");
      return;
    }
    const docxFile = buildDraftDocxFile(selectedDraft);
    void run(async (signal) => {
      const digest = await crypto.subtle.digest("SHA-256", await docxFile.arrayBuffer());
      if (signal.aborted) return;
      const nextAttempt: UploadAttempt = {
        file: docxFile,
        sourceDraftId: selectedDraft.id,
        input: {
          requestKey: crypto.randomUUID(),
          title: selectedDraft.title.trim().slice(0, 200),
          fileName: docxFile.name,
          mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          sizeBytes: docxFile.size,
          sha256: Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join(""),
        },
      };
      attempt.current = nextAttempt;
      await upload(nextAttempt, signal);
    });
  }

  function startAnother() {
    if (busy) return;
    attempt.current = null;
    setDocument(null);
    setFile(null);
    setError(null);
    setFileError(null);
    reset();
    setUploadReference();
  }

  function editForm() {
    attempt.current = null;
    setError(null);
  }

  if (access.kind !== "signed-in") {
    return (
      <main className="mx-auto flex min-h-screen w-full max-w-md flex-col justify-center px-4 py-10 sm:px-6">
        <div className="border border-border bg-card p-6 shadow-vermilion">
          <BrandMark />
          <h1 className="mt-5 font-heading text-2xl font-bold text-foreground">SOP Documents</h1>
          {access.kind === "loading" && (
            <p role="status" className="mt-4 flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 shrink-0 animate-spin" strokeWidth={1.75} aria-hidden="true" />
              <span>Checking sign-in...</span>
            </p>
          )}
          {access.kind === "anonymous" && (
            <div className="mt-4 space-y-4">
              <p className="text-sm text-muted-foreground">
                Sign in with your company account to view or manage SOP documents.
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

  if (access.user.role === "STAFF") {
    return (
      <AppShell
        user={access.user}
        activeMenu="documents"
        navCounts={{ documents: documentCount }}
        onSignedOut={() => setAccess({ kind: "anonymous" })}
      >
        <div className="space-y-6 p-4 sm:p-6 lg:p-8">
          <LibraryPanel
            role="STAFF"
            initialData={initialLibrary}
            initialError={initialLibraryError}
            refreshSignal={libraryRefresh}
            onCountChange={setDocumentCount}
          />
          <p className="text-xs text-muted-foreground">Only Admins can upload SOPs.</p>
        </div>
      </AppShell>
    );
  }

  function acceptedStatusMessage(saved: DocumentUploadDto) {
    if (saved.status === "PROCESSING") return "Processing SOP document...";
    if (saved.status === "PENDING_VERIFICATION") return "Extracted and ready for Admin verification.";
    if (saved.status === "ACTIVE") return "Verified and active for retrieval.";
    if (saved.status === "REJECTED") return "Extraction rejected during Admin verification.";
    if (saved.status === "DELETED") return "This SOP document has been deleted.";
    if (saved.status === "FAILED") return processingFailureMessage(saved);
    return "Queued for processing.";
  }

  const canOpenReview =
    document?.uploadStatus === "ACCEPTED" &&
    (document.status === "PENDING_VERIFICATION" ||
      document.status === "REJECTED" ||
      document.status === "ACTIVE");

  return (
    <AppShell
      user={access.user}
      activeMenu="documents"
      navCounts={{ documents: documentCount }}
      onSignedOut={() => setAccess({ kind: "anonymous" })}
    >
      <div className="p-4 sm:p-6 lg:p-8">
        <LibraryPanel
          role="ADMIN"
          initialData={initialLibrary}
          initialError={initialLibraryError}
          refreshSignal={libraryRefresh}
          onCountChange={setDocumentCount}
          onOpenUploadModal={() => {
            setError(null);
            setFileError(null);
            setModalOpen(true);
          }}
        />
      </div>

      {modalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="SOP upload"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#111111]/45 p-4"
        >
          <div
            className="relative max-h-[90vh] w-full max-w-lg overflow-y-auto border border-border bg-card p-6 shadow-vermilion sm:p-8"
            aria-busy={busy}
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="font-heading text-2xl font-bold text-foreground">
                  {document
                    ? document.uploadStatus === "ACCEPTED"
                      ? "Upload saved"
                      : "Upload status"
                    : "Upload SOP"}
                </h2>
                {!document && (
                  <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                    Upload a file or pick a draft from SOP Drafting. The text is extracted and the SOP goes to Review. It is used in answers once an admin sets it to Active.
                  </p>
                )}
              </div>
              <button
                type="button"
                disabled={busy}
                aria-label="Close upload modal"
                onClick={() => setModalOpen(false)}
                className={buttonClass("ghost", "icon")}
              >
                <X className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
              </button>
            </div>

            {document ? (
              <div className="mt-5 space-y-5" aria-label="Upload status">
                <div className="space-y-2 border border-hairline bg-background p-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-[#065f46]" strokeWidth={2} aria-hidden="true" />
                    <p className="break-words text-sm font-bold text-foreground">{document.title}</p>
                    {document.status && <StatusBadge label={document.status} />}
                  </div>
                  <p className="break-all font-mono text-xs text-muted-foreground">{document.fileName}</p>
                  {document.uploadStatus === "ACCEPTED" ? (
                    <>
                      <p
                        role={document.status === "FAILED" ? "alert" : undefined}
                        className={
                          document.status === "FAILED"
                            ? "border border-[#fecaca] bg-[#fef2f2] p-3 text-xs text-[#991b1b]"
                            : "text-xs text-muted-foreground"
                        }
                      >
                        {acceptedStatusMessage(document)}
                      </p>
                      {(document.status === "PENDING_VERIFICATION" ||
                        document.status === "ACTIVE" ||
                        document.status === "REJECTED") &&
                        document.summary && (
                          <p className="tabular-nums font-mono text-xs text-muted-foreground">
                            {document.summary.pageCount} pages · {document.summary.chunkCount} chunks ·{" "}
                            {document.summary.issueCount} review notes
                            {document.summary.hasPreview ? " · PDF preview ready" : ""}
                          </p>
                        )}
                    </>
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      {document.uploadStatus === "FINALIZING"
                        ? "The uploaded file is being checked."
                        : document.uploadStatus === "AWAITING_UPLOAD"
                          ? "The upload has not been accepted yet."
                          : uploadFailureMessage(document)}
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap justify-end gap-2.5">
                  {document.uploadStatus !== "ACCEPTED" && (
                    <button
                      type="button"
                      className={buttonClass("primary")}
                      disabled={busy}
                      onClick={() =>
                        void run(async (signal) => {
                          if (attempt.current) await upload(attempt.current, signal);
                          else await finish(document.id, signal);
                        })
                      }
                    >
                      {file ? "Retry upload" : "Check upload"}
                    </button>
                  )}
                  {canOpenReview && (
                    <Link href={`/documents/${document.id}/verify`} className={buttonClass("primary")}>
                      <FileCheck2 className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                      <span>Review and verify</span>
                    </Link>
                  )}
                  {document.uploadStatus === "ACCEPTED" &&
                    (document.status === "FAILED" || document.job?.state === "WAITING_FOR_PIPELINE") && (
                      <button
                        type="button"
                        className={buttonClass("primary")}
                        disabled={busy}
                        onClick={() =>
                          void run(async (signal) => {
                            setPhase("Re-queuing processing...");
                            applySavedDocument((await processUpload(document.id, signal)).document);
                          })
                        }
                      >
                        Retry processing
                      </button>
                    )}
                  {document.uploadStatus === "ACCEPTED" &&
                    (document.status === "UPLOADED" || document.status === "PROCESSING") && (
                      <button
                        type="button"
                        className={buttonClass("secondary")}
                        disabled={busy}
                        onClick={() =>
                          void run(async (signal) => {
                            setPhase("Refreshing status...");
                            applySavedDocument((await readUpload(document.id, signal)).document);
                          })
                        }
                      >
                        <RefreshCw className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                        <span>Refresh status</span>
                      </button>
                    )}
                  <button
                    type="button"
                    className={buttonClass("secondary")}
                    disabled={busy}
                    onClick={startAnother}
                  >
                    Choose another file
                  </button>
                  <button
                    type="button"
                    className={buttonClass("secondary")}
                    disabled={busy}
                    onClick={() => setModalOpen(false)}
                  >
                    Close
                  </button>
                </div>
              </div>
            ) : (
              <div className="mt-5 space-y-5">
                <div className="inline-flex border border-border">
                  <button
                    type="button"
                    onClick={() => setModalTab("file")}
                    className={`min-h-11 cursor-pointer px-4 text-xs font-bold ${
                      modalTab === "file"
                        ? "bg-primary text-primary-foreground"
                        : "bg-card text-foreground hover:bg-muted"
                    }`}
                  >
                    Upload file
                  </button>
                  <button
                    type="button"
                    onClick={() => setModalTab("draft")}
                    className={`flex min-h-11 cursor-pointer items-center gap-2 border-l border-border px-4 text-xs font-bold ${
                      modalTab === "draft"
                        ? "bg-primary text-primary-foreground"
                        : "bg-card text-foreground hover:bg-muted"
                    }`}
                  >
                    <span>From Draft SOP</span>
                    <span
                      className={`tabular-nums px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                        modalTab === "draft"
                          ? "bg-white text-foreground"
                          : "bg-primary text-primary-foreground"
                      }`}
                    >
                      {readyDrafts.length}
                    </span>
                  </button>
                </div>

                {modalTab === "file" ? (
                  <form
                    noValidate
                    className="space-y-5"
                    onSubmit={(event) => {
                      void handleSubmit(submitFileUpload)(event);
                    }}
                    onChange={editForm}
                  >
                    <div
                      onDragOver={(event) => {
                        event.preventDefault();
                        if (!busy) setIsDragging(true);
                      }}
                      onDragLeave={() => setIsDragging(false)}
                      onDrop={(event) => {
                        event.preventDefault();
                        setIsDragging(false);
                        if (busy) return;
                        const dropped = event.dataTransfer.files?.[0] ?? null;
                        if (dropped) handleSelectedFile(dropped);
                      }}
                      onClick={() => {
                        if (!busy) fileInput.current?.click();
                      }}
                      className={`cursor-pointer border-2 border-dashed p-7 text-center transition-colors ${
                        isDragging
                          ? "border-vermilion bg-[#fef9e7]"
                          : "border-[#cbd5e1] bg-background hover:border-border"
                      }`}
                    >
                      <UploadCloud className="mx-auto h-7 w-7 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
                      <p className="mt-2 text-sm font-semibold text-foreground">
                        Drop a file here or click to browse
                      </p>
                      <p className="mt-1 text-xs text-muted-foreground">PDF or DOCX, up to 20 MB</p>
                      {file && (
                        <p className="mt-3 break-all border border-hairline bg-card px-2.5 py-1.5 font-mono text-xs font-semibold text-foreground">
                          Selected: {file.name}
                        </p>
                      )}
                      <input
                        ref={fileInput}
                        id="sop-file"
                        type="file"
                        accept=".pdf,.docx"
                        disabled={busy}
                        aria-label="SOP file"
                        className="sr-only"
                        onChange={(event) => {
                          handleSelectedFile(event.target.files?.[0] ?? null);
                        }}
                      />
                    </div>
                    {fileError && (
                      <p id="sop-file-error" className="text-xs font-semibold text-destructive" role="alert">
                        {fileError}
                      </p>
                    )}

                    <div className="space-y-1.5">
                      <label
                        htmlFor="sop-title"
                        className="block text-[10px] font-bold uppercase tracking-wider text-muted-foreground"
                      >
                        Title
                      </label>
                      <input
                        id="sop-title"
                        className={inputClassName}
                        disabled={busy}
                        maxLength={200}
                        placeholder="e.g. Workplace Safety Guidelines"
                        aria-invalid={Boolean(errors.title)}
                        aria-describedby={errors.title ? "sop-title-error" : undefined}
                        {...register("title", {
                          required: "Enter the SOP title.",
                          validate: (value) => value.trim().length > 0 || "Enter the SOP title.",
                          maxLength: { value: 200, message: "Use a title of 200 characters or fewer." },
                        })}
                      />
                      {errors.title && (
                        <p id="sop-title-error" className="text-xs font-semibold text-destructive">
                          {errors.title.message}
                        </p>
                      )}
                    </div>

                    <div className="flex justify-end gap-2.5 pt-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setModalOpen(false)}
                        className={buttonClass("secondary")}
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={busy || !file}
                        className={buttonClass("primary")}
                      >
                        {busy && <Loader2 className="h-4 w-4 shrink-0 animate-spin" strokeWidth={1.75} aria-hidden="true" />}
                        <span>Upload</span>
                      </button>
                    </div>
                  </form>
                ) : (
                  <div className="space-y-5">
                    {readyDrafts.length === 0 ? (
                      <div className="border border-hairline bg-background p-5 text-center">
                        <p className="text-sm font-semibold text-foreground">No drafts ready to upload</p>
                        <p className="mt-1 text-xs text-muted-foreground">
                          Create a draft from handwritten SOP photos in SOP Drafting first.
                        </p>
                        <Link href="/drafting" className={`mt-4 ${buttonClass("primary", "sm")}`}>
                          Go to SOP Drafting
                        </Link>
                      </div>
                    ) : (
                      <ul className="space-y-2">
                        {readyDrafts.map((draft) => {
                          const isSelected = draft.id === selectedDraftId;
                          return (
                            <li key={draft.id}>
                              <button
                                type="button"
                                onClick={() => setSelectedDraftId(draft.id)}
                                className={`flex min-h-11 w-full cursor-pointer items-center justify-between gap-3 border p-3 text-left ${
                                  isSelected
                                    ? "border-2 border-border bg-[#fef9e7]"
                                    : "border-hairline bg-card hover:bg-muted"
                                }`}
                              >
                                <div className="flex min-w-0 items-center gap-2.5">
                                  <FileText className="h-4 w-4 shrink-0 text-foreground" strokeWidth={1.75} aria-hidden="true" />
                                  <div className="min-w-0">
                                    <p className="truncate text-sm font-semibold text-foreground">
                                      {draft.title}
                                    </p>
                                    <p className="text-xs text-muted-foreground">
                                      {draft.steps.length} steps · {draft.photoCount}{" "}
                                      {draft.photoCount === 1 ? "photo" : "photos"}
                                    </p>
                                  </div>
                                </div>
                                <StatusBadge label="Draft" tone="pending" />
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    )}

                    <div className="flex justify-end gap-2.5 pt-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setModalOpen(false)}
                        className={buttonClass("secondary")}
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={busy || !selectedDraftId}
                        onClick={submitDraftUpload}
                        className={buttonClass("primary")}
                      >
                        {busy && <Loader2 className="h-4 w-4 shrink-0 animate-spin" strokeWidth={1.75} aria-hidden="true" />}
                        <span>Upload</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {phase && (
              <p className="mt-4 flex items-center gap-2 text-xs font-medium text-muted-foreground" role="status">
                <Loader2 className="h-4 w-4 shrink-0 animate-spin" strokeWidth={1.75} aria-hidden="true" />
                <span>{phase}</span>
              </p>
            )}

            {error && (
              <div
                role="alert"
                className="mt-4 flex items-start gap-2 border border-[#fecaca] bg-[#fef2f2] p-3 text-xs text-[#991b1b]"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                <span>{error}</span>
              </div>
            )}
          </div>
        </div>
      )}
    </AppShell>
  );
}
