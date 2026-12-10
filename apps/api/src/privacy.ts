/**
 * R36 privacy masking: summary / picker / queue responses never carry a
 * full NID, date of birth, mobile or email. Need-to-know detail reads
 * (the chairman deciding an application, the citizen's own record, the
 * owner contacting an office applicant) keep the full value only where
 * that surface already required it — everything else masks by default.
 */
export function maskMobileValue(value: unknown): string | null {
  const digits = typeof value === "string" ? value.replace(/\D/g, "") : "";
  if (digits.length < 8) return value ? "***" : null;
  return digits.slice(0, 3) + "*".repeat(digits.length - 7) + digits.slice(-4);
}

export function maskEmailValue(value: unknown): string | null {
  if (typeof value !== "string" || !value) return null;
  const at = value.indexOf("@");
  if (at < 1) return "***";
  return `${value.slice(0, 1)}***${value.slice(at)}`;
}

export function maskDobValue(value: unknown): string | null {
  if (typeof value !== "string" || !value) return null;
  const year = value.slice(0, 4);
  return /^\d{4}$/.test(year) ? `${year}-**-**` : "****-**-**";
}

export function maskNidValue(value: unknown): string | null {
  if (typeof value !== "string" || !value) return null;
  if (value.includes("•") || value.includes("*")) return value;
  const digits = value.replace(/\D/g, "");
  return digits.length >= 3 ? `••••${digits.slice(-3)}` : "••••";
}

/** Mask the sensitive fields of a citizenRow-shaped summary in place-safe copy. */
export function maskCitizenSummary<T extends Record<string, any>>(row: T | null): T | null {
  if (!row) return row;
  return {
    ...row,
    dateOfBirth: maskDobValue(row.dateOfBirth),
    contactMobile: maskMobileValue(row.contactMobile),
    contactEmail: maskEmailValue(row.contactEmail),
    nidHint: maskNidValue(row.nidHint),
    birthRegHint: maskNidValue(row.birthRegHint),
  };
}

const NID_KEYS = /(^|_)(nid|birth_reg|birth_registration)(_|$)|nid_number|nid_no/i;
const MOBILE_KEYS = /(mobile|phone)/i;
const EMAIL_KEYS = /email/i;
const DOB_KEYS = /(date_of_birth|dob|birth_date)/i;

/**
 * Recursively mask sensitive payload fields (NID / mobile / email / DOB)
 * by field name, at any nesting depth (repeatable rows included).
 * Non-string values and unrelated fields pass through unchanged.
 */
export function maskSensitivePayload<T>(value: T, key = ""): T {
  if (Array.isArray(value)) return value.map((v) => maskSensitivePayload(v, key)) as T;
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>))
      out[k] = maskSensitivePayload(v, k);
    return out as T;
  }
  if (typeof value !== "string" || !value) return value;
  if (NID_KEYS.test(key) && /\d{6,}/.test(value.replace(/[\s-]/g, "")))
    return maskNidValue(value) as T;
  if (MOBILE_KEYS.test(key) && value.replace(/\D/g, "").length >= 8)
    return maskMobileValue(value) as T;
  if (EMAIL_KEYS.test(key) && value.includes("@")) return maskEmailValue(value) as T;
  if (DOB_KEYS.test(key) && /^\d{4}-\d{2}-\d{2}/.test(value)) return maskDobValue(value) as T;
  return value;
}

/** Mask contact fields on a flat queue row (owner queues etc.). */
export function maskQueueContacts<T extends Record<string, any>>(row: T | null): T {
  const out: Record<string, any> = { ...(row ?? {}) };
  for (const k of Object.keys(out)) {
    if (/mobile|phone/i.test(k)) out[k] = maskMobileValue(out[k]);
    else if (/email/i.test(k)) out[k] = maskEmailValue(out[k]);
    else if (/dateOfBirth|date_of_birth|^dob$/i.test(k)) out[k] = maskDobValue(out[k]);
    else if (/nid/i.test(k) && typeof out[k] === "string") out[k] = maskNidValue(out[k]);
  }
  return out as T;
}

/**
 * Inverse of maskSensitivePayload for the staff/admin edit round-trip:
 * a field submitted back exactly as its mask restores the stored value
 * (NID, DOB, mobile, email — any nesting depth). A genuinely edited
 * value never equals the mask of the stored one, so it passes through.
 * Without this, R36 DOB masking made staff PATCH fail date validation
 * (1980-**-**) and could persist masked strings over real values.
 */
export function restoreMaskedPayload<T>(incoming: T, stored: unknown, key = ""): T {
  if (Array.isArray(incoming)) {
    const storedArr = Array.isArray(stored) ? stored : [];
    return incoming.map((v, i) => restoreMaskedPayload(v, storedArr[i], key)) as T;
  }
  if (incoming && typeof incoming === "object") {
    const storedObj =
      stored && typeof stored === "object" && !Array.isArray(stored)
        ? (stored as Record<string, unknown>)
        : {};
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(incoming as Record<string, unknown>))
      out[k] = restoreMaskedPayload(v, storedObj[k], k);
    return out as T;
  }
  if (
    typeof incoming === "string" &&
    typeof stored === "string" &&
    incoming !== stored &&
    maskSensitivePayload(stored, key) === incoming
  )
    return stored as T;
  // Legacy S-010 mask shape for nid_number (••••+last3 via
  // maskIdentityNumber) differs from maskNidValue only in bullet count
  // for short numbers; accept any all-bullets+last3 form of the stored.
  if (
    typeof incoming === "string" &&
    typeof stored === "string" &&
    /^•+\d{3}$/.test(incoming) &&
    stored.replace(/\D/g, "").endsWith(incoming.slice(-3))
  )
    return stored as T;
  return incoming;
}
