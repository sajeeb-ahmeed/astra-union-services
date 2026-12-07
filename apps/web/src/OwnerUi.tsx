import React, { type ReactNode } from "react";
import { choose, useLanguage } from "./i18n.js";

const ROLE_LABELS: Record<string, { bn: string; en: string }> = {
  owner: { bn: "প্ল্যাটফর্ম মালিক", en: "Platform owner" },
  staff: { bn: "স্টাফ (ইউডিসি / প্রশাসনিক)", en: "Staff (UDC / Proshashonik)" },
  admin: { bn: "অ্যাডমিন", en: "Admin" },
  reviewer: { bn: "রিভিউয়ার", en: "Reviewer" },
  approver: { bn: "চেয়ারম্যান / মেয়র (অনুমোদনকারী)", en: "Approver (Chairman / Mayor)" },
  up_chairman: { bn: "চেয়ারম্যান", en: "Chairman" },
  up_secretary: { bn: "সচিব", en: "Secretary" },
  mayor: { bn: "মেয়র", en: "Mayor" },
  udc_operator: { bn: "ইউডিসি উদ্যোক্তা", en: "UDC Operator" },
  accountant: { bn: "হিসাবরক্ষক", en: "Accountant" },
  finance: { bn: "ফাইন্যান্স", en: "Finance" },
  citizen: { bn: "নাগরিক", en: "Citizen" },
  system: { bn: "সিস্টেম", en: "System" },
};

const STATE_LABELS: Record<string, { bn: string; en: string }> = {
  DRAFT: { bn: "খসড়া", en: "Draft" },
  SUBMITTED: { bn: "জমাকৃত", en: "Submitted" },
  UNDER_REVIEW: { bn: "পর্যালোচনাধীন", en: "Under review" },
  CORRECTION_REQUIRED: { bn: "সংশোধন প্রয়োজন", en: "Correction required" },
  APPROVED: { bn: "অনুমোদিত", en: "Approved" },
  ISSUED: { bn: "ইস্যুকৃত", en: "Issued" },
  REJECTED: { bn: "প্রত্যাখ্যাত", en: "Rejected" },
  REVOKED: { bn: "বাতিলকৃত", en: "Revoked" },
  ACTIVE: { bn: "সক্রিয়", en: "Active" },
  PENDING: { bn: "অপেক্ষমাণ", en: "Pending" },
  SUSPENDED: { bn: "স্থগিত", en: "Suspended" },
  CANCELLED: { bn: "বাতিল", en: "Cancelled" },
  SETTLED: { bn: "নিষ্পন্ন", en: "Settled" },
};

const AUDIT_ACTION_LABELS: Record<string, { bn: string; en: string }> = {
  LOGIN_SUCCESS: { bn: "সফল লগইন", en: "Login succeeded" },
  LOGIN_FAILED: { bn: "লগইন ব্যর্থ", en: "Login failed" },
  USER_HELD: { bn: "ব্যবহারকারী হোল্ড", en: "User held" },
  USER_RESUMED: { bn: "ব্যবহারকারী পুনরায় চালু", en: "User resumed" },
  USER_CREATED: { bn: "ব্যবহারকারী তৈরি", en: "User created" },
  PASSWORD_RESET: { bn: "পাসওয়ার্ড রিসেট", en: "Password reset" },
  CERTIFICATE_REVOKED: { bn: "সনদ বাতিল", en: "Certificate revoked" },
  CERTIFICATE_FEES_CHANGED: { bn: "সনদ ফি পরিবর্তন", en: "Certificate fees changed" },
  SYSTEM_SETTINGS_UPDATED: { bn: "সিস্টেম সেটিংস হালনাগাদ", en: "System settings updated" },
  SECURITY_SETTINGS_UPDATED: { bn: "নিরাপত্তা সেটিংস হালনাগাদ", en: "Security settings updated" },
  NOTIFICATION_SETTINGS_UPDATED: { bn: "বিজ্ঞপ্তি সেটিংস হালনাগাদ", en: "Notification settings updated" },
  IP_BLOCKED: { bn: "আইপি ব্লক", en: "IP blocked" },
  IP_UNBLOCKED: { bn: "আইপি আনব্লক", en: "IP unblocked" },
  BACKUP_RESTORED: { bn: "ব্যাকআপ পুনরুদ্ধার", en: "Backup restored" },
  BACKUP_DOWNLOADED: { bn: "ব্যাকআপ ডাউনলোড", en: "Backup downloaded" },
  CHARTER_DAYS_CHANGED: { bn: "সনদ-দিন পরিবর্তন", en: "Charter days changed" },
  STUDIO_FORMAT_CREATED: { bn: "স্টুডিও ফরম্যাট তৈরি", en: "Studio format created" },
  STUDIO_FORMAT_SAVED: { bn: "স্টুডিও ফরম্যাট সংস্করণ সংরক্ষিত", en: "Studio format version saved" },
  STUDIO_FORMAT_ASSIGNED: { bn: "স্টুডিও ফরম্যাট নির্ধারিত", en: "Studio format assigned" },
  STUDIO_FORMAT_ARCHIVED: { bn: "স্টুডিও ফরম্যাট আর্কাইভ", en: "Studio format archived" },
};

export function ownerRoleLabel(role: string | undefined | null): string {
  const key = String(role ?? "").trim().toLowerCase();
  if (!key) return "—";
  if (ROLE_LABELS[key]) return choose(ROLE_LABELS[key]);
  return choose({ bn: "অন্যান্য ভূমিকা", en: "Other role" });
}

export function ownerStateLabel(status: string | undefined | null): string {
  const key = String(status ?? "").trim().toUpperCase();
  if (!key) return "—";
  if (STATE_LABELS[key]) return choose(STATE_LABELS[key]);
  return String(status);
}

export function ownerAuditActionLabel(action: string | undefined | null): string {
  const key = String(action ?? "").trim().toUpperCase();
  if (!key) return "—";
  if (AUDIT_ACTION_LABELS[key]) return choose(AUDIT_ACTION_LABELS[key]);
  return choose({
    bn: key
      .toLowerCase()
      .replace(/_/g, " "),
    en: key
      .toLowerCase()
      .replace(/_/g, " "),
  });
}

/**
 * OWNER-REDESIGN-01: shared presentation primitives for the platform
 * management console — one status badge and one empty state, reused by every
 * owner section so statuses and empty lists look identical everywhere.
 * Presentation only: these render values the caller already has.
 */
export type BadgeTone = "ok" | "warn" | "danger" | "neutral" | "info";

export function StatusBadge({
  tone = "neutral",
  children,
}: {
  tone?: BadgeTone;
  children: ReactNode;
}) {
  useLanguage();
  return <span className={`status-badge tone-${tone}`}>{children}</span>;
}

/** Map a raw platform status word to a badge tone. */
export function statusTone(status: string | undefined | null): BadgeTone {
  switch (String(status ?? "").toUpperCase()) {
    case "ACTIVE":
    case "APPROVED":
    case "SETTLED":
    case "LIVE":
      return "ok";
    case "PENDING":
    case "SCHEDULED":
      return "warn";
    case "SUSPENDED":
    case "REJECTED":
    case "CANCELLED":
      return "danger";
    case "EXPIRED":
      return "neutral";
    default:
      return "neutral";
  }
}

/**
 * Designed empty state: a small mark, a heading line and one line of text,
 * plus the relevant action where the caller has one. Replaces the plain
 * one-sentence paragraphs the sections used before the redesign.
 */
export function EmptyState({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children?: ReactNode;
}) {
  useLanguage();
  return (
    <div className="empty-state owner-empty">
      <svg
        className="owner-empty-mark"
        width="30"
        height="30"
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
      >
        <rect x="3.5" y="4.5" width="17" height="15" rx="2.5" stroke="currentColor" strokeWidth="1.6" />
        <path d="M3.5 9h17" stroke="currentColor" strokeWidth="1.6" />
        <path d="M8 14.5h5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      </svg>
      <p className="owner-empty-title">{title}</p>
      {hint && <p className="owner-empty-hint">{hint}</p>}
      {children}
    </div>
  );
}
