"use client";

import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Archive,
  Check,
  ChevronRight,
  Loader2,
  Pencil,
  Search,
  X,
} from "lucide-react";
import { buttonClass } from "@/components/ui/primitives";
import type { ConversationSummary } from "./client";

const maximumTitleChars = 120;

export type ConversationHistoryPanelProps = {
  conversations: ConversationSummary[];
  activeConversationId: string | null;
  loading: boolean;
  loadingMore: boolean;
  hasMore: boolean;
  error: string | null;
  searchQuery: string;
  onSearchQueryChange: (value: string) => void;
  onSearchSubmit: (value: string) => void;
  onSelectConversation: (conversationId: string) => void;
  onNewChat: () => void;
  onLoadMore: () => void;
  onRetry: () => void;
  onRenameConversation: (conversationId: string, nextTitle: string) => Promise<void>;
  onArchiveConversation: (conversationId: string) => Promise<void>;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  desktopOpen: boolean;
};

function formatConversationTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
}

type HistoryListContentProps = {
  idPrefix: string;
  conversations: ConversationSummary[];
  activeConversationId: string | null;
  loading: boolean;
  loadingMore: boolean;
  hasMore: boolean;
  error: string | null;
  searchQuery: string;
  onSearchQueryChange: (value: string) => void;
  onSearchSubmit: (value: string) => void;
  onSelectConversation: (conversationId: string) => void;
  onNewChat: () => void;
  onLoadMore: () => void;
  onRetry: () => void;
  onRenameConversation: (conversationId: string, nextTitle: string) => Promise<void>;
  onArchiveConversation: (conversationId: string) => Promise<void>;
  onClose?: () => void;
};

function HistoryListContent({
  idPrefix,
  conversations,
  activeConversationId,
  loading,
  loadingMore,
  hasMore,
  error,
  searchQuery,
  onSearchQueryChange,
  onSearchSubmit,
  onSelectConversation,
  onNewChat,
  onLoadMore,
  onRetry,
  onRenameConversation,
  onArchiveConversation,
  onClose,
}: HistoryListContentProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState("");
  const [archivingConfirmId, setArchivingConfirmId] = useState<string | null>(null);
  const [mutatingId, setMutatingId] = useState<string | null>(null);
  const [mutationError, setMutationError] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const editInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (editingId) {
      editInputRef.current?.focus();
      editInputRef.current?.select();
    }
  }, [editingId]);

  function startRename(conversation: ConversationSummary) {
    setArchivingConfirmId(null);
    setMutationError(null);
    setStatusNotice(null);
    setEditingId(conversation.id);
    setEditingTitle(conversation.title);
  }

  function cancelRename() {
    setEditingId(null);
    setEditingTitle("");
    setMutationError(null);
  }

  async function commitRename(conversationId: string) {
    const trimmed = editingTitle.trim();
    if (!trimmed) {
      setMutationError("Conversation title cannot be empty.");
      return;
    }
    setMutatingId(conversationId);
    setMutationError(null);
    try {
      await onRenameConversation(conversationId, trimmed);
      setEditingId(null);
      setEditingTitle("");
      setStatusNotice("Conversation renamed.");
    } catch (failure) {
      setMutationError(
        failure instanceof Error ? failure.message : "Could not rename this conversation.",
      );
    } finally {
      setMutatingId(null);
    }
  }

  async function commitArchive(conversationId: string) {
    setMutatingId(conversationId);
    setMutationError(null);
    setStatusNotice(null);
    try {
      await onArchiveConversation(conversationId);
      setArchivingConfirmId(null);
      setStatusNotice("Conversation archived.");
    } catch (failure) {
      setMutationError(
        failure instanceof Error ? failure.message : "Could not archive this conversation.",
      );
    } finally {
      setMutatingId(null);
    }
  }

  const searchInputId = `${idPrefix}-conversation-search`;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center justify-between gap-2 border-b border-hairline px-4 py-3">
        <h2 className="truncate text-xs font-bold uppercase tracking-wider text-muted-foreground">
          Manage History
        </h2>
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              onNewChat();
              onClose?.();
            }}
            aria-label="Start new conversation"
            className="cp-control inline-flex min-h-11 cursor-pointer items-center gap-1 bg-primary px-2.5 py-1 text-xs font-semibold text-primary-foreground hover:bg-[#262626]"
          >
            <span>New chat</span>
            <ChevronRight className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
          </button>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close conversation history"
              className={buttonClass("ghost", "icon")}
            >
              <X className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      <form
        onSubmit={(event) => {
          event.preventDefault();
          onSearchSubmit(searchQuery);
        }}
        className="border-b border-hairline p-3"
      >
        <label htmlFor={searchInputId} className="sr-only">
          Search conversations
        </label>
        <div className="flex items-center gap-1.5">
          <div className="relative min-w-0 flex-1">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground"
              strokeWidth={1.75}
              aria-hidden="true"
            />
            <input
              id={searchInputId}
              type="search"
              maxLength={100}
              value={searchQuery}
              onChange={(event) => onSearchQueryChange(event.target.value)}
              placeholder="Search conversations"
              className="cp-control min-h-11 w-full border border-border bg-card pr-3 pl-9 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            />
          </div>
          {searchQuery.trim().length > 0 && (
            <button
              type="button"
              aria-label="Clear conversation search"
              onClick={() => {
                onSearchQueryChange("");
                onSearchSubmit("");
              }}
              className={buttonClass("ghost", "icon")}
            >
              <X className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            </button>
          )}
        </div>
      </form>

      {statusNotice && (
        <p role="status" aria-live="polite" className="border-b border-[#a7f3d0] bg-[#ecfdf5] px-3 py-2 text-xs font-medium text-[#065f46]">
          {statusNotice}
        </p>
      )}

      {mutationError && (
        <div role="alert" className="border-b border-[#fecaca] bg-[#fef2f2] px-3 py-2 text-xs font-medium text-[#991b1b]">
          {mutationError}
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto p-2.5">
        {loading && conversations.length === 0 && (
          <p role="status" className="flex items-center gap-2 px-2 py-4 text-xs text-muted-foreground">
            <Loader2 className="h-4 w-4 shrink-0 animate-spin" strokeWidth={1.75} aria-hidden="true" />
            <span>Loading conversations...</span>
          </p>
        )}

        {error && (
          <div
            role="alert"
            className="space-y-2 border border-[#fecaca] bg-[#fef2f2] p-3 text-xs text-[#991b1b]"
          >
            <div className="flex items-start gap-2">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
              <span>{error}</span>
            </div>
            <button
              type="button"
              onClick={onRetry}
              className={buttonClass(
                "secondary",
                "default",
                "w-full border-[#fecaca] text-[#991b1b] hover:bg-[#fee2e2]",
              )}
            >
              Retry
            </button>
          </div>
        )}

        {!loading && !error && conversations.length === 0 && (
          <p className="px-2 py-6 text-center text-xs text-muted-foreground">
            {searchQuery.trim().length > 0
              ? "No conversations match your search."
              : "Your saved conversations will appear here."}
          </p>
        )}

        {conversations.length > 0 && (
          <ul className="space-y-1.5" data-testid="conversation-list">
            {conversations.map((conversation) => {
              const isActive = conversation.id === activeConversationId;
              const isEditing = editingId === conversation.id;
              const isConfirmingArchive = archivingConfirmId === conversation.id;
              const isMutating = mutatingId === conversation.id;
              const timestampLabel = formatConversationTimestamp(conversation.updatedAt);

              if (isEditing) {
                return (
                  <li
                    key={conversation.id}
                    data-testid={`conversation-edit-${conversation.id}`}
                    className="border border-border bg-muted p-2.5"
                  >
                    <form
                      onSubmit={(event) => {
                        event.preventDefault();
                        void commitRename(conversation.id);
                      }}
                      className="space-y-2"
                    >
                      <label htmlFor={`${idPrefix}-rename-${conversation.id}`} className="sr-only">
                        Rename conversation
                      </label>
                      <input
                        ref={editInputRef}
                        id={`${idPrefix}-rename-${conversation.id}`}
                        type="text"
                        maxLength={maximumTitleChars}
                        disabled={isMutating}
                        value={editingTitle}
                        onChange={(event) => setEditingTitle(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Escape") {
                            event.preventDefault();
                            event.stopPropagation();
                            cancelRename();
                          }
                        }}
                        className="cp-control min-h-11 w-full border border-border bg-card px-2.5 py-2 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                      />
                      <div className="flex items-center gap-1.5">
                        <button
                          type="submit"
                          disabled={isMutating || editingTitle.trim().length === 0}
                          className={buttonClass("primary", "default", "flex-1")}
                        >
                          {isMutating ? (
                            <Loader2 className="h-4 w-4 shrink-0 animate-spin" strokeWidth={1.75} aria-hidden="true" />
                          ) : (
                            <Check className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                          )}
                          <span>Save</span>
                        </button>
                        <button
                          type="button"
                          disabled={isMutating}
                          onClick={cancelRename}
                          className={buttonClass("secondary", "default", "flex-1")}
                        >
                          Cancel
                        </button>
                      </div>
                    </form>
                  </li>
                );
              }

              if (isConfirmingArchive) {
                return (
                  <li
                    key={conversation.id}
                    data-testid={`conversation-archive-confirm-${conversation.id}`}
                    className="space-y-2 border border-[#fecaca] bg-[#fef2f2] p-2.5"
                  >
                    <p className="break-words text-xs font-medium text-[#991b1b]">
                      Archive &ldquo;{conversation.title}&rdquo;? It will be removed from your history list.
                    </p>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={isMutating}
                        onClick={() => void commitArchive(conversation.id)}
                        className={buttonClass("destructive", "default", "flex-1")}
                      >
                        {isMutating ? (
                          <Loader2 className="h-4 w-4 shrink-0 animate-spin" strokeWidth={1.75} aria-hidden="true" />
                        ) : (
                          <Archive className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                        )}
                        <span>Archive</span>
                      </button>
                      <button
                        type="button"
                        disabled={isMutating}
                        onClick={() => setArchivingConfirmId(null)}
                        className={buttonClass("secondary", "default", "flex-1")}
                      >
                        Cancel
                      </button>
                    </div>
                  </li>
                );
              }

              return (
                <li
                  key={conversation.id}
                  data-conversation-row={conversation.id}
                  className={`border-l-2 ${
                    isActive
                      ? "border-vermilion bg-muted"
                      : "border-transparent hover:bg-muted"
                  }`}
                >
                  <div className="flex items-start gap-1">
                    <button
                      type="button"
                      data-testid={`conversation-item-${conversation.id}`}
                      data-conversation-item={conversation.id}
                      aria-current={isActive ? "true" : undefined}
                      onClick={() => {
                        onSelectConversation(conversation.id);
                        onClose?.();
                      }}
                      className="cp-instant min-h-11 min-w-0 flex-1 cursor-pointer px-2.5 py-2 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                    >
                      <span
                        className={`block truncate text-sm ${
                          isActive ? "font-bold text-foreground" : "font-medium text-foreground"
                        }`}
                      >
                        {conversation.title}
                      </span>
                      {timestampLabel && (
                        <span className="tabular-nums mt-0.5 block font-mono text-[11px] text-muted-foreground">
                          {timestampLabel}
                        </span>
                      )}
                    </button>
                    <div className="flex shrink-0 items-center pt-0.5 pr-0.5">
                      <button
                        type="button"
                        aria-label={`Rename ${conversation.title}`}
                        data-testid={`conversation-rename-btn-${conversation.id}`}
                        onClick={() => startRename(conversation)}
                        className={buttonClass("ghost", "icon")}
                      >
                        <Pencil className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Archive ${conversation.title}`}
                        data-testid={`conversation-archive-btn-${conversation.id}`}
                        onClick={() => {
                          setEditingId(null);
                          setMutationError(null);
                          setStatusNotice(null);
                          setArchivingConfirmId(conversation.id);
                        }}
                        className={buttonClass("ghost", "icon", "hover:text-destructive")}
                      >
                        <Archive className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        {hasMore && (
          <div className="mt-2 border-t border-hairline pt-2">
            <button
              type="button"
              disabled={loadingMore}
              onClick={onLoadMore}
              data-testid="conversation-load-more"
              className={buttonClass("secondary", "default", "w-full")}
            >
              {loadingMore && (
                <Loader2 className="h-4 w-4 shrink-0 animate-spin" strokeWidth={1.75} aria-hidden="true" />
              )}
              <span>{loadingMore ? "Loading..." : "Load more"}</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export function ConversationHistoryPanel(props: ConversationHistoryPanelProps) {
  const { mobileOpen, onCloseMobile, desktopOpen } = props;
  const mobileDrawerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!mobileOpen) return;
    mobileDrawerRef.current?.focus();
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault();
        onCloseMobile();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [mobileOpen, onCloseMobile]);

  return (
    <>
      {desktopOpen && (
        <aside
          aria-label="Conversation history"
          data-testid="conversation-history-panel"
          className="hidden lg:flex lg:w-72 lg:shrink-0 lg:flex-col lg:border-r lg:border-hairline lg:bg-card"
        >
          <HistoryListContent idPrefix="desktop" {...props} />
        </aside>
      )}

      {mobileOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Conversation history"
          data-testid="conversation-history-drawer"
          className="fixed inset-0 z-40 flex lg:hidden"
        >
          <div
            aria-hidden="true"
            onClick={onCloseMobile}
            className="fixed inset-0 bg-[#111111]/40"
          />
          <div
            ref={mobileDrawerRef}
            tabIndex={-1}
            className="cp-drawer relative z-10 flex h-full w-[min(19rem,calc(100vw-2rem))] max-w-full flex-col border-r border-border bg-card shadow-vermilion-sm outline-none"
          >
            <HistoryListContent idPrefix="mobile" {...props} onClose={onCloseMobile} />
          </div>
        </div>
      )}
    </>
  );
}
