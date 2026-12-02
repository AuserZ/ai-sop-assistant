"use client";

import type { ReactNode } from "react";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ChevronLeft, ChevronRight, LogOut } from "lucide-react";
import { z } from "zod";
import { postAuth, type Account } from "@/components/auth/client";
import { fetchConversations, type ConversationSummary } from "@/components/chat/client";
import { listLibraryDocuments } from "@/components/documents/client";
import { listSopDrafts, sopDraftsChangedEvent } from "@/components/drafting/store";
import {
  PixelChatIcon,
  PixelDocumentsIcon,
  PixelDraftingIcon,
  PixelUsersIcon,
} from "@/components/ui/pixel-icons";
import { BrandMark, buttonClass } from "@/components/ui/primitives";
import { fetchUserDirectory } from "@/components/users/client";
import {
  getMonogramInitials,
  getNavigationItems,
  resolveActiveMenu,
  type NavigationIconName,
  type PrimaryMenuKey,
} from "./navigation";

function NavigationIcon({ name }: { name: NavigationIconName }) {
  if (name === "message-square") return <PixelChatIcon className="h-5 w-5 shrink-0" />;
  if (name === "file-text") return <PixelDocumentsIcon className="h-5 w-5 shrink-0" />;
  if (name === "pencil") return <PixelDraftingIcon className="h-5 w-5 shrink-0" />;
  return <PixelUsersIcon className="h-5 w-5 shrink-0" />;
}

type HistoryGroup = {
  label: string;
  items: ConversationSummary[];
};

function groupConversationsByDay(conversations: ConversationSummary[]): HistoryGroup[] {
  const now = new Date();
  const todayKey = `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}`;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const yesterdayKey = `${yesterday.getFullYear()}-${yesterday.getMonth()}-${yesterday.getDate()}`;

  const groups = new Map<string, HistoryGroup>();
  const dateFormatter = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });

  for (const conversation of conversations) {
    const date = new Date(conversation.updatedAt);
    if (Number.isNaN(date.getTime())) continue;
    const key = `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
    let label: string;
    if (key === todayKey) {
      label = "TODAY";
    } else if (key === yesterdayKey) {
      label = "YESTERDAY";
    } else {
      label = dateFormatter.format(date).toUpperCase();
    }
    const existing = groups.get(key);
    if (existing) {
      existing.items.push(conversation);
    } else {
      groups.set(key, { label, items: [conversation] });
    }
  }
  return Array.from(groups.values());
}

function formatHistoryTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
}

export type SidebarChatControl = {
  conversations: ConversationSummary[];
  activeConversationId: string | null;
  onSelectConversation: (conversationId: string) => void;
  onNewChat: () => void;
};

export type AppShellProps = {
  user: Account;
  activeMenu?: PrimaryMenuKey | null;
  hideAccountSignOut?: boolean;
  onSignedOut?: () => void;
  mainClassName?: string;
  mainDataAttributes?: Record<string, string | number | undefined>;
  sidebarChat?: SidebarChatControl;
  navCounts?: Partial<Record<PrimaryMenuKey, number | null>>;
  children: ReactNode;
};

export function AppShell({
  user,
  activeMenu,
  hideAccountSignOut = false,
  onSignedOut,
  mainClassName,
  mainDataAttributes,
  sidebarChat,
  navCounts,
  children,
}: AppShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [collapsed, setCollapsed] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);
  const [fetchedConversations, setFetchedConversations] = useState<ConversationSummary[]>([]);
  const [autoCounts, setAutoCounts] = useState<Partial<Record<PrimaryMenuKey, number>>>({});

  const items = getNavigationItems(user.role);
  const resolvedActive = activeMenu !== undefined ? activeMenu : resolveActiveMenu(pathname ?? "/");
  const roleLabel = user.role === "ADMIN" ? "Admin" : "Staff";
  const initials = getMonogramInitials(user.name);

  useEffect(() => {
    if (sidebarChat) return;
    const controller = new AbortController();
    void fetchConversations({ limit: 8 }, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) {
          setFetchedConversations(result.conversations);
        }
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [sidebarChat, user.id]);

  useEffect(() => {
    const controller = new AbortController();

    const refreshDraftCount = () => {
      if (user.role !== "ADMIN") return;
      const drafts = listSopDrafts(user.id);
      setAutoCounts((prev) => ({ ...prev, drafting: drafts.length }));
    };

    refreshDraftCount();
    window.addEventListener(sopDraftsChangedEvent, refreshDraftCount);

    void listLibraryDocuments({}, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) {
          setAutoCounts((prev) => ({ ...prev, documents: result.items.length }));
        }
      })
      .catch(() => undefined);

    if (user.role === "ADMIN") {
      void fetchUserDirectory({ q: "", role: "ALL", status: "ALL" }, controller.signal)
        .then((result) => {
          if (!controller.signal.aborted) {
            setAutoCounts((prev) => ({ ...prev, users: result.summary.totalUsers }));
          }
        })
        .catch(() => undefined);
    }

    return () => {
      controller.abort();
      window.removeEventListener(sopDraftsChangedEvent, refreshDraftCount);
    };
  }, [user.id, user.role]);

  const effectiveConversations = sidebarChat ? sidebarChat.conversations : fetchedConversations;
  const activeConversationId = sidebarChat ? sidebarChat.activeConversationId : null;
  const groupedHistory = useMemo(
    () => groupConversationsByDay(effectiveConversations.slice(0, 8)),
    [effectiveConversations],
  );

  function focusMainContent() {
    const target = document.getElementById("main-content");
    if (target) {
      target.focus();
    }
  }

  async function handleSignOut() {
    if (signingOut) return;
    setSigningOut(true);
    setSignOutError(null);
    try {
      const result = await postAuth("/api/auth/sign-out", {});
      if (!z.object({ success: z.literal(true) }).safeParse(result).success) {
        throw new Error("Sign-out is temporarily unavailable. Try again.");
      }
      if (onSignedOut) {
        onSignedOut();
      } else {
        router.replace("/sign-in");
      }
    } catch (failure) {
      setSignOutError(
        failure instanceof Error ? failure.message : "Sign-out is temporarily unavailable. Try again.",
      );
    } finally {
      setSigningOut(false);
    }
  }

  function handleSelectHistory(conversationId: string) {
    if (sidebarChat) {
      sidebarChat.onSelectConversation(conversationId);
    } else {
      router.push(`/chat?c=${encodeURIComponent(conversationId)}`);
    }
  }

  function handleNewChatClick() {
    if (sidebarChat) {
      sidebarChat.onNewChat();
    } else {
      router.push("/chat");
    }
  }

  return (
    <div className="min-h-screen w-full bg-background text-foreground lg:flex">
      <button
        type="button"
        onClick={focusMainContent}
        className="cp-control fixed -top-24 left-4 z-50 inline-flex min-h-11 items-center border border-border bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground focus:top-4"
      >
        Skip to main content
      </button>

      <aside
        className={`hidden lg:sticky lg:top-0 lg:flex lg:h-screen lg:shrink-0 lg:flex-col lg:border-r lg:border-hairline lg:bg-card ${
          collapsed ? "lg:w-18" : "lg:w-64"
        }`}
      >
        <div className="flex items-center justify-between gap-2 border-b border-hairline px-4 py-3.5">
          {!collapsed && <BrandMark />}
          <button
            type="button"
            onClick={() => setCollapsed((value) => !value)}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            className="cp-control flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center border border-hairline bg-background text-foreground hover:border-border hover:bg-muted"
          >
            {collapsed ? (
              <ChevronRight className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
            ) : (
              <ChevronLeft className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
            )}
          </button>
        </div>

        <nav aria-label="Primary" className="border-b border-hairline py-1.5">
          {items.map((item) => {
            const isActive = resolvedActive === item.key;
            const resolvedCount =
              navCounts?.[item.key] !== undefined ? navCounts[item.key] : autoCounts[item.key];
            return (
              <Link
                key={item.key}
                href={item.href}
                aria-current={isActive ? "page" : undefined}
                title={collapsed ? item.label : undefined}
                className={`cp-instant flex min-h-11 items-center justify-between gap-2 border-l-4 px-3.5 py-2.5 text-sm ${
                  isActive
                    ? "border-vermilion bg-muted font-semibold text-foreground"
                    : "border-transparent font-medium text-[#374151] hover:bg-muted hover:text-foreground"
                }`}
              >
                <span className="flex min-w-0 items-center gap-3">
                  <NavigationIcon name={item.iconName} />
                  {!collapsed && <span className="truncate">{item.label}</span>}
                </span>
                {!collapsed && item.key !== "chat" && typeof resolvedCount === "number" && (
                  <span
                    className={`tabular-nums shrink-0 px-2 py-0.5 font-mono text-xs font-bold ${
                      isActive
                        ? "bg-accent text-accent-foreground"
                        : "bg-muted text-muted-foreground"
                    }`}
                  >
                    {resolvedCount}
                  </span>
                )}
              </Link>
            );
          })}
        </nav>

        {!collapsed && (
          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
            <div className="mb-3 flex items-center justify-between gap-2">
              <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                Chat History
              </span>
              <button
                type="button"
                onClick={handleNewChatClick}
                className="cp-control inline-flex min-h-8 cursor-pointer items-center gap-1 bg-primary px-2.5 py-1 text-xs font-semibold text-primary-foreground hover:bg-[#262626]"
              >
                <span>New chat</span>
                <ChevronRight className="h-3 w-3 shrink-0" strokeWidth={2} aria-hidden="true" />
              </button>
            </div>

            {groupedHistory.length === 0 ? (
              <p className="py-2 text-xs text-muted-foreground">
                No conversations yet.
              </p>
            ) : (
              <div className="space-y-4">
                {groupedHistory.map((group) => (
                  <div key={group.label}>
                    <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                      {group.label}
                    </p>
                    <div className="space-y-1">
                      {group.items.map((conversation) => {
                        const isSelected = conversation.id === activeConversationId;
                        return (
                          <button
                            key={conversation.id}
                            type="button"
                            onClick={() => handleSelectHistory(conversation.id)}
                            className={`cp-instant block min-h-11 w-full cursor-pointer border-l-2 px-2.5 py-2 text-left ${
                              isSelected
                                ? "border-vermilion bg-muted"
                                : "border-transparent hover:bg-muted"
                            }`}
                          >
                            <span className="block truncate text-xs font-semibold text-foreground">
                              {conversation.title}
                            </span>
                            <span className="tabular-nums mt-0.5 block font-mono text-[10px] text-muted-foreground">
                              {formatHistoryTime(conversation.updatedAt)}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="mt-auto bg-primary p-3 text-primary-foreground">
          <div className="flex min-w-0 items-center gap-3">
            <span
              aria-hidden="true"
              className={`flex h-9 w-9 shrink-0 items-center justify-center font-mono text-xs font-bold ${
                user.role === "ADMIN"
                  ? "bg-accent text-accent-foreground"
                  : "bg-[#ddd6fe] text-[#3b0764]"
              }`}
            >
              {initials}
            </span>
            {!collapsed && (
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-bold text-primary-foreground">{user.name}</p>
                <p className="truncate text-[11px] text-white/75">{roleLabel}</p>
              </div>
            )}
            {!collapsed && !hideAccountSignOut && (
              <button
                type="button"
                disabled={signingOut}
                onClick={() => void handleSignOut()}
                aria-label={signingOut ? "Signing out" : "Sign out"}
                title="Sign out"
                className="cp-control flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center border border-white/20 text-white/85 hover:bg-white/15 hover:text-white disabled:opacity-50"
              >
                <LogOut className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
              </button>
            )}
          </div>

          {signOutError && !collapsed && (
            <p role="alert" className="mt-2 text-xs text-[#fca5a5]">
              {signOutError}
            </p>
          )}
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col pb-20 lg:pb-0">
        <header className="sticky top-0 z-20 flex items-center justify-between gap-2 border-b border-hairline bg-card/95 px-4 py-2.5 backdrop-blur-md lg:hidden">
          <BrandMark compact />
          <div className="flex shrink-0 items-center gap-2">
            <span className="border border-hairline bg-muted px-2 py-1 font-mono text-xs font-semibold text-foreground">
              {roleLabel}
            </span>
            {!hideAccountSignOut && (
              <button
                type="button"
                disabled={signingOut}
                onClick={() => void handleSignOut()}
                className={buttonClass("secondary", "compact")}
              >
                <LogOut className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                <span>{signingOut ? "Signing out..." : "Sign out"}</span>
              </button>
            )}
          </div>
        </header>

        {signOutError && (
          <div className="px-4 pt-3 lg:hidden">
            <p
              role="alert"
              className="border border-[#fecaca] bg-[#fef2f2] p-3 text-xs text-[#991b1b]"
            >
              {signOutError}
            </p>
          </div>
        )}

        <main
          id="main-content"
          tabIndex={-1}
          {...mainDataAttributes}
          className={
            mainClassName ??
            "flex w-full min-w-0 flex-1 flex-col outline-none"
          }
        >
          {children}
        </main>

        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-hairline bg-card/95 backdrop-blur-md lg:hidden">
          <nav aria-label="Primary" className="flex w-full items-stretch">
            {items.map((item) => {
              const isActive = resolvedActive === item.key;
              return (
                <Link
                  key={item.key}
                  href={item.href}
                  aria-current={isActive ? "page" : undefined}
                  className={`cp-instant flex min-h-11 min-w-0 flex-1 flex-col items-center justify-center gap-1 border-t-2 px-1 py-2 text-center text-[11px] leading-tight ${
                    isActive
                      ? "border-vermilion bg-muted font-semibold text-foreground"
                      : "border-transparent font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
                  }`}
                >
                  <NavigationIcon name={item.iconName} />
                  <span className="max-w-full break-words">{item.label}</span>
                </Link>
              );
            })}
          </nav>
        </div>
      </div>
    </div>
  );
}
