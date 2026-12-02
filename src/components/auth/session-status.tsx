"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Loader2, LogOut, ShieldCheck } from "lucide-react";
import { z } from "zod";
import { AppShell } from "@/components/layout/app-shell";
import { BrandMark, buttonClass, StatusBadge } from "@/components/ui/primitives";
import { accountSchema, buttonClassName, postAuth, type Account } from "./client";

type SessionState =
  | { kind: "loading" }
  | { kind: "anonymous" }
  | { kind: "signed-in"; user: Account }
  | { kind: "error" };

async function readAccount(signal: AbortSignal): Promise<SessionState | null> {
  try {
    const response = await fetch("/api/account", { credentials: "same-origin", cache: "no-store", signal });
    if (response.status === 401) return { kind: "anonymous" };
    const result = z.object({ user: accountSchema }).safeParse(await response.json());
    if (!response.ok || !result.success) throw new Error("Unavailable account");
    return { kind: "signed-in", user: result.data.user };
  } catch {
    return signal.aborted ? null : { kind: "error" };
  }
}

export function SessionStatus() {
  const [session, setSession] = useState<SessionState>({ kind: "loading" });
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refreshId, setRefreshId] = useState(0);
  const requestController = useRef<AbortController | null>(null);

  const reload = useCallback(() => {
    setSession({ kind: "loading" });
    setRefreshId((current) => current + 1);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    requestController.current = controller;
    void readAccount(controller.signal).then((nextSession) => {
      if (nextSession && !controller.signal.aborted) setSession(nextSession);
    });
    return () => controller.abort();
  }, [refreshId]);

  useEffect(() => {
    window.addEventListener("focus", reload);
    return () => window.removeEventListener("focus", reload);
  }, [reload]);

  async function signOut() {
    requestController.current?.abort();
    setSigningOut(true);
    setError(null);
    try {
      const result = await postAuth("/api/auth/sign-out", {});
      if (!z.object({ success: z.literal(true) }).safeParse(result).success) {
        throw new Error("Sign-out is temporarily unavailable. Try again.");
      }
      requestController.current?.abort();
      setSession({ kind: "anonymous" });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Sign-out is temporarily unavailable. Try again.");
    } finally {
      setSigningOut(false);
    }
  }

  if (session.kind !== "signed-in") {
    return (
      <main className="mx-auto flex min-h-screen w-full max-w-md flex-col justify-center px-4 py-10 sm:px-6">
        <div className="border border-border bg-card p-6 shadow-vermilion sm:p-8">
          <BrandMark />
          <h1 className="mt-5 font-heading text-2xl font-bold text-foreground">AI SOP Assistant</h1>
          {session.kind === "loading" && (
            <p role="status" className="mt-6 flex min-h-16 items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 shrink-0 animate-spin" strokeWidth={1.75} aria-hidden="true" />
              <span>Checking sign-in...</span>
            </p>
          )}
          {session.kind === "anonymous" && (
            <section className="mt-5 space-y-4">
              <p className="text-sm text-muted-foreground">
                Sign in with the email address invited by your Admin.
              </p>
              <Link href="/sign-in" className={buttonClass("primary", "default", "w-full")}>
                Sign in
              </Link>
            </section>
          )}
          {session.kind === "error" && (
            <section className="mt-5 space-y-4">
              <p role="alert" className="border border-[#fecaca] bg-[#fef2f2] p-3 text-sm text-[#991b1b]">
                Sign-in status is temporarily unavailable.
              </p>
              <button type="button" onClick={reload} className={buttonClassName}>
                Retry
              </button>
            </section>
          )}
        </div>
      </main>
    );
  }

  const roleLabel = session.user.role === "ADMIN" ? "Admin" : "Staff";

  return (
    <AppShell
      user={session.user}
      activeMenu={null}
      hideAccountSignOut
    >
      <div className="mx-auto w-full max-w-4xl space-y-6 p-4 sm:p-6 lg:p-8">
        <div>
          <h1 className="font-sans text-3xl font-bold tracking-tight text-foreground">
            AI SOP <span className="font-heading italic text-vermilion">Assistant</span>
          </h1>
          <p className="mt-1 max-w-[68ch] text-sm text-muted-foreground">
            Verified company SOP search, assisted extraction review, and cited procedural answers.
          </p>
        </div>

        <section
          aria-label="Your account"
          className="border border-hairline bg-card p-5 sm:p-6"
        >
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0 flex-1 space-y-4">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center bg-accent text-accent-foreground">
                  <ShieldCheck className="h-5 w-5" strokeWidth={1.75} aria-hidden="true" />
                </span>
                <h2 className="font-heading text-lg font-bold text-foreground">Account session</h2>
                <StatusBadge label="Active" tone="active" />
                <span className="text-sm font-medium text-muted-foreground">Role: {roleLabel}</span>
              </div>
              <dl className="grid grid-cols-1 gap-3 border-t border-hairline pt-4 text-sm sm:grid-cols-2">
                <div className="min-w-0">
                  <dt className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Name</dt>
                  <dd className="mt-0.5 break-words font-semibold text-foreground">{session.user.name}</dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Email</dt>
                  <dd className="mt-0.5 break-all font-mono text-xs text-muted-foreground">{session.user.email}</dd>
                </div>
              </dl>
            </div>

            <button
              type="button"
              onClick={() => void signOut()}
              disabled={signingOut}
              className={buttonClass("secondary")}
            >
              <LogOut className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
              <span>{signingOut ? "Signing out..." : "Sign out"}</span>
            </button>
          </div>

          {error && (
            <p role="alert" className="mt-4 border border-[#fecaca] bg-[#fef2f2] p-3 text-sm text-[#991b1b]">
              {error}
            </p>
          )}
        </section>
      </div>
    </AppShell>
  );
}
