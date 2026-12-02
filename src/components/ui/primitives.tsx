import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from "react";
import { Loader2 } from "lucide-react";
import { PixelBrandIcon } from "./pixel-icons";

export type ButtonVariant = "primary" | "secondary" | "destructive" | "ghost";
export type ButtonSize = "default" | "sm" | "compact" | "icon";

const buttonBaseClassName =
  "cp-control inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-none py-2 font-semibold leading-5 select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50";

export const buttonSizeClassNames: Readonly<Record<ButtonSize, string>> = {
  default: "px-4 text-sm",
  sm: "px-3 text-xs",
  compact: "px-2.5 text-xs",
  icon: "min-w-11 px-2 text-xs",
};

export const buttonVariantClassNames: Readonly<Record<ButtonVariant, string>> = {
  primary: `${buttonBaseClassName} border border-border bg-primary text-primary-foreground hover:bg-[#262626]`,
  secondary: `${buttonBaseClassName} border border-border bg-card text-foreground hover:bg-muted`,
  destructive: `${buttonBaseClassName} border border-[#991b1b] bg-destructive text-white hover:bg-[#b91c1c] focus-visible:outline-destructive`,
  ghost: `${buttonBaseClassName} border border-transparent bg-transparent text-foreground hover:border-hairline hover:bg-muted`,
};

export function buttonClass(
  variant: ButtonVariant = "primary",
  size: ButtonSize = "default",
  extraClassName?: string,
): string {
  const base = `${buttonVariantClassNames[variant]} ${buttonSizeClassNames[size]}`;
  return extraClassName ? `${base} ${extraClassName}` : base;
}

export const inputFieldClassName =
  "cp-control min-h-11 w-full min-w-0 rounded-none border border-input bg-card px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring aria-[invalid=true]:border-destructive disabled:cursor-not-allowed disabled:bg-muted disabled:text-muted-foreground";

export const textLinkBaseClassName =
  "cp-control min-h-11 cursor-pointer items-center gap-1.5 text-sm font-semibold text-foreground underline decoration-vermilion underline-offset-4 hover:text-vermilion focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

export const textLinkClassName = `inline-flex ${textLinkBaseClassName}`;

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  loadingLabel?: string;
};

export function Button({
  variant = "primary",
  size = "default",
  loading = false,
  loadingLabel,
  disabled,
  className,
  children,
  type = "button",
  ...rest
}: ButtonProps) {
  return (
    <button
      {...rest}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={buttonClass(variant, size, className)}
    >
      {loading && <Loader2 className="h-4 w-4 shrink-0 animate-spin" strokeWidth={1.75} aria-hidden="true" />}
      <span>{loading && loadingLabel ? loadingLabel : children}</span>
    </button>
  );
}

export function Input({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...rest} className={className ? `${inputFieldClassName} ${className}` : inputFieldClassName} />;
}

export function Select({ className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select {...rest} className={className ? `${inputFieldClassName} ${className}` : inputFieldClassName}>
      {children}
    </select>
  );
}

export type StatusTone = "active" | "pending" | "processing" | "danger" | "neutral";

export const statusToneStyles: Readonly<Record<StatusTone, string>> = {
  active: "border-[#a7f3d0] bg-[#ecfdf5] text-[#065f46]",
  pending: "border-[#fde68a] bg-[#fffbeb] text-[#92400e]",
  processing: "border-[#bfdbfe] bg-[#eff6ff] text-[#1e40af]",
  danger: "border-[#fecaca] bg-[#fef2f2] text-[#991b1b]",
  neutral: "border-[#e4e2db] bg-[#f3f2ee] text-[#4b5563]",
};

const statusDotColors: Readonly<Record<StatusTone, string>> = {
  active: "bg-[#15803d]",
  pending: "bg-[#d97706]",
  processing: "bg-[#1d4ed8]",
  danger: "bg-[#dc2626]",
  neutral: "bg-[#6b7280]",
};

export function resolveStatusTone(status: string): StatusTone {
  const normalized = status.trim().toUpperCase();
  if (normalized === "ACTIVE" || normalized === "APPROVED" || normalized === "COMPLETED" || normalized === "PUBLISHED") {
    return "active";
  }
  if (
    normalized === "PENDING_VERIFICATION" ||
    normalized === "INVITED" ||
    normalized === "PENDING" ||
    normalized === "REVIEW" ||
    normalized === "DRAFT" ||
    normalized === "WARNING"
  ) {
    return "pending";
  }
  if (normalized === "PROCESSING" || normalized === "UPLOADED" || normalized === "QUEUED" || normalized === "RUNNING" || normalized === "INFO") {
    return "processing";
  }
  if (normalized === "FAILED" || normalized === "REJECTED" || normalized === "DELETED" || normalized === "INACTIVE" || normalized === "ERROR") {
    return "danger";
  }
  return "neutral";
}

export type StatusBadgeProps = {
  label: string;
  tone?: StatusTone;
  testId?: string;
  className?: string;
};

export function StatusBadge({ label, tone, testId, className }: StatusBadgeProps) {
  const resolvedLabel = label.trim() || "Unknown";
  const resolvedTone = tone ?? resolveStatusTone(resolvedLabel);
  return (
    <span
      data-testid={testId}
      data-status-tone={resolvedTone}
      className={`inline-flex items-center gap-1.5 rounded-none border px-2 py-0.5 text-xs font-semibold leading-5 ${statusToneStyles[resolvedTone]}${className ? ` ${className}` : ""}`}
    >
      <span aria-hidden="true" className={`h-1.5 w-1.5 shrink-0 ${statusDotColors[resolvedTone]}`} />
      <span>{resolvedLabel}</span>
    </span>
  );
}

export function SurfaceCard({
  children,
  className,
  ariaLabel,
  ariaLabelledBy,
}: {
  children: ReactNode;
  className?: string;
  ariaLabel?: string;
  ariaLabelledBy?: string;
}) {
  return (
    <section
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      className={`rounded-none border border-hairline bg-card p-5 sm:p-6${className ? ` ${className}` : ""}`}
    >
      {children}
    </section>
  );
}

export function BrandMark({ compact = false }: { compact?: boolean }) {
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      <PixelBrandIcon className={compact ? "h-7 w-7 shrink-0" : "h-9 w-9 shrink-0"} />
      <div className="min-w-0">
        <span className="block truncate font-sans text-sm font-bold tracking-tight text-foreground">
          AI SOP Assistant
        </span>
        {!compact && (
          <span className="block truncate text-[11px] text-muted-foreground">
            Your Company
          </span>
        )}
      </div>
    </div>
  );
}
