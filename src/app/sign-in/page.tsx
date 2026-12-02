import type { Metadata } from "next";
import { SignInForm } from "@/components/auth/forms";
import { BrandMark } from "@/components/ui/primitives";

export const metadata: Metadata = { title: "Sign in | AI SOP Assistant" };

export default function SignInPage() {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-md flex-col justify-center px-4 py-10 sm:px-6 sm:py-12">
      <div className="border border-border bg-card p-6 shadow-vermilion sm:p-8">
        <BrandMark />
        <h1 className="mt-5 font-heading text-2xl font-bold text-foreground">
          Sign <span className="italic text-vermilion">in</span>
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">Use the email address invited by your Admin.</p>
        <SignInForm />
      </div>
    </main>
  );
}
