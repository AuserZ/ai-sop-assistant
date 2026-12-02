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
  CheckCircle2,
  ChevronRight,
  Loader2,
  MoreVertical,
  Search,
  ShieldAlert,
  UserCheck,
  UserCog,
  UserX,
  X,
} from "lucide-react";
import { z } from "zod";
import { accountSchema, buttonClassName, inputClassName, type Account } from "@/components/auth/client";
import { AppShell } from "@/components/layout/app-shell";
import { getMonogramInitials } from "@/components/layout/navigation";
import { PixelShieldCheckIcon } from "@/components/ui/pixel-icons";
import { BrandMark, buttonClass, StatusBadge } from "@/components/ui/primitives";
import type { UserRole, UserStatus } from "@/server/auth/validation";
import {
  fetchUserDirectory,
  inviteDirectoryUser,
  updateDirectoryUserAccess,
  UserManagementRequestError,
  type DirectoryFilterState,
  type DirectoryUserDto,
  type UserDirectoryResponse,
} from "./client";

const usersTableFeatures = tableFeatures({});

type SessionAccessState =
  | { kind: "loading" }
  | { kind: "anonymous" }
  | { kind: "error" }
  | { kind: "signed-in"; user: Account };

const inviteEmailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email("Enter a valid email address.").max(254));

function formatCountLabel(count: number, query: string): string {
  const noun = count === 1 ? "user" : "users";
  return query ? `${count} ${noun} shown for "${query}".` : `${count} ${noun} shown.`;
}

function formatShortDate(iso: string): string {
  return iso.slice(0, 10);
}

const columnWidthClass: Readonly<Record<string, string>> = {
  name: "md:w-[28%]",
  email: "md:w-[34%]",
  role: "md:w-[12%]",
  status: "md:w-[16%]",
  actions: "md:w-[10%]",
};

export function UserManagementPanel() {
  const [access, setAccess] = useState<SessionAccessState>({ kind: "loading" });
  const [sessionRefresh, setSessionRefresh] = useState(0);

  const [directory, setDirectory] = useState<UserDirectoryResponse | null>(null);
  const [directoryLoading, setDirectoryLoading] = useState(false);
  const [directoryError, setDirectoryError] = useState<string | null>(null);

  const [searchInput, setSearchInput] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState<UserRole | "ALL">("ALL");
  const [statusFilter, setStatusFilter] = useState<UserStatus | "ALL">("ALL");

  const [addModalOpen, setAddModalOpen] = useState(false);
  const [inviteFullName, setInviteFullName] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<UserRole>("STAFF");
  const [inviteBusy, setInviteBusy] = useState(false);
  const [inviteStatus, setInviteStatus] = useState<string | null>(null);
  const [inviteError, setInviteError] = useState<string | null>(null);

  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [busyUserId, setBusyUserId] = useState<string | null>(null);
  const [actionStatus, setActionStatus] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const directoryController = useRef<AbortController | null>(null);

  const loadDirectory = useCallback(
    async (
      filters: DirectoryFilterState,
      signal?: AbortSignal,
    ): Promise<UserDirectoryResponse | null> => {
      setDirectoryLoading(true);
      setDirectoryError(null);
      try {
        const response = await fetchUserDirectory(filters, signal);
        if (signal?.aborted) return null;
        setDirectory(response);
        setAppliedQuery(filters.q?.trim() ?? "");
        return response;
      } catch (failure) {
        if (signal?.aborted) return null;
        if (failure instanceof UserManagementRequestError) {
          if (failure.code === "UNAUTHENTICATED") {
            setAccess({ kind: "anonymous" });
            return null;
          }
          if (failure.code === "FORBIDDEN") {
            setAccess((previous) =>
              previous.kind === "signed-in"
                ? { kind: "signed-in", user: { ...previous.user, role: "STAFF" } }
                : previous,
            );
            return null;
          }
          setDirectoryError(failure.message);
        } else {
          setDirectoryError("User management is temporarily unavailable. Try again.");
        }
        return null;
      } finally {
        if (!signal?.aborted) {
          setDirectoryLoading(false);
        }
      }
    },
    [],
  );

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
          await loadDirectory({ q: "", role: "ALL", status: "ALL" }, controller.signal);
        }
      } catch {
        if (!controller.signal.aborted) setAccess({ kind: "error" });
      }
    })();
    return () => {
      controller.abort();
      directoryController.current?.abort();
    };
  }, [sessionRefresh, loadDirectory]);

  useEffect(() => {
    if (!openMenuId) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpenMenuId(null);
    };
    const closeOnClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target?.closest("[data-user-action-menu]")) setOpenMenuId(null);
    };
    window.addEventListener("keydown", closeOnEscape);
    window.addEventListener("mousedown", closeOnClick);
    return () => {
      window.removeEventListener("keydown", closeOnEscape);
      window.removeEventListener("mousedown", closeOnClick);
    };
  }, [openMenuId]);

  useEffect(() => {
    if (!addModalOpen) return;
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !inviteBusy) setAddModalOpen(false);
    };
    window.addEventListener("keydown", onEscape);
    return () => window.removeEventListener("keydown", onEscape);
  }, [addModalOpen, inviteBusy]);

  function triggerFilterFetch(nextFilters: DirectoryFilterState) {
    directoryController.current?.abort();
    const controller = new AbortController();
    directoryController.current = controller;
    void loadDirectory(nextFilters, controller.signal);
  }

  async function handleInviteSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inviteBusy) return;
    setInviteStatus(null);
    setInviteError(null);

    const parsedEmail = inviteEmailSchema.safeParse(inviteEmail);
    if (!parsedEmail.success) {
      setInviteError(parsedEmail.error.issues[0]?.message ?? "Enter a valid email address.");
      return;
    }

    setInviteBusy(true);
    try {
      const invited = await inviteDirectoryUser({
        email: parsedEmail.data,
        role: inviteRole,
      });
      setInviteFullName("");
      setInviteEmail("");
      setInviteStatus(
        `Invitation sent to ${invited.email} (${invited.role === "ADMIN" ? "Admin" : "Staff"}).`,
      );
      setAddModalOpen(false);
      await loadDirectory({ q: searchInput, role: roleFilter, status: statusFilter });
    } catch (failure) {
      if (failure instanceof UserManagementRequestError) {
        if (failure.code === "UNAUTHENTICATED") {
          setAccess({ kind: "anonymous" });
          return;
        }
        setInviteError(failure.message);
      } else {
        setInviteError("Could not send invitation email right now. Try again.");
      }
    } finally {
      setInviteBusy(false);
    }
  }

  const handleUserAccessChange = useCallback(
    async (target: DirectoryUserDto, changes: { role?: UserRole; active?: boolean }) => {
      if (busyUserId) return;
      setBusyUserId(target.id);
      setOpenMenuId(null);
      setActionStatus(null);
      setActionError(null);
      try {
        const { user } = await updateDirectoryUserAccess(target.id, changes);
        const roleLabel = user.role === "ADMIN" ? "Admin" : "Staff";
        const statusLabel = user.active ? "Active" : "Inactive";
        setActionStatus(`Updated ${user.name} (${user.email}): ${roleLabel}, ${statusLabel}.`);
        await loadDirectory({ q: searchInput, role: roleFilter, status: statusFilter });
      } catch (failure) {
        if (failure instanceof UserManagementRequestError) {
          if (failure.code === "UNAUTHENTICATED") {
            setAccess({ kind: "anonymous" });
            return;
          }
          setActionError(failure.message);
        } else {
          setActionError("User management is temporarily unavailable. Try again.");
        }
      } finally {
        setBusyUserId(null);
      }
    },
    [busyUserId, loadDirectory, searchInput, roleFilter, statusFilter],
  );

  const currentUserId = access.kind === "signed-in" ? access.user.id : null;
  const users = directory?.users ?? [];

  const columns = useMemo<ColumnDef<typeof usersTableFeatures, DirectoryUserDto>[]>(
    () => [
      {
        id: "name",
        header: "Name",
        cell: ({ row }) => {
          const user = row.original;
          const isSelf = user.id === currentUserId;
          const isAdmin = user.role === "ADMIN";
          return (
            <div className="flex min-w-0 items-center gap-3">
              <span
                aria-hidden="true"
                className={`flex h-9 w-9 shrink-0 items-center justify-center font-mono text-xs font-bold ${
                  isAdmin
                    ? "bg-accent text-accent-foreground"
                    : "bg-[#ddd6fe] text-[#3b0764]"
                }`}
              >
                {getMonogramInitials(user.name)}
              </span>
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <p
                  data-testid={`user-name-${user.id}`}
                  className="break-words text-sm font-semibold text-foreground"
                >
                  {user.name}
                </p>
                {isSelf && (
                  <span
                    data-testid={`user-self-badge-${user.id}`}
                    className="inline-flex bg-muted px-2 py-0.5 text-[11px] font-semibold text-muted-foreground"
                  >
                    You
                  </span>
                )}
              </div>
            </div>
          );
        },
      },
      {
        id: "email",
        header: "Email",
        cell: ({ row }) => (
          <p
            data-testid={`user-email-${row.original.id}`}
            className="break-all text-sm text-muted-foreground"
          >
            {row.original.email}
          </p>
        ),
      },
      {
        id: "role",
        header: "Role",
        cell: ({ row }) => (
          <span
            data-testid={`user-role-${row.original.id}`}
            className="text-sm font-medium text-foreground"
          >
            {row.original.role === "ADMIN" ? "Admin" : "Staff"}
          </span>
        ),
      },
      {
        id: "status",
        header: "Status",
        cell: ({ row }) => (
          <StatusBadge
            label={row.original.active ? "Active" : "Inactive"}
            tone={row.original.active ? "active" : "neutral"}
            testId={`user-status-${row.original.id}`}
          />
        ),
      },
      {
        id: "actions",
        header: "Actions",
        cell: ({ row }) => {
          const user = row.original;
          const isSelf = user.id === currentUserId;
          const isRowBusy = busyUserId === user.id;
          const isMenuOpen = openMenuId === user.id;
          const nextRole: UserRole = user.role === "ADMIN" ? "STAFF" : "ADMIN";
          const nextActive = !user.active;

          return (
            <div className="relative flex justify-end" data-user-action-menu>
              <button
                type="button"
                disabled={isRowBusy}
                aria-label={`Manage ${user.name}`}
                aria-expanded={isMenuOpen}
                onClick={() => setOpenMenuId((current) => (current === user.id ? null : user.id))}
                className={`cp-control flex h-11 w-11 cursor-pointer items-center justify-center border ${
                  isMenuOpen
                    ? "border-border bg-[#fef9e7] text-foreground"
                    : "border-transparent text-foreground hover:border-hairline hover:bg-muted"
                }`}
              >
                {isRowBusy ? (
                  <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} aria-hidden="true" />
                ) : (
                  <MoreVertical className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                )}
              </button>

              {isMenuOpen && (
                <div className="absolute top-12 right-0 z-30 min-w-48 border border-border bg-card py-1 shadow-vermilion-sm">
                  {isSelf ? (
                    <div className="px-3.5 py-2.5 text-xs text-muted-foreground">
                      Current Admin (protected)
                    </div>
                  ) : (
                    <>
                      <button
                        type="button"
                        disabled={isRowBusy}
                        onClick={() => void handleUserAccessChange(user, { role: nextRole })}
                        className="flex min-h-11 w-full cursor-pointer items-center gap-2.5 px-3.5 py-2 text-left text-sm font-medium text-foreground hover:bg-muted disabled:opacity-50"
                      >
                        <UserCog className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                        <span>{user.role === "ADMIN" ? "Make Staff" : "Make Admin"}</span>
                      </button>
                      <button
                        type="button"
                        disabled={isRowBusy}
                        onClick={() => void handleUserAccessChange(user, { active: nextActive })}
                        className={`flex min-h-11 w-full cursor-pointer items-center gap-2.5 border-t border-hairline px-3.5 py-2 text-left text-sm font-semibold disabled:opacity-50 ${
                          user.active
                            ? "text-destructive hover:bg-[#fef2f2]"
                            : "text-[#065f46] hover:bg-[#ecfdf5]"
                        }`}
                      >
                        {user.active ? (
                          <UserX className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                        ) : (
                          <UserCheck className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                        )}
                        <span>{user.active ? "Deactivate" : "Reactivate"}</span>
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
          );
        },
      },
    ],
    [currentUserId, busyUserId, openMenuId, handleUserAccessChange],
  );

  const table = useTable({
    features: usersTableFeatures,
    data: users,
    columns,
    getRowId: (row) => row.id,
  });

  if (access.kind !== "signed-in") {
    return (
      <main className="mx-auto flex min-h-screen w-full max-w-md flex-col justify-center px-4 py-10 sm:px-6">
        <div className="border border-border bg-card p-6 shadow-vermilion">
          <BrandMark />
          <h1 className="mt-5 font-heading text-2xl font-bold text-foreground">User Management</h1>
          {access.kind === "loading" && (
            <p role="status" className="mt-4 flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 shrink-0 animate-spin" strokeWidth={1.75} aria-hidden="true" />
              <span>Checking sign-in...</span>
            </p>
          )}
          {access.kind === "anonymous" && (
            <div className="mt-4 space-y-4">
              <p className="text-sm text-muted-foreground">
                Sign in with your Admin account to manage users and invitations.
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
        activeMenu="users"
        onSignedOut={() => setAccess({ kind: "anonymous" })}
      >
        <div className="space-y-4 p-4 sm:p-6 lg:p-8">
          <h1 className="font-sans text-3xl font-bold text-foreground">
            User <span className="font-heading italic text-vermilion">Management</span>
          </h1>
          <div className="flex items-start gap-2.5 border border-[#fecaca] bg-[#fef2f2] p-4 text-sm font-semibold text-[#991b1b]">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            <p role="alert">Admin access required.</p>
          </div>
        </div>
      </AppShell>
    );
  }

  const summary = directory?.summary ?? {
    totalUsers: 0,
    activeUsers: 0,
    inactiveUsers: 0,
    activeAdmins: 0,
    pendingInvitations: 0,
  };
  const pendingInvitations = directory?.pendingInvitations ?? [];

  return (
    <AppShell
      user={access.user}
      activeMenu="users"
      navCounts={{ users: summary.totalUsers }}
      onSignedOut={() => setAccess({ kind: "anonymous" })}
      mainDataAttributes={{ "data-user-management": "ready" }}
    >
      <div className="space-y-6 p-4 sm:p-6 lg:p-8">
        <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
          <div className="flex items-start gap-3.5">
            <PixelShieldCheckIcon className="mt-0.5 h-10 w-10 shrink-0" />
            <div className="min-w-0">
              <h1 className="font-sans text-3xl font-bold tracking-tight text-foreground">
                User <span className="font-heading italic text-vermilion">Management</span>
              </h1>
              <p className="tabular-nums mt-1 text-xs text-muted-foreground">
                <span data-testid="summary-total-users">{summary.totalUsers} users</span> ·{" "}
                <span data-testid="summary-active-users">{summary.activeUsers} active</span>
                {summary.pendingInvitations > 0 && (
                  <>
                    {" · "}
                    <span data-testid="summary-pending-invitations">
                      {summary.pendingInvitations} pending
                    </span>
                  </>
                )}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <form
              onSubmit={(event) => {
                event.preventDefault();
                triggerFilterFetch({ q: searchInput, role: roleFilter, status: statusFilter });
              }}
              className="flex flex-wrap items-center gap-2"
            >
              <label htmlFor="search-users" className="sr-only">
                Search users
              </label>
              <div className="flex min-h-11 items-center border border-border bg-card">
                <input
                  id="search-users"
                  name="q"
                  type="search"
                  value={searchInput}
                  onChange={(event) => setSearchInput(event.target.value)}
                  placeholder="Search name or email"
                  className="min-h-11 w-44 bg-transparent px-3 text-sm text-foreground placeholder:text-muted-foreground outline-none sm:w-52"
                />
                <button
                  type="submit"
                  aria-label="Search"
                  className="flex min-h-11 min-w-11 cursor-pointer items-center justify-center border-l border-hairline text-foreground hover:bg-muted"
                >
                  <Search className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
                </button>
              </div>

              <label htmlFor="filter-role" className="sr-only">
                Role filter
              </label>
              <select
                id="filter-role"
                name="roleFilter"
                value={roleFilter}
                onChange={(event) => {
                  const nextRole = event.target.value as UserRole | "ALL";
                  setRoleFilter(nextRole);
                  triggerFilterFetch({ q: searchInput, role: nextRole, status: statusFilter });
                }}
                className="min-h-11 border border-hairline bg-card px-2.5 text-xs font-semibold text-foreground hover:border-border"
              >
                <option value="ALL">All roles</option>
                <option value="ADMIN">Admin</option>
                <option value="STAFF">Staff</option>
              </select>

              <label htmlFor="filter-status" className="sr-only">
                Status filter
              </label>
              <select
                id="filter-status"
                name="statusFilter"
                value={statusFilter}
                onChange={(event) => {
                  const nextStatus = event.target.value as UserStatus | "ALL";
                  setStatusFilter(nextStatus);
                  triggerFilterFetch({ q: searchInput, role: roleFilter, status: nextStatus });
                }}
                className="min-h-11 border border-hairline bg-card px-2.5 text-xs font-semibold text-foreground hover:border-border"
              >
                <option value="ALL">All statuses</option>
                <option value="ACTIVE">Active</option>
                <option value="INACTIVE">Inactive</option>
              </select>

              {(searchInput || roleFilter !== "ALL" || statusFilter !== "ALL") && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchInput("");
                    setRoleFilter("ALL");
                    setStatusFilter("ALL");
                    triggerFilterFetch({ q: "", role: "ALL", status: "ALL" });
                  }}
                  className={buttonClass("secondary", "sm")}
                >
                  Clear
                </button>
              )}
            </form>

            <button
              type="button"
              onClick={() => {
                setInviteError(null);
                setAddModalOpen(true);
              }}
              className={buttonClass("primary", "default", "gap-2")}
            >
              <span>Add user</span>
              <ChevronRight className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden="true" />
            </button>
          </div>
        </div>

        {inviteStatus && (
          <p
            role="status"
            data-testid="invite-status"
            className="flex items-center gap-2 border border-[#a7f3d0] bg-[#ecfdf5] p-3 text-sm font-medium text-[#065f46] break-words"
          >
            <CheckCircle2 className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            <span>{inviteStatus}</span>
          </p>
        )}

        {actionStatus && (
          <p
            role="status"
            data-testid="user-action-status"
            className="border border-[#a7f3d0] bg-[#ecfdf5] p-3 text-sm font-medium text-[#065f46] break-words"
          >
            {actionStatus}
          </p>
        )}

        {actionError && (
          <p
            role="alert"
            data-testid="user-action-error"
            className="border border-[#fecaca] bg-[#fef2f2] p-3 text-sm font-medium text-[#991b1b] break-words"
          >
            {actionError}
          </p>
        )}

        {directoryError && (
          <div
            role="alert"
            data-testid="directory-error"
            className="border border-[#fecaca] bg-[#fef2f2] p-4 text-sm text-[#991b1b]"
          >
            <p>{directoryError}</p>
            <button
              type="button"
              onClick={() =>
                triggerFilterFetch({ q: searchInput, role: roleFilter, status: statusFilter })
              }
              className={`mt-3 ${buttonClass("secondary")}`}
            >
              Retry directory
            </button>
          </div>
        )}

        {!directoryLoading && !directoryError && users.length === 0 ? (
          <div
            data-testid="users-empty-state"
            className="border border-hairline bg-card p-8 text-center text-sm text-muted-foreground"
          >
            No user accounts match the current filter.
          </div>
        ) : (
          <div className="min-w-0 max-w-full border border-hairline bg-card">
            <table
              data-testid="users-directory-list"
              aria-label="User directory"
              className="block w-full text-left md:table md:table-fixed"
            >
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
                {table.getRowModel().rows.map((row) => {
                  const user = row.original;
                  return (
                    <tr
                      key={row.id}
                      data-testid={`user-row-${user.id}`}
                      data-user-email={user.email}
                      data-user-role={user.role}
                      data-user-status={user.status}
                      className="cp-instant block space-y-2.5 p-4 md:table-row md:space-y-0 md:p-0 md:hover:bg-background"
                    >
                      {row.getAllCells().map((cell) => (
                        <td
                          key={cell.id}
                          className="block min-w-0 md:table-cell md:px-5 md:py-3.5 md:align-middle"
                        >
                          {flexRender(cell.column.columnDef.cell, cell.getContext())}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <p
          role="status"
          data-testid="users-count-status"
          className="tabular-nums text-xs text-muted-foreground"
        >
          {directoryLoading && !directory
            ? "Loading users..."
            : formatCountLabel(users.length, appliedQuery)}
        </p>

        {pendingInvitations.length > 0 && (
          <section
            aria-labelledby="pending-invitations-heading"
            className="border border-hairline bg-card p-5"
          >
            <h2
              id="pending-invitations-heading"
              className="text-xs font-bold uppercase tracking-wider text-muted-foreground"
            >
              Pending Invitations ({pendingInvitations.length})
            </h2>
            <ul data-testid="pending-invitations-list" className="mt-3 divide-y divide-hairline">
              {pendingInvitations.map((invitation) => (
                <li
                  key={invitation.id}
                  data-testid={`pending-invitation-${invitation.id}`}
                  className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm"
                >
                  <span className="min-w-0 font-mono text-xs font-semibold text-foreground break-all">
                    {invitation.email}
                  </span>
                  <span className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <StatusBadge label="Invited" tone="pending" />
                    <span className="font-semibold text-foreground">
                      {invitation.role === "ADMIN" ? "Admin" : "Staff"}
                    </span>
                    <span className="tabular-nums font-mono">
                      Expires {formatShortDate(invitation.expiresAt)}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>

      {addModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="invite-user-heading"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#111111]/45 p-4"
        >
          <div className="relative max-h-[90vh] w-full max-w-lg overflow-y-auto border border-border bg-card p-6 shadow-vermilion sm:p-8">
            <div className="flex items-start justify-between gap-4">
              <h2 id="invite-user-heading" className="font-heading text-2xl font-bold text-foreground">
                Add user
              </h2>
              <button
                type="button"
                disabled={inviteBusy}
                aria-label="Close add user modal"
                onClick={() => setAddModalOpen(false)}
                className={buttonClass("ghost", "icon")}
              >
                <X className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={(event) => void handleInviteSubmit(event)} noValidate className="mt-6 space-y-5">
              <div className="space-y-1.5">
                <label
                  htmlFor="invite-full-name"
                  className="block text-[10px] font-bold uppercase tracking-wider text-muted-foreground"
                >
                  Full Name
                </label>
                <input
                  id="invite-full-name"
                  type="text"
                  maxLength={100}
                  value={inviteFullName}
                  onChange={(event) => setInviteFullName(event.target.value)}
                  disabled={inviteBusy}
                  placeholder="e.g. Maya Putri"
                  className={inputClassName}
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="invite-email"
                  className="block text-[10px] font-bold uppercase tracking-wider text-muted-foreground"
                >
                  Email
                </label>
                <input
                  id="invite-email"
                  name="email"
                  type="email"
                  autoComplete="off"
                  value={inviteEmail}
                  onChange={(event) => setInviteEmail(event.target.value)}
                  disabled={inviteBusy}
                  placeholder="name@yourcompany.com"
                  className={inputClassName}
                />
              </div>

              <div className="space-y-2">
                <span className="block text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                  Role
                </span>
                <div className="grid grid-cols-2 gap-3" role="radiogroup" aria-label="Role">
                  <button
                    type="button"
                    role="radio"
                    aria-checked={inviteRole === "ADMIN"}
                    disabled={inviteBusy}
                    onClick={() => setInviteRole("ADMIN")}
                    className={`min-h-16 cursor-pointer border p-3 text-left ${
                      inviteRole === "ADMIN"
                        ? "border-2 border-border bg-[#fef9e7]"
                        : "border-hairline bg-card hover:border-border"
                    }`}
                  >
                    <p className="text-sm font-bold text-foreground">Admin</p>
                    <p className="mt-0.5 text-[11px] text-muted-foreground">
                      Manages SOPs and users
                    </p>
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={inviteRole === "STAFF"}
                    disabled={inviteBusy}
                    onClick={() => setInviteRole("STAFF")}
                    className={`min-h-16 cursor-pointer border p-3 text-left ${
                      inviteRole === "STAFF"
                        ? "border-2 border-border bg-[#fef9e7]"
                        : "border-hairline bg-card hover:border-border"
                    }`}
                  >
                    <p className="text-sm font-bold text-foreground">Staff</p>
                    <p className="mt-0.5 text-[11px] text-muted-foreground">
                      Chat and view SOPs
                    </p>
                  </button>
                </div>
              </div>

              <div className="space-y-2">
                <span className="block text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                  Sign-in Access
                </span>
                <div className="flex items-center gap-2.5 border border-hairline bg-background px-3 py-2.5 text-xs font-semibold text-foreground">
                  <span
                    aria-hidden="true"
                    className="flex h-4 w-4 shrink-0 items-center justify-center border border-border bg-card"
                  >
                    <span className="h-2 w-2 bg-primary" />
                  </span>
                  <span>Email a single-use 24-hour invite link (invitation-only)</span>
                </div>
              </div>

              {inviteError && (
                <p
                  role="alert"
                  data-testid="invite-error"
                  className="flex items-center gap-2 border border-[#fecaca] bg-[#fef2f2] p-3 text-xs font-semibold text-[#991b1b] break-words"
                >
                  <AlertCircle className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                  <span>{inviteError}</span>
                </p>
              )}

              <div className="flex justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  disabled={inviteBusy}
                  onClick={() => setAddModalOpen(false)}
                  className={buttonClass("secondary")}
                >
                  Cancel
                </button>
                <button type="submit" disabled={inviteBusy} className={buttonClass("primary")}>
                  {inviteBusy && (
                    <Loader2 className="h-4 w-4 shrink-0 animate-spin" strokeWidth={1.75} aria-hidden="true" />
                  )}
                  <span>{inviteBusy ? "Sending..." : "Send invite"}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </AppShell>
  );
}
