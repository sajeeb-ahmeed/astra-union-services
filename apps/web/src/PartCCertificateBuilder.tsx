import React, { useEffect, useState } from "react";
import { api } from "./api.js";
import { choose, useLanguage } from "./i18n.js";
import { formatDateTime, localDigits } from "./ui/fmt.js";

type TokenDef = { key: string; bn: string; en: string; type?: string };

type TemplateDto = {
  serviceNo: number;
  nameBn: string;
  nameEn: string;
  headerBn: string;
  headerEn: string;
  addressBn: string;
  addressEn: string;
  titleBn: string;
  titleEn: string;
  bodyBn: string;
  bodyEn: string;
  footerBn: string;
  footerEn: string;
  selectedFields: string[];
  bilingualEnabled: boolean;
  enabled: boolean;
  hasCustomContent: boolean;
  version: number;
  updatedAt: string | null;
  availableTokens: TokenDef[];
  availableServiceFields: TokenDef[];
};

const txt = (bn: string, en: string) => choose({ bn, en });

export function PartCCertificateBuilder() {
  const [language] = useLanguage();
  const [templates, setTemplates] = useState<TemplateDto[]>([]);
  const [lockedChrome, setLockedChrome] = useState<Record<string, unknown> | null>(null);
  const [selectedNo, setSelectedNo] = useState<number>(1);
  const [draft, setDraft] = useState<TemplateDto | null>(null);
  const [copySourceNo, setCopySourceNo] = useState<number>(2);
  const [previewLang, setPreviewLang] = useState<"bn" | "en">("bn");
  const [previewHtml, setPreviewHtml] = useState<string>("");
  const [history, setHistory] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [searchTerm, setSearchTerm] = useState("");
  const [open, setOpen] = useState(false);

  async function loadAll(keepNo?: number) {
    setBusy(true);
    setErr("");
    try {
      const res = await api<any>("/owner/certificate-templates");
      const list = (res.templates ?? []) as TemplateDto[];
      setTemplates(list);
      setLockedChrome(res.lockedChrome ?? null);
      const targetNo = keepNo ?? selectedNo;
      const found = list.find((t) => t.serviceNo === targetNo) ?? list[0] ?? null;
      if (found) {
        setSelectedNo(found.serviceNo);
        setDraft({ ...found });
        if (copySourceNo === found.serviceNo) {
          setCopySourceNo(found.serviceNo === 1 ? 2 : 1);
        }
      }
    } catch (e: any) {
      setErr(e?.message || "Failed to load certificate templates.");
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (open && templates.length === 0) {
      void loadAll();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  function selectService(no: number) {
    setSelectedNo(no);
    const found = templates.find((t) => t.serviceNo === no);
    if (found) setDraft({ ...found });
    setPreviewHtml("");
    setHistory([]);
    setMsg("");
    setErr("");
    if (copySourceNo === no) setCopySourceNo(no === 1 ? 2 : 1);
  }

  async function saveTemplate(overrides?: Partial<TemplateDto>) {
    if (!draft) return;
    setBusy(true);
    setErr("");
    setMsg("");
    try {
      const merged = { ...draft, ...overrides };
      const res = await api<any>(`/owner/certificate-templates/${merged.serviceNo}`, "PUT", {
        headerBn: merged.headerBn,
        headerEn: merged.headerEn,
        addressBn: merged.addressBn,
        addressEn: merged.addressEn,
        titleBn: merged.titleBn,
        titleEn: merged.titleEn,
        bodyBn: merged.bodyBn,
        bodyEn: merged.bodyEn,
        footerBn: merged.footerBn,
        footerEn: merged.footerEn,
        selectedFields: merged.selectedFields,
        bilingualEnabled: merged.bilingualEnabled,
        enabled: merged.enabled,
      });
      const updated = res.template as TemplateDto;
      setTemplates((prev) => prev.map((t) => (t.serviceNo === updated.serviceNo ? updated : t)));
      setDraft({ ...updated });
      setMsg(
        txt(
          `সেবা #${localDigits(updated.serviceNo, language)} টেমপ্লেট সংরক্ষণ হয়েছে (v${localDigits(updated.version, language)})`,
          `Template #${updated.serviceNo} saved (v${updated.version}).`,
        ),
      );
    } catch (e: any) {
      setErr(e?.message || "Save failed.");
    } finally {
      setBusy(false);
    }
  }

  async function copyTemplate() {
    if (!draft) return;
    setBusy(true);
    setErr("");
    setMsg("");
    try {
      const res = await api<any>(`/owner/certificate-templates/${draft.serviceNo}/copy`, "POST", {
        sourceServiceNo: copySourceNo,
      });
      const updated = res.template as TemplateDto;
      setTemplates((prev) => prev.map((t) => (t.serviceNo === updated.serviceNo ? updated : t)));
      setDraft({ ...updated });
      setMsg(
        txt(
          `সেবা #${localDigits(copySourceNo, language)} থেকে কপি সম্পন্ন হয়েছে।`,
          `Copied layout from service #${copySourceNo}.`,
        ),
      );
    } catch (e: any) {
      setErr(e?.message || "Copy failed.");
    } finally {
      setBusy(false);
    }
  }

  async function resetTemplate() {
    if (!draft) return;
    setBusy(true);
    setErr("");
    setMsg("");
    try {
      const res = await api<any>(`/owner/certificate-templates/${draft.serviceNo}/reset`, "POST");
      const updated = res.template as TemplateDto;
      setTemplates((prev) => prev.map((t) => (t.serviceNo === updated.serviceNo ? updated : t)));
      setDraft({ ...updated });
      setPreviewHtml("");
      setMsg(
        txt(
          `সেবা #${localDigits(updated.serviceNo, language)} ডিফল্ট V7 ফরম্যাটে রিসেট হয়েছে।`,
          `Template #${updated.serviceNo} reset to default V7 layout.`,
        ),
      );
    } catch (e: any) {
      setErr(e?.message || "Reset failed.");
    } finally {
      setBusy(false);
    }
  }

  async function runPreview(lang: "bn" | "en") {
    if (!draft) return;
    setBusy(true);
    setErr("");
    try {
      setPreviewLang(lang);
      const res = await api<any>(`/owner/certificate-templates/${draft.serviceNo}/preview`, "POST", {
        lang,
        format: "html",
        draft: {
          headerBn: draft.headerBn,
          headerEn: draft.headerEn,
          addressBn: draft.addressBn,
          addressEn: draft.addressEn,
          titleBn: draft.titleBn,
          titleEn: draft.titleEn,
          bodyBn: draft.bodyBn,
          bodyEn: draft.bodyEn,
          footerBn: draft.footerBn,
          footerEn: draft.footerEn,
          selectedFields: draft.selectedFields,
          bilingualEnabled: draft.bilingualEnabled,
          enabled: draft.enabled,
        },
      });
      setPreviewHtml(String(res.html ?? ""));
    } catch (e: any) {
      setErr(e?.message || "Preview failed.");
    } finally {
      setBusy(false);
    }
  }

  async function downloadPreviewPdf(lang: "bn" | "en") {
    if (!draft) return;
    setBusy(true);
    setErr("");
    try {
      const res = await api<any>(`/owner/certificate-templates/${draft.serviceNo}/preview`, "POST", {
        lang,
        format: "pdf-base64",
        draft: {
          headerBn: draft.headerBn,
          headerEn: draft.headerEn,
          addressBn: draft.addressBn,
          addressEn: draft.addressEn,
          titleBn: draft.titleBn,
          titleEn: draft.titleEn,
          bodyBn: draft.bodyBn,
          bodyEn: draft.bodyEn,
          footerBn: draft.footerBn,
          footerEn: draft.footerEn,
          selectedFields: draft.selectedFields,
          bilingualEnabled: draft.bilingualEnabled,
          enabled: draft.enabled,
        },
      });
      const bytes = Uint8Array.from(atob(String(res.pdfBase64 ?? "")), (c) => c.charCodeAt(0));
      const blob = new Blob([bytes], { type: "application/pdf" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = String(res.filename || `template-${draft.serviceNo}-${lang}-preview.pdf`);
      a.click();
      URL.revokeObjectURL(url);
    } catch (e: any) {
      setErr(e?.message || "PDF preview failed.");
    } finally {
      setBusy(false);
    }
  }

  async function loadHistory() {
    if (!draft) return;
    try {
      const res = await api<any>(`/owner/certificate-templates/${draft.serviceNo}/history`);
      setHistory(res.history ?? []);
    } catch (e: any) {
      setErr(e?.message || "History load failed.");
    }
  }

  function insertToken(key: string, targetLang: "bn" | "en") {
    if (!draft) return;
    const token = `{${key}}`;
    setDraft({
      ...draft,
      ...(targetLang === "bn"
        ? { bodyBn: draft.bodyBn ? `${draft.bodyBn} ${token}` : token }
        : { bodyEn: draft.bodyEn ? `${draft.bodyEn} ${token}` : token }),
    });
  }

  function toggleField(key: string) {
    if (!draft) return;
    const exists = draft.selectedFields.includes(key);
    setDraft({
      ...draft,
      selectedFields: exists
        ? draft.selectedFields.filter((f) => f !== key)
        : [...draft.selectedFields, key],
    });
  }

  const filteredTemplates = templates.filter((t) => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return true;
    return (
      String(t.serviceNo).includes(q) ||
      t.nameBn.toLowerCase().includes(q) ||
      t.nameEn.toLowerCase().includes(q)
    );
  });

  return (
    <section
      className="owner-card"
      id="owner-certificate-builder"
      style={{ marginTop: "1rem", border: "1px solid #d7e3d4", borderRadius: 12, padding: "1rem", background: "#fff" }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.75rem", flexWrap: "wrap" }}>
        <div>
          <h3 style={{ margin: 0 }}>
            {txt("সনদ টেমপ্লেট বিল্ডার (৪৭ সেবা)", "Certificate Template Builder (47 Services)")}
          </h3>
          <p className="muted" style={{ margin: "0.25rem 0 0", fontSize: "0.9rem" }}>
            {txt(
              "প্রতিটি সেবার হেডার, শিরোনাম, বডি টেক্সট ({field}), নির্বাচিত তথ্য ও ফুটার কাস্টমাইজ করুন। সরকারি ডিজাইন অপরিবর্তিত থাকবে।",
              "Customize per-service header, title, body placeholders ({field}), applicant fields & footer. Official V7 frame chrome remains locked.",
            )}
          </p>
        </div>
        <button
          type="button"
          className="btn-secondary"
          data-testid="toggle-cert-builder-btn"
          onClick={() => setOpen((v) => !v)}
        >
          {open
            ? txt("বিল্ডার লুকান", "Hide Builder")
            : txt("৪৭ সনদ বিল্ডার খুলুন", "Open 47-Service Builder")}
        </button>
      </div>

      {open && (
        <div style={{ marginTop: "1rem" }}>
          <div
            style={{
              background: "#FCF9EC",
              border: "1px solid #c9b97a",
              borderRadius: 8,
              padding: "0.65rem 0.9rem",
              fontSize: "0.86rem",
              marginBottom: "1rem",
            }}
          >
            <strong>{txt("লক করা সরকারি লেআউট (অপরিবর্তনযোগ্য):", "Locked Government Chrome (Non-Editable):")}</strong>{" "}
            {txt(
              `কাগজ #FCF9EC (${String(lockedChrome?.paperBackground ?? "#FCF9EC")}) • বাম-উপরে QR • ডান-উপরে ছবি • অটো ১৪ ডিজিট সনদ ও ইস্যু তারিখ • ইউনিয়ন সিল ও স্বাক্ষর • নিচে-বামে যাচাইকরণ লিংক`,
              `Paper #FCF9EC • Top-left QR • Top-right Citizen Photo • Auto 14-digit Sonod & Issue Date • Union Seal + Chairman Signature • Bottom-left Verification URL`,
            )}
          </div>

          {err && (
            <p className="error" role="alert">
              {err}
            </p>
          )}
          {msg && (
            <p className="working" role="status">
              {msg}
            </p>
          )}

          <div style={{ display: "grid", gridTemplateColumns: "minmax(220px, 280px) 1fr", gap: "1rem", alignItems: "start" }}>
            {/* Left column: 47 service list */}
            <div style={{ border: "1px solid #e2e8f0", borderRadius: 8, padding: "0.65rem" }}>
              <input
                type="search"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder={txt("সেবা খুঁজুন (১–৪৭)...", "Filter 1-47 services...")}
                style={{ width: "100%", marginBottom: "0.5rem" }}
              />
              <div style={{ maxHeight: 460, overflowY: "auto", display: "flex", flexDirection: "column", gap: "0.25rem" }}>
                {filteredTemplates.map((t) => {
                  const active = t.serviceNo === selectedNo;
                  return (
                    <button
                      key={t.serviceNo}
                      type="button"
                      data-testid={`builder-svc-${t.serviceNo}`}
                      onClick={() => selectService(t.serviceNo)}
                      style={{
                        textAlign: "left",
                        padding: "0.45rem 0.55rem",
                        borderRadius: 6,
                        border: active ? "1px solid #0b6e4f" : "1px solid #e2e8f0",
                        background: active ? "#edf7f2" : "#fff",
                        cursor: "pointer",
                        fontSize: "0.84rem",
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", gap: "0.35rem" }}>
                        <strong>
                          #{localDigits(t.serviceNo, language)} {language === "bn" ? t.nameBn : t.nameEn}
                        </strong>
                        <span style={{ fontSize: "0.72rem", color: t.enabled ? "#0b6e4f" : "#b91c1c" }}>
                          {t.enabled ? txt("চালু", "ON") : txt("বন্ধ", "OFF")}
                        </span>
                      </div>
                      {t.hasCustomContent && (
                        <div style={{ fontSize: "0.72rem", color: "#475569" }}>
                          {txt(`কাস্টম v${localDigits(t.version, language)}`, `Custom v${t.version}`)}
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Right column: editor & live preview */}
            {draft && (
              <div style={{ display: "flex", flexDirection: "column", gap: "0.85rem" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.5rem" }}>
                  <h4 style={{ margin: 0 }}>
                    #{localDigits(draft.serviceNo, language)} — {language === "bn" ? draft.nameBn : draft.nameEn}
                  </h4>
                  <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", alignItems: "center" }}>
                    <label style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem", fontSize: "0.86rem" }}>
                      <input
                        type="checkbox"
                        checked={draft.enabled}
                        onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })}
                      />
                      {txt("কাস্টম টেমপ্লেট চালু", "Custom Template Enabled")}
                    </label>
                    <label style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem", fontSize: "0.86rem" }}>
                      <input
                        type="checkbox"
                        checked={draft.bilingualEnabled}
                        onChange={(e) => setDraft({ ...draft, bilingualEnabled: e.target.checked })}
                      />
                      {txt("দ্বিভাষিক (BN+EN)", "Bilingual (BN+EN)")}
                    </label>
                  </div>
                </div>

                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.65rem" }}>
                  <label>
                    <span>{txt("হেডার (বাংলা — খালি রাখলে ইউনিয়নের নাম)", "Header (Bangla)")}</span>
                    <input
                      type="text"
                      data-testid="builder-header-bn"
                      value={draft.headerBn}
                      onChange={(e) => setDraft({ ...draft, headerBn: e.target.value })}
                    />
                  </label>
                  <label>
                    <span>{txt("হেডার (English)", "Header (English)")}</span>
                    <input
                      type="text"
                      data-testid="builder-header-en"
                      value={draft.headerEn}
                      onChange={(e) => setDraft({ ...draft, headerEn: e.target.value })}
                    />
                  </label>
                  <label>
                    <span>{txt("অফিস ঠিকানা (বাংলা)", "Address Line (Bangla)")}</span>
                    <input
                      type="text"
                      value={draft.addressBn}
                      onChange={(e) => setDraft({ ...draft, addressBn: e.target.value })}
                    />
                  </label>
                  <label>
                    <span>{txt("অফিস ঠিকানা (English)", "Address Line (English)")}</span>
                    <input
                      type="text"
                      value={draft.addressEn}
                      onChange={(e) => setDraft({ ...draft, addressEn: e.target.value })}
                    />
                  </label>
                  <label>
                    <span>{txt("সনদের শিরোনাম (বাংলা)", "Certificate Title (Bangla)")}</span>
                    <input
                      type="text"
                      data-testid="builder-title-bn"
                      value={draft.titleBn}
                      onChange={(e) => setDraft({ ...draft, titleBn: e.target.value })}
                    />
                  </label>
                  <label>
                    <span>{txt("সনদের শিরোনাম (English)", "Certificate Title (English)")}</span>
                    <input
                      type="text"
                      data-testid="builder-title-en"
                      value={draft.titleEn}
                      onChange={(e) => setDraft({ ...draft, titleEn: e.target.value })}
                    />
                  </label>
                </div>

                <div>
                  <div style={{ fontSize: "0.84rem", fontWeight: 600, marginBottom: "0.35rem" }}>
                    {txt("বডি প্লেসহোল্ডার ({field} — ক্লিক করলে টেক্সটে যুক্ত হবে):", "Insert Placeholder ({field}):")}
                  </div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "0.3rem" }}>
                    {draft.availableTokens.map((tok) => (
                      <button
                        key={tok.key}
                        type="button"
                        onClick={() => insertToken(tok.key, language === "en" ? "en" : "bn")}
                        style={{ fontSize: "0.75rem", padding: "0.2rem 0.45rem", borderRadius: 4, border: "1px solid #cbd5e1", background: "#f8fafc", cursor: "pointer" }}
                      >
                        {`{${tok.key}}`} · {language === "bn" ? tok.bn : tok.en}
                      </button>
                    ))}
                  </div>
                </div>

                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.65rem" }}>
                  <label>
                    <span>{txt("মূল বডি (বাংলা — খালি রাখলে বিল্ট-ইন ফরম্যাট)", "Body Text (Bangla)")}</span>
                    <textarea
                      rows={5}
                      data-testid="builder-body-bn"
                      value={draft.bodyBn}
                      onChange={(e) => setDraft({ ...draft, bodyBn: e.target.value })}
                      placeholder="এই মর্মে প্রত্যয়ন করা যাচ্ছে যে, {applicantName}, পিতা: {fatherName}, ঠিকানা: {address}..."
                    />
                  </label>
                  <label>
                    <span>{txt("মূল বডি (English)", "Body Text (English)")}</span>
                    <textarea
                      rows={5}
                      data-testid="builder-body-en"
                      value={draft.bodyEn}
                      onChange={(e) => setDraft({ ...draft, bodyEn: e.target.value })}
                      placeholder="This is to certify that {applicantName}, father {fatherName}, address {address}..."
                    />
                  </label>
                </div>

                <div>
                  <div style={{ fontSize: "0.84rem", fontWeight: 600, marginBottom: "0.35rem" }}>
                    {txt("সনদে প্রদর্শনের জন্য আবেদনকারীর অতিরিক্ত ফিল্ড নির্বাচন:", "Select Extra Applicant / Service Fields to Print:")}
                  </div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "0.45rem", fontSize: "0.82rem" }}>
                    {[...draft.availableTokens.slice(0, 9), ...draft.availableServiceFields].map((f) => (
                      <label key={f.key} style={{ display: "inline-flex", alignItems: "center", gap: "0.25rem", background: "#f8fafc", padding: "0.2rem 0.45rem", borderRadius: 4, border: "1px solid #e2e8f0" }}>
                        <input
                          type="checkbox"
                          checked={draft.selectedFields.includes(f.key)}
                          onChange={() => toggleField(f.key)}
                        />
                        {language === "bn" ? f.bn : f.en}
                      </label>
                    ))}
                  </div>
                </div>

                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.65rem" }}>
                  <label>
                    <span>{txt("ফুটার নোট (বাংলা — স্বাক্ষরের উপরে)", "Footer Note (Bangla)")}</span>
                    <input
                      type="text"
                      value={draft.footerBn}
                      onChange={(e) => setDraft({ ...draft, footerBn: e.target.value })}
                    />
                  </label>
                  <label>
                    <span>{txt("ফুটার নোট (English)", "Footer Note (English)")}</span>
                    <input
                      type="text"
                      value={draft.footerEn}
                      onChange={(e) => setDraft({ ...draft, footerEn: e.target.value })}
                    />
                  </label>
                </div>

                {/* Actions bar */}
                <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem", alignItems: "center" }}>
                  <button
                    type="button"
                    disabled={busy}
                    data-testid="builder-save-btn"
                    onClick={() => void saveTemplate()}
                  >
                    {txt("টেমপ্লেট সংরক্ষণ", "Save Template")}
                  </button>
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={busy}
                    data-testid="builder-preview-bn-btn"
                    onClick={() => void runPreview("bn")}
                  >
                    {txt("প্রিভিউ (বাংলা)", "Preview (BN)")}
                  </button>
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={busy}
                    data-testid="builder-preview-en-btn"
                    onClick={() => void runPreview("en")}
                  >
                    {txt("প্রিভিউ (English)", "Preview (EN)")}
                  </button>
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={busy}
                    onClick={() => void downloadPreviewPdf(previewLang)}
                  >
                    {txt("PDF প্রিভিউ ডাউনলোড", "Download Preview PDF")}
                  </button>

                  <div style={{ display: "inline-flex", gap: "0.35rem", alignItems: "center" }}>
                    <select
                      value={copySourceNo}
                      onChange={(e) => setCopySourceNo(Number(e.target.value))}
                      aria-label="Copy source service"
                    >
                      {templates
                        .filter((t) => t.serviceNo !== draft.serviceNo)
                        .map((t) => (
                          <option key={t.serviceNo} value={t.serviceNo}>
                            #{t.serviceNo} {language === "bn" ? t.nameBn : t.nameEn}
                          </option>
                        ))}
                    </select>
                    <button
                      type="button"
                      className="btn-secondary"
                      disabled={busy}
                      data-testid="builder-copy-btn"
                      onClick={() => void copyTemplate()}
                    >
                      {txt("এখানে কপি করুন", "Copy Into Current")}
                    </button>
                  </div>

                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={busy}
                    data-testid="builder-reset-btn"
                    onClick={() => void resetTemplate()}
                  >
                    {txt("ডিফল্টে রিসেট", "Reset Default")}
                  </button>
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={busy}
                    onClick={() => void loadHistory()}
                  >
                    {txt("ইতিহাস দেখুন", "View History")}
                  </button>
                </div>

                {previewHtml && (
                  <div style={{ border: "1px solid #cbd5e1", borderRadius: 8, overflow: "hidden", marginTop: "0.5rem" }}>
                    <div style={{ padding: "0.4rem 0.75rem", background: "#f1f5f9", fontSize: "0.82rem", fontWeight: 600 }}>
                      {txt(
                        `লাইভ প্রিভিউ — সেবা #${localDigits(draft.serviceNo, language)} (${previewLang.toUpperCase()})`,
                        `Live Preview — Service #${draft.serviceNo} (${previewLang.toUpperCase()})`,
                      )}
                    </div>
                    <iframe
                      title="Certificate Template Preview"
                      data-testid="builder-preview-frame"
                      srcDoc={previewHtml}
                      style={{ width: "100%", height: 520, border: 0, background: "#FCF9EC" }}
                    />
                  </div>
                )}

                {history.length > 0 && (
                  <div style={{ fontSize: "0.82rem", background: "#f8fafc", padding: "0.65rem", borderRadius: 8 }}>
                    <strong>{txt("সাম্প্রতিক পরিবর্তন:", "Recent Changes:")}</strong>
                    <ul style={{ margin: "0.35rem 0 0", paddingLeft: "1.1rem" }}>
                      {history.map((h) => (
                        <li key={h.id}>
                          {h.action} · {formatDateTime(h.created_at, language)} {h.actor_name ? `(${h.actor_name})` : ""}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
