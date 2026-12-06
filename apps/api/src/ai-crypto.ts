import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

export interface AiUserMemoryState {
  preferredName?: string;
  preferredLanguage?: "bn" | "en" | "banglish";
  preferredChannel?: "digital" | "office";
  lastUnionName?: string;
  recentServices: string[];
  lastProblemSummary?: string;
  notes: string[];
  updatedAt: string;
}

export interface DocumentClarityReport {
  clear: boolean;
  format: "png" | "jpeg" | "webp" | "pdf" | "unknown";
  width: number | null;
  height: number | null;
  sizeBytes: number;
  score: number;
  verdictBn: string;
  verdictEn: string;
  tipsBn: string[];
  tipsEn: string[];
}

const RUNTIME_AI_KEY_FILE = path.resolve(process.cwd(), ".runtime", "ai-history-key");
const MAX_CHECK_DOCUMENT_BYTES = 6 * 1024 * 1024;
let cachedAiKey: Buffer | null = null;

function resolveAiEncryptionKey(): Buffer {
  if (cachedAiKey) {
    return cachedAiKey;
  }
  const envRaw =
    process.env.AI_HISTORY_ENCRYPTION_KEY?.trim() ||
    process.env.CITIZEN_DATA_KEY?.trim() ||
    "";
  if (envRaw.length > 0) {
    cachedAiKey = /^[0-9a-fA-F]{64}$/.test(envRaw)
      ? Buffer.from(envRaw, "hex")
      : createHash("sha256").update(envRaw, "utf8").digest();
    return cachedAiKey;
  }

  if (process.env.NODE_ENV === "production") {
    throw new Error("AI_HISTORY_ENCRYPTION_KEY is required in production.");
  }

  if (existsSync(RUNTIME_AI_KEY_FILE)) {
    const fileHex = readFileSync(RUNTIME_AI_KEY_FILE, "utf8").trim();
    if (/^[0-9a-fA-F]{64}$/.test(fileHex)) {
      cachedAiKey = Buffer.from(fileHex, "hex");
      return cachedAiKey;
    }
  }

  mkdirSync(path.dirname(RUNTIME_AI_KEY_FILE), { recursive: true });
  const fresh = randomBytes(32);
  writeFileSync(RUNTIME_AI_KEY_FILE, `${fresh.toString("hex")}\n`, { encoding: "utf8", mode: 0o600 });
  cachedAiKey = fresh;
  return cachedAiKey;
}

export function clearCachedAiEncryptionKeyForTest(): void {
  cachedAiKey = null;
}

export function assertAiEncryptionReady(): void {
  if (process.env.NODE_ENV === "production") {
    resolveAiEncryptionKey();
  }
}

export function hashAiDeviceId(deviceId: string): string {
  return createHash("sha256").update(deviceId.trim(), "utf8").digest("hex").slice(0, 24);
}

export function encryptAiText(ownerScope: string, plaintext: string): string {
  const key = resolveAiEncryptionKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(`astra-ai-v1:${ownerScope}`, "utf8"));
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString("base64")}:${tag.toString("base64")}:${encrypted.toString("base64")}`;
}

export function decryptAiText(ownerScope: string, ciphertext: string): string | null {
  const trimmed = ciphertext.trim();
  if (!trimmed) {
    return null;
  }
  const parts = trimmed.split(":");
  if (parts.length !== 4 || parts[0] !== "v1") {
    return null;
  }
  try {
    const key = resolveAiEncryptionKey();
    const iv = Buffer.from(parts[1], "base64");
    const tag = Buffer.from(parts[2], "base64");
    const encrypted = Buffer.from(parts[3], "base64");
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAAD(Buffer.from(`astra-ai-v1:${ownerScope}`, "utf8"));
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
    return decrypted.toString("utf8");
  } catch {
    return null;
  }
}

export function emptyAiMemoryState(): AiUserMemoryState {
  return {
    recentServices: [],
    notes: [],
    updatedAt: new Date().toISOString()
  };
}

export function encryptAiMemory(ownerScope: string, memory: AiUserMemoryState): string {
  const normalized: AiUserMemoryState = {
    preferredName: memory.preferredName?.trim().slice(0, 80) || undefined,
    preferredLanguage: memory.preferredLanguage,
    preferredChannel: memory.preferredChannel,
    lastUnionName: memory.lastUnionName?.trim().slice(0, 120) || undefined,
    recentServices: Array.from(new Set(memory.recentServices.filter(Boolean))).slice(0, 8),
    lastProblemSummary: memory.lastProblemSummary?.trim().slice(0, 240) || undefined,
    notes: Array.from(new Set(memory.notes.map((n) => n.trim()).filter(Boolean))).slice(0, 8),
    updatedAt: memory.updatedAt || new Date().toISOString()
  };
  return encryptAiText(`${ownerScope}:memory`, JSON.stringify(normalized));
}

export function decryptAiMemory(ownerScope: string, cipher: string | null | undefined): AiUserMemoryState {
  if (!cipher) {
    return emptyAiMemoryState();
  }
  const raw = decryptAiText(`${ownerScope}:memory`, cipher);
  if (!raw) {
    return emptyAiMemoryState();
  }
  try {
    const parsed = JSON.parse(raw) as Partial<AiUserMemoryState>;
    return {
      preferredName: typeof parsed.preferredName === "string" ? parsed.preferredName : undefined,
      preferredLanguage:
        parsed.preferredLanguage === "bn" || parsed.preferredLanguage === "en" || parsed.preferredLanguage === "banglish"
          ? parsed.preferredLanguage
          : undefined,
      preferredChannel:
        parsed.preferredChannel === "digital" || parsed.preferredChannel === "office" ? parsed.preferredChannel : undefined,
      lastUnionName: typeof parsed.lastUnionName === "string" ? parsed.lastUnionName : undefined,
      recentServices: Array.isArray(parsed.recentServices)
        ? parsed.recentServices.filter((v): v is string => typeof v === "string").slice(0, 8)
        : [],
      lastProblemSummary: typeof parsed.lastProblemSummary === "string" ? parsed.lastProblemSummary : undefined,
      notes: Array.isArray(parsed.notes)
        ? parsed.notes.filter((v): v is string => typeof v === "string").slice(0, 8)
        : [],
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : new Date().toISOString()
    };
  } catch {
    return emptyAiMemoryState();
  }
}

export function mergeAiMemoryStates(primary: AiUserMemoryState, secondary: AiUserMemoryState): AiUserMemoryState {
  return {
    preferredName: primary.preferredName || secondary.preferredName,
    preferredLanguage: primary.preferredLanguage || secondary.preferredLanguage,
    preferredChannel: primary.preferredChannel || secondary.preferredChannel,
    lastUnionName: primary.lastUnionName || secondary.lastUnionName,
    recentServices: Array.from(new Set([...primary.recentServices, ...secondary.recentServices])).slice(0, 8),
    lastProblemSummary: primary.lastProblemSummary || secondary.lastProblemSummary,
    notes: Array.from(new Set([...primary.notes, ...secondary.notes])).slice(0, 8),
    updatedAt: new Date().toISOString()
  };
}

function parsePngDimensions(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 24) return null;
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let i = 0; i < sig.length; i++) {
    if (buf[i] !== sig[i]) return null;
  }
  const chunkType = buf.subarray(12, 16).toString("ascii");
  if (chunkType !== "IHDR") return null;
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  return width > 0 && height > 0 ? { width, height } : null;
}

function parseJpegDimensions(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) {
    return null;
  }
  let offset = 2;
  while (offset + 8 < buf.length) {
    if (buf[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = buf[offset + 1];
    if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2;
      continue;
    }
    if (offset + 4 > buf.length) break;
    const segmentLength = buf.readUInt16BE(offset + 2);
    if (segmentLength < 2) break;
    const isSof =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf);
    if (isSof && offset + 9 <= buf.length) {
      const height = buf.readUInt16BE(offset + 5);
      const width = buf.readUInt16BE(offset + 7);
      return width > 0 && height > 0 ? { width, height } : null;
    }
    offset += 2 + segmentLength;
  }
  return null;
}

function parseWebpDimensions(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 30) return null;
  if (buf.subarray(0, 4).toString("ascii") !== "RIFF" || buf.subarray(8, 12).toString("ascii") !== "WEBP") {
    return null;
  }
  const chunk = buf.subarray(12, 16).toString("ascii");
  if (chunk === "VP8 " && buf.length >= 30) {
    const width = buf.readUInt16LE(26) & 0x3fff;
    const height = buf.readUInt16LE(28) & 0x3fff;
    return width > 0 && height > 0 ? { width, height } : null;
  }
  if (chunk === "VP8L" && buf.length >= 25) {
    const bits = buf.readUInt32LE(21);
    const width = (bits & 0x3fff) + 1;
    const height = ((bits >> 14) & 0x3fff) + 1;
    return width > 0 && height > 0 ? { width, height } : null;
  }
  if (chunk === "VP8X" && buf.length >= 30) {
    const width = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
    const height = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
    return width > 0 && height > 0 ? { width, height } : null;
  }
  return null;
}

function computeByteEntropy(buf: Buffer): number {
  const sampleStart = Math.min(64, Math.floor(buf.length / 8));
  const sample = buf.subarray(sampleStart, Math.min(buf.length, sampleStart + 32768));
  if (sample.length === 0) return 0;
  const counts = new Uint32Array(256);
  for (let i = 0; i < sample.length; i++) {
    counts[sample[i]] += 1;
  }
  let entropy = 0;
  for (let i = 0; i < 256; i++) {
    if (counts[i] === 0) continue;
    const p = counts[i] / sample.length;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

/**
 * In-memory photo/NID/document clarity inspection.
 * Never persists the file or leaks embedded document text.
 */
export function analyzeUploadedImageClarity(imageDataUrlOrBase64: string): DocumentClarityReport {
  const raw = imageDataUrlOrBase64.trim();
  const base64Body = raw.includes(",") ? raw.slice(raw.indexOf(",") + 1) : raw;
  const decoded = Buffer.from(base64Body, "base64");
  const sizeBytes = decoded.length;

  if (sizeBytes === 0 || sizeBytes > MAX_CHECK_DOCUMENT_BYTES) {
    return {
      clear: false,
      format: "unknown",
      width: null,
      height: null,
      sizeBytes,
      score: 0,
      verdictBn: sizeBytes === 0 ? "ফাইলটি খালি বা পড়া যায়নি।" : "ফাইলটি ৬ এমবি-এর বেশি, অনুগ্রহ করে ছোট করে আপলোড করুন।",
      verdictEn: sizeBytes === 0 ? "File is empty or unreadable." : "File exceeds 6 MB limit; please upload a smaller scan.",
      tipsBn: ["পরিষ্কার আলোয় ছবি তুলে JPG/PNG/PDF ফরম্যাটে আপলোড করুন।"],
      tipsEn: ["Upload a well-lit JPG, PNG, or PDF under 6 MB."]
    };
  }

  if (decoded.subarray(0, 5).toString("ascii") === "%PDF-") {
    const okSize = sizeBytes >= 4096;
    return {
      clear: okSize,
      format: "pdf",
      width: null,
      height: null,
      sizeBytes,
      score: okSize ? 88 : 35,
      verdictBn: okSize
        ? `PDF নথিটি (${Math.round(sizeBytes / 1024)} KB) ফরম্যাট অনুযায়ী পরিষ্কার ও গ্রহণযোগ্য দেখা যাচ্ছে।`
        : "PDF ফাইলটি খুব ছোট বা অসম্পূর্ণ মনে হচ্ছে।",
      verdictEn: okSize
        ? `PDF document (${Math.round(sizeBytes / 1024)} KB) looks valid and readable.`
        : "PDF file appears too small or incomplete.",
      tipsBn: okSize ? ["নথির সব পাতা স্পষ্ট আছে কিনা একবার দেখে আবেদন জমা দিন।"] : ["সম্পূর্ণ স্ক্যান করা PDF আপলোড করুন।"],
      tipsEn: okSize ? ["Confirm all pages are legible before submitting."] : ["Upload the complete scanned PDF."]
    };
  }

  let format: DocumentClarityReport["format"] = "unknown";
  let dims: { width: number; height: number } | null = null;
  if ((dims = parsePngDimensions(decoded))) {
    format = "png";
  } else if ((dims = parseJpegDimensions(decoded))) {
    format = "jpeg";
  } else if ((dims = parseWebpDimensions(decoded))) {
    format = "webp";
  }

  if (!dims) {
    return {
      clear: false,
      format: "unknown",
      width: null,
      height: null,
      sizeBytes,
      score: 15,
      verdictBn: "সঠিক JPG, PNG, WEBP বা PDF ফরম্যাট চেনা যায়নি। ছবি করাপ্ট বা অস্পষ্ট হতে পারে।",
      verdictEn: "Unrecognized JPG, PNG, WEBP, or PDF file. The upload may be corrupted.",
      tipsBn: ["সরাসরি ক্যামেরা বা স্ক্যানার থেকে JPG/PNG ছবি আপলোড করুন।"],
      tipsEn: ["Upload a direct JPG or PNG photo/scan."]
    };
  }

  const entropy = computeByteEntropy(decoded);
  const tipsBn: string[] = [];
  const tipsEn: string[] = [];
  let score = 100;

  if (dims.width < 320 || dims.height < 200) {
    score -= 45;
    tipsBn.push(`ছবির রেজোলিউশন (${dims.width}×${dims.height}px) কম — অন্তত ৬০০×৪০০px স্পষ্ট ছবি তুলুন।`);
    tipsEn.push(`Resolution (${dims.width}×${dims.height}px) is too small — capture at least 600×400px.`);
  }
  if (sizeBytes < 12 * 1024) {
    score -= 30;
    tipsBn.push(`ফাইল সাইজ (${Math.round(sizeBytes / 1024)} KB) খুব ছোট হওয়ায় লেখা ঝাপসা হতে পারে।`);
    tipsEn.push(`File size (${Math.round(sizeBytes / 1024)} KB) is very small and text may be blurry.`);
  }
  if (entropy < 2.2) {
    score -= 45;
    tipsBn.push("ছবিতে কনট্রাস্ট/ডিটেইলস খুব কম (এক রঙের বা অস্পষ্ট পর্দা মনে হচ্ছে)।");
    tipsEn.push("Image lacks detail/contrast (appears blank or washed out).");
  }
  const aspect = Math.max(dims.width, dims.height) / Math.max(1, Math.min(dims.width, dims.height));
  if (aspect > 4.5) {
    score -= 20;
    tipsBn.push("ছবিটি অস্বাভাবিকভাবে সরু বা কেটে গেছে — পুরো কাগজ/NID ফ্রেমে রাখুন।");
    tipsEn.push("Unusual crop ratio — keep the full document/NID inside the frame.");
  }

  score = Math.max(5, Math.min(100, score));
  const clear = score >= 65 && dims.width >= 320 && dims.height >= 200;

  return {
    clear,
    format,
    width: dims.width,
    height: dims.height,
    sizeBytes,
    score,
    verdictBn: clear
      ? `ছবিটি পরিষ্কার আছে (${dims.width}×${dims.height}px, ${Math.round(sizeBytes / 1024)} KB) — আবেদন/NID যাচাইয়ের উপযোগী।`
      : `ছবিটি অস্পষ্ট বা ছোট মনে হচ্ছে (${dims.width}×${dims.height}px, স্কোর ${score}/100) — ভালো আলোয় পরিষ্কার ছবি তুললে যাচাইয়ে সুবিধা হবে।`,
    verdictEn: clear
      ? `Image looks clear (${dims.width}×${dims.height}px, ${Math.round(sizeBytes / 1024)} KB) and readable for review.`
      : `Image may be blurry or undersized (${dims.width}×${dims.height}px, score ${score}/100) — retake in good lighting.`,
    tipsBn: tipsBn.length > 0 ? tipsBn : ["সব কোণা, নম্বর ও লেখা স্পষ্ট আছে কিনা দেখে জমা দিন।"],
    tipsEn: tipsEn.length > 0 ? tipsEn : ["Confirm all corners and numbers are sharp before submitting."]
  };
}

/**
 * Part A #6 (Md, 3 Dec 2026): pixel-level clarity from the browser's canvas
 * analysis (apps/web/src/image-clarity.ts). The server only receives these
 * numbers — never stores the image — and turns them into blur / dark /
 * washed-out / cropped feedback on top of the format checks above.
 */
export type PixelClarityMetrics = {
  width: number;
  height: number;
  meanLuma: number;
  lumaStd: number;
  sharpness: number;
  darkRatio: number;
  brightRatio: number;
  edgeAtBorder: number;
};

export function applyPixelClarityMetrics(
  report: DocumentClarityReport,
  m: PixelClarityMetrics | undefined,
): DocumentClarityReport & { pixelChecked: boolean; issues: string[] } {
  if (!m || report.format === "pdf" || report.format === "unknown") return { ...report, pixelChecked: false, issues: [] };
  const issues: string[] = [];
  const tipsBn = report.tipsBn.filter((t) => !t.startsWith("সব কোণা"));
  const tipsEn = report.tipsEn.filter((t) => !t.startsWith("Confirm all corners"));
  let score = report.score;
  if (m.meanLuma < 70 || m.darkRatio > 0.55) {
    issues.push("dark");
    score -= 35;
    tipsBn.push("ছবিটি অন্ধকার — দিনের আলো বা ভালো আলোর নিচে আবার তুলুন।");
    tipsEn.push("The photo is too dark — retake it in daylight or good light.");
  } else if ((m.meanLuma > 215 && m.lumaStd < 35) || m.brightRatio > 0.6) {
    issues.push("washed_out");
    score -= 30;
    tipsBn.push("ছবিতে আলো বেশি/চকচক করছে — ফ্ল্যাশ বন্ধ করে, ছায়া ছাড়া তুলুন।");
    tipsEn.push("Too bright or glaring — turn off the flash and avoid reflections.");
  }
  if (m.lumaStd < 20) {
    issues.push("low_contrast");
    score -= 20;
    tipsBn.push("লেখা ও পটভূমির পার্থক্য কম — সাদা কাগজ সমতলে রেখে তুলুন।");
    tipsEn.push("Low contrast between text and background — lay the paper flat on a plain surface.");
  }
  if (m.sharpness < 80) {
    issues.push("blurry");
    score -= 40;
    tipsBn.push("ছবিটি ঝাপসা — ফোন স্থির রেখে, লেখায় ফোকাস করে আবার তুলুন।");
    tipsEn.push("The photo is blurry — hold the phone steady and focus on the text.");
  }
  if (m.edgeAtBorder > 0.25) {
    issues.push("cropped");
    score -= 20;
    tipsBn.push("কাগজের কিনারা ফ্রেমের বাইরে চলে গেছে — চার কোণা সহ পুরো কাগজ ফ্রেমে রাখুন।");
    tipsEn.push("The document runs off the frame — keep all four corners inside the photo.");
  }
  score = Math.max(5, Math.min(100, score));
  const clear = score >= 65 && issues.length === 0 && report.clear;
  const dims = `${report.width}×${report.height}px`;
  return {
    ...report,
    clear,
    score,
    verdictBn: clear
      ? `ছবিটি পরিষ্কার (${dims}, স্কোর ${score}/100) — আবেদনে ব্যবহারের উপযোগী।`
      : `ছবিটি পুরোপুরি পরিষ্কার নয় (স্কোর ${score}/100) — নিচের পরামর্শ মেনে আবার তুলুন।`,
    verdictEn: clear
      ? `The image is clear (${dims}, score ${score}/100) and fit to use.`
      : `The image is not fully clear (score ${score}/100) — follow the tips below and retake it.`,
    tipsBn: tipsBn.length ? tipsBn : ["সব কোণা, নম্বর ও লেখা স্পষ্ট আছে কিনা দেখে জমা দিন।"],
    tipsEn: tipsEn.length ? tipsEn : ["Confirm all corners and numbers are sharp before submitting."],
    pixelChecked: true,
    issues,
  };
}
