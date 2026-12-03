export const IMAGE_ACCEPT = ".png,.jpg,.jpeg,image/png,image/jpeg,image/jpg";
export const DOCUMENT_ACCEPT = ".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg,image/jpg";
export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

export type ImageUploadMime = "image/png" | "image/jpeg";
export type DocumentUploadMime = ImageUploadMime | "application/pdf";

/**
 * Resolve a picked file's MIME type cleanly, accepting `image/jpg` / `image/pjpeg`
 * and falling back to extension checks when Android or Chromium reports an empty
 * or generic (`application/octet-stream`) MIME type.
 */
export function resolveUploadMimeType(file: File, allowPdf: true): DocumentUploadMime | null;
export function resolveUploadMimeType(file: File, allowPdf?: false): ImageUploadMime | null;
export function resolveUploadMimeType(
  file: File,
  allowPdf = false,
): DocumentUploadMime | null {
  const raw = (file.type || "").toLowerCase().trim();
  if (raw === "image/png") return "image/png";
  if (raw === "image/jpeg" || raw === "image/jpg" || raw === "image/pjpeg") return "image/jpeg";
  if (allowPdf && raw === "application/pdf") return "application/pdf";
  const ext = file.name.toLowerCase().split(".").pop() ?? "";
  if (!raw || raw === "application/octet-stream") {
    if (ext === "png") return "image/png";
    if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
    if (allowPdf && ext === "pdf") return "application/pdf";
  }
  return null;
}

export async function readFileAsBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 16_384) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 16_384));
  }
  return btoa(binary);
}

export async function readImageUpload(
  file: File,
  messages: { typeError: string; sizeError: string; readError?: string },
): Promise<{ mimeType: ImageUploadMime; base64: string; preview: string }> {
  const mimeType = resolveUploadMimeType(file, false);
  if (!mimeType) throw new Error(messages.typeError);
  if (file.size < 8 || file.size > MAX_IMAGE_BYTES) throw new Error(messages.sizeError);
  try {
    const base64 = await readFileAsBase64(file);
    return {
      mimeType,
      base64,
      preview: `data:${mimeType};base64,${base64}`,
    };
  } catch {
    throw new Error(messages.readError ?? "ছবিটি পড়া যায়নি। / The photo could not be read.");
  }
}
