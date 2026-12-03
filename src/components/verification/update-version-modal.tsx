"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useForm } from "react-hook-form";
import {
  AlertCircle,
  CheckCircle2,
  FileCheck2,
  Loader2,
  RefreshCw,
  UploadCloud,
  X,
} from "lucide-react";
import type { DocumentUploadDto, UploadInput } from "@/server/documents/contracts";
import { inputClassName } from "@/components/auth/client";
import { buttonClass, StatusBadge } from "@/components/ui/primitives";
import {
  DocumentRequestError,
  initializeUpload,
  maximumUploadBytes,
  processingFailureMessage,
  processUpload,
  readUpload,
  uploadFailureMessage,
} from "@/components/documents/client";

type UploadAttempt = { file: File; input: UploadInput };

const uploadTimeoutMilliseconds = 120_000;

type UpdateVersionModalProps = {
  target: {
    id: string;
    title: string;
    versionNumber: number;
  };
  onClose: () => void;
  onUploaded: (nextDocument: DocumentUploadDto) => void;
};

function acceptedStatusMessage(saved: DocumentUploadDto) {
  if (saved.status === "PROCESSING") return "Processing new SOP version...";
  if (saved.status === "PENDING_VERIFICATION") {
    return "New version extracted and ready for Admin verification. The current version remains active until you approve.";
  }
  if (saved.status === "ACTIVE") return "Verified and active for retrieval.";
  if (saved.status === "SUPERSEDED") return "This SOP version has been superseded by a newer verified version.";
  if (saved.status === "REJECTED") return "Extraction rejected during Admin verification.";
  if (saved.status === "DELETED") return "This SOP document has been deleted.";
  if (saved.status === "FAILED") return processingFailureMessage(saved);
  return "Queued for processing.";
}

export function UpdateVersionModal({
  target,
  onClose,
  onUploaded,
}: UpdateVersionModalProps) {
  const [file, setFile] = useState<File | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [uploadedDoc, setUploadedDoc] = useState<DocumentUploadDto | null>(null);
  const [phase, setPhase] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement | null>(null);
  const attempt = useRef<UploadAttempt | null>(null);
  const activeOperation = useRef<AbortController | null>(null);
  const onUploadedRef = useRef(onUploaded);

  useEffect(() => {
    onUploadedRef.current = onUploaded;
  }, [onUploaded]);

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<{ title: string }>({ defaultValues: { title: target.title } });

  const busy = phase !== null;

  useEffect(() => {
    return () => {
      activeOperation.current?.abort();
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [busy, onClose]);

  const pollingDocId =
    uploadedDoc &&
    uploadedDoc.uploadStatus === "ACCEPTED" &&
    (uploadedDoc.status === "UPLOADED" || uploadedDoc.status === "PROCESSING")
      ? uploadedDoc.id
      : null;

  useEffect(() => {
    if (!pollingDocId) return;
    const controller = new AbortController();
    const timer = setInterval(() => {
      void readUpload(pollingDocId, controller.signal)
        .then((response) => {
          if (controller.signal.aborted) return;
          setUploadedDoc(response.document);
          onUploadedRef.current(response.document);
        })
        .catch(() => undefined);
    }, 2000);
    return () => {
      clearInterval(timer);
      controller.abort();
    };
  }, [pollingDocId]);

  function applySavedDocument(nextDocument: DocumentUploadDto) {
    setUploadedDoc(nextDocument);
    onUploaded(nextDocument);
  }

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
    } finally {
      if (activeOperation.current === controller) {
        activeOperation.current = null;
        if (!controller.signal.aborted) setPhase(null);
      }
    }
  }

  async function finish(id: string, signal: AbortSignal) {
    setPhase("Checking uploaded bytes...");
    try {
      applySavedDocument((await processUpload(id, signal)).document);
    } catch (failure) {
      if (failure instanceof DocumentRequestError && failure.code === "UPLOAD_FINALIZING") {
        applySavedDocument((await readUpload(id, signal)).document);
      }
      throw failure;
    }
  }

  async function upload(selected: UploadAttempt, signal: AbortSignal) {
    const initialized = await initializeUpload(selected.input, signal);
    if (signal.aborted) return;
    setUploadedDoc(initialized.document);
    if (initialized.document.uploadStatus === "ACCEPTED") {
      applySavedDocument(initialized.document);
      return;
    }
    if (initialized.upload) {
      const authorization = initialized.upload;
      if (authorization.sizeBytes !== selected.file.size) {
        throw new DocumentRequestError("UPLOAD_SIZE_MISMATCH");
      }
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
      if (!response.ok && response.status !== 412) {
        throw new DocumentRequestError("UPLOAD_STORAGE_UNAVAILABLE");
      }
    }
    await finish(initialized.document.id, signal);
  }

  function handleSelectedFile(selected: File | null) {
    setFile(selected);
    setFileError(null);
    attempt.current = null;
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
            title: values.title.trim() || target.title,
            fileName: selectedFile.name,
            mimeType: selectedFile.name.toLowerCase().endsWith(".pdf")
              ? "application/pdf"
              : "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            sizeBytes: selectedFile.size,
            sha256: Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join(""),
            replacesDocumentId: target.id,
          },
        };
      }
      await upload(attempt.current, signal);
    });
  }

  const canOpenReview =
    uploadedDoc?.uploadStatus === "ACCEPTED" &&
    (uploadedDoc.status === "PENDING_VERIFICATION" ||
      uploadedDoc.status === "REJECTED" ||
      uploadedDoc.status === "ACTIVE");

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Update New Version"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#111111]/45 p-4"
    >
      <div
        className="relative max-h-[90vh] w-full max-w-lg overflow-y-auto border border-border bg-card p-6 shadow-vermilion sm:p-8"
        aria-busy={busy}
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="font-heading text-2xl font-bold text-foreground">
              {uploadedDoc
                ? uploadedDoc.uploadStatus === "ACCEPTED"
                  ? "New version uploaded"
                  : "Upload status"
                : "Update New Version"}
            </h2>
            {!uploadedDoc && (
              <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                Upload a revised PDF or DOCX file. The current SOP stays Active until an admin verifies and approves this new version.
              </p>
            )}
          </div>
          <button
            type="button"
            disabled={busy}
            aria-label="Close update modal"
            onClick={onClose}
            className={buttonClass("ghost", "icon")}
          >
            <X className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
          </button>
        </div>

        {uploadedDoc ? (
          <div className="mt-5 space-y-5" aria-label="Upload status">
            <div className="space-y-2 border border-hairline bg-background p-4">
              <div className="flex flex-wrap items-center gap-2">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-[#065f46]" strokeWidth={2} aria-hidden="true" />
                <p className="break-words text-sm font-bold text-foreground">{uploadedDoc.title}</p>
                {uploadedDoc.versionNumber && (
                  <span className="tabular-nums border border-hairline bg-card px-1.5 py-0.5 font-mono text-[11px] font-semibold text-foreground">
                    v{uploadedDoc.versionNumber}
                  </span>
                )}
                {uploadedDoc.status && <StatusBadge label={uploadedDoc.status} />}
              </div>
              <p className="break-all font-mono text-xs text-muted-foreground">{uploadedDoc.fileName}</p>
              {uploadedDoc.uploadStatus === "ACCEPTED" ? (
                <>
                  <p
                    role={uploadedDoc.status === "FAILED" ? "alert" : undefined}
                    className={
                      uploadedDoc.status === "FAILED"
                        ? "border border-[#fecaca] bg-[#fef2f2] p-3 text-xs text-[#991b1b]"
                        : "text-xs text-muted-foreground"
                    }
                  >
                    {acceptedStatusMessage(uploadedDoc)}
                  </p>
                  {(uploadedDoc.status === "PENDING_VERIFICATION" ||
                    uploadedDoc.status === "ACTIVE" ||
                    uploadedDoc.status === "REJECTED") &&
                    uploadedDoc.summary && (
                      <p className="tabular-nums font-mono text-xs text-muted-foreground">
                        {uploadedDoc.summary.pageCount} pages · {uploadedDoc.summary.chunkCount} chunks
                        {uploadedDoc.summary.hasPreview ? " · PDF preview ready" : ""}
                      </p>
                    )}
                </>
              ) : (
                <p className="text-xs text-muted-foreground">
                  {uploadedDoc.uploadStatus === "FINALIZING"
                    ? "The uploaded file is being checked."
                    : uploadedDoc.uploadStatus === "AWAITING_UPLOAD"
                      ? "The upload has not been accepted yet."
                      : uploadFailureMessage(uploadedDoc)}
                </p>
              )}
            </div>

            <div className="flex flex-wrap justify-end gap-2.5">
              {uploadedDoc.uploadStatus !== "ACCEPTED" && (
                <button
                  type="button"
                  className={buttonClass("primary")}
                  disabled={busy}
                  onClick={() =>
                    void run(async (signal) => {
                      if (attempt.current) await upload(attempt.current, signal);
                      else await finish(uploadedDoc.id, signal);
                    })
                  }
                >
                  {file ? "Retry upload" : "Check upload"}
                </button>
              )}
              {canOpenReview && (
                <Link
                  href={`/documents/${uploadedDoc.id}/verify`}
                  onClick={onClose}
                  className={buttonClass("primary")}
                >
                  <FileCheck2 className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                  <span>Review and verify</span>
                </Link>
              )}
              {uploadedDoc.uploadStatus === "ACCEPTED" &&
                (uploadedDoc.status === "FAILED" || uploadedDoc.job?.state === "WAITING_FOR_PIPELINE") && (
                  <button
                    type="button"
                    className={buttonClass("primary")}
                    disabled={busy}
                    onClick={() =>
                      void run(async (signal) => {
                        setPhase("Re-queuing processing...");
                        applySavedDocument((await processUpload(uploadedDoc.id, signal)).document);
                      })
                    }
                  >
                    Retry processing
                  </button>
                )}
              {uploadedDoc.uploadStatus === "ACCEPTED" &&
                (uploadedDoc.status === "UPLOADED" || uploadedDoc.status === "PROCESSING") && (
                  <button
                    type="button"
                    className={buttonClass("secondary")}
                    disabled={busy}
                    onClick={() =>
                      void run(async (signal) => {
                        setPhase("Refreshing status...");
                        applySavedDocument((await readUpload(uploadedDoc.id, signal)).document);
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
                onClick={onClose}
              >
                Close
              </button>
            </div>
          </div>
        ) : (
          <div className="mt-5">
            <div
              data-testid="replace-sop-banner"
              className="mb-4 border border-[#fde68a] bg-[#fffbeb] p-3 text-xs text-[#92400e]"
            >
              Updating <span className="font-semibold">&ldquo;{target.title}&rdquo;</span>{" "}
              (current <span className="font-mono font-semibold">v{target.versionNumber}</span>).
              The current version stays ACTIVE until the new version is verified and approved. Previous versions remain read-only in the version dropdown.
            </div>
            <form
              noValidate
              className="space-y-5"
              onSubmit={(event) => {
                void handleSubmit(submitFileUpload)(event);
              }}
              onChange={() => {
                attempt.current = null;
                setError(null);
              }}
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
                  id="update-sop-file"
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
                <p className="text-xs font-semibold text-destructive" role="alert">
                  {fileError}
                </p>
              )}

              <div className="space-y-1.5">
                <label
                  htmlFor="update-sop-title"
                  className="block text-[10px] font-bold uppercase tracking-wider text-muted-foreground"
                >
                  Title
                </label>
                <input
                  id="update-sop-title"
                  className={inputClassName}
                  disabled={busy}
                  maxLength={200}
                  aria-invalid={Boolean(errors.title)}
                  {...register("title", {
                    required: "Enter the SOP title.",
                    validate: (value) => value.trim().length > 0 || "Enter the SOP title.",
                    maxLength: { value: 200, message: "Use a title of 200 characters or fewer." },
                  })}
                />
                {errors.title && (
                  <p className="text-xs font-semibold text-destructive">
                    {errors.title.message}
                  </p>
                )}
              </div>

              <div className="flex justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={onClose}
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
                  <span>Upload new version</span>
                </button>
              </div>
            </form>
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
  );
}
