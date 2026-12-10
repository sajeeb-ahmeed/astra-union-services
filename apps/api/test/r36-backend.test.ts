import test from "node:test";
import assert from "node:assert/strict";
import { serviceCatalog } from "@astra/shared-schemas";
import {
  maskCitizenSummary,
  maskSensitivePayload,
  maskQueueContacts,
} from "../src/privacy.js";
import { sanitizeAiOutput } from "../src/ai-security.js";
import { feeSentence } from "../src/ai-reply.js";
import { dhakaDateIso } from "../src/dhaka.js";
import { DEFAULT_PLATFORM_FEE_MINOR } from "../src/platform-fee.js";

test("R36 privacy: summary masking hides NID/DOB/mobile/email", () => {
  const masked = maskCitizenSummary({
    dateOfBirth: "1992-06-15",
    contactMobile: "01712345678",
    contactEmail: "citizen@example.com",
    nidHint: "1234567890123",
    birthRegHint: null,
  })!;
  assert.equal(masked.dateOfBirth, "1992-**-**");
  assert.equal(masked.contactMobile, "017****5678");
  assert.equal(masked.contactEmail, "c***@example.com");
  assert.equal(masked.nidHint, "••••123");
});

test("R36 privacy: payload masking is recursive, unrelated fields untouched", () => {
  const masked = maskSensitivePayload({
    nid_number: "1234567890123",
    mobile: "01812345678",
    email: "a@b.com",
    date_of_birth: "2000-01-02",
    heirs: [{ warish_heir_nid: "9876543210987", name: "Karim" }],
    note: "call 01712345678 later",
  }) as any;
  assert.equal(masked.nid_number, "••••123");
  assert.equal(masked.mobile, "018****5678");
  assert.equal(masked.email, "a***@b.com");
  assert.equal(masked.date_of_birth, "2000-**-**");
  assert.equal(masked.heirs[0].warish_heir_nid, "••••987");
  assert.equal(masked.heirs[0].name, "Karim");
});

test("R36 privacy: owner queue contacts masked", () => {
  const row = maskQueueContacts({
    contactMobile: "01912345678",
    contactEmail: "office@example.com",
    accountNumber: "123456789",
  });
  assert.equal(row.contactMobile, "019****5678");
  assert.equal(row.contactEmail, "o***@example.com");
  assert.equal(row.accountNumber, "123456789", "payout account is owner need-to-know");
});

test("R36 AI: redaction never garbles a verified reference number", () => {
  const ref = "2026121001712345"; // contains a mobile-shaped substring
  const grouped = "2026-1210-0171-2345";
  for (const shown of [ref, grouped]) {
    const out = sanitizeAiOutput(`Apnar abedon ${shown} issue hoyeche.`, [ref]);
    assert.ok(out.sanitized.includes(shown), out.sanitized);
    assert.ok(!out.sanitized.includes("*"), out.sanitized);
  }
  // An unlisted mobile is still masked.
  const out = sanitizeAiOutput("Call 01712345678 please.", []);
  assert.ok(!out.sanitized.includes("01712345678"));
});

test("R36 AI: Banglish fee sentence is Latin script", () => {
  const s = feeSentence(
    { serviceBn: "জন্ম সনদ", serviceEn: "Birth Certificate", bn: 0, en: 0, both: 0 },
    "bn",
    false,
    "banglish",
  );
  assert.ok(!/[ঀ-৲৴-৿]/.test(s), s); // ৳ (taka sign) excluded
  assert.ok(s.includes("Birth Certificate"));
});

test("R36 counts: catalog category counts sum to 47", () => {
  const counts = new Map<string, number>();
  for (const svc of serviceCatalog)
    counts.set(svc.category_en, (counts.get(svc.category_en) ?? 0) + 1);
  assert.equal(serviceCatalog.length, 47);
  assert.equal([...counts.values()].reduce((a, b) => a + b, 0), 47);
});

test("R36 counts: Dhaka date rolls over at Dhaka midnight, not UTC", () => {
  // 2026-12-10T19:30Z is 2026-12-11 01:30 in Asia/Dhaka.
  assert.equal(dhakaDateIso(new Date("2026-12-10T19:30:00Z")), "2026-12-11");
  assert.equal(dhakaDateIso(new Date("2026-12-10T10:00:00Z")), "2026-12-10");
});

test("R36 fees: unconfigured system fee stays 0", () => {
  assert.equal(DEFAULT_PLATFORM_FEE_MINOR, 0);
});
