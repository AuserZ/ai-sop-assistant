"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ChevronRight,
  ExternalLink,
  History,
  Loader2,
  Paperclip,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { z } from "zod";
import { accountSchema, buttonClassName, type Account } from "@/components/auth/client";
import { listLibraryDocuments } from "@/components/documents/client";
import { AppShell } from "@/components/layout/app-shell";
import { BrandMark, buttonClass, StatusBadge } from "@/components/ui/primitives";
import {
  archiveConversation,
  authorizeCitationSource,
  chatNoEvidenceText,
  chatReferenceAcceptedExtensions,
  chatStageLabels,
  extractChatReference,
  fetchConversationDetail,
  fetchConversations,
  renameConversation,
  resumeChatJobStream,
  streamChatTurn,
  type ChatMessageItem,
  type ChatReferenceExtraction,
  type ChatSourceItem,
  type ChatStage,
  type ConversationSummary,
  type ParsedChatSseEvent,
} from "./client";
import { ConversationHistoryPanel } from "./conversation-history-panel";
import { SafeMarkdown } from "./safe-markdown";

const sessionStorageKey = "sop-chat-current-conversation";
const uuidSchema = z.uuid();

type AuthState =
  | { kind: "loading" }
  | { kind: "anonymous" }
  | { kind: "error" }
  | { kind: "signed-in"; user: Account };

type StreamFailureState = {
  question: string;
  reference: ChatReferenceExtraction | null;
  errorCode: string;
  message: string;
  retryable: boolean;
};

type TurnMetrics = {
  firstProgressMs: number | null;
  firstAnswerMs: number | null;
  completedMs: number | null;
};

type InspectedCitation = {
  key: string;
  messageId: string;
  source: ChatSourceItem;
  status: "loading" | "ready" | "error";
  authorizedUrl: string | null;
  fileName: string | null;
  statusText: string;
};

type ActiveSopSummary = {
  activeCount: number;
  hasMore: boolean;
} | null;

async function readCurrentAccount(signal: AbortSignal): Promise<AuthState | null> {
  try {
    const response = await fetch("/api/account", {
      credentials: "same-origin",
      cache: "no-store",
      signal,
    });
    if (response.status === 401) return { kind: "anonymous" };
    const parsed = z.object({ user: accountSchema }).safeParse(await response.json());
    if (!response.ok || !parsed.success) throw new Error("Account unavailable");
    return { kind: "signed-in", user: parsed.data.user };
  } catch {
    return signal.aborted ? null : { kind: "error" };
  }
}

function readStoredConversationId(): string | null {
  if (typeof window === "undefined") return null;
  const fromQuery = new URLSearchParams(window.location.search).get("c");
  if (fromQuery && uuidSchema.safeParse(fromQuery).success) return fromQuery;
  try {
    const fromSession = window.sessionStorage.getItem(sessionStorageKey);
    if (fromSession && uuidSchema.safeParse(fromSession).success) return fromSession;
  } catch {
    return null;
  }
  return null;
}

function persistCurrentConversationId(conversationId: string | null) {
  if (typeof window === "undefined") return;
  try {
    if (conversationId) {
      window.sessionStorage.setItem(sessionStorageKey, conversationId);
    } else {
      window.sessionStorage.removeItem(sessionStorageKey);
    }
  } catch {
    // Ignore restricted sessionStorage contexts.
  }
  const url = new URL(window.location.href);
  if (conversationId) {
    url.searchParams.set("c", conversationId);
  } else {
    url.searchParams.delete("c");
  }
  window.history.replaceState(null, "", url.pathname + url.search);
}

function formatPageLabel(source: ChatSourceItem): string | null {
  if (source.pageStart === undefined) return null;
  if (source.pageEnd !== undefined && source.pageEnd > source.pageStart) {
    return `Pages ${source.pageStart}–${source.pageEnd}`;
  }
  return `Page ${source.pageStart}`;
}

function deriveClientConversationTitle(question: string): string {
  const singleLine = question.replace(/\s+/g, " ").trim();
  const limit = 120;
  if (singleLine.length <= limit) return singleLine;
  return `${singleLine.slice(0, limit - 1).trimEnd()}…`;
}

function upsertConversationSummary(
  list: ConversationSummary[],
  summary: ConversationSummary,
): ConversationSummary[] {
  const remaining = list.filter((item) => item.id !== summary.id);
  return [summary, ...remaining];
}

export function ChatWorkspace() {
  const [auth, setAuth] = useState<AuthState>({ kind: "loading" });
  const [authRefresh, setAuthRefresh] = useState(0);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [conversationTitle, setConversationTitle] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessageItem[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingList, setLoadingList] = useState(false);
  const [loadingMoreList, setLoadingMoreList] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [appliedSearchQuery, setAppliedSearchQuery] = useState("");
  const [desktopHistoryOpen, setDesktopHistoryOpen] = useState(false);
  const [mobileHistoryOpen, setMobileHistoryOpen] = useState(false);
  const [questionInput, setQuestionInput] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [reference, setReference] = useState<ChatReferenceExtraction | null>(null);
  const [attachingReference, setAttachingReference] = useState(false);
  const [referenceError, setReferenceError] = useState<string | null>(null);
  const referenceInputRef = useRef<HTMLInputElement | null>(null);
  const referenceAbortRef = useRef<AbortController | null>(null);
  const [activeStage, setActiveStage] = useState<ChatStage | null>(null);
  const [streamFailure, setStreamFailure] = useState<StreamFailureState | null>(null);
  const [inspectedCitation, setInspectedCitation] = useState<InspectedCitation | null>(null);
  const [openingSource, setOpeningSource] = useState(false);
  const [activeSops, setActiveSops] = useState<ActiveSopSummary>(null);
  const [metrics, setMetrics] = useState<TurnMetrics>({
    firstProgressMs: null,
    firstAnswerMs: null,
    completedMs: null,
  });

  const streamAbortRef = useRef<AbortController | null>(null);
  const sourceAbortRef = useRef<AbortController | null>(null);
  const detailAbortRef = useRef<AbortController | null>(null);
  const listAbortRef = useRef<AbortController | null>(null);
  const activeSopsAbortRef = useRef<AbortController | null>(null);
  const mobileHistoryTriggerRef = useRef<HTMLButtonElement | null>(null);
  const conversationIdRef = useRef<string | null>(null);
  const selectionSeqRef = useRef(0);

  const setActiveConversationId = useCallback((nextId: string | null) => {
    conversationIdRef.current = nextId;
    setConversationId(nextId);
  }, []);

  const startNewChat = useCallback(() => {
    selectionSeqRef.current += 1;
    streamAbortRef.current?.abort();
    streamAbortRef.current = null;
    sourceAbortRef.current?.abort();
    sourceAbortRef.current = null;
    detailAbortRef.current?.abort();
    detailAbortRef.current = null;
    persistCurrentConversationId(null);
    setActiveConversationId(null);
    setConversationTitle(null);
    setMessages([]);
    setLoadingHistory(false);
    setSubmitting(false);
    setActiveStage(null);
    setStreamFailure(null);
    setHistoryError(null);
    setInspectedCitation(null);
    setMetrics({ firstProgressMs: null, firstAnswerMs: null, completedMs: null });
  }, [setActiveConversationId]);

  const clearChatSessionState = useCallback(() => {
    startNewChat();
    listAbortRef.current?.abort();
    listAbortRef.current = null;
    activeSopsAbortRef.current?.abort();
    activeSopsAbortRef.current = null;
    setConversations([]);
    setNextCursor(null);
    setActiveSops(null);
    setSearchQuery("");
    setAppliedSearchQuery("");
    setQuestionInput("");
    setMobileHistoryOpen(false);
    setAuth({ kind: "anonymous" });
  }, [startNewChat]);

  const loadConversationList = useCallback(
    async (options: { query?: string; cursor?: string | null; append?: boolean } = {}) => {
      const append = options.append ?? false;
      const query = options.query ?? appliedSearchQuery;
      listAbortRef.current?.abort();
      const controller = new AbortController();
      listAbortRef.current = controller;

      if (append) {
        setLoadingMoreList(true);
      } else {
        setLoadingList(true);
      }
      setListError(null);

      try {
        const result = await fetchConversations(
          {
            query,
            cursor: append ? (options.cursor ?? nextCursor) : null,
          },
          controller.signal,
        );
        if (controller.signal.aborted) return;
        setConversations((previous) => {
          if (!append) return result.conversations;
          const seen = new Set(previous.map((item) => item.id));
          return [...previous, ...result.conversations.filter((item) => !seen.has(item.id))];
        });
        setNextCursor(result.nextCursor);
      } catch (error: unknown) {
        if (controller.signal.aborted) return;
        if (error instanceof Error && error.message === "UNAUTHENTICATED") {
          clearChatSessionState();
          return;
        }
        setListError("Could not load saved conversations.");
      } finally {
        if (!controller.signal.aborted) {
          setLoadingList(false);
          setLoadingMoreList(false);
        }
      }
    },
    [appliedSearchQuery, clearChatSessionState, nextCursor],
  );

  const openConversation = useCallback((targetId: string) => {
    const requestSeq = ++selectionSeqRef.current;
    streamAbortRef.current?.abort();
    streamAbortRef.current = null;
    sourceAbortRef.current?.abort();
    sourceAbortRef.current = null;
    detailAbortRef.current?.abort();

    const controller = new AbortController();
    detailAbortRef.current = controller;

    setActiveConversationId(null);
    setConversationTitle(null);
    setMessages([]);
    setSubmitting(false);
    setActiveStage(null);
    setStreamFailure(null);
    setHistoryError(null);
    setInspectedCitation(null);
    setMetrics({ firstProgressMs: null, firstAnswerMs: null, completedMs: null });
    setLoadingHistory(true);

    void (async () => {
      try {
        const detail = await fetchConversationDetail(targetId, controller.signal);
        if (controller.signal.aborted || selectionSeqRef.current !== requestSeq) return;
        setLoadingHistory(false);
        if (!detail) {
          persistCurrentConversationId(null);
          setActiveConversationId(null);
          setConversationTitle(null);
          setMessages([]);
          setConversations((previous) => previous.filter((item) => item.id !== targetId));
          return;
        }

        persistCurrentConversationId(detail.conversation.id);
        setActiveConversationId(detail.conversation.id);
        setConversationTitle(detail.conversation.title);
        setMessages(detail.messages);
        setHistoryError(null);

        if (detail.activeJobId) {
          const streamController = new AbortController();
          streamAbortRef.current = streamController;
          setSubmitting(true);
          setActiveStage("accepted");
          try {
            await resumeChatJobStream(
              detail.activeJobId,
              (event) => {
                if (streamController.signal.aborted || selectionSeqRef.current !== requestSeq) return;
                if (event.type === "progress") {
                  setActiveStage(event.data.stage);
                  return;
                }
                if (event.type === "completed") {
                  setMessages((previous) => {
                    const filtered = previous.filter((item) => item.id !== event.data.messageId);
                    return [
                      ...filtered,
                      {
                        id: event.data.messageId,
                        role: "assistant",
                        content: event.data.answer,
                        requestKey: event.data.requestId,
                        jobId: event.data.jobId,
                        validationStatus: "PASSED",
                        referenceFileName: null,
                        isProcedural: event.data.isProcedural,
                        sources: event.data.sources.map((source) => ({
                          ...source,
                          available: true,
                        })),
                        timings: event.data.timings,
                        createdAt: new Date().toISOString(),
                      },
                    ];
                  });
                  setActiveStage(null);
                  return;
                }
                if (event.type === "no_evidence") {
                  const messageId = event.data.messageId ?? `no-evidence-${event.data.requestId}`;
                  setMessages((previous) => {
                    const filtered = previous.filter((item) => item.id !== messageId);
                    return [
                      ...filtered,
                      {
                        id: messageId,
                        role: "assistant",
                        content: chatNoEvidenceText,
                        requestKey: event.data.requestId,
                        jobId: event.data.jobId,
                        validationStatus: "NO_EVIDENCE",
                        referenceFileName: null,
                        isProcedural: false,
                        sources: [],
                        timings: event.data.timings,
                        createdAt: new Date().toISOString(),
                      },
                    ];
                  });
                  setActiveStage(null);
                  return;
                }
                if (event.type === "failed") {
                  const lastUserMessage = detail.messages
                    .filter((item) => item.role === "user")
                    .at(-1);
                  setStreamFailure({
                    question: lastUserMessage?.content ?? "",
                    reference: null,
                    errorCode: event.data.errorCode,
                    message: event.data.message,
                    retryable: event.data.retryable,
                  });
                  setActiveStage(null);
                }
              },
              streamController.signal,
            );
          } catch (resumeError: unknown) {
            if (streamController.signal.aborted || selectionSeqRef.current !== requestSeq) return;
            if (resumeError instanceof Error && resumeError.message === "UNAUTHENTICATED") {
              clearChatSessionState();
              return;
            }
          } finally {
            if (!streamController.signal.aborted && selectionSeqRef.current === requestSeq) {
              setSubmitting(false);
              setActiveStage(null);
            }
          }
        }
      } catch (error: unknown) {
        if (controller.signal.aborted || selectionSeqRef.current !== requestSeq) return;
        if (error instanceof Error && error.message === "UNAUTHENTICATED") {
          clearChatSessionState();
          return;
        }
        setHistoryError("Could not load this conversation. Start a new chat or retry.");
      } finally {
        if (!controller.signal.aborted && selectionSeqRef.current === requestSeq) {
          setLoadingHistory(false);
        }
      }
    })();
  }, [clearChatSessionState, setActiveConversationId]);

  useEffect(() => {
    const controller = new AbortController();
    void readCurrentAccount(controller.signal).then((state) => {
      if (state && !controller.signal.aborted) setAuth(state);
    });
    return () => controller.abort();
  }, [authRefresh]);

  useEffect(() => {
    if (auth.kind !== "signed-in") return;
    void loadConversationList({ query: "", append: false });
    const storedId = readStoredConversationId();
    if (storedId) {
      openConversation(storedId);
    }

    const sopsController = new AbortController();
    activeSopsAbortRef.current = sopsController;
    void listLibraryDocuments({}, sopsController.signal)
      .then((response) => {
        if (sopsController.signal.aborted) return;
        const activeCount = response.items.filter((item) => item.status === "ACTIVE").length;
        setActiveSops({ activeCount, hasMore: response.nextCursor !== null });
      })
      .catch(() => undefined);

    return () => {
      detailAbortRef.current?.abort();
      listAbortRef.current?.abort();
      sopsController.abort();
    };
    // Initial sign-in hydration runs once per signed-in transition.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auth.kind]);

  useEffect(() => {
    return () => {
      streamAbortRef.current?.abort();
      sourceAbortRef.current?.abort();
      detailAbortRef.current?.abort();
      listAbortRef.current?.abort();
      activeSopsAbortRef.current?.abort();
    };
  }, []);

  async function handleRenameConversation(targetId: string, nextTitle: string) {
    try {
      const updated = await renameConversation(targetId, nextTitle);
      setConversations((previous) =>
        previous.map((item) => (item.id === targetId ? updated : item)),
      );
      if (conversationIdRef.current === targetId) {
        setConversationTitle(updated.title);
      }
    } catch (error: unknown) {
      if (error instanceof Error && error.message === "UNAUTHENTICATED") {
        clearChatSessionState();
      }
      throw error;
    }
  }

  async function handleArchiveConversation(targetId: string) {
    try {
      await archiveConversation(targetId);
      setConversations((previous) => previous.filter((item) => item.id !== targetId));
      if (conversationIdRef.current === targetId) {
        startNewChat();
      }
    } catch (error: unknown) {
      if (error instanceof Error && error.message === "UNAUTHENTICATED") {
        clearChatSessionState();
      }
      throw error;
    }
  }

  async function attachReferenceFile(file: File) {
    referenceAbortRef.current?.abort();
    const controller = new AbortController();
    referenceAbortRef.current = controller;
    setAttachingReference(true);
    setReferenceError(null);
    try {
      const extracted = await extractChatReference(file, controller.signal);
      if (!controller.signal.aborted) setReference(extracted);
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof Error && error.message === "UNAUTHENTICATED") {
        clearChatSessionState();
        return;
      }
      setReference(null);
      setReferenceError(error instanceof Error ? error.message : "Unable to read this file.");
    } finally {
      if (referenceAbortRef.current === controller) {
        referenceAbortRef.current = null;
        setAttachingReference(false);
      }
    }
  }

  function clearReference() {
    referenceAbortRef.current?.abort();
    referenceAbortRef.current = null;
    setAttachingReference(false);
    setReference(null);
    setReferenceError(null);
  }

  async function submitQuestion(
    rawQuestion: string,
    turnReference: ChatReferenceExtraction | null = reference,
  ) {
    const trimmed = rawQuestion.trim();
    if (!trimmed || submitting || loadingHistory || attachingReference) return;

    const requestSeq = ++selectionSeqRef.current;
    streamAbortRef.current?.abort();
    detailAbortRef.current?.abort();
    const controller = new AbortController();
    streamAbortRef.current = controller;

    const requestKey = crypto.randomUUID();
    const optimisticUserId = `pending-${requestKey}`;
    const startedAt = performance.now();
    const derivedTitle = conversationTitle ?? deriveClientConversationTitle(trimmed);
    let firstProgressMs: number | null = null;
    let firstAnswerMs: number | null = null;

    setSubmitting(true);
    setActiveStage("accepted");
    setStreamFailure(null);
    setHistoryError(null);
    setQuestionInput("");
    setReference(null);
    setReferenceError(null);
    setMetrics({ firstProgressMs: null, firstAnswerMs: null, completedMs: null });

    setMessages((previous) => [
      ...previous,
      {
        id: optimisticUserId,
        role: "user",
        content: trimmed,
        requestKey,
        jobId: null,
        validationStatus: "USER_INPUT",
        referenceFileName: turnReference?.fileName ?? null,
        isProcedural: false,
        sources: [],
        timings: null,
        createdAt: new Date().toISOString(),
      },
    ]);

    const syncConversationListItem = (id: string) => {
      const nowIso = new Date().toISOString();
      setActiveConversationId(id);
      setConversationTitle((existing) => existing ?? derivedTitle);
      persistCurrentConversationId(id);
      if (appliedSearchQuery.trim().length === 0) {
        setConversations((previous) => {
          const existing = previous.find((item) => item.id === id);
          return upsertConversationSummary(previous, {
            id,
            title: existing?.title ?? derivedTitle,
            createdAt: existing?.createdAt ?? nowIso,
            updatedAt: nowIso,
          });
        });
      }
    };

    const handleSseEvent = (event: ParsedChatSseEvent) => {
      if (controller.signal.aborted || selectionSeqRef.current !== requestSeq) return;

      if (event.type === "progress") {
        if (firstProgressMs === null) {
          firstProgressMs = Math.max(0, Math.round(performance.now() - startedAt));
          setMetrics((current) => ({ ...current, firstProgressMs }));
        }
        setActiveStage(event.data.stage);
        syncConversationListItem(event.data.conversationId);
        return;
      }

      if (event.type === "completed") {
        const nowElapsed = Math.max(0, Math.round(performance.now() - startedAt));
        if (firstAnswerMs === null) firstAnswerMs = nowElapsed;
        setMetrics({
          firstProgressMs: firstProgressMs ?? nowElapsed,
          firstAnswerMs,
          completedMs: nowElapsed,
        });
        syncConversationListItem(event.data.conversationId);
        setMessages((previous) => {
          const filtered = previous.filter((item) => item.id !== event.data.messageId);
          return [
            ...filtered,
            {
              id: event.data.messageId,
              role: "assistant",
              content: event.data.answer,
              requestKey: event.data.requestId,
              jobId: event.data.jobId,
              validationStatus: "PASSED",
              referenceFileName: null,
              isProcedural: event.data.isProcedural,
              sources: event.data.sources.map((source) => ({
                ...source,
                available: true,
              })),
              timings: event.data.timings,
              createdAt: new Date().toISOString(),
            },
          ];
        });
        setActiveStage(null);
        return;
      }

      if (event.type === "no_evidence") {
        const nowElapsed = Math.max(0, Math.round(performance.now() - startedAt));
        if (firstAnswerMs === null) firstAnswerMs = nowElapsed;
        setMetrics({
          firstProgressMs: firstProgressMs ?? nowElapsed,
          firstAnswerMs,
          completedMs: nowElapsed,
        });
        syncConversationListItem(event.data.conversationId);
        const messageId = event.data.messageId ?? `no-evidence-${event.data.requestId}`;
        setMessages((previous) => {
          const filtered = previous.filter((item) => item.id !== messageId);
          return [
            ...filtered,
            {
              id: messageId,
              role: "assistant",
              content: chatNoEvidenceText,
              requestKey: event.data.requestId,
              jobId: event.data.jobId,
              validationStatus: "NO_EVIDENCE",
              referenceFileName: null,
              isProcedural: false,
              sources: [],
              timings: event.data.timings,
              createdAt: new Date().toISOString(),
            },
          ];
        });
        setActiveStage(null);
        return;
      }

      if (event.type === "failed") {
        const nowElapsed = Math.max(0, Math.round(performance.now() - startedAt));
        setMetrics({
          firstProgressMs: firstProgressMs ?? nowElapsed,
          firstAnswerMs: null,
          completedMs: nowElapsed,
        });
        syncConversationListItem(event.data.conversationId);
        setStreamFailure({
          question: trimmed,
          reference: turnReference,
          errorCode: event.data.errorCode,
          message: event.data.message,
          retryable: event.data.retryable,
        });
        setActiveStage(null);
      }
    };

    try {
      await streamChatTurn(
        {
          ...(conversationId ? { conversationId } : {}),
          requestKey,
          question: trimmed,
          ...(turnReference
            ? { reference: { fileName: turnReference.fileName, text: turnReference.text } }
            : {}),
        },
        handleSseEvent,
        controller.signal,
      );
    } catch (error) {
      if (controller.signal.aborted || selectionSeqRef.current !== requestSeq) return;
      if (error instanceof Error && error.message === "UNAUTHENTICATED") {
        clearChatSessionState();
        return;
      }
      setStreamFailure({
        question: trimmed,
        reference: turnReference,
        errorCode: "CHAT_STREAM_INTERRUPTED",
        message:
          error instanceof Error
            ? error.message
            : "Unable to complete SOP verification right now. Please try again.",
        retryable: true,
      });
    } finally {
      if (!controller.signal.aborted && selectionSeqRef.current === requestSeq) {
        setSubmitting(false);
        setActiveStage(null);
      }
    }
  }

  async function inspectCitation(source: ChatSourceItem, messageId: string) {
    if (!source.available || !source.sourcePath) return;
    sourceAbortRef.current?.abort();
    const controller = new AbortController();
    sourceAbortRef.current = controller;
    const key = `${messageId}:${source.chunkId}`;

    setInspectedCitation({
      key,
      messageId,
      source,
      status: "loading",
      authorizedUrl: null,
      fileName: null,
      statusText: `Authorizing ${source.sopTitle}...`,
    });

    try {
      const authorized = await authorizeCitationSource(source.sourcePath, controller.signal);
      if (controller.signal.aborted) return;
      setInspectedCitation({
        key,
        messageId,
        source,
        status: "ready",
        authorizedUrl: authorized.url,
        fileName: authorized.fileName,
        statusText: `Authorized source link for ${authorized.title}.`,
      });
    } catch (error) {
      if (controller.signal.aborted) return;
      setInspectedCitation({
        key,
        messageId,
        source,
        status: "error",
        authorizedUrl: null,
        fileName: null,
        statusText: error instanceof Error ? error.message : "Source is unavailable.",
      });
    }
  }

  async function openInspectedSource() {
    if (!inspectedCitation || !inspectedCitation.source.sourcePath || openingSource) return;
    setOpeningSource(true);
    const previewWindow = typeof window !== "undefined" ? window.open("", "_blank") : null;
    if (previewWindow) previewWindow.opener = null;
    try {
      const authorized = await authorizeCitationSource(inspectedCitation.source.sourcePath);
      setInspectedCitation((current) =>
        current && current.key === inspectedCitation.key
          ? {
              ...current,
              status: "ready",
              authorizedUrl: authorized.url,
              fileName: authorized.fileName,
              statusText: `Authorized source link for ${authorized.title}.`,
            }
          : current,
      );
      const targetUrl = inspectedCitation.source.pageStart
        ? `${authorized.url}#page=${inspectedCitation.source.pageStart}`
        : authorized.url;
      if (previewWindow && !previewWindow.closed) {
        previewWindow.location.replace(targetUrl);
      } else {
        window.open(targetUrl, "_blank", "noopener,noreferrer");
      }
    } catch (error) {
      previewWindow?.close();
      setInspectedCitation((current) =>
        current && current.key === inspectedCitation.key
          ? {
              ...current,
              status: "error",
              authorizedUrl: null,
              statusText: error instanceof Error ? error.message : "Source is unavailable.",
            }
          : current,
      );
    } finally {
      setOpeningSource(false);
    }
  }

  if (auth.kind !== "signed-in") {
    return (
      <main className="mx-auto flex min-h-screen w-full max-w-md flex-col justify-center px-4 py-10 sm:px-6">
        <div className="border border-border bg-card p-6 shadow-vermilion">
          <BrandMark />
          <h1 className="mt-5 font-heading text-2xl font-bold text-foreground">SOP Assistant</h1>
          {auth.kind === "loading" && (
            <p role="status" className="mt-4 flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 shrink-0 animate-spin" strokeWidth={1.75} aria-hidden="true" />
              <span>Checking sign-in...</span>
            </p>
          )}
          {auth.kind === "anonymous" && (
            <div className="mt-4 space-y-4">
              <p className="text-sm text-muted-foreground">
                Sign in with your invited company account to ask questions against verified SOPs.
              </p>
              <Link href="/sign-in" className={buttonClass("primary", "default", "w-full")}>
                Sign in
              </Link>
            </div>
          )}
          {auth.kind === "error" && (
            <div className="mt-4 space-y-4">
              <p role="alert" className="border border-[#fecaca] bg-[#fef2f2] p-3 text-sm text-[#991b1b]">
                Sign-in status is temporarily unavailable.
              </p>
              <button
                type="button"
                onClick={() => {
                  setAuth({ kind: "loading" });
                  setAuthRefresh((value) => value + 1);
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

  const inspectedPageLabel = inspectedCitation ? formatPageLabel(inspectedCitation.source) : null;

  return (
    <AppShell
      user={auth.user}
      activeMenu="chat"
      onSignedOut={clearChatSessionState}
      sidebarChat={{
        conversations,
        activeConversationId: conversationId,
        onSelectConversation: (id) => {
          if (id === conversationId && !loadingHistory) return;
          openConversation(id);
        },
        onNewChat: startNewChat,
      }}
      mainDataAttributes={{
        "data-chat-workspace": "ready",
        "data-conversation-id": conversationId ?? "",
        "data-chat-stage": activeStage ?? "idle",
        "data-first-progress-ms": metrics.firstProgressMs ?? "",
        "data-first-answer-ms": metrics.firstAnswerMs ?? "",
        "data-completed-ms": metrics.completedMs ?? "",
      }}
      mainClassName="flex min-h-screen w-full min-w-0 flex-1 flex-col bg-background outline-none"
    >
      <header className="flex min-h-14 shrink-0 flex-wrap items-center justify-between gap-3 border-b border-hairline bg-card px-4 py-2.5 sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <h1 className="truncate font-sans text-base font-bold text-foreground sm:text-lg">
            {conversationTitle ? conversationTitle : "SOP Assistant"}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-2 border border-hairline bg-card px-3 py-1.5 text-xs text-muted-foreground">
            <span aria-hidden="true" className="h-2 w-2 shrink-0 bg-[#15803d]" />
            <span>
              Answers use{" "}
              <strong className="tabular-nums font-bold text-foreground">
                {activeSops === null
                  ? "active"
                  : `${activeSops.activeCount}${activeSops.hasMore ? "+" : ""} active`}
              </strong>{" "}
              SOPs only
            </span>
          </div>

          <button
            ref={mobileHistoryTriggerRef}
            type="button"
            onClick={() => setMobileHistoryOpen(true)}
            aria-expanded={mobileHistoryOpen}
            data-testid="mobile-history-toggle"
            className={buttonClass("secondary", "sm", "lg:hidden")}
          >
            <History className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            <span>History</span>
          </button>

          <button
            type="button"
            onClick={() => setDesktopHistoryOpen((open) => !open)}
            aria-expanded={desktopHistoryOpen}
            data-testid="desktop-history-toggle"
            className={buttonClass("secondary", "sm", "hidden lg:inline-flex")}
          >
            <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            <span>{desktopHistoryOpen ? "Hide manager" : "Manage history"}</span>
          </button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        <ConversationHistoryPanel
          conversations={conversations}
          activeConversationId={conversationId}
          loading={loadingList}
          loadingMore={loadingMoreList}
          hasMore={nextCursor !== null}
          error={listError}
          searchQuery={searchQuery}
          onSearchQueryChange={setSearchQuery}
          onSearchSubmit={(value) => {
            const trimmed = value.trim();
            setAppliedSearchQuery(trimmed);
            void loadConversationList({ query: trimmed, cursor: null, append: false });
          }}
          onSelectConversation={(id) => {
            if (id === conversationId && !loadingHistory) return;
            openConversation(id);
          }}
          onNewChat={startNewChat}
          onLoadMore={() => {
            if (!nextCursor || loadingMoreList) return;
            void loadConversationList({
              query: appliedSearchQuery,
              cursor: nextCursor,
              append: true,
            });
          }}
          onRetry={() => {
            void loadConversationList({
              query: appliedSearchQuery,
              cursor: null,
              append: false,
            });
          }}
          onRenameConversation={handleRenameConversation}
          onArchiveConversation={handleArchiveConversation}
          mobileOpen={mobileHistoryOpen}
          onCloseMobile={() => {
            setMobileHistoryOpen(false);
            mobileHistoryTriggerRef.current?.focus();
          }}
          desktopOpen={desktopHistoryOpen}
        />

        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-8 sm:py-8">
            <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 xl:flex-row xl:items-start">
              <section
                aria-label="Current session messages"
                className="min-w-0 flex-1 space-y-6"
                data-testid="chat-messages-list"
              >
                {historyError && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 border border-[#fecaca] bg-[#fef2f2] p-4 text-sm text-[#991b1b]"
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                    <span>{historyError}</span>
                  </div>
                )}

                {loadingHistory && (
                  <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
                    <Loader2 className="h-4 w-4 shrink-0 animate-spin" strokeWidth={1.75} aria-hidden="true" />
                    <span>Loading current session...</span>
                  </p>
                )}

                {!loadingHistory && messages.length === 0 && !submitting && !streamFailure && (
                  <div
                    data-testid="chat-empty-state"
                    className="space-y-2"
                  >
                    <div className="flex items-center gap-2">
                      <span aria-hidden="true" className="h-2 w-2 shrink-0 bg-vermilion" />
                      <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                        AI SOP Assistant
                      </span>
                    </div>
                    <div className="border border-hairline bg-card p-6">
                      <h2 className="font-heading text-xl font-bold text-foreground">
                        Ask about any <span className="italic text-vermilion">active SOP</span>
                      </h2>
                      <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                        Ask a procedural or specification question below. Answers are strictly grounded in manually verified active company SOPs and include clickable source citations.
                      </p>
                    </div>
                  </div>
                )}

                {messages.map((message) => {
                  if (message.role === "user") {
                    return (
                      <article
                        key={message.id}
                        data-message-role="user"
                        className="flex justify-end"
                      >
                        <div className="max-w-[90%] bg-primary px-5 py-3.5 text-sm leading-relaxed text-primary-foreground sm:max-w-xl">
                          {message.referenceFileName && (
                            <p
                              data-testid="chat-message-reference"
                              className="mb-2 flex items-center gap-1.5 text-xs text-primary-foreground/80"
                            >
                              <Paperclip className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                              <span className="break-all">{message.referenceFileName}</span>
                            </p>
                          )}
                          <p className="whitespace-pre-wrap break-words">{message.content}</p>
                        </div>
                      </article>
                    );
                  }

                  if (message.validationStatus === "NO_EVIDENCE") {
                    return (
                      <article
                        key={message.id}
                        data-message-role="assistant"
                        data-outcome="no_evidence"
                        className="space-y-2"
                      >
                        <div className="flex items-center gap-2">
                          <span aria-hidden="true" className="h-2 w-2 shrink-0 bg-vermilion" />
                          <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                            AI SOP Assistant
                          </span>
                        </div>
                        <div className="border border-hairline bg-card p-6">
                          <p className="text-sm font-medium text-foreground">
                            {chatNoEvidenceText}
                          </p>
                        </div>
                      </article>
                    );
                  }

                  return (
                    <article
                      key={message.id}
                      data-message-role="assistant"
                      data-outcome="completed"
                      className="space-y-2"
                    >
                      <div className="flex items-center gap-2">
                        <span aria-hidden="true" className="h-2 w-2 shrink-0 bg-vermilion" />
                        <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                          AI SOP Assistant
                        </span>
                      </div>
                      <div className="space-y-5 border border-hairline bg-card p-5 sm:p-6">
                        <SafeMarkdown content={message.content} />

                        {message.sources.length > 0 && (
                          <div className="border-t border-hairline pt-4">
                            <p className="mb-3 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                              Sources
                            </p>
                            <ul className="flex flex-wrap gap-2">
                              {message.sources.map((source) => {
                                const pageLabel = formatPageLabel(source);
                                const citationKey = `${message.id}:${source.chunkId}`;
                                const isSelected = inspectedCitation?.key === citationKey;

                                return (
                                  <li key={source.chunkId} className="max-w-full">
                                    {source.available && source.sourcePath ? (
                                      <button
                                        type="button"
                                        onClick={() => void inspectCitation(source, message.id)}
                                        data-testid={`citation-button-${source.chunkId}`}
                                        data-document-id={source.documentId}
                                        aria-pressed={isSelected}
                                        className={`cp-control inline-flex min-h-11 max-w-full cursor-pointer items-center gap-2.5 border px-3 py-2 text-left text-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${
                                          isSelected
                                            ? "border-border bg-muted"
                                            : "border-hairline bg-card hover:border-border hover:bg-muted"
                                        }`}
                                      >
                                        <span className="shrink-0 bg-primary px-1.5 py-0.5 font-mono text-[10px] font-bold text-primary-foreground">
                                          SOP
                                        </span>
                                        <span className="min-w-0 break-words font-semibold text-foreground">
                                          {source.sopTitle}
                                          <span className="tabular-nums ml-1.5 font-normal text-muted-foreground">
                                            §{source.section}
                                            {pageLabel ? ` · ${pageLabel}` : ""}
                                          </span>
                                        </span>
                                      </button>
                                    ) : (
                                      <div
                                        data-source-unavailable="true"
                                        data-document-id={source.documentId}
                                        className="inline-flex min-h-11 max-w-full items-center gap-2.5 border border-hairline bg-muted px-3 py-2 text-xs text-muted-foreground"
                                      >
                                        <span className="shrink-0 bg-muted-foreground px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
                                          N/A
                                        </span>
                                        <span className="min-w-0 break-words">
                                          <strong className="font-semibold text-foreground">{source.sopTitle}</strong>{" "}
                                          §{source.section}
                                          {pageLabel ? ` · ${pageLabel}` : ""} · Source unavailable
                                        </span>
                                      </div>
                                    )}
                                    {isSelected && inspectedCitation && (
                                      <p
                                        role={inspectedCitation.status === "error" ? "alert" : "status"}
                                        data-source-status={
                                          inspectedCitation.status === "ready" ? "opened" : inspectedCitation.status
                                        }
                                        className={`mt-1 text-xs ${
                                          inspectedCitation.status === "error"
                                            ? "font-medium text-destructive"
                                            : "text-muted-foreground"
                                        }`}
                                      >
                                        {inspectedCitation.statusText}
                                      </p>
                                    )}
                                  </li>
                                );
                              })}
                            </ul>
                          </div>
                        )}
                      </div>
                    </article>
                  );
                })}

                {submitting && activeStage && (
                  <div
                    role="status"
                    aria-live="polite"
                    data-testid="chat-progress-panel"
                    data-chat-stage={activeStage}
                    className="space-y-2"
                  >
                    <div className="flex items-center gap-2">
                      <span aria-hidden="true" className="h-2 w-2 shrink-0 bg-accent" />
                      <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                        AI SOP Assistant
                      </span>
                    </div>
                    <div className="border border-border bg-[#fef9e7] p-4 text-sm text-foreground">
                      <div className="flex items-center gap-2 font-semibold">
                        <Loader2 className="h-4 w-4 shrink-0 animate-spin" strokeWidth={1.75} aria-hidden="true" />
                        <span>{chatStageLabels[activeStage]}</span>
                      </div>
                      <p className="mt-1 text-xs text-muted-foreground">
                        Final answers appear only after evidence and citation checks pass.
                      </p>
                    </div>
                  </div>
                )}

                {streamFailure && (
                  <div
                    role="alert"
                    data-testid="chat-error-panel"
                    data-outcome="failed"
                    data-error-code={streamFailure.errorCode}
                    className="border border-[#fecaca] bg-[#fef2f2] p-4 text-sm text-[#991b1b]"
                  >
                    <div className="flex items-start gap-2">
                      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                      <p className="font-semibold">{streamFailure.message}</p>
                    </div>
                    {streamFailure.question.trim().length > 0 && (
                      <div className="mt-3">
                        <button
                          type="button"
                          onClick={() => void submitQuestion(streamFailure.question, streamFailure.reference)}
                          className={buttonClass(
                            "secondary",
                            "default",
                            "border-[#fecaca] text-[#991b1b] hover:bg-[#fee2e2]",
                          )}
                        >
                          Retry question
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </section>

              {inspectedCitation && (
                <aside
                  aria-label="Citation inspector"
                  data-testid="citation-inspector"
                  className="cp-drawer w-full shrink-0 border border-border bg-card p-5 shadow-vermilion-sm xl:sticky xl:top-6 xl:w-76"
                >
                  <div className="flex items-start justify-between gap-2 border-b border-hairline pb-3">
                    <div className="min-w-0">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                        Citation source
                      </p>
                      <h2 className="mt-1 break-words font-heading text-base font-bold text-foreground">
                        {inspectedCitation.source.sopTitle}
                      </h2>
                    </div>
                    <button
                      type="button"
                      aria-label="Close citation inspector"
                      onClick={() => setInspectedCitation(null)}
                      className={buttonClass("ghost", "icon")}
                    >
                      <X className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                    </button>
                  </div>

                  <dl className="mt-4 space-y-3 text-sm">
                    <div>
                      <dt className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                        Status
                      </dt>
                      <dd className="mt-1">
                        <StatusBadge
                          label={
                            inspectedCitation.status === "ready"
                              ? "ACTIVE"
                              : inspectedCitation.status === "loading"
                                ? "Checking"
                                : "Unavailable"
                          }
                          tone={
                            inspectedCitation.status === "ready"
                              ? "active"
                              : inspectedCitation.status === "loading"
                                ? "processing"
                                : "danger"
                          }
                        />
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                        Section
                      </dt>
                      <dd className="mt-0.5 break-words font-medium text-foreground">
                        {inspectedCitation.source.section}
                      </dd>
                    </div>
                    {inspectedPageLabel && (
                      <div>
                        <dt className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                          Location
                        </dt>
                        <dd className="tabular-nums mt-0.5 font-mono text-xs text-foreground">
                          {inspectedPageLabel}
                        </dd>
                      </div>
                    )}
                    {inspectedCitation.fileName && (
                      <div>
                        <dt className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                          Original file
                        </dt>
                        <dd className="mt-0.5 break-all font-mono text-xs text-muted-foreground">
                          {inspectedCitation.fileName}
                        </dd>
                      </div>
                    )}
                  </dl>

                  <div className="mt-4 space-y-3 border-t border-hairline pt-4">
                    {inspectedCitation.status === "loading" && (
                      <p role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
                        <Loader2 className="h-4 w-4 shrink-0 animate-spin" strokeWidth={1.75} aria-hidden="true" />
                        <span>{inspectedCitation.statusText}</span>
                      </p>
                    )}
                    {inspectedCitation.status === "error" && (
                      <p role="alert" className="border border-[#fecaca] bg-[#fef2f2] p-3 text-xs text-[#991b1b]">
                        {inspectedCitation.statusText}
                      </p>
                    )}
                    <button
                      type="button"
                      disabled={inspectedCitation.status === "loading" || openingSource}
                      onClick={() => void openInspectedSource()}
                      className={buttonClass("primary", "default", "w-full")}
                    >
                      {openingSource ? (
                        <Loader2 className="h-4 w-4 shrink-0 animate-spin" strokeWidth={1.75} aria-hidden="true" />
                      ) : (
                        <ExternalLink className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                      )}
                      <span>Open source</span>
                    </button>
                  </div>
                </aside>
              )}
            </div>
          </div>

          <form
            onSubmit={(event) => {
              event.preventDefault();
              void submitQuestion(questionInput);
            }}
            className="shrink-0 border-t border-hairline bg-background px-4 py-4 sm:px-8"
          >
            <div className="mx-auto w-full max-w-3xl space-y-2">
              <label htmlFor="chat-question-input" className="sr-only">
                Ask an SOP question
              </label>
              {(reference || attachingReference || referenceError) && (
                <div data-testid="chat-reference-status" className="space-y-1">
                  {attachingReference && (
                    <p role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
                      <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" strokeWidth={1.75} aria-hidden="true" />
                      <span>Reading attached file...</span>
                    </p>
                  )}
                  {reference && !attachingReference && (
                    <div className="flex items-center justify-between gap-2 border border-border bg-muted px-3 py-2 text-xs">
                      <span className="flex min-w-0 items-center gap-1.5 text-foreground">
                        <Paperclip className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                        <span data-testid="chat-reference-name" className="truncate font-semibold">
                          {reference.fileName}
                        </span>
                        {reference.truncated && (
                          <span className="shrink-0 text-muted-foreground">(first part only)</span>
                        )}
                      </span>
                      <button
                        type="button"
                        onClick={clearReference}
                        aria-label={`Remove attached file ${reference.fileName}`}
                        className="cp-control inline-flex shrink-0 cursor-pointer items-center text-muted-foreground hover:text-foreground"
                      >
                        <X className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
                      </button>
                    </div>
                  )}
                  {referenceError && (
                    <p role="alert" className="text-xs text-[#991b1b]">
                      {referenceError}
                    </p>
                  )}
                </div>
              )}
              <div className="flex items-stretch border border-border bg-card">
                <input
                  ref={referenceInputRef}
                  id="chat-reference-input"
                  type="file"
                  accept={chatReferenceAcceptedExtensions.join(",")}
                  className="sr-only"
                  tabIndex={-1}
                  aria-hidden="true"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (file) void attachReferenceFile(file);
                  }}
                />
                <button
                  type="button"
                  onClick={() => referenceInputRef.current?.click()}
                  disabled={submitting || loadingHistory || attachingReference}
                  aria-label="Attach a reference file"
                  title="Attach a reference file or image (PDF, Word, Excel, PowerPoint, TXT, MD, PNG, JPG, WEBP; max 5 MB). It helps find the right SOP; answers still come only from verified SOPs."
                  className="cp-control inline-flex min-h-12 shrink-0 cursor-pointer items-center border-r border-border px-3 text-muted-foreground hover:text-foreground disabled:cursor-not-allowed disabled:text-[#c4c3be]"
                >
                  <Paperclip className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
                </button>
                <textarea
                  id="chat-question-input"
                  name="question"
                  rows={1}
                  maxLength={2000}
                  value={questionInput}
                  onChange={(event) => setQuestionInput(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.shiftKey) {
                      event.preventDefault();
                      void submitQuestion(questionInput);
                    }
                  }}
                  disabled={submitting || loadingHistory}
                  placeholder="Ask a question about an SOP..."
                  className="cp-control min-h-12 w-full min-w-0 flex-1 resize-none border-0 bg-card px-4 py-3 text-sm text-foreground placeholder:text-muted-foreground outline-none disabled:cursor-not-allowed disabled:bg-muted"
                />
                <button
                  type="submit"
                  disabled={
                    submitting ||
                    loadingHistory ||
                    attachingReference ||
                    questionInput.trim().length === 0
                  }
                  className="cp-control inline-flex min-h-12 shrink-0 cursor-pointer items-center gap-1.5 border-l border-border bg-primary px-6 text-sm font-bold text-primary-foreground hover:bg-[#262626] disabled:cursor-not-allowed disabled:bg-[#e5e4df] disabled:text-muted-foreground"
                >
                  {submitting ? (
                    <Loader2 className="h-4 w-4 shrink-0 animate-spin" strokeWidth={1.75} aria-hidden="true" />
                  ) : (
                    <>
                      <span>Ask</span>
                      <ChevronRight className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden="true" />
                    </>
                  )}
                </button>
              </div>
              <p className="text-center text-[11px] text-muted-foreground">
                Enter to send · Shift + Enter for a new line · Attached files help find the SOP; answers cite verified SOPs only
              </p>
            </div>
          </form>
        </div>
      </div>
    </AppShell>
  );
}
