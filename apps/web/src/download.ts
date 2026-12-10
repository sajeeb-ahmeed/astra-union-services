import { notifySessionChanged, resyncSession } from "./api.js";

/**
 * AUDIT-A01 (certificate download "login required", Md live 2026-12-08):
 * authenticated file downloads (certificate PDF, application copy, challan,
 * receipts, reports, attachments, exports…) were plain `<a href>` navigations
 * — the only authenticated requests bypassing this client's session
 * resync/retry and error handling. When the browser no longer sent the
 * session cookie (8-hour Max-Age elapsed in a still-open tab, www/apex host
 * split against the host-only `__Host-` cookie, plain-HTTP entry, cross-site
 * open under SameSite=Strict), the click opened a new tab with raw JSON
 * `401 LOGIN_REQUIRED` while the shell still showed the logged-in workspace.
 *
 * The fix routes every same-origin `/api/v1/` anchor click through fetch
 * instead: credentials included, one session resync + retry on a 401 (the
 * WS-D1 GET rule), a clean drop to sign-in when the session is really gone,
 * and the file delivered as a Blob download. The href stays in the DOM, so
 * copy-link still works; only the unmodified left-click is intercepted.
 */
function downloadErrorBanner(message: string) {
  if (typeof document === "undefined") return;
  document.getElementById("astra-download-error")?.remove();
  const banner = document.createElement("div");
  banner.id = "astra-download-error";
  banner.setAttribute("role", "alert");
  banner.style.cssText =
    "position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:9999;max-width:min(92vw,560px);background:#7f1d1d;color:#fff;padding:14px 18px;border-radius:12px;box-shadow:0 12px 32px rgba(0,0,0,.35);font-size:15px;line-height:1.5";
  banner.textContent = message;
  const close = document.createElement("button");
  close.type = "button";
  close.textContent = "✕";
  close.setAttribute("aria-label", "Close");
  close.style.cssText =
    "margin-left:14px;background:transparent;border:0;color:#fff;font-size:16px;cursor:pointer";
  close.onclick = () => banner.remove();
  banner.appendChild(close);
  document.body.appendChild(banner);
  setTimeout(() => banner.remove(), 12000);
}

// R36: one in-flight download per URL — a double-click (or an impatient
// second click while a slow PDF renders) must not start a second fetch
// that races the first and can strand the browser download.
const inFlightDownloads = new Set<string>();

export async function downloadFile(url: string): Promise<void> {
  if (inFlightDownloads.has(url)) return;
  inFlightDownloads.add(url);
  try {
    await downloadFileOnce(url);
  } finally {
    inFlightDownloads.delete(url);
  }
}

async function downloadFileOnce(url: string): Promise<void> {
  const attempt = () => fetch(url, { credentials: "include" });
  let response = await attempt();
  if (response.status === 401) {
    const outcome = await resyncSession();
    if (outcome === "same") response = await attempt();
    if (response.status === 401) {
      notifySessionChanged();
      const bangla =
        typeof localStorage !== "undefined" &&
        localStorage.getItem("astra.language") !== "en";
      downloadErrorBanner(
        bangla
          ? "আপনার লগইনের মেয়াদ শেষ হয়ে গেছে। আবার লগইন করে ডাউনলোড করুন।"
          : "Your sign-in has expired. Please sign in again, then download.",
      );
      return;
    }
  }
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    downloadErrorBanner(
      data?.error?.message ||
        `Download failed (${response.status}). Please try again.`,
    );
    return;
  }
  const blob = await response.blob();
  const disposition = response.headers.get("content-disposition") || "";
  const named =
    /filename\*?=(?:UTF-8''|")?([^";]+)/i.exec(disposition)?.[1] || "";
  const fallback =
    new URL(url, location.origin).pathname.split("/").filter(Boolean).pop() ||
    "download";
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = decodeURIComponent(named || fallback);
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 60000);
}

/** Intercept unmodified left-clicks on same-origin `/api/v1/` download anchors. */
export function installDownloadInterceptor(): () => void {
  const onClick = (event: MouseEvent) => {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    )
      return;
    const anchor = (event.target as HTMLElement | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
    if (!anchor) return;
    const href = anchor.getAttribute("href");
    if (!href) return;
    let url: URL;
    try {
      url = new URL(href, location.origin);
    } catch {
      return;
    }
    if (url.origin !== location.origin || !url.pathname.startsWith("/api/v1/"))
      return;
    event.preventDefault();
    const target = url.pathname + url.search;
    if (anchor.getAttribute("aria-busy") === "true") return;
    const originalText = anchor.textContent;
    anchor.setAttribute("aria-busy", "true");
    anchor.setAttribute("aria-disabled", "true");
    anchor.style.pointerEvents = "none";
    anchor.style.opacity = "0.7";
    const bangla =
      typeof localStorage !== "undefined" &&
      localStorage.getItem("astra.language") !== "en";
    if (originalText && originalText.trim())
      anchor.textContent = bangla ? "ডাউনলোড হচ্ছে…" : "Downloading…";
    void downloadFile(target).finally(() => {
      anchor.removeAttribute("aria-busy");
      anchor.removeAttribute("aria-disabled");
      anchor.style.pointerEvents = "";
      anchor.style.opacity = "";
      if (originalText) anchor.textContent = originalText;
    });
  };
  document.addEventListener("click", onClick);
  return () => document.removeEventListener("click", onClick);
}

