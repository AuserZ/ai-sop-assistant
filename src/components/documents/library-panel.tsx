"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  flexRender,
  tableFeatures,
  useTable,
  type ColumnDef,
} from "@tanstack/react-table";
import {
  AlertCircle,
  ChevronDown,
  ChevronRight,
  Download,
  ExternalLink,
  FileCheck2,
  History,
  Loader2,
  MoreVertical,
  RefreshCw,
  Search,
  Trash2,
} from "lucide-react";
import type {
  DocumentLibraryItemDto,
  DocumentLibraryResponse,
  DocumentSourceContextDto,
} from "@/server/documents/contracts";
import { PixelDocumentsIcon } from "@/components/ui/pixel-icons";
import { buttonClass, StatusBadge } from "@/components/ui/primitives";
import {
  deleteDocument,
  DocumentRequestError,
  listLibraryDocuments,
  processingErrorCodeMessage,
  requestDocumentSource,
} from "./client";

const libraryTableFeatures = tableFeatures({});

type LibraryPanelProps = {
  role: "ADMIN" | "STAFF";
  initialData: DocumentLibraryResponse | null;
  initialError: string | null;
  refreshSignal: number;
  onOpenUploadModal?: () => void;
  onCountChange?: (totalShown: number) => void;
};

type ActiveSourceSummary = {
  documentId: string;
  title: string;
  fileName: string;
  mimeType: string;
  disposition: "inline" | "attachment";
  byteLength: number;
  expiresAt: string;
  ttlSeconds: number;
  context: DocumentSourceContextDto;
};

function formatFileSize(bytes: number): string {
  if (bytes >= 1_000_000) return `${(bytes / 1_000_000).toFixed(1)} MB`;
  if (bytes >= 1_000) return `${(bytes / 1_000).toFixed(1)} KB`;
  return `${bytes} B`;
}

function formatReadableDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso.slice(0, 10);
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(date);
}

function readUrlContext(): DocumentSourceContextDto {
  if (typeof window === "undefined") return { page: null, section: null };
  const params = new URLSearchParams(window.location.search);
  const rawPage = params.get("page");
  const parsedPage = rawPage && /^\d+$/.test(rawPage) ? Number(rawPage) : null;
  const page = parsedPage && parsedPage >= 1 && parsedPage <= 5000 ? parsedPage : null;
  const rawSection = params.get("section")?.trim() ?? "";
  const section =
    rawSection.length >= 1 && rawSection.length <= 200 && !/[\u0000-\u001f\u007f]/.test(rawSection)
      ? rawSection
      : null;
  return { page, section };
}

const columnWidthClass: Readonly<Record<string, string>> = {
  title: "md:w-[34%]",
  fileType: "md:w-[10%]",
  uploaderName: "md:w-[16%]",
  uploadedAt: "md:w-[15%]",
  status: "md:w-[17%]",
  actions: "md:w-[8%]",
};

export function LibraryPanel({
  role,
  initialData,
  initialError,
  refreshSignal,
  onOpenUploadModal,
  onCountChange,
}: LibraryPanelProps) {
  const [searchInput, setSearchInput] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");
  const [items, setItems] = useState<DocumentLibraryItemDto[]>(initialData?.items ?? []);
  const [nextCursor, setNextCursor] = useState<string | null>(initialData?.nextCursor ?? null);
  const [loading, setLoading] = useState(initialData === null && initialError === null);
  const [error, setError] = useState<string | null>(initialError);
  const [sourceBusyId, setSourceBusyId] = useState<string | null>(null);
  const [sourcePhase, setSourcePhase] = useState<string | null>(null);
  const [activeSource, setActiveSource] = useState<ActiveSourceSummary | null>(null);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [openVersionMenuId, setOpenVersionMenuId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deleteBusyId, setDeleteBusyId] = useState<string | null>(null);
  const [deleteNotice, setDeleteNotice] = useState<string | null>(null);
  const [urlContext] = useState<DocumentSourceContextDto>(() => readUrlContext());
  const listController = useRef<AbortController | null>(null);
  const sourceController = useRef<AbortController | null>(null);
  const deleteController = useRef<AbortController | null>(null);
  const lastRefreshSignal = useRef(refreshSignal);

  useEffect(() => {
    onCountChange?.(items.length);
  }, [items.length, onCountChange]);

  useEffect(() => {
    if (!openMenuId && !openVersionMenuId) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpenMenuId(null);
        setOpenVersionMenuId(null);
      }
    };
    const closeOnClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (openMenuId && !target?.closest("[data-doc-action-menu]")) {
        setOpenMenuId(null);
      }
      if (openVersionMenuId && !target?.closest("[data-doc-version-menu]")) {
        setOpenVersionMenuId(null);
      }
    };
    window.addEventListener("keydown", closeOnEscape);
    window.addEventListener("mousedown", closeOnClick);
    return () => {
      window.removeEventListener("keydown", closeOnEscape);
      window.removeEventListener("mousedown", closeOnClick);
    };
  }, [openMenuId, openVersionMenuId]);

  const fetchLibrary = useCallback(
    async (queryText: string, cursor?: string, append = false) => {
      listController.current?.abort();
      const controller = new AbortController();
      listController.current = controller;
      setLoading(true);
      setError(null);
      try {
        const response = await listLibraryDocuments(
          { q: queryText, cursor },
          controller.signal,
        );
        if (controller.signal.aborted) return;
        setItems((previous) => (append ? [...previous, ...response.items] : response.items));
        setNextCursor(response.nextCursor);
        setAppliedQuery(queryText.trim());
      } catch (failure) {
        if (controller.signal.aborted) return;
        setError(
          failure instanceof DocumentRequestError
            ? failure.message
            : "The SOP library is temporarily unavailable. Try again.",
        );
      } finally {
        if (listController.current === controller && !controller.signal.aborted) {
          setLoading(false);
        }
      }
    },
    [],
  );

  useEffect(() => {
    if (refreshSignal !== lastRefreshSignal.current) {
      lastRefreshSignal.current = refreshSignal;
      void fetchLibrary(appliedQuery);
    }
  }, [refreshSignal, appliedQuery, fetchLibrary]);

  useEffect(() => {
    return () => {
      listController.current?.abort();
      sourceController.current?.abort();
      deleteController.current?.abort();
    };
  }, []);

  const hasPendingCleanup =
    role === "ADMIN" &&
    items.some(
      (item) =>
        item.status === "DELETED" &&
        (item.diagnostics?.cleanup?.state === "PENDING" ||
          item.diagnostics?.cleanup?.state === "RUNNING"),
    );

  useEffect(() => {
    if (!hasPendingCleanup) return;
    const controller = new AbortController();
    const timer = setInterval(() => {
      void listLibraryDocuments({ q: appliedQuery }, controller.signal)
        .then((response) => {
          if (controller.signal.aborted) return;
          setItems(response.items);
          setNextCursor(response.nextCursor);
        })
        .catch(() => undefined);
    }, 1000);
    return () => {
      clearInterval(timer);
      controller.abort();
    };
  }, [hasPendingCleanup, appliedQuery]);

  const handleDeleteDocument = useCallback(async (item: DocumentLibraryItemDto) => {
    deleteController.current?.abort();
    const controller = new AbortController();
    deleteController.current = controller;
    setDeleteBusyId(item.id);
    setOpenMenuId(null);
    setError(null);
    setDeleteNotice(null);
    try {
      const result = await deleteDocument(item.id, controller.signal);
      if (controller.signal.aborted) return;
      setConfirmDeleteId(null);
      setItems((previous) =>
        previous.map((entry) =>
          entry.id === item.id
            ? {
                ...entry,
                status: "DELETED",
                deletedAt: result.document.deletedAt,
                pendingReplacement: null,
                diagnostics: entry.diagnostics
                  ? {
                      ...entry.diagnostics,
                      hasPreview: false,
                      cleanup: result.document.cleanup,
                    }
                  : null,
              }
            : entry,
        ),
      );
      setActiveSource((current) => (current?.documentId === item.id ? null : current));
      setDeleteNotice(
        result.created
          ? `Deleted "${item.title}". Retrieval and source access were removed immediately; cleanup is ${result.document.cleanup.state}.`
          : `Cleanup re-queued for "${item.title}" (${result.document.cleanup.state}).`,
      );
    } catch (failure) {
      if (controller.signal.aborted) return;
      setError(
        failure instanceof DocumentRequestError
          ? failure.message
          : "Document deletion is temporarily unavailable. Try again.",
      );
    } finally {
      if (deleteController.current === controller && !controller.signal.aborted) {
        setDeleteBusyId(null);
      }
    }
  }, []);

  const handleSourceAccess = useCallback(
    async (item: { id: string; title: string }, disposition: "inline" | "attachment") => {
      sourceController.current?.abort();
      const controller = new AbortController();
      sourceController.current = controller;
      setSourceBusyId(item.id);
      setOpenMenuId(null);
      setOpenVersionMenuId(null);
      setError(null);
      setActiveSource(null);
      setSourcePhase(
        `Authorizing ${disposition === "inline" ? "original view" : "download"} for ${item.title}...`,
      );

      // Open synchronously inside the click gesture so browser popup blockers allow the new tab.
      const previewWindow =
        disposition === "inline" && typeof window !== "undefined" ? window.open("", "_blank") : null;
      if (previewWindow) previewWindow.opener = null;

      try {
        const authorized = await requestDocumentSource(
          item.id,
          {
            disposition,
            page: urlContext.page,
            section: urlContext.section,
          },
          controller.signal,
        );
        if (controller.signal.aborted) {
          previewWindow?.close();
          return;
        }

        const contentResponse = await fetch(authorized.source.url, {
          method: "GET",
          credentials: "same-origin",
          cache: "no-store",
          signal: controller.signal,
        });
        if (!contentResponse.ok) {
          const payload: unknown = await contentResponse.json().catch(() => null);
          const code =
            payload &&
            typeof payload === "object" &&
            "error" in payload &&
            payload.error &&
            typeof payload.error === "object" &&
            "code" in payload.error &&
            typeof payload.error.code === "string"
              ? payload.error.code
              : "UPLOAD_UNAVAILABLE";
          throw new DocumentRequestError(code);
        }
        const blob = await contentResponse.blob();
        if (controller.signal.aborted) {
          previewWindow?.close();
          return;
        }

        const shouldOpenInlinePdf =
          disposition === "inline" && authorized.source.mimeType === "application/pdf";

        if (shouldOpenInlinePdf) {
          const targetUrl = authorized.source.context.page
            ? `${authorized.source.url}#page=${authorized.source.context.page}`
            : authorized.source.url;
          if (previewWindow && !previewWindow.closed) {
            previewWindow.location.replace(targetUrl);
          } else {
            window.open(targetUrl, "_blank", "noopener,noreferrer");
          }
        } else {
          previewWindow?.close();
          const objectUrl = URL.createObjectURL(blob);
          const anchor = document.createElement("a");
          anchor.href = objectUrl;
          anchor.download = authorized.source.fileName;
          anchor.rel = "noopener noreferrer";
          anchor.style.display = "none";
          document.body.appendChild(anchor);
          anchor.click();
          anchor.remove();
          window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
        }

        setActiveSource({
          documentId: authorized.source.documentId,
          title: authorized.source.title,
          fileName: authorized.source.fileName,
          mimeType: authorized.source.mimeType,
          disposition: authorized.source.disposition,
          byteLength: blob.size,
          expiresAt: authorized.source.expiresAt,
          ttlSeconds: authorized.source.ttlSeconds,
          context: authorized.source.context,
        });
        setSourcePhase(null);
      } catch (failure) {
        previewWindow?.close();
        if (controller.signal.aborted) return;
        setSourcePhase(null);
        setError(
          failure instanceof DocumentRequestError
            ? failure.message
            : "Original SOP access is temporarily unavailable. Try again.",
        );
      } finally {
        if (sourceController.current === controller && !controller.signal.aborted) {
          setSourceBusyId(null);
        }
      }
    },
    [urlContext.page, urlContext.section],
  );

  const summaryCounts = useMemo(() => {
    const active = items.filter((item) => item.status === "ACTIVE").length;
    const inReview = items.filter(
      (item) =>
        item.status === "PENDING_VERIFICATION" ||
        item.status === "PROCESSING" ||
        item.status === "UPLOADED",
    ).length;
    const inactive = items.filter(
      (item) =>
        item.status === "FAILED" || item.status === "REJECTED" || item.status === "DELETED",
    ).length;
    return { total: items.length, active, inReview, inactive };
  }, [items]);

  const columns = useMemo<ColumnDef<typeof libraryTableFeatures, DocumentLibraryItemDto>[]>(
    () => [
      {
        id: "title",
        header: "Title",
        cell: ({ row }) => {
          const item = row.original;
          const isVersionMenuOpen = openVersionMenuId === item.id;
          return (
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <p className="min-w-0 max-w-full wrap-anywhere text-sm font-semibold text-foreground">{item.title}</p>
                <span
                  data-testid={`library-version-${item.id}`}
                  className="tabular-nums inline-flex border border-hairline bg-background px-1.5 py-0.5 font-mono text-[10px] font-semibold text-foreground"
                >
                  v{item.versionNumber}
                </span>
              </div>
              <p className="tabular-nums mt-0.5 break-all font-mono text-[11px] text-muted-foreground">
                {item.fileName} · {formatFileSize(item.sizeBytes)}
              </p>
              {item.replacesDocumentId && item.status !== "ACTIVE" && item.status !== "DELETED" && (
                <p className="mt-1 inline-flex border border-[#fde68a] bg-[#fffbeb] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#92400e]">
                  Replaces previous version
                </p>
              )}
              {role === "ADMIN" && item.pendingReplacement && (
                <div className="mt-1.5" data-testid={`pending-replacement-${item.id}`}>
                  {item.pendingReplacement.status === "PENDING_VERIFICATION" ? (
                    <Link
                      href={`/documents/${item.pendingReplacement.id}/verify`}
                      className="inline-flex items-center gap-1 border border-[#fde68a] bg-[#fffbeb] px-2 py-0.5 text-[11px] font-semibold text-[#92400e] underline-offset-2 hover:underline"
                    >
                      <span>v{item.pendingReplacement.versionNumber} ready for review</span>
                      <ChevronRight className="h-3 w-3 shrink-0" strokeWidth={2} aria-hidden="true" />
                    </Link>
                  ) : (
                    <span className="inline-flex border border-[#bfdbfe] bg-[#eff6ff] px-2 py-0.5 text-[11px] font-semibold text-[#1e40af]">
                      v{item.pendingReplacement.versionNumber} processing...
                    </span>
                  )}
                </div>
              )}
              {item.previousVersions.length > 0 && (
                <div className="relative mt-2 inline-block max-w-full" data-doc-version-menu>
                  <button
                    type="button"
                    data-testid={`version-dropdown-trigger-${item.id}`}
                    aria-label={`Version history for ${item.title}`}
                    aria-expanded={isVersionMenuOpen}
                    aria-haspopup="true"
                    onClick={() => {
                      setOpenMenuId(null);
                      setOpenVersionMenuId((current) => (current === item.id ? null : item.id));
                    }}
                    className={`cp-control inline-flex min-h-11 cursor-pointer items-center gap-1.5 border px-2.5 py-1 text-xs font-semibold ${
                      isVersionMenuOpen
                        ? "border-border bg-[#fef9e7] text-foreground"
                        : "border-hairline bg-background text-foreground hover:border-border hover:bg-muted"
                    }`}
                  >
                    <History className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                    <span className="tabular-nums">
                      {item.previousVersions.length === 1
                        ? "1 previous version"
                        : `${item.previousVersions.length} previous versions`}
                    </span>
                    <ChevronDown
                      className={`h-3.5 w-3.5 shrink-0 transition-transform ${
                        isVersionMenuOpen ? "rotate-180" : ""
                      }`}
                      strokeWidth={2}
                      aria-hidden="true"
                    />
                  </button>

                  {isVersionMenuOpen && (
                    <div
                      role="region"
                      data-testid={`version-dropdown-menu-${item.id}`}
                      aria-label={`Previous versions of ${item.title}`}
                      className="absolute left-0 z-30 mt-1 w-[min(22rem,calc(100vw-3rem))] border border-border bg-card shadow-vermilion-sm"
                    >
                      <div className="border-b border-hairline bg-muted px-3 py-2">
                        <p className="text-[11px] font-bold uppercase tracking-wider text-foreground">
                          Version history
                        </p>
                        <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">
                          {item.status === "ACTIVE"
                            ? `Only the latest version (v${item.versionNumber}) is active for AI answers. Previous versions are read-only and cannot be reactivated.`
                            : "This SOP is no longer active. Previous versions are read-only and cannot be reactivated."}
                        </p>
                      </div>
                      <ul className="max-h-72 divide-y divide-hairline overflow-y-auto">
                        {item.status === "ACTIVE" && (
                          <li
                            data-testid={`version-history-current-${item.id}`}
                            className="bg-[#ecfdf5]/60 px-3 py-2.5"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-1.5">
                              <span className="tabular-nums font-mono text-xs font-bold text-[#065f46]">
                                v{item.versionNumber} · Latest
                              </span>
                              <StatusBadge label="ACTIVE" />
                            </div>
                            <p className="mt-1 break-all font-mono text-[11px] text-foreground">
                              {item.fileName}
                            </p>
                            <p className="tabular-nums mt-0.5 text-[11px] text-muted-foreground">
                              Uploaded {formatReadableDate(item.uploadedAt)} by {item.uploaderName}
                            </p>
                          </li>
                        )}
                        {item.previousVersions.map((prev) => (
                          <li
                            key={prev.id}
                            data-testid={`version-history-item-${prev.id}`}
                            className="px-3 py-2.5"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-1.5">
                              <span className="tabular-nums font-mono text-xs font-semibold text-foreground">
                                v{prev.versionNumber}
                              </span>
                              <StatusBadge label="SUPERSEDED" tone="neutral" />
                            </div>
                            <p className="mt-1 break-all font-mono text-[11px] text-foreground">
                              {prev.fileName} · {formatFileSize(prev.sizeBytes)}
                            </p>
                            <p className="tabular-nums mt-0.5 text-[11px] text-muted-foreground">
                              Replaced {formatReadableDate(prev.supersededAt)} · Uploaded by {prev.uploaderName}
                            </p>
                            <div className="mt-2 flex flex-wrap gap-2">
                              <button
                                type="button"
                                disabled={sourceBusyId === prev.id}
                                aria-label={`Open v${prev.versionNumber} of ${prev.title}`}
                                onClick={() =>
                                  void handleSourceAccess(
                                    { id: prev.id, title: `${prev.title} (v${prev.versionNumber})` },
                                    "inline",
                                  )
                                }
                                className={buttonClass("secondary", "compact")}
                              >
                                <ExternalLink className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                                <span>Open</span>
                              </button>
                              <button
                                type="button"
                                disabled={sourceBusyId === prev.id}
                                aria-label={`Download v${prev.versionNumber} of ${prev.title}`}
                                onClick={() =>
                                  void handleSourceAccess(
                                    { id: prev.id, title: `${prev.title} (v${prev.versionNumber})` },
                                    "attachment",
                                  )
                                }
                                className={buttonClass("secondary", "compact")}
                              >
                                <Download className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                                <span>Download</span>
                              </button>
                            </div>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        },
      },
      {
        id: "fileType",
        header: "Type",
        cell: ({ row }) => (
          <span className="inline-flex bg-primary px-2 py-0.5 font-mono text-[10px] font-bold tracking-wider text-primary-foreground">
            {row.original.fileType}
          </span>
        ),
      },
      {
        id: "uploaderName",
        header: "Uploaded By",
        cell: ({ row }) => (
          <span className="break-words text-sm text-muted-foreground">{row.original.uploaderName}</span>
        ),
      },
      {
        id: "uploadedAt",
        header: "Uploaded",
        cell: ({ row }) => {
          const item = row.original;
          return (
            <div className="tabular-nums space-y-0.5 text-sm text-muted-foreground">
              <p>{formatReadableDate(item.uploadedAt)}</p>
              {item.verifiedAt && (
                <p className="font-mono text-[11px] text-[#065f46]">
                  Verified {formatReadableDate(item.verifiedAt)}
                </p>
              )}
              {item.deletedAt && (
                <p className="font-mono text-[11px] text-[#991b1b]">
                  Deleted {formatReadableDate(item.deletedAt)}
                </p>
              )}
            </div>
          );
        },
      },
      {
        id: "status",
        header: "Status",
        cell: ({ row }) => {
          const item = row.original;
          return (
            <div className="min-w-0 space-y-1.5">
              <StatusBadge
                label={item.status}
                testId={`library-status-${item.id}`}
                className="break-all"
              />
              {role === "ADMIN" && item.diagnostics && (
                <div
                  className="tabular-nums space-y-1 break-words text-[11px] text-muted-foreground"
                  data-testid={`library-diagnostics-${item.id}`}
                >
                  {item.diagnostics.cleanup && (
                    <p
                      data-testid={`library-cleanup-${item.id}`}
                      className={
                        item.diagnostics.cleanup.state === "FAILED"
                          ? "font-semibold text-destructive"
                          : "font-semibold text-foreground"
                      }
                    >
                      Cleanup: {item.diagnostics.cleanup.state}
                    </p>
                  )}
                  {item.diagnostics.cleanup?.errorCode && (
                    <p className="text-destructive">
                      {processingErrorCodeMessage(item.diagnostics.cleanup.errorCode)}
                    </p>
                  )}
                  {item.diagnostics.latestJob && (
                    <p>
                      Job: {item.diagnostics.latestJob.state}
                      {item.diagnostics.latestJob.stage
                        ? ` (${item.diagnostics.latestJob.stage})`
                        : ""}{" "}
                      · Attempt {item.diagnostics.latestJob.attemptNumber}
                    </p>
                  )}
                  <p>
                    {item.diagnostics.pageCount}p · {item.diagnostics.chunkCount} chunks
                  </p>
                  {item.diagnostics.processingErrorCode && (
                    <p className="text-destructive">
                      {processingErrorCodeMessage(item.diagnostics.processingErrorCode)}
                    </p>
                  )}
                  {item.diagnostics.rejectionReason && (
                    <p className="text-destructive">Rejected: {item.diagnostics.rejectionReason}</p>
                  )}
                </div>
              )}
            </div>
          );
        },
      },
      {
        id: "actions",
        header: "Actions",
        cell: ({ row }) => {
          const item = row.original;
          const isDeleted = item.status === "DELETED";
          const canReview =
            role === "ADMIN" &&
            (item.status === "PENDING_VERIFICATION" ||
              item.status === "ACTIVE" ||
              item.status === "REJECTED");
          const isMenuOpen = openMenuId === item.id;
          const isConfirmingDelete = role === "ADMIN" && !isDeleted && confirmDeleteId === item.id;
          const canRetryCleanup =
            role === "ADMIN" &&
            isDeleted &&
            item.diagnostics?.cleanup?.state === "FAILED";
          const hasAnyAction = canReview || !isDeleted || canRetryCleanup;

          return (
            <div className="relative flex flex-col items-end" data-doc-action-menu>
              {hasAnyAction ? (
                <button
                  type="button"
                  aria-label={`Actions for ${item.title}`}
                  aria-expanded={isMenuOpen}
                  onClick={() => {
                    setOpenVersionMenuId(null);
                    setOpenMenuId((current) => (current === item.id ? null : item.id));
                  }}
                  className={`cp-control flex h-11 w-11 cursor-pointer items-center justify-center border ${
                    isMenuOpen
                      ? "border-border bg-[#fef9e7] text-foreground"
                      : "border-transparent text-foreground hover:border-hairline hover:bg-muted"
                  }`}
                >
                  <MoreVertical className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                </button>
              ) : (
                <span className="text-xs text-muted-foreground">—</span>
              )}

              {isMenuOpen && (
                <div className="absolute top-12 right-0 z-30 min-w-52 border border-border bg-card py-1 shadow-vermilion-sm">
                  {canReview && (
                    <Link
                      href={`/documents/${item.id}/verify`}
                      aria-label={`Review and verify ${item.title}`}
                      className="flex min-h-11 w-full items-center gap-2.5 px-3.5 py-2 text-left text-sm font-medium text-foreground hover:bg-muted"
                    >
                      <FileCheck2 className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                      <span>Review and verify</span>
                    </Link>
                  )}
                  {!isDeleted && (
                    <>
                      <button
                        type="button"
                        disabled={sourceBusyId === item.id || deleteBusyId === item.id}
                        onClick={() => void handleSourceAccess(item, "inline")}
                        className="flex min-h-11 w-full cursor-pointer items-center gap-2.5 px-3.5 py-2 text-left text-sm font-medium text-foreground hover:bg-muted disabled:opacity-50"
                      >
                        <ExternalLink className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                        <span>Open original</span>
                      </button>
                      <button
                        type="button"
                        disabled={sourceBusyId === item.id || deleteBusyId === item.id}
                        onClick={() => void handleSourceAccess(item, "attachment")}
                        className="flex min-h-11 w-full cursor-pointer items-center gap-2.5 px-3.5 py-2 text-left text-sm font-medium text-foreground hover:bg-muted disabled:opacity-50"
                      >
                        <Download className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                        <span>Download original</span>
                      </button>
                    </>
                  )}
                  {role === "ADMIN" && !isDeleted && (
                    <button
                      type="button"
                      aria-label={`Delete SOP ${item.title}`}
                      disabled={deleteBusyId === item.id}
                      onClick={() => {
                        setOpenMenuId(null);
                        setConfirmDeleteId(item.id);
                        setError(null);
                      }}
                      className="flex min-h-11 w-full cursor-pointer items-center gap-2.5 border-t border-hairline px-3.5 py-2 text-left text-sm font-semibold text-destructive hover:bg-[#fef2f2] disabled:opacity-50"
                    >
                      <Trash2 className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                      <span>Delete SOP</span>
                    </button>
                  )}
                  {canRetryCleanup && (
                    <button
                      type="button"
                      disabled={deleteBusyId === item.id}
                      onClick={() => void handleDeleteDocument(item)}
                      className="flex min-h-11 w-full cursor-pointer items-center gap-2.5 px-3.5 py-2 text-left text-sm font-medium text-foreground hover:bg-muted disabled:opacity-50"
                    >
                      <RefreshCw className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                      <span>Retry cleanup</span>
                    </button>
                  )}
                </div>
              )}

              {isConfirmingDelete && (
                <div
                  data-testid={`delete-confirm-${item.id}`}
                  className="mt-2 w-64 space-y-2 border border-border bg-[#fef2f2] p-3 text-left text-xs text-[#991b1b] shadow-vermilion-sm"
                >
                  <p className="break-words font-medium">
                    Delete &ldquo;{item.title}&rdquo;? Retrieval and source access are removed immediately.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={deleteBusyId === item.id}
                      className={buttonClass("destructive", "sm")}
                      onClick={() => void handleDeleteDocument(item)}
                    >
                      Confirm delete
                    </button>
                    <button
                      type="button"
                      disabled={deleteBusyId === item.id}
                      className={buttonClass("secondary", "sm")}
                      onClick={() => setConfirmDeleteId(null)}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        },
      },
    ],
    [
      role,
      openMenuId,
      openVersionMenuId,
      confirmDeleteId,
      sourceBusyId,
      deleteBusyId,
      handleSourceAccess,
      handleDeleteDocument,
    ],
  );

  const table = useTable({
    features: libraryTableFeatures,
    data: items,
    columns,
    getRowId: (row) => row.id,
  });

  const contextParts = [
    urlContext.section ? `Section: ${urlContext.section}` : null,
    urlContext.page ? `Page ${urlContext.page}` : null,
  ].filter((part): part is string => Boolean(part));

  const activeContextParts = activeSource
    ? [
        activeSource.context.section ? `Section: ${activeSource.context.section}` : null,
        activeSource.context.page ? `Page ${activeSource.context.page}` : null,
      ].filter((part): part is string => Boolean(part))
    : [];

  return (
    <section className="space-y-6" aria-label="SOP library" aria-busy={loading}>
      <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
        <div className="flex items-start gap-3.5">
          <PixelDocumentsIcon className="mt-1 h-10 w-10 shrink-0" />
          <div className="min-w-0">
            <h1 className="font-sans text-3xl font-bold tracking-tight text-foreground">
              SOP <span className="font-heading italic text-vermilion">Documents</span>
            </h1>
            <p
              className="tabular-nums mt-1 text-xs text-muted-foreground"
              role="status"
              data-testid="library-count-status"
            >
              {loading
                ? "Loading SOP library..."
                : role === "ADMIN"
                  ? `${summaryCounts.total} documents · ${summaryCounts.active} active · ${summaryCounts.inReview} in review · ${summaryCounts.inactive} inactive`
                  : `${summaryCounts.total} ${summaryCounts.total === 1 ? "SOP document" : "SOP documents"} shown${appliedQuery ? ` for "${appliedQuery}"` : ""}.`}
            </p>
            {contextParts.length > 0 && (
              <p
                className="tabular-nums mt-2 inline-flex border border-border bg-[#fef9e7] px-2.5 py-0.5 text-xs font-semibold text-foreground"
                data-testid="library-source-context"
              >
                Source context: {contextParts.join(" · ")}
              </p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <form
            noValidate
            className="flex flex-wrap items-center gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void fetchLibrary(searchInput);
            }}
          >
            <label htmlFor="sop-library-search" className="sr-only">
              Search SOP title
            </label>
            <div className="flex min-h-11 items-center border border-border bg-card">
              <input
                id="sop-library-search"
                type="search"
                maxLength={100}
                value={searchInput}
                onChange={(event) => setSearchInput(event.target.value)}
                placeholder="Search by title"
                className="min-h-11 w-48 bg-transparent px-3 text-sm text-foreground placeholder:text-muted-foreground outline-none sm:w-56"
              />
              <button
                type="submit"
                disabled={loading}
                aria-label="Search"
                className="flex min-h-11 min-w-11 cursor-pointer items-center justify-center border-l border-hairline text-foreground hover:bg-muted disabled:opacity-50"
              >
                <Search className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
              </button>
            </div>
            {(appliedQuery.length > 0 || searchInput.trim().length > 0) && (
              <button
                type="button"
                disabled={loading}
                className={buttonClass("secondary", "sm")}
                onClick={() => {
                  setSearchInput("");
                  void fetchLibrary("");
                }}
              >
                Clear
              </button>
            )}
          </form>

          {role === "ADMIN" && onOpenUploadModal && (
            <button
              type="button"
              onClick={onOpenUploadModal}
              className={buttonClass("primary", "default", "gap-2")}
            >
              <span>Upload SOP</span>
              <ChevronRight className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {(sourcePhase || activeSource) && (
        <div
          role="status"
          data-testid="source-access-status"
          className="tabular-nums border border-border bg-[#fef9e7] p-3 text-sm text-foreground break-words"
        >
          {sourcePhase ? (
            <span className="flex items-center gap-2 font-medium">
              <Loader2 className="h-4 w-4 shrink-0 animate-spin" strokeWidth={1.75} aria-hidden="true" />
              <span>{sourcePhase}</span>
            </span>
          ) : (
            activeSource && (
              <>
                {activeSource.disposition === "inline" ? "Opened" : "Downloaded"} original{" "}
                <span className="font-mono font-semibold break-all">{activeSource.fileName}</span> (
                {activeSource.byteLength} bytes)
                {activeContextParts.length > 0 ? ` — ${activeContextParts.join(" · ")}` : ""}. Signed
                access expires in {activeSource.ttlSeconds}s.
              </>
            )
          )}
        </div>
      )}

      {deleteNotice && (
        <div
          role="status"
          data-testid="delete-action-status"
          className="border border-[#a7f3d0] bg-[#ecfdf5] p-3 text-sm font-medium text-[#065f46] break-words"
        >
          {deleteNotice}
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2 border border-[#fecaca] bg-[#fef2f2] p-3 text-sm text-[#991b1b]"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {!loading && items.length === 0 ? (
        <div
          className="border border-hairline bg-card p-8 text-center text-sm text-muted-foreground"
          data-testid="library-empty-state"
        >
          {appliedQuery
            ? `No SOP documents matched "${appliedQuery}".`
            : role === "ADMIN"
              ? "No SOP documents have been uploaded yet. Click Upload SOP to add your first procedure."
              : "No active SOP documents are available yet."}
        </div>
      ) : (
        <div className="min-w-0 max-w-full border border-hairline bg-card">
          <table className="block w-full text-left md:table md:table-fixed" aria-label="SOP documents">
            <thead className="hidden border-b border-hairline bg-muted text-[11px] font-bold uppercase tracking-wider text-muted-foreground md:table-header-group">
              {table.getHeaderGroups().map((headerGroup) => (
                <tr key={headerGroup.id} className="md:table-row">
                  {headerGroup.headers.map((header) => (
                    <th
                      key={header.id}
                      scope="col"
                      className={`font-bold md:table-cell md:px-5 md:py-3.5 ${
                        header.id === "actions" ? "md:text-right" : ""
                      } ${columnWidthClass[header.id] ?? ""}`}
                    >
                      {header.isPlaceholder
                        ? null
                        : flexRender(header.column.columnDef.header, header.getContext())}
                    </th>
                  ))}
                </tr>
              ))}
            </thead>
            <tbody className="block divide-y divide-hairline md:table-row-group">
              {table.getRowModel().rows.map((row) => (
                <tr
                  key={row.id}
                  data-testid={`library-row-${row.original.id}`}
                  className="cp-instant block space-y-2.5 p-4 md:table-row md:space-y-0 md:p-0 md:hover:bg-background"
                >
                  {row.getAllCells().map((cell) => (
                    <td
                      key={cell.id}
                      className="block min-w-0 md:table-cell md:px-5 md:py-4 md:align-middle"
                    >
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {nextCursor && (
        <div className="flex justify-center">
          <button
            type="button"
            disabled={loading}
            className={buttonClass("secondary")}
            onClick={() => void fetchLibrary(appliedQuery, nextCursor, true)}
          >
            Load more SOPs
          </button>
        </div>
      )}
    </section>
  );
}
