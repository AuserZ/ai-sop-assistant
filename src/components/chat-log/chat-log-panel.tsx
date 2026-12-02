"use client";

import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ChevronDown,
  ChevronRight,
  Loader2,
  Search,
  ShieldAlert,
} from "lucide-react";
import { z } from "zod";
import { accountSchema, buttonClassName, type Account } from "@/components/auth/client";
import { AppShell } from "@/components/layout/app-shell";
import { getMonogramInitials } from "@/components/layout/navigation";
import { PixelChatIcon } from "@/components/ui/pixel-icons";
import { BrandMark, buttonClass, StatusBadge, type StatusTone } from "@/components/ui/primitives";
import {
  ChatLogRequestError,
  downloadChatLogCsv,
  fetchChatLog,
  formatChatLogTimestamp,
  type ChatLogEntryDto,
  type ChatLogEntryResult,
  type ChatLogResultFilter,
  type ChatLogSummaryDto,
} from "./client";

type SessionAccessState =
  | { kind: "loading" }
  | { kind: "anonymous" }
  | { kind: "error" }
  | { kind: "signed-in"; user: Account };

const emptySummary: ChatLogSummaryDto = {
  totalQuestions: 0,
  answeredCount: 0,
  noSopCount: 0,
  failedCount: 0,
  pendingCount: 0,
};

function resultBadgeProps(result: ChatLogEntryResult): { label: string; tone: StatusTone } {
  switch (result) {
    case "ANSWERED":
      return { label: "Answered", tone: "active" };
    case "NO_SOP":
      return { label: "No SOP found", tone: "pending" };
    case "FAILED":
      return { label: "Service error", tone: "danger" };
    case "PENDING":
      return { label: "Processing", tone: "processing" };
  }
}

function formatSummaryLine(summary: ChatLogSummaryDto): string {
  const questionNoun = summary.totalQuestions === 1 ? "question" : "questions";
  const parts = [
    `${summary.totalQuestions} ${questionNoun}`,
    `${summary.answeredCount} answered`,
    `${summary.noSopCount} without an SOP`,
  ];
  if (summary.failedCount > 0) {
    parts.push(`${summary.failedCount} failed`);
  }
  if (summary.pendingCount > 0) {
    parts.push(`${summary.pendingCount} processing`);
  }
  return parts.join(" · ");
}

function formatSourceMeta(entry: ChatLogEntryDto): string[] {
  return entry.sources.map((source) => {
    const location =
      source.pageStart !== null
        ? source.pageEnd !== null && source.pageEnd !== source.pageStart
          ? `p. ${source.pageStart}–${source.pageEnd}`
          : `p. ${source.pageStart}`
        : null;
    return [source.sopTitle, source.section, location].filter(Boolean).join(" · ");
  });
}

export function ChatLogPanel() {
  const [access, setAccess] = useState<SessionAccessState>({ kind: "loading" });
  const [sessionRefresh, setSessionRefresh] = useState(0);

  const [entries, setEntries] = useState<ChatLogEntryDto[]>([]);
  const [summary, setSummary] = useState<ChatLogSummaryDto>(emptySummary);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [searchInput, setSearchInput] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");
  const [resultFilter, setResultFilter] = useState<ChatLogResultFilter>("ALL");
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  const fetchController = useRef<AbortController | null>(null);
  const exportController = useRef<AbortController | null>(null);
  const debounceTimerRef = useRef<number | null>(null);
  const lastDispatchedQueryRef = useRef("");
  const initializedRef = useRef(false);

  const loadLog = useCallback(
    async (
      options: {
        q: string;
        result: ChatLogResultFilter;
        cursor?: string;
        append?: boolean;
      },
      controller: AbortController,
    ) => {
      const { signal } = controller;
      if (options.append) {
        setLoadingMore(true);
      } else {
        setLoading(true);
        setNextCursor(null);
      }
      setError(null);
      try {
        const response = await fetchChatLog(
          {
            q: options.q,
            result: options.result,
            cursor: options.cursor,
          },
          signal,
        );
        if (signal.aborted || fetchController.current !== controller) return;
        setEntries((previous) =>
          options.append ? [...previous, ...response.entries] : response.entries,
        );
        setSummary(response.summary);
        setNextCursor(response.nextCursor);
        setAppliedQuery(options.q.trim());
      } catch (failure) {
        if (signal.aborted || fetchController.current !== controller) return;
        if (failure instanceof ChatLogRequestError) {
          if (failure.code === "UNAUTHENTICATED") {
            setAccess({ kind: "anonymous" });
            return;
          }
          if (failure.code === "FORBIDDEN") {
            setAccess((previous) =>
              previous.kind === "signed-in"
                ? { kind: "signed-in", user: { ...previous.user, role: "STAFF" } }
                : previous,
            );
            return;
          }
          setError(failure.message);
        } else {
          setError("Chat log is temporarily unavailable. Try again.");
        }
      } finally {
        if (fetchController.current === controller && !signal.aborted) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [],
  );

  const triggerFilterFetch = useCallback(
    (q: string, result: ChatLogResultFilter, cursor?: string, append = false) => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      lastDispatchedQueryRef.current = q.trim();
      fetchController.current?.abort();
      const controller = new AbortController();
      fetchController.current = controller;
      void loadLog({ q, result, cursor, append }, controller);
    },
    [loadLog],
  );

  useEffect(() => {
    const accountController = new AbortController();
    void (async () => {
      try {
        const response = await fetch("/api/account", {
          credentials: "same-origin",
          cache: "no-store",
          signal: accountController.signal,
        });
        if (response.status === 401) {
          if (!accountController.signal.aborted) setAccess({ kind: "anonymous" });
          return;
        }
        const parsed = z.object({ user: accountSchema }).safeParse(await response.json());
        if (!response.ok || !parsed.success) throw new Error("Account unavailable");
        if (accountController.signal.aborted) return;
        setAccess({ kind: "signed-in", user: parsed.data.user });
        if (parsed.data.user.role === "ADMIN") {
          initializedRef.current = true;
          triggerFilterFetch("", "ALL");
        }
      } catch {
        if (!accountController.signal.aborted) setAccess({ kind: "error" });
      }
    })();

    return () => {
      accountController.abort();
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      fetchController.current?.abort();
      exportController.current?.abort();
    };
  }, [sessionRefresh, triggerFilterFetch]);

  useEffect(() => {
    if (!initializedRef.current) return;
    if (access.kind !== "signed-in" || access.user.role !== "ADMIN") return;
    const trimmed = searchInput.trim();
    if (trimmed === lastDispatchedQueryRef.current) return;
    debounceTimerRef.current = window.setTimeout(() => {
      debounceTimerRef.current = null;
      triggerFilterFetch(searchInput, resultFilter);
    }, 250);
    return () => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
    };
  }, [searchInput, resultFilter, access, triggerFilterFetch]);

  async function handleExportCsv() {
    if (exporting) return;
    exportController.current?.abort();
    const controller = new AbortController();
    exportController.current = controller;
    setExporting(true);
    setExportError(null);
    try {
      const { filename, blob } = await downloadChatLogCsv(
        { q: appliedQuery, result: resultFilter },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = objectUrl;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    } catch (failure) {
      if (controller.signal.aborted) return;
      if (failure instanceof ChatLogRequestError) {
        if (failure.code === "UNAUTHENTICATED") {
          setAccess({ kind: "anonymous" });
          return;
        }
        if (failure.code === "FORBIDDEN") {
          setAccess((previous) =>
            previous.kind === "signed-in"
              ? { kind: "signed-in", user: { ...previous.user, role: "STAFF" } }
              : previous,
          );
          return;
        }
        setExportError(failure.message);
      } else {
        setExportError("Could not export chat log right now. Try again.");
      }
    } finally {
      if (exportController.current === controller && !controller.signal.aborted) {
        setExporting(false);
      }
    }
  }

  function handleSelectTab(nextFilter: ChatLogResultFilter) {
    if (nextFilter === resultFilter) return;
    setResultFilter(nextFilter);
    setExpandedId(null);
    triggerFilterFetch(searchInput, nextFilter);
  }

  function toggleRow(entryId: string) {
    setExpandedId((current) => (current === entryId ? null : entryId));
  }

  if (access.kind !== "signed-in") {
    return (
      <main className="mx-auto flex min-h-screen w-full max-w-md flex-col justify-center px-4 py-10 sm:px-6">
        <div className="border border-border bg-card p-6 shadow-vermilion">
          <BrandMark />
          <h1 className="mt-5 font-heading text-2xl font-bold text-foreground">Chat Log</h1>
          {access.kind === "loading" && (
            <p role="status" className="mt-4 flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 shrink-0 animate-spin" strokeWidth={1.75} aria-hidden="true" />
              <span>Checking sign-in...</span>
            </p>
          )}
          {access.kind === "anonymous" && (
            <div className="mt-4 space-y-4">
              <p className="text-sm text-muted-foreground">
                Sign in with your Admin account to view user chat prompts and answers.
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
                onClick={() => {
                  setAccess({ kind: "loading" });
                  setSessionRefresh((current) => current + 1);
                }}
                className={buttonClassName}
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
        activeMenu="chat-log"
        onSignedOut={() => setAccess({ kind: "anonymous" })}
      >
        <div className="space-y-4 p-4 sm:p-6 lg:p-8">
          <h1 className="font-sans text-3xl font-bold text-foreground">
            Chat <span className="font-heading italic text-vermilion">Log</span>
          </h1>
          <div className="flex items-start gap-2.5 border border-[#fecaca] bg-[#fef2f2] p-4 text-sm font-semibold text-[#991b1b]">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            <p role="alert">Admin access required.</p>
          </div>
        </div>
      </AppShell>
    );
  }

  const tabs: ReadonlyArray<{
    key: ChatLogResultFilter;
    label: string;
    count: number;
  }> = [
    { key: "ALL", label: "All", count: summary.totalQuestions },
    { key: "ANSWERED", label: "Answered", count: summary.answeredCount },
    { key: "NO_SOP", label: "No SOP found", count: summary.noSopCount },
  ];

  const activeTabCount =
    resultFilter === "ANSWERED"
      ? summary.answeredCount
      : resultFilter === "NO_SOP"
        ? summary.noSopCount
        : summary.totalQuestions;
  const hasPendingSearchEdit = searchInput.trim() !== appliedQuery;

  return (
    <AppShell
      user={access.user}
      activeMenu="chat-log"
      onSignedOut={() => setAccess({ kind: "anonymous" })}
      mainDataAttributes={{ "data-chat-log": "ready" }}
    >
      <div className="space-y-6 p-4 sm:p-6 lg:p-8">
        <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
          <div className="flex items-start gap-3.5">
            <PixelChatIcon className="mt-1 h-10 w-10 shrink-0" />
            <div className="min-w-0">
              <h1 className="font-sans text-3xl font-bold tracking-tight text-foreground">
                Chat <span className="font-heading italic text-vermilion">Log</span>
              </h1>
              <p
                role="status"
                data-testid="chat-log-summary"
                className="tabular-nums mt-1 text-xs text-muted-foreground"
              >
                {loading && entries.length === 0 ? "Loading chat log..." : formatSummaryLine(summary)}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <form
              onSubmit={(event) => {
                event.preventDefault();
                triggerFilterFetch(searchInput, resultFilter);
              }}
              className="flex flex-wrap items-center gap-2"
            >
              <label htmlFor="search-chat-log" className="sr-only">
                Search questions or people
              </label>
              <div className="flex min-h-11 items-center border border-border bg-card">
                <input
                  id="search-chat-log"
                  name="q"
                  type="search"
                  maxLength={100}
                  value={searchInput}
                  onChange={(event) => setSearchInput(event.target.value)}
                  placeholder="Search questions or people"
                  className="min-h-11 w-52 bg-transparent px-3 text-sm text-foreground placeholder:text-muted-foreground outline-none sm:w-64"
                />
                <button
                  type="submit"
                  disabled={loading}
                  aria-label="Search chat log"
                  className="flex min-h-11 min-w-11 cursor-pointer items-center justify-center border-l border-hairline text-foreground hover:bg-muted disabled:opacity-50"
                >
                  <Search className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
                </button>
              </div>
              {(searchInput.trim().length > 0 || appliedQuery.length > 0) && (
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => {
                    setSearchInput("");
                    triggerFilterFetch("", resultFilter);
                  }}
                  className={buttonClass("secondary", "sm")}
                >
                  Clear
                </button>
              )}
            </form>

            <button
              type="button"
              disabled={exporting || loading || activeTabCount === 0 || hasPendingSearchEdit}
              onClick={() => void handleExportCsv()}
              data-testid="export-chat-log-csv"
              className={buttonClass("primary", "default", "gap-2")}
            >
              {exporting ? (
                <Loader2 className="h-4 w-4 shrink-0 animate-spin" strokeWidth={1.75} aria-hidden="true" />
              ) : null}
              <span>{exporting ? "Exporting..." : "Export CSV"}</span>
              {!exporting && <ChevronRight className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden="true" />}
            </button>
          </div>
        </div>

        <div
          role="tablist"
          aria-label="Filter chat log by result"
          className="inline-flex max-w-full flex-wrap border border-border bg-card"
        >
          {tabs.map((tab, index) => {
            const isSelected = resultFilter === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={isSelected}
                data-testid={`chat-log-tab-${tab.key.toLowerCase()}`}
                onClick={() => handleSelectTab(tab.key)}
                className={`cp-instant inline-flex min-h-11 cursor-pointer items-center gap-2.5 px-4 py-2 text-xs font-semibold ${
                  index > 0 ? "border-l border-border" : ""
                } ${
                  isSelected
                    ? "bg-primary text-primary-foreground"
                    : "bg-card text-foreground hover:bg-muted"
                }`}
              >
                <span>{tab.label}</span>
                <span
                  className={`tabular-nums inline-flex min-w-6 items-center justify-center px-1.5 py-0.5 font-mono text-[11px] font-bold ${
                    isSelected
                      ? "bg-accent text-accent-foreground"
                      : "bg-primary text-primary-foreground"
                  }`}
                >
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>

        {exportError && (
          <div
            role="alert"
            className="flex items-start gap-2 border border-[#fecaca] bg-[#fef2f2] p-3 text-sm text-[#991b1b]"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            <span>{exportError}</span>
          </div>
        )}

        {error && (
          <div
            role="alert"
            data-testid="chat-log-error"
            className="border border-[#fecaca] bg-[#fef2f2] p-4 text-sm text-[#991b1b]"
          >
            <p>{error}</p>
            <button
              type="button"
              onClick={() => triggerFilterFetch(searchInput, resultFilter)}
              className={`mt-3 ${buttonClass("secondary", "sm")}`}
            >
              Retry
            </button>
          </div>
        )}

        {!loading && !error && entries.length === 0 ? (
          <div
            data-testid="chat-log-empty"
            className="border border-hairline bg-card p-8 text-center text-sm text-muted-foreground"
          >
            {appliedQuery || resultFilter !== "ALL"
              ? "No chat prompts match the current search or filter."
              : "No user chat prompts have been recorded yet."}
          </div>
        ) : (
          <div className="min-w-0 max-w-full border border-hairline bg-card">
            <table
              data-testid="chat-log-table"
              aria-label="User chat log"
              className="block w-full text-left xl:table xl:table-fixed"
            >
              <thead className="hidden border-b border-hairline bg-muted text-[11px] font-bold uppercase tracking-wider text-muted-foreground xl:table-header-group">
                <tr className="xl:table-row">
                  <th scope="col" className="font-bold xl:table-cell xl:w-36 xl:px-4 xl:py-3.5">
                    Time
                  </th>
                  <th scope="col" className="font-bold xl:table-cell xl:w-40 xl:px-4 xl:py-3.5">
                    Asked By
                  </th>
                  <th scope="col" className="font-bold xl:table-cell xl:w-auto xl:px-4 xl:py-3.5">
                    Question
                  </th>
                  <th scope="col" className="font-bold xl:table-cell xl:w-36 xl:px-4 xl:py-3.5">
                    Result
                  </th>
                  <th scope="col" className="font-bold xl:table-cell xl:w-40 xl:px-4 xl:py-3.5">
                    Source
                  </th>
                  <th scope="col" className="font-bold xl:table-cell xl:w-16 xl:px-2 xl:py-3.5">
                    <span className="sr-only">Expand</span>
                  </th>
                </tr>
              </thead>
              <tbody className="block divide-y divide-hairline xl:table-row-group">
                {entries.map((entry) => {
                  const isExpanded = expandedId === entry.id;
                  const badge = resultBadgeProps(entry.result);
                  const detailId = `chat-log-detail-${entry.id}`;
                  const sourceMeta = formatSourceMeta(entry);
                  return (
                    <Fragment key={entry.id}>
                      <tr
                        data-testid={`chat-log-row-${entry.id}`}
                        data-expanded={isExpanded ? "true" : "false"}
                        onClick={() => {
                          const selection = window.getSelection()?.toString();
                          if (selection) return;
                          toggleRow(entry.id);
                        }}
                        className={`cp-instant block cursor-pointer space-y-2.5 p-4 xl:table-row xl:space-y-0 xl:p-0 ${
                          isExpanded ? "bg-[#fefdf6]" : "hover:bg-background"
                        }`}
                      >
                        <td className="block min-w-0 xl:table-cell xl:px-4 xl:py-4 xl:align-top">
                          <time
                            dateTime={entry.askedAt}
                            title={entry.askedAt}
                            className="tabular-nums text-xs text-muted-foreground whitespace-nowrap"
                          >
                            {formatChatLogTimestamp(entry.askedAt)}
                          </time>
                        </td>

                        <td className="block min-w-0 xl:table-cell xl:px-4 xl:py-4 xl:align-top">
                          <div className="flex min-w-0 items-center gap-2.5">
                            <span
                              aria-hidden="true"
                              className="flex h-7 w-7 shrink-0 items-center justify-center bg-accent font-mono text-[11px] font-bold text-accent-foreground"
                            >
                              {getMonogramInitials(entry.askedBy.name)}
                            </span>
                            <span
                              title={entry.askedBy.email}
                              className="truncate text-sm font-medium text-foreground"
                            >
                              {entry.askedBy.name}
                            </span>
                          </div>
                        </td>

                        <td className="block min-w-0 xl:table-cell xl:px-4 xl:py-4 xl:align-top">
                          <p className="break-words text-sm font-semibold text-foreground">
                            {entry.question}
                          </p>
                        </td>

                        <td className="block min-w-0 xl:table-cell xl:px-4 xl:py-4 xl:align-top">
                          <StatusBadge
                            label={badge.label}
                            tone={badge.tone}
                            testId={`chat-log-result-${entry.id}`}
                          />
                        </td>

                        <td className="block min-w-0 xl:table-cell xl:px-4 xl:py-4 xl:align-top">
                          {entry.sourceTitles.length > 0 ? (
                            <p className="break-words text-sm text-foreground">
                              {entry.sourceTitles.join(", ")}
                            </p>
                          ) : (
                            <span className="text-sm text-muted-foreground">—</span>
                          )}
                        </td>

                        <td className="block min-w-0 xl:table-cell xl:px-2 xl:py-2.5 xl:text-right xl:align-top">
                          <button
                            type="button"
                            aria-expanded={isExpanded}
                            aria-controls={detailId}
                            aria-label={isExpanded ? "Collapse answer" : "Expand answer"}
                            onClick={(event) => {
                              event.stopPropagation();
                              toggleRow(entry.id);
                            }}
                            className="cp-control inline-flex h-11 w-11 cursor-pointer items-center justify-center text-foreground hover:bg-muted"
                          >
                            {isExpanded ? (
                              <ChevronDown className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                            ) : (
                              <ChevronRight className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                            )}
                          </button>
                        </td>
                      </tr>

                      {isExpanded && (
                        <tr
                          id={detailId}
                          data-testid={`chat-log-detail-${entry.id}`}
                          className="block border-t-0 bg-[#fefdf6] xl:table-row"
                        >
                          <td
                            colSpan={6}
                            className="block px-4 pt-0 pb-5 xl:table-cell xl:pt-1 xl:pr-6 xl:pb-5 xl:pl-36"
                          >
                            <div className="border border-hairline bg-background p-4 sm:p-5">
                              <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                                Answer Given
                              </p>
                              <div className="mt-2.5 text-sm leading-relaxed text-foreground">
                                {entry.answer ? (
                                  <p className="whitespace-pre-line break-words">{entry.answer}</p>
                                ) : entry.result === "FAILED" ? (
                                  <p className="text-muted-foreground">
                                    No answer was delivered because verification encountered a service error.
                                  </p>
                                ) : (
                                  <p className="text-muted-foreground">
                                    Answer is currently being processed and verified.
                                  </p>
                                )}
                              </div>

                              <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 border-t border-hairline pt-2.5 text-xs text-muted-foreground">
                                <span className="break-all">
                                  Asked by {entry.askedBy.name} ({entry.askedBy.email})
                                </span>
                                {sourceMeta.length > 0 && (
                                  <span className="break-words font-mono text-[11px]">
                                    {sourceMeta.join(" | ")}
                                  </span>
                                )}
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {nextCursor && (
          <div className="flex justify-center">
            <button
              type="button"
              disabled={loading || loadingMore || hasPendingSearchEdit}
              onClick={() => triggerFilterFetch(appliedQuery, resultFilter, nextCursor, true)}
              className={buttonClass("secondary")}
            >
              {loadingMore && (
                <Loader2 className="h-4 w-4 shrink-0 animate-spin" strokeWidth={1.75} aria-hidden="true" />
              )}
              <span>{loadingMore ? "Loading..." : "Load more"}</span>
            </button>
          </div>
        )}
      </div>
    </AppShell>
  );
}
