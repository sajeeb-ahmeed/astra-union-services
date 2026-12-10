import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, ApiError, errorCode } from "./api.js";
import { ConfirmDialog } from "./ConfirmDialog.js";
import { choose, useLanguage } from "./i18n.js";
import { formatDate, localDigits } from "./ui/fmt.js";
import "./certificate-studio.css";

/**
 * Owner certificate design studio (Md add-on 2, 3 Dec 2026). Create a new
 * certificate format or edit an existing one: page, background, border,
 * font and freely positioned elements (drag to move, corner to resize). The
 * live preview is the SAME server renderer issuance uses, with sample data.
 * Saving creates a new version; certificates already issued keep theirs.
 * The QR code, certificate number and verify line can be moved and styled
 * but never removed, hidden or made unreadable (server guardrails).
 */
const label = (bn: string, en: string) => choose({ bn, en });

type Localized = { bn: string; en: string };
type El = {
  id: string;
  type: "text" | "fields" | "logo" | "seal" | "signature" | "photo" | "image" | "line" | "qr" | "number" | "verifyLine";
  x: number;
  y: number;
  w: number;
  h: number;
  fontSize?: number;
  bold?: boolean;
  italic?: boolean;
  color?: string;
  align?: "left" | "center" | "right" | "justify";
  lineHeight?: number;
  text?: Localized;
  label?: Localized;
  background?: string | null;
  keys?: string[];
  src?: string;
  opacity?: number;
  thickness?: number;
};
type Design = {
  page: {
    size: "A4" | "Letter" | "Legal";
    orientation: "portrait" | "landscape";
    background: string;
    backgroundImage: string | null;
    backgroundImageOpacity: number;
    border: { style: "none" | "single" | "double"; width: number; color: string; inset: number };
    font: "bengali" | "serif" | "sans";
  };
  elements: El[];
};
type Issue = { code: string; message: string; elementId?: string };

const SIZES = { A4: { w: 210, h: 297 }, Letter: { w: 216, h: 279 }, Legal: { w: 216, h: 356 } } as const;
const dims = (p: Design["page"]) => {
  const s = SIZES[p.size];
  return p.orientation === "landscape" ? { w: s.h, h: s.w } : { w: s.w, h: s.h };
};
const GUARDED = new Set(["qr", "number", "verifyLine"]);
const TYPE_LABEL: Record<El["type"], Localized> = {
  text: { bn: "লেখা", en: "Text" },
  fields: { bn: "তথ্যের সারণি", en: "Field table" },
  logo: { bn: "লোগো", en: "Logo" },
  seal: { bn: "সিল", en: "Seal" },
  signature: { bn: "স্বাক্ষর", en: "Signature" },
  photo: { bn: "নাগরিকের ছবি", en: "Citizen photo" },
  image: { bn: "ছবি", en: "Image" },
  line: { bn: "রেখা", en: "Line" },
  qr: { bn: "QR কোড (আবশ্যক)", en: "QR code (required)" },
  number: { bn: "সনদ নম্বর (আবশ্যক)", en: "Certificate number (required)" },
  verifyLine: { bn: "যাচাই লাইন (আবশ্যক)", en: "Verify line (required)" },
};
const TOKENS = [
  "applicantName",
  "fatherName",
  "motherName",
  "spouseName",
  "dateOfBirth",
  "address",
  "presentAddress",
  "nid",
  "birthReg",
  "officeName",
  "officeAddress",
  "serviceName",
  "issueDate",
  "certificateNo",
];
const round = (n: number) => Math.round(n * 2) / 2;
/** Bangla wording for the server's guardrail codes (the server message stays the English fallback). */
const ISSUE_BN: Record<string, string> = {
  QR_REQUIRED_ONCE: "QR কোড ঠিক একবার থাকতে হবে।",
  NUMBER_REQUIRED_ONCE: "সনদ নম্বর ঠিক একবার থাকতে হবে।",
  VERIFYLINE_REQUIRED_ONCE: "যাচাই লাইন ঠিক একবার থাকতে হবে।",
  OFF_PAGE: "QR, সনদ নম্বর বা যাচাই লাইন পুরোপুরি পাতার ভেতরে রাখুন।",
  QR_TOO_SMALL: "QR কোড কমপক্ষে ২০ মিমি হতে হবে।",
  QR_NOT_SQUARE: "QR কোড বর্গাকার হতে হবে।",
  QR_COVERED: "অন্য কোনো উপাদান QR কোড ঢেকে দিচ্ছে — QR-এর জায়গা খালি রাখুন।",
  TEXT_TOO_SMALL: "সনদ নম্বর বা যাচাই লাইনের লেখা খুব ছোট।",
  LOW_CONTRAST: "সনদ নম্বর বা যাচাই লাইনের রং পটভূমির ওপর পড়া যাচ্ছে না।",
  TEXT_CLIPPED: "লেখার বাক্সটি লেখার তুলনায় খাটো।",
  DUPLICATE_ID: "একই উপাদানের id দুবার ব্যবহার হয়েছে।",
};
const readImage = (file: File) =>
  new Promise<string>((resolve, reject) => {
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return reject(new Error(label("PNG, JPEG বা WEBP ছবি দিন।", "Use a PNG, JPEG or WEBP image.")));
    if (file.size > 1_400_000) return reject(new Error(label("ছবি ১.৪ এমবির কম হতে হবে।", "Images must be under 1.4 MB.")));
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error("read failed"));
    r.readAsDataURL(file);
  });

function newElement(type: El["type"], page: Design["page"]): El {
  const { w } = dims(page);
  const id = `${type}_${Math.random().toString(36).slice(2, 7)}`;
  const base = { id, type, x: 20, y: 20, w: Math.min(80, w - 40), h: 12 };
  switch (type) {
    case "text":
      return { ...base, fontSize: 12, bold: false, italic: false, color: "#111111", align: "left", lineHeight: 1.6, background: null, text: { bn: "নতুন লেখা — {applicantName}", en: "New text — {applicantName}" } };
    case "fields":
      return { ...base, h: 30, fontSize: 11, bold: false, italic: false, color: "#111111", align: "left", lineHeight: 1.5, keys: ["applicantName", "fatherName", "dateOfBirth"] };
    case "line":
      return { ...base, h: 1, color: "#111111", thickness: 0.5 };
    case "image":
      return { ...base, w: 30, h: 30, opacity: 1, src: "" };
    default:
      return { ...base, w: 28, h: 28, opacity: 1 };
  }
}

export function OwnerCertificateStudio() {
  const [uiLang] = useLanguage();
  const [list, setList] = useState<any>(null);
  const [listLoading, setListLoading] = useState(true);
  const [openId, setOpenId] = useState<string | null>(null);
  const [meta, setMeta] = useState<any>(null);
  const [design, setDesign] = useState<Design | null>(null);
  const [viewVersion, setViewVersion] = useState<number | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [lang, setLang] = useState<"bn" | "en">("bn");
  const [serviceNo, setServiceNo] = useState(35);
  const [previewHtml, setPreviewHtml] = useState("");
  const [issues, setIssues] = useState<Issue[]>([]);
  const [dirty, setDirty] = useState(false);
  const [note, setNote] = useState("");
  const [newName, setNewName] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [archiveTarget, setArchiveTarget] = useState<{ id: string; name: string } | null>(null);
  const [pendingVersion, setPendingVersion] = useState<number | null>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const assignLockRef = useRef(false);
  const [scale, setScale] = useState(2.2);

  const loadList = useCallback(() => {
    setListLoading(true);
    return api("/owner/certificate-formats")
      .then(setList)
      .catch((e) => setError((e as Error).message))
      .finally(() => setListLoading(false));
  }, []);
  useEffect(() => {
    void loadList();
  }, [loadList]);

  const editorRef = useRef<HTMLDivElement>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const open = (id: string, version?: number, scrollTo: "editor" | "preview" | null = "editor") => {
    setError("");
    setMessage("");
    api(`/owner/certificate-formats/${id}${version ? `?version=${version}` : ""}`)
      .then((r) => {
        setOpenId(id);
        setMeta(r);
        setDesign(r.design);
        setViewVersion(r.version);
        setSelected(null);
        setDirty(false);
        // R36: Open/Preview must visibly take the owner to the editor /
        // live preview (it renders below the format list, off-screen).
        if (scrollTo)
          window.setTimeout(() => {
            const target = scrollTo === "preview" ? previewRef.current : editorRef.current;
            target?.scrollIntoView({ behavior: "smooth", block: "start" });
            target?.focus?.({ preventScroll: true });
          }, 80);
      })
      .catch((e) => setError((e as Error).message));
  };

  // Fit the page to the canvas column width.
  useEffect(() => {
    if (!design || !canvasRef.current) return;
    const fit = () => {
      const width = canvasRef.current?.parentElement?.clientWidth ?? 600;
      setScale(Math.max(1.2, Math.min(3.2, (width - 8) / dims(design.page).w)));
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [design?.page.size, design?.page.orientation, design]);

  // Live preview + guardrail check (debounced) through the issuance renderer.
  useEffect(() => {
    if (!design) return;
    const t = window.setTimeout(() => {
      api("/owner/certificate-studio/preview", "POST", { design, serviceNo, lang, format: "html" })
        .then((r: any) => {
          setPreviewHtml(r.html);
          setIssues([]);
        })
        .catch((e) => {
          const details = e instanceof ApiError ? (e as any).details?.error : null;
          setIssues(Array.isArray(details?.issues) ? details.issues : [{ code: "ERROR", message: (e as Error).message }]);
        });
    }, 350);
    return () => window.clearTimeout(t);
  }, [design, lang, serviceNo]);

  const update = (fn: (d: Design) => Design) => {
    setDesign((d) => (d ? fn(structuredClone(d)) : d));
    setDirty(true);
  };
  const updateEl = (id: string, patch: Partial<El>) =>
    update((d) => ({ ...d, elements: d.elements.map((e) => (e.id === id ? { ...e, ...patch } : e)) }));

  // Drag to move, corner to resize (mm, snapped to 0.5 mm, kept on the page).
  const drag = (e: React.PointerEvent, el: El, mode: "move" | "resize") => {
    if (!design) return;
    e.preventDefault();
    e.stopPropagation();
    setSelected(el.id);
    const { w: pw, h: ph } = dims(design.page);
    const start = { x: e.clientX, y: e.clientY, ex: el.x, ey: el.y, ew: el.w, eh: el.h };
    const onMove = (ev: PointerEvent) => {
      const dx = (ev.clientX - start.x) / scale;
      const dy = (ev.clientY - start.y) / scale;
      if (mode === "move")
        updateEl(el.id, {
          x: round(Math.max(0, Math.min(pw - start.ew, start.ex + dx))),
          y: round(Math.max(0, Math.min(ph - start.eh, start.ey + dy))),
        });
      else {
        let w = round(Math.max(2, Math.min(pw - start.ex, start.ew + dx)));
        let h = round(Math.max(1, Math.min(ph - start.ey, start.eh + dy)));
        if (el.type === "qr") w = h = Math.max(w, h);
        updateEl(el.id, { w, h });
      }
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const save = () => {
    if (!design || !openId) return;
    setBusy(true);
    setError("");
    setMessage("");
    api(`/owner/certificate-formats/${openId}/versions`, "POST", { design, note: note.trim() || undefined })
      .then((r: any) => {
        setMessage(label(`সংস্করণ ${r.version} সংরক্ষিত — আগে ইস্যু হওয়া সনদ অপরিবর্তিত থাকবে।`, `Version ${r.version} saved — certificates already issued stay unchanged.`));
        setNote("");
        setDirty(false);
        open(openId, r.version, null);
        void loadList();
      })
      .catch((e) => setError((e as Error).message))
      .finally(() => setBusy(false));
  };

  const createFormat = (fromDesign?: Design) => {
    setBusy(true);
    setError("");
    api("/owner/certificate-formats", "POST", { name: newName.trim() || label("নতুন সনদ ফরম্যাট", "New certificate format"), ...(fromDesign ? { design: fromDesign } : {}) })
      .then((r: any) => {
        setNewName("");
        void loadList();
        open(r.id);
      })
      .catch((e) => setError((e as Error).message))
      .finally(() => setBusy(false));
  };

  const assign = (scope: string, formatId: string | null) => {
    if (assignLockRef.current) return;
    assignLockRef.current = true;
    setBusy(true);
    setError("");
    setMessage("");
    api(`/owner/certificate-format-assignments/${scope}`, "PUT", { formatId })
      .then((saved: any) => {
        const resolvedScope = String(saved?.scope ?? scope);
        const resolvedFormatId = (saved?.formatId ?? formatId) as string | null;
        setList((prev: any) => {
          if (!prev) return prev;
          const nextAssignments = [
            ...(prev.assignments ?? []).filter((a: any) => a.scope !== resolvedScope),
            ...(resolvedFormatId ? [{ scope: resolvedScope, formatId: resolvedFormatId }] : []),
          ];
          const nextItems = (prev.items ?? []).map((item: any) => {
            const remaining = (item.assignedTo ?? []).filter((s: string) => s !== resolvedScope);
            return item.id === resolvedFormatId
              ? { ...item, assignedTo: [...remaining, resolvedScope] }
              : { ...item, assignedTo: remaining };
          });
          return { ...prev, assignments: nextAssignments, items: nextItems };
        });
        setMessage(label("নির্ধারণ সংরক্ষিত।", "Assignment saved."));
        return loadList();
      })
      .catch((e) => setError((e as Error).message))
      .finally(() => {
        assignLockRef.current = false;
        setBusy(false);
      });
  };

  const confirmArchive = () => {
    if (!archiveTarget || assignLockRef.current) return;
    const targetId = archiveTarget.id;
    assignLockRef.current = true;
    setBusy(true);
    setError("");
    setMessage("");
    api(`/owner/certificate-formats/${targetId}`, "PATCH", { archived: true })
      .then(() => {
        if (openId === targetId) {
          setOpenId(null);
          setMeta(null);
          setDesign(null);
          setViewVersion(null);
          setSelected(null);
          setDirty(false);
          setPreviewHtml("");
        }
        setMessage(label("ফরম্যাট আর্কাইভ হয়েছে।", "Format archived."));
        return loadList();
      })
      .catch((e) => {
        if (errorCode(e) === "FORMAT_IN_USE" || (e instanceof ApiError && e.status === 409)) {
          setError(
            label(
              "আগে সব assignment সরান — তারপর আর্কাইভ করুন।",
              "Remove all assignments first — then archive.",
            ),
          );
        } else {
          setError((e as Error).message);
        }
      })
      .finally(() => {
        assignLockRef.current = false;
        setBusy(false);
        setArchiveTarget(null);
      });
  };

  const pdfPreview = () => {
    if (!design) return;
    setBusy(true);
    api("/owner/certificate-studio/preview", "POST", { design, serviceNo, lang, format: "pdf-base64" })
      .then((r: any) => {
        const bytes = Uint8Array.from(atob(r.pdfBase64), (c) => c.charCodeAt(0));
        window.open(URL.createObjectURL(new Blob([bytes], { type: "application/pdf" })), "_blank", "noopener");
      })
      .catch((e) => setError((e as Error).message))
      .finally(() => setBusy(false));
  };

  const sel = design?.elements.find((e) => e.id === selected) ?? null;
  const issueFor = (id: string) => issues.filter((i) => i.elementId === id);
  const assignments: Record<string, string> = useMemo(
    () => Object.fromEntries((list?.assignments ?? []).map((a: any) => [a.scope, a.formatId])),
    [list],
  );
  const readOnly = Boolean(meta && viewVersion !== null && meta.latestVersion !== null && viewVersion !== meta.latestVersion);

  return (
    <section className="panel cert-studio" aria-labelledby="cert-studio-title" data-testid="cert-studio">
      <h3 id="cert-studio-title">{label("সনদ ডিজাইন স্টুডিও", "Certificate design studio")}</h3>
      <p className="hint">
        {label(
          "নতুন সনদ ফরম্যাট তৈরি করুন বা আগেরটি বদলান — লেআউট, পটভূমি, বর্ডার, ফন্ট, লেখা, লোগো/সিল/ছবি সব আপনার মতো। টেনে সরান, কোণা টেনে ছোট-বড় করুন। সংরক্ষণ করলে নতুন সংস্করণ হয়; আগে ইস্যু হওয়া সনদ বদলায় না। QR কোড, ১৪ অঙ্কের সনদ নম্বর ও যাচাই লাইন সবসময় থাকবে ও পড়া যাবে।",
          "Create a new certificate format or edit one — layout, background, border, font, text, logo/seal/photo, all your way. Drag to move, drag the corner to resize. Saving makes a new version; certificates already issued never change. The QR code, 14-digit number and verify line always stay present and readable.",
        )}
      </p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {message && (
        <p className="notice" role="status">
          {message}
        </p>
      )}

      <div className="studio-formats">
        <div className="studio-new">
          <label htmlFor="studio-new-name">{label("নতুন ফরম্যাটের নাম", "New format name")}</label>
          <input id="studio-new-name" value={newName} maxLength={120} onChange={(e) => setNewName(e.target.value)} />
          <button type="button" disabled={busy} onClick={() => createFormat()}>
            {label("নতুন ফরম্যাট (খালি থেকে)", "New format (from scratch)")}
          </button>
          {design && (
            <button type="button" className="secondary" disabled={busy} onClick={() => createFormat(design)}>
              {label("এটির কপি থেকে নতুন", "New from this one")}
            </button>
          )}
        </div>
        {listLoading && !list ? (
          <p className="hint" role="status">
            {label("ফরম্যাট তালিকা লোড হচ্ছে…", "Loading certificate formats…")}
          </p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{label("ফরম্যাট", "Format")}</th>
                  <th>{label("সংস্করণ", "Version")}</th>
                  <th>{label("ইস্যু হয়েছে", "Issued")}</th>
                  <th>{label("ব্যবহার", "Used for")}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                <tr data-testid="studio-default-template">
                  <td>
                    {label("বিল্ট-ইন ডিফল্ট (Template v7)", "Built-in default (Template v7)")}
                  </td>
                  <td>v{localDigits(7, uiLang)}</td>
                  <td>—</td>
                  <td>
                    {assignments.global
                      ? label(
                          "অব্যবহৃত (সব সেবা কাস্টম ফরম্যাটে)",
                          "Standby (overridden by global custom format)",
                        )
                      : Object.keys(assignments).some((s) => s.startsWith("service:"))
                        ? label(
                            "আলাদা ফরম্যাট না থাকা সব সেবা",
                            "All services without a custom format",
                          )
                        : label("সব সেবা (ডিফল্ট)", "All services (default)")}
                  </td>
                  <td>
                    <span className="hint">
                      {label("ডিফল্ট · সম্পাদনাযোগ্য নয়", "Default · Read-only")}
                    </span>
                  </td>
                </tr>
                {(list?.items ?? []).map((f: any) => (
                  <tr key={f.id} className={f.id === openId ? "selected" : ""}>
                    <td>{f.name}</td>
                    <td>v{localDigits(f.latestVersion, uiLang)}</td>
                    <td>{localDigits(f.issuedCount ?? 0, uiLang)}</td>
                    <td>
                      {(f.assignedTo ?? [])
                        .map((s: string) =>
                          s === "global"
                            ? label("সব সেবা", "All services")
                            : s.startsWith("service:")
                              ? `${label("সেবা ", "Service ")}${localDigits(s.slice("service:".length), uiLang)}`
                              : s,
                        )
                        .join(", ") || "—"}
                    </td>
                    <td>
                      <div style={{ display: "flex", gap: "0.45rem", flexWrap: "wrap" }}>
                        <button type="button" className="secondary" disabled={busy} data-testid={`studio-open-${f.id}`} onClick={() => open(f.id)}>
                          {label("খুলুন", "Open")}
                        </button>
                        <button type="button" className="secondary" disabled={busy} data-testid={`studio-preview-${f.id}`} onClick={() => open(f.id, undefined, "preview")}>
                          {label("প্রিভিউ", "Preview")}
                        </button>
                        <button
                          type="button"
                          className="secondary"
                          disabled={busy}
                          data-testid={`studio-archive-${f.id}`}
                          onClick={() => setArchiveTarget({ id: f.id, name: f.name })}
                        >
                          {label("আর্কাইভ করুন", "Archive")}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {design && meta && (
        <>
          <div className="studio-toolbar" ref={editorRef} tabIndex={-1} data-testid="studio-editor">
            <strong>{meta.name}</strong>
            <label>
              {label("সংস্করণ", "Version")}{" "}
              <select
                value={viewVersion ?? ""}
                onChange={(e) => {
                  const targetVersion = Number(e.target.value);
                  if (dirty) {
                    setPendingVersion(targetVersion);
                  } else {
                    open(meta.id, targetVersion, null);
                  }
                }}
              >
                {meta.versions.map((v: any) => (
                  <option key={v.version} value={v.version}>
                    v{localDigits(v.version, uiLang)} · {formatDate(v.createdAt, uiLang)} · {label(`${localDigits(v.issued, uiLang)}টি সনদ`, `${localDigits(v.issued, uiLang)} issued`)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {label("প্রিভিউয়ের সেবা", "Preview service")}{" "}
              <select value={serviceNo} onChange={(e) => setServiceNo(Number(e.target.value))}>
                {(list?.services ?? []).map((s: any) => (
                  <option key={s.serviceNo} value={s.serviceNo}>
                    {localDigits(s.serviceNo, uiLang)}. {label(s.nameBn, s.nameEn)}
                  </option>
                ))}
              </select>
            </label>
            <div className="seg" role="group" aria-label={label("ভাষা", "Language")}>
              <button type="button" className={lang === "bn" ? "on" : ""} onClick={() => setLang("bn")}>
                বাংলা
              </button>
              <button type="button" className={lang === "en" ? "on" : ""} onClick={() => setLang("en")}>
                English
              </button>
            </div>
            <button type="button" className="secondary" disabled={busy || issues.length > 0} onClick={pdfPreview}>
              {label("PDF প্রিভিউ", "PDF preview")}
            </button>
          </div>
          {readOnly && (
            <p className="notice" role="status">
              {label("এটি পুরোনো সংস্করণ — এখান থেকে বদলালে সেটি নতুন সংস্করণ হিসেবে সংরক্ষিত হবে।", "This is an older version — saving it stores your edits as a new version.")}
            </p>
          )}

          <div className="studio-grid">
            <div className="studio-palette">
              <h4>{label("যোগ করুন", "Add")}</h4>
              {(["text", "fields", "image", "line", "logo", "seal", "signature", "photo"] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  className="secondary"
                  onClick={() => {
                    const el = newElement(t, design.page);
                    update((d) => ({ ...d, elements: [...d.elements, el] }));
                    setSelected(el.id);
                  }}
                >
                  + {label(TYPE_LABEL[t].bn, TYPE_LABEL[t].en)}
                </button>
              ))}
              <h4>{label("উপাদান", "Elements")}</h4>
              <ul className="studio-layers">
                {design.elements.map((e) => (
                  <li key={e.id}>
                    <button type="button" className={e.id === selected ? "on" : ""} onClick={() => setSelected(e.id)}>
                      {label(TYPE_LABEL[e.type].bn, TYPE_LABEL[e.type].en)} <small>{e.id}</small>
                      {issueFor(e.id).length ? " ⚠" : ""}
                    </button>
                  </li>
                ))}
              </ul>
            </div>

            <div className="studio-canvas-wrap">
              <div
                ref={canvasRef}
                className="studio-canvas"
                data-testid="studio-canvas"
                style={{
                  width: dims(design.page).w * scale,
                  height: dims(design.page).h * scale,
                  background: design.page.background,
                  backgroundImage: design.page.backgroundImage ? `url(${design.page.backgroundImage})` : undefined,
                }}
                onPointerDown={() => setSelected(null)}
              >
                {design.page.border.style !== "none" && (
                  <div
                    className="studio-frame"
                    style={{
                      inset: design.page.border.inset * scale,
                      borderStyle: design.page.border.style === "double" ? "double" : "solid",
                      borderWidth: Math.max(1, (design.page.border.style === "double" ? Math.max(design.page.border.width * 3, 2) : design.page.border.width) * scale),
                      borderColor: design.page.border.color,
                    }}
                  />
                )}
                {design.elements.map((e) => (
                  <div
                    key={e.id}
                    className={`studio-el t-${e.type}${e.id === selected ? " sel" : ""}${GUARDED.has(e.type) ? " guarded" : ""}${issueFor(e.id).length ? " bad" : ""}`}
                    data-el={e.id}
                    style={{
                      left: e.x * scale,
                      top: e.y * scale,
                      width: e.w * scale,
                      height: e.type === "line" ? Math.max(2, (e.thickness ?? 0.5) * scale) : e.h * scale,
                      fontSize: (e.fontSize ?? 11) * 0.3528 * scale,
                      color: e.color,
                      fontWeight: e.bold ? 700 : 400,
                      textAlign: e.align === "justify" ? "left" : e.align,
                      background: e.type === "line" ? e.color : (e.background ?? undefined),
                    }}
                    onPointerDown={(ev) => drag(ev, e, "move")}
                    title={label(TYPE_LABEL[e.type].bn, TYPE_LABEL[e.type].en)}
                  >
                    {e.type === "text" && <span>{(lang === "bn" ? e.text?.bn : e.text?.en) ?? ""}</span>}
                    {e.type === "number" && <span>{(lang === "bn" ? e.label?.bn : e.label?.en) ?? ""} ০২১২২৬০০১২৩৪৫৬</span>}
                    {e.type === "verifyLine" && <span>{(lang === "bn" ? e.label?.bn : e.label?.en) ?? ""} https://…/verify?searchText=…</span>}
                    {e.type === "qr" && <span className="ph">QR</span>}
                    {e.type === "image" && e.src && <img alt="" src={e.src} />}
                    {["logo", "seal", "signature", "photo", "fields"].includes(e.type) && (
                      <span className="ph">{label(TYPE_LABEL[e.type].bn, TYPE_LABEL[e.type].en)}</span>
                    )}
                    {e.id === selected && <span className="handle" onPointerDown={(ev) => drag(ev, e, "resize")} aria-hidden="true" />}
                  </div>
                ))}
              </div>
            </div>

            <div className="studio-inspector">
              {issues.length > 0 && (
                <div className="error" role="alert" data-testid="studio-issues">
                  <strong>{label("সংরক্ষণের আগে ঠিক করুন:", "Fix before saving:")}</strong>
                  <ul>
                    {issues.map((i, n) => (
                      <li key={n}>{label(ISSUE_BN[i.code] ?? i.message, i.message)}</li>
                    ))}
                  </ul>
                </div>
              )}
              {sel ? (
                <ElementInspector
                  el={sel}
                  onChange={(patch) => updateEl(sel.id, patch)}
                  onError={setError}
                  onDelete={() => {
                    update((d) => ({ ...d, elements: d.elements.filter((x) => x.id !== sel.id) }));
                    setSelected(null);
                  }}
                />
              ) : (
                <PageInspector page={design.page} onChange={(page) => update((d) => ({ ...d, page }))} onError={setError} />
              )}
              <div className="studio-save">
                <label htmlFor="studio-note">{label("পরিবর্তনের নোট (ঐচ্ছিক)", "Change note (optional)")}</label>
                <input id="studio-note" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
                <button type="button" disabled={busy || issues.length > 0 || !dirty} onClick={save}>
                  {label("নতুন সংস্করণ হিসেবে সংরক্ষণ", "Save as new version")}
                </button>
              </div>
              <div className="studio-assign">
                <h4>{label("কোন সেবায় ব্যবহার হবে", "Use this format for")}</h4>
                <label>
                  <input
                    type="checkbox"
                    disabled={busy}
                    checked={assignments.global === meta.id}
                    onChange={(e) => assign("global", e.target.checked ? meta.id : null)}
                  />{" "}
                  {label("সব সেবা (যাদের আলাদা ফরম্যাট নেই)", "All services (without their own format)")}
                </label>
                <select
                  aria-label={label("একটি সেবায় নির্ধারণ", "Assign to one service")}
                  disabled={busy}
                  value=""
                  onChange={(e) => e.target.value && assign(`service:${e.target.value}`, meta.id)}
                >
                  <option value="">{label("একটি সেবায় নির্ধারণ করুন…", "Assign to a service…")}</option>
                  {(list?.services ?? []).map((s: any) => (
                    <option key={s.serviceNo} value={s.serviceNo}>
                      {localDigits(s.serviceNo, uiLang)}. {label(s.nameBn, s.nameEn)}
                      {assignments[`service:${s.serviceNo}`] === meta.id ? " ✓" : ""}
                    </option>
                  ))}
                </select>
                <ul>
                  {Object.entries(assignments)
                    .filter(([scope, id]) => id === meta.id && scope !== "global")
                    .map(([scope]) => (
                      <li key={scope}>
                        {scope.startsWith("service:")
                          ? `${label("সেবা ", "Service ")}${localDigits(scope.slice("service:".length), uiLang)}`
                          : scope}{" "}
                        <button type="button" className="secondary" disabled={busy} onClick={() => assign(scope, null)}>
                          {label("সরান (v7 এ ফেরত)", "Remove (back to v7)")}
                        </button>
                      </li>
                    ))}
                </ul>
              </div>
            </div>

            <div className="studio-preview" ref={previewRef} tabIndex={-1}>
              <h4>{label("লাইভ প্রিভিউ", "Live preview")}</h4>
              {previewHtml ? (
                <iframe
                  title={label("সনদ প্রিভিউ", "Certificate preview")}
                  data-testid="studio-preview"
                  sandbox=""
                  srcDoc={previewHtml}
                  style={{ width: dims(design.page).w * 2.1 + 4, height: dims(design.page).h * 2.1 + 4 }}
                />
              ) : (
                <p className="hint">…</p>
              )}
            </div>
          </div>
        </>
      )}

      <ConfirmDialog
        open={Boolean(archiveTarget)}
        title={{ bn: "ফরম্যাট আর্কাইভ করবেন?", en: "Archive format?" }}
        message={{
          bn: `“${archiveTarget?.name ?? ""}” ফরম্যাট আর্কাইভ করতে চান? নির্ধারিত সেবাগুলো আগে সরাতে হবে।`,
          en: `Archive format “${archiveTarget?.name ?? ""}”? Any active assignments must be removed first.`,
        }}
        confirmLabel={{ bn: "হ্যাঁ, আর্কাইভ করুন", en: "Yes, archive" }}
        cancelLabel={{ bn: "বাতিল", en: "Cancel" }}
        danger
        busy={busy}
        onConfirm={confirmArchive}
        onCancel={() => setArchiveTarget(null)}
      />

      <ConfirmDialog
        open={pendingVersion !== null}
        title={{ bn: "অসংরক্ষিত পরিবর্তন হারাবে", en: "Discard unsaved changes?" }}
        message={{
          bn: "সংরক্ষণ না করা পরিবর্তন হারাবে। অন্য সংস্করণে যেতে চান?",
          en: "Unsaved changes will be lost. Switch version anyway?",
        }}
        confirmLabel={{ bn: "হ্যাঁ, এগিয়ে যান", en: "Yes, continue" }}
        cancelLabel={{ bn: "থাকুন", en: "Stay" }}
        onConfirm={() => {
          const target = pendingVersion;
          setPendingVersion(null);
          if (meta && target !== null) open(meta.id, target, null);
        }}
        onCancel={() => setPendingVersion(null)}
      />
    </section>
  );
}

function Num({ id, value, onChange, step = 0.5, min = 0, max = 400, text }: { id: string; value: number; onChange: (n: number) => void; step?: number; min?: number; max?: number; text: string }) {
  return (
    <div className="field">
      <label htmlFor={id}>{text}</label>
      <input id={id} type="number" step={step} min={min} max={max} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </div>
  );
}

function ElementInspector({ el, onChange, onDelete, onError }: { el: El; onChange: (p: Partial<El>) => void; onDelete: () => void; onError: (msg: string) => void }) {
  const hasText = ["text", "fields", "number", "verifyLine"].includes(el.type);
  return (
    <div className="studio-props" data-testid="studio-element-props">
      <h4>
        {label(TYPE_LABEL[el.type].bn, TYPE_LABEL[el.type].en)} <small>{el.id}</small>
      </h4>
      <div className="form-grid four">
        <Num id="p-x" text="X (mm)" value={el.x} onChange={(x) => onChange({ x })} />
        <Num id="p-y" text="Y (mm)" value={el.y} onChange={(y) => onChange({ y })} />
        <Num id="p-w" text={label("প্রস্থ", "Width")} value={el.w} onChange={(w) => onChange(el.type === "qr" ? { w, h: w } : { w })} />
        <Num id="p-h" text={label("উচ্চতা", "Height")} value={el.h} onChange={(h) => onChange(el.type === "qr" ? { w: h, h } : { h })} />
      </div>
      {hasText && (
        <div className="form-grid four">
          <Num id="p-fs" text={label("ফন্ট (pt)", "Font (pt)")} step={0.5} min={5} max={72} value={el.fontSize ?? 12} onChange={(fontSize) => onChange({ fontSize })} />
          <div className="field">
            <label htmlFor="p-color">{label("রং", "Colour")}</label>
            <input id="p-color" type="color" value={el.color ?? "#111111"} onChange={(e) => onChange({ color: e.target.value })} />
          </div>
          <div className="field">
            <label htmlFor="p-align">{label("সারিবদ্ধতা", "Align")}</label>
            <select id="p-align" value={el.align ?? "left"} onChange={(e) => onChange({ align: e.target.value as El["align"] })}>
              <option value="left">{label("বামে", "Left")}</option>
              <option value="center">{label("মাঝে", "Centre")}</option>
              <option value="right">{label("ডানে", "Right")}</option>
              <option value="justify">{label("দুই পাশে", "Justify")}</option>
            </select>
          </div>
          <div className="field checkbox">
            <label>
              <input type="checkbox" checked={Boolean(el.bold)} onChange={(e) => onChange({ bold: e.target.checked })} /> {label("মোটা", "Bold")}
            </label>
          </div>
        </div>
      )}
      {el.type === "text" && (
        <>
          <label htmlFor="p-text-bn">{label("লেখা (বাংলা)", "Text (Bangla)")}</label>
          <textarea id="p-text-bn" rows={4} value={el.text?.bn ?? ""} onChange={(e) => onChange({ text: { bn: e.target.value, en: el.text?.en ?? "" } })} />
          <label htmlFor="p-text-en">{label("লেখা (ইংরেজি)", "Text (English)")}</label>
          <textarea id="p-text-en" rows={4} value={el.text?.en ?? ""} onChange={(e) => onChange({ text: { bn: el.text?.bn ?? "", en: e.target.value } })} />
          <p className="hint">
            {label("তথ্য বসাতে:", "Insert data:")}{" "}
            {TOKENS.map((t) => (
              <code key={t}>{`{${t}}`} </code>
            ))}
            {label(" এবং ফরমের যেকোনো ঘরের id, যেমন {marital_status}।", " and any form field id, e.g. {marital_status}.")}
          </p>
        </>
      )}
      {(el.type === "number" || el.type === "verifyLine") && (
        <div className="form-grid">
          <div className="field">
            <label htmlFor="p-label-bn">{label("শিরোনাম (বাংলা)", "Label (Bangla)")}</label>
            <input id="p-label-bn" value={el.label?.bn ?? ""} onChange={(e) => onChange({ label: { bn: e.target.value, en: el.label?.en ?? "" } })} />
          </div>
          <div className="field">
            <label htmlFor="p-label-en">{label("শিরোনাম (ইংরেজি)", "Label (English)")}</label>
            <input id="p-label-en" value={el.label?.en ?? ""} onChange={(e) => onChange({ label: { bn: el.label?.bn ?? "", en: e.target.value } })} />
          </div>
        </div>
      )}
      {el.type === "fields" && (
        <>
          <label htmlFor="p-keys">{label("কোন তথ্য (কমা দিয়ে)", "Which fields (comma separated)")}</label>
          <input id="p-keys" value={(el.keys ?? []).join(", ")} onChange={(e) => onChange({ keys: e.target.value.split(/[,\s]+/).filter(Boolean).slice(0, 30) })} />
        </>
      )}
      {el.type === "line" && (
        <div className="form-grid">
          <Num id="p-th" text={label("পুরুত্ব (mm)", "Thickness (mm)")} step={0.1} min={0.1} max={5} value={el.thickness ?? 0.5} onChange={(thickness) => onChange({ thickness })} />
          <div className="field">
            <label htmlFor="p-lcolor">{label("রং", "Colour")}</label>
            <input id="p-lcolor" type="color" value={el.color ?? "#111111"} onChange={(e) => onChange({ color: e.target.value })} />
          </div>
        </div>
      )}
      {["logo", "seal", "signature", "photo", "image"].includes(el.type) && (
        <Num id="p-op" text={label("স্বচ্ছতা (০.০৫–১)", "Opacity (0.05–1)")} step={0.05} min={0.05} max={1} value={el.opacity ?? 1} onChange={(opacity) => onChange({ opacity })} />
      )}
      {el.type === "image" && (
        <>
          <label htmlFor="p-img">{label("ছবি আপলোড", "Upload image")}</label>
          <input id="p-img" type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => e.target.files?.[0] && readImage(e.target.files[0]).then((src) => onChange({ src }), (err) => onError((err as Error).message))} />
        </>
      )}
      {["logo", "seal", "signature", "photo"].includes(el.type) && (
        <p className="hint">{label("এটি প্রতিটি অফিসের আপলোড করা ছবি/নাগরিকের ছবি দেখাবে।", "This shows each office's uploaded artwork / the citizen's photo.")}</p>
      )}
      {GUARDED.has(el.type) ? (
        <p className="hint">{label("এটি আবশ্যক — সরানো যায়, মোছা যায় না।", "Required — it can be moved, not removed.")}</p>
      ) : (
        <button type="button" className="danger" onClick={onDelete}>
          {label("মুছুন", "Delete")}
        </button>
      )}
    </div>
  );
}

function PageInspector({ page, onChange, onError }: { page: Design["page"]; onChange: (p: Design["page"]) => void; onError: (msg: string) => void }) {
  return (
    <div className="studio-props" data-testid="studio-page-props">
      <h4>{label("পাতা", "Page")}</h4>
      <div className="form-grid">
        <div className="field">
          <label htmlFor="pg-size">{label("মাপ", "Size")}</label>
          <select id="pg-size" value={page.size} onChange={(e) => onChange({ ...page, size: e.target.value as Design["page"]["size"] })}>
            <option value="A4">A4</option>
            <option value="Letter">Letter</option>
            <option value="Legal">Legal</option>
          </select>
        </div>
        <div className="field">
          <label htmlFor="pg-or">{label("দিক", "Orientation")}</label>
          <select id="pg-or" value={page.orientation} onChange={(e) => onChange({ ...page, orientation: e.target.value as Design["page"]["orientation"] })}>
            <option value="portrait">{label("লম্বালম্বি", "Portrait")}</option>
            <option value="landscape">{label("আড়াআড়ি", "Landscape")}</option>
          </select>
        </div>
        <div className="field">
          <label htmlFor="pg-bg">{label("পটভূমির রং", "Background colour")}</label>
          <input id="pg-bg" type="color" value={page.background} onChange={(e) => onChange({ ...page, background: e.target.value })} />
        </div>
        <div className="field">
          <label htmlFor="pg-font">{label("ফন্ট", "Font")}</label>
          <select id="pg-font" value={page.font} onChange={(e) => onChange({ ...page, font: e.target.value as Design["page"]["font"] })}>
            <option value="bengali">{label("সনদের বাংলা ফন্ট (কালপুরুষ)", "Certificate Bangla font (Kalpurush)")}</option>
            <option value="serif">Serif</option>
            <option value="sans">Sans</option>
          </select>
        </div>
      </div>
      <label htmlFor="pg-img">{label("পটভূমির ছবি", "Background image")}</label>
      <input
        id="pg-img"
        type="file"
        accept="image/png,image/jpeg,image/webp"
        onChange={(e) => e.target.files?.[0] && readImage(e.target.files[0]).then((src) => onChange({ ...page, backgroundImage: src }), (err) => onError((err as Error).message))}
      />
      {page.backgroundImage && (
        <button type="button" className="secondary" onClick={() => onChange({ ...page, backgroundImage: null })}>
          {label("পটভূমির ছবি সরান", "Remove background image")}
        </button>
      )}
      <h4>{label("বর্ডার", "Border")}</h4>
      <div className="form-grid four">
        <div className="field">
          <label htmlFor="pg-bs">{label("ধরন", "Style")}</label>
          <select id="pg-bs" value={page.border.style} onChange={(e) => onChange({ ...page, border: { ...page.border, style: e.target.value as Design["page"]["border"]["style"] } })}>
            <option value="none">{label("নেই", "None")}</option>
            <option value="single">{label("একক", "Single")}</option>
            <option value="double">{label("দ্বৈত", "Double")}</option>
          </select>
        </div>
        <Num id="pg-bw" text={label("পুরুত্ব (mm)", "Width (mm)")} step={0.2} min={0.2} max={6} value={page.border.width} onChange={(width) => onChange({ ...page, border: { ...page.border, width } })} />
        <Num id="pg-bi" text={label("ভেতরে (mm)", "Inset (mm)")} step={0.5} min={0} max={40} value={page.border.inset} onChange={(inset) => onChange({ ...page, border: { ...page.border, inset } })} />
        <div className="field">
          <label htmlFor="pg-bc">{label("রং", "Colour")}</label>
          <input id="pg-bc" type="color" value={page.border.color} onChange={(e) => onChange({ ...page, border: { ...page.border, color: e.target.value } })} />
        </div>
      </div>
      <p className="hint">{label("কোনো উপাদানে ক্লিক করলে তার সেটিং দেখা যাবে।", "Click an element to edit it.")}</p>
    </div>
  );
}
