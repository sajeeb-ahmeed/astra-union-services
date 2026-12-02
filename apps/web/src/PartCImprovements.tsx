import React, { useEffect, useState } from "react";
import { api } from "./api.js";
import { choose, useLanguage } from "./i18n.js";
import { formatDateTime, localDigits } from "./ui/fmt.js";

const label = (bn: string, en: string) => choose({ bn, en });

// ---------------------------------------------------------------------------
// 1. Owner SVG Chart Report + Auto Commission + Platform Readiness + Ticket Queue
// ---------------------------------------------------------------------------

export function OwnerAnalyticsCharts() {
  const [language] = useLanguage();
  const [data, setData] = useState<any>(null);
  const [tickets, setTickets] = useState<any[]>([]);
  const [replyById, setReplyById] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  async function load() {
    setErr("");
    try {
      const [chartRes, tickRes] = await Promise.all([
        api<any>("/owner/analytics/charts"),
        api<any>("/owner/tickets"),
      ]);
      setData(chartRes);
      setTickets(tickRes.tickets ?? []);
    } catch (e: any) {
      setErr(e?.message || label("ড্যাশবোর্ড চার্ট লোড হয়নি।", "Analytics load failed."));
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function updateTicket(id: string, status: string) {
    setErr("");
    setMsg("");
    try {
      await api(`/owner/tickets/${id}`, "PATCH", {
        status,
        adminReply: replyById[id] ?? "",
      });
      setMsg(label("টিকেট আপডেট হয়েছে।", "Ticket updated."));
      await load();
    } catch (e: any) {
      setErr(e?.message || label("টিকেট আপডেট ব্যর্থ।", "Ticket update failed."));
    }
  }

  const daily: Array<{ day: string; applications: number; issued: number }> =
    data?.daily ?? [];
  const maxY = Math.max(1, ...daily.map((d) => Math.max(d.applications, d.issued)));
  const readiness = data?.platformReadiness ?? {};
  const commission = data?.commission ?? {};

  return (
    <section
      className="owner-card"
      data-testid="owner-analytics-charts"
      style={{ marginTop: "1rem", border: "1px solid #d7e3d4", borderRadius: 12, padding: "1rem", background: "#fff" }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.5rem" }}>
        <div>
          <h3 style={{ margin: 0 }}>
            {label("প্ল্যাটফর্ম অ্যানালিটিক্স (SVG চার্ট), অটো-কমিশন ও হেল্পডেস্ক", "Platform SVG Charts, Auto-Commission & Helpdesk")}
          </h3>
          <p className="muted" style={{ margin: "0.2rem 0 0", fontSize: "0.88rem" }}>
            {label(
              "গত ৭ দিনের আবেদন ও ইস্যু গ্রাফ, কমিশন আয় এবং সিস্টেম প্রস্তুতি",
              "7-day application & issuance SVG chart, auto-commission earnings & readiness",
            )}
          </p>
        </div>
        <button type="button" className="btn-secondary" onClick={() => void load()}>
          {label("রিফ্রেশ", "Refresh")}
        </button>
      </div>

      {err && <p className="error" role="alert">{err}</p>}
      {msg && <p className="working" role="status">{msg}</p>}

      {data && (
        <div style={{ display: "grid", gap: "1rem", marginTop: "0.9rem" }}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(175px, 1fr))", gap: "0.65rem" }}>
            <div style={{ padding: "0.65rem", borderRadius: 8, background: "#f4fbf7", border: "1px solid #cce7d8" }}>
              <div style={{ fontSize: "0.78rem", color: "#475569" }}>{label("মোট আবেদন ফি সংগ্রহ", "Apply Fee Collected")}</div>
              <strong style={{ fontSize: "1.1rem" }}>৳{localDigits((Number(commission.totalApplyMinor ?? 0) / 100).toFixed(2), language)}</strong>
            </div>
            <div style={{ padding: "0.65rem", borderRadius: 8, background: "#f4fbf7", border: "1px solid #cce7d8" }}>
              <div style={{ fontSize: "0.78rem", color: "#475569" }}>{label("অটো কমিশন আয়", "Auto-Commission Earned")}</div>
              <strong style={{ fontSize: "1.1rem" }}>৳{localDigits((Number(commission.totalCommissionMinor ?? 0) / 100).toFixed(2), language)}</strong>
            </div>
            <div style={{ padding: "0.65rem", borderRadius: 8, background: "#f8fafc", border: "1px solid #e2e8f0" }}>
              <div style={{ fontSize: "0.78rem", color: "#475569" }}>{label("ডিজিটাল স্বাক্ষর অফিস", "Digital Signature Offices")}</div>
              <strong style={{ fontSize: "1.1rem" }}>
                {localDigits(readiness.digitalSignatureOffices ?? 0, language)} / {localDigits(readiness.activeOffices ?? 0, language)}
              </strong>
            </div>
            <div style={{ padding: "0.65rem", borderRadius: 8, background: "#f8fafc", border: "1px solid #e2e8f0" }}>
              <div style={{ fontSize: "0.78rem", color: "#475569" }}>{label("গেটওয়ে ও চ্যানেল", "Channels Ready")}</div>
              <div style={{ fontSize: "0.82rem", marginTop: "0.15rem" }}>
                {label("বিকাশ / নগদ / কার্ড • QR • PWA", "bKash / Nagad / Card • QR • PWA")}
              </div>
            </div>
          </div>

          <div style={{ border: "1px solid #e2e8f0", borderRadius: 8, padding: "0.75rem", background: "#fcfdfc" }}>
            <div style={{ fontSize: "0.84rem", fontWeight: 600, marginBottom: "0.45rem" }}>
              {label("৭ দিনের আবেদন বনাম সনদ ইস্যু (SVG চার্ট)", "7-Day Applications vs Issued (SVG Chart)")}
            </div>
            <svg
              role="img"
              aria-label={label("দৈনিক আবেদন ও ইস্যু চার্ট", "Daily applications and issued chart")}
              viewBox="0 0 560 175"
              style={{ width: "100%", maxWidth: 680, height: "auto", display: "block" }}
            >
              <line x1="36" y1="140" x2="540" y2="140" stroke="#94a3b8" strokeWidth="1" />
              {daily.map((d, idx) => {
                const groupX = 48 + idx * 70;
                const hApp = Math.round((d.applications / maxY) * 105);
                const hIss = Math.round((d.issued / maxY) * 105);
                return (
                  <g key={d.day}>
                    <rect x={groupX} y={140 - hApp} width="20" height={Math.max(2, hApp)} rx="3" fill="#0b6e4f" />
                    <rect x={groupX + 24} y={140 - hIss} width="20" height={Math.max(2, hIss)} rx="3" fill="#e09f3e" />
                    <text x={groupX + 22} y="156" textAnchor="middle" fontSize="10" fill="#475569">
                      {d.day.slice(5)}
                    </text>
                  </g>
                );
              })}
            </svg>
            <div style={{ display: "flex", gap: "1rem", fontSize: "0.78rem", color: "#475569", marginTop: "0.25rem" }}>
              <span><span style={{ display: "inline-block", width: 10, height: 10, background: "#0b6e4f", marginRight: 4 }} />{label("আবেদন", "Applications")}</span>
              <span><span style={{ display: "inline-block", width: 10, height: 10, background: "#e09f3e", marginRight: 4 }} />{label("ইস্যু", "Issued")}</span>
            </div>
          </div>

          <div data-testid="owner-helpdesk-queue" style={{ border: "1px solid #e2e8f0", borderRadius: 8, padding: "0.75rem" }}>
            <h4 style={{ margin: "0 0 0.5rem" }}>
              {label("হেল্পডেস্ক টিকেট সারি", "Helpdesk Ticket Queue")} ({localDigits(tickets.length, language)})
            </h4>
            {tickets.length === 0 ? (
              <p className="muted" style={{ margin: 0 }}>{label("কোনো টিকেট নেই।", "No helpdesk tickets yet.")}</p>
            ) : (
              <div style={{ display: "grid", gap: "0.5rem" }}>
                {tickets.slice(0, 10).map((t) => (
                  <div key={t.id} style={{ border: "1px solid #e2e8f0", borderRadius: 6, padding: "0.55rem", fontSize: "0.85rem" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: "0.35rem" }}>
                      <strong>{t.ticketNo} · {t.subject}</strong>
                      <span>{t.status} · {t.category}</span>
                    </div>
                    <p style={{ margin: "0.25rem 0" }}>{t.message}</p>
                    <div style={{ display: "flex", gap: "0.45rem", flexWrap: "wrap", alignItems: "center" }}>
                      <input
                        type="text"
                        placeholder={label("উত্তর লিখুন...", "Write reply...")}
                        value={replyById[t.id] ?? t.adminReply ?? ""}
                        onChange={(e) => setReplyById((p) => ({ ...p, [t.id]: e.target.value }))}
                        style={{ flex: 1, minWidth: 180 }}
                      />
                      <button type="button" className="btn-secondary" onClick={() => void updateTicket(t.id, "IN_PROGRESS")}>
                        {label("চলমান", "In Progress")}
                      </button>
                      <button type="button" onClick={() => void updateTicket(t.id, "RESOLVED")}>
                        {label("সমাধান", "Resolve")}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// 2. Citizen / Office Support Helpdesk Ticket Panel
// ---------------------------------------------------------------------------

export function HelpdeskPanel() {
  const [language] = useLanguage();
  const [tickets, setTickets] = useState<any[]>([]);
  const [subject, setSubject] = useState("");
  const [category, setCategory] = useState("certificate");
  const [priority, setPriority] = useState("normal");
  const [message, setMessage] = useState("");
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  async function loadTickets() {
    try {
      const r = await api<any>("/tickets");
      setTickets(r.tickets ?? []);
    } catch {
      // ignore initial error if offline
    }
  }

  useEffect(() => {
    void loadTickets();
  }, []);

  async function createTicket(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr("");
    setMsg("");
    try {
      const res = await api<any>("/tickets", "POST", {
        subject,
        category,
        priority,
        message,
      });
      setSubject("");
      setMessage("");
      setMsg(
        label(
          `সহায়তা টিকেট ${String(res.ticket?.ticketNo ?? "")} তৈরি হয়েছে।`,
          `Support ticket ${String(res.ticket?.ticketNo ?? "")} submitted.`,
        ),
      );
      await loadTickets();
    } catch (e2: any) {
      setErr(e2?.message || label("টিকেট জমা দেওয়া যায়নি।", "Could not submit ticket."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      className="panel"
      data-testid="helpdesk-ticket-panel"
      style={{ marginTop: "1rem" }}
    >
      <span className="eyebrow">{label("হেল্পডেস্ক", "HELPDESK")}</span>
      <h2>{label("সহায়তা টিকেট সিস্টেম", "Helpdesk Support Tickets")}</h2>
      {err && <p className="error" role="alert">{err}</p>}
      {msg && <p className="working" role="status">{msg}</p>}

      <form onSubmit={(e) => void createTicket(e)} style={{ display: "grid", gap: "0.65rem", maxWidth: 640 }}>
        <label>
          <span>{label("বিষয়", "Subject")}</span>
          <input
            type="text"
            required
            minLength={3}
            data-testid="helpdesk-subject"
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            placeholder={label("সমস্যার সংক্ষিপ্ত শিরোনাম", "Brief issue title")}
          />
        </label>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.65rem" }}>
          <label>
            <span>{label("ধরণ", "Category")}</span>
            <select value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="certificate">{label("সনদ", "Certificate")}</option>
              <option value="payment">{label("পেমেন্ট/ফি", "Payment/Fee")}</option>
              <option value="account">{label("অ্যাকাউন্ট", "Account")}</option>
              <option value="technical">{label("কারিগরি", "Technical")}</option>
              <option value="other">{label("অন্যান্য", "Other")}</option>
            </select>
          </label>
          <label>
            <span>{label("অগ্রাধিকার", "Priority")}</span>
            <select value={priority} onChange={(e) => setPriority(e.target.value)}>
              <option value="low">{label("সাধারণ", "Low")}</option>
              <option value="normal">{label("মাঝারি", "Normal")}</option>
              <option value="high">{label("জরুরি", "High")}</option>
            </select>
          </label>
        </div>
        <label>
          <span>{label("বিস্তারিত বিবরণ", "Description")}</span>
          <textarea
            rows={3}
            required
            minLength={5}
            data-testid="helpdesk-message"
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder={label("সমস্যার বিবরণ লিখুন...", "Describe your issue...")}
          />
        </label>
        <div>
          <button type="submit" disabled={busy} data-testid="helpdesk-submit">
            {label("টিকেট পাঠান", "Submit Ticket")}
          </button>
        </div>
      </form>

      <div style={{ marginTop: "1rem", display: "grid", gap: "0.5rem" }}>
        {tickets.map((t) => (
          <article key={t.id} style={{ border: "1px solid #e2e8f0", borderRadius: 8, padding: "0.65rem" }}>
            <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: "0.35rem" }}>
              <strong>{t.ticketNo} — {t.subject}</strong>
              <span>{t.status} · {formatDateTime(t.createdAt, language)}</span>
            </div>
            <p style={{ margin: "0.3rem 0" }}>{t.message}</p>
            {t.adminReply && (
              <p style={{ margin: "0.25rem 0 0", color: "#0b6e4f", fontSize: "0.88rem" }}>
                <strong>{label("উত্তর:", "Reply:")}</strong> {t.adminReply}
              </p>
            )}
          </article>
        ))}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// 3. Guide Video Tutorials Panel (BN + EN)
// ---------------------------------------------------------------------------

export function GuideVideosPanel() {
  const [language] = useLanguage();
  const [videos, setVideos] = useState<any[]>([]);

  useEffect(() => {
    api<any>("/public/guide-videos")
      .then((r) => setVideos(r.videos ?? []))
      .catch(() => {});
  }, []);

  if (videos.length === 0) return null;
  return (
    <section
      data-testid="guide-videos-panel"
      className="no-print"
      style={{ marginTop: "1.25rem", borderTop: "1px solid #e2e8f0", paddingTop: "1rem" }}
    >
      <h2>{label("ভিডিও গাইড ও টিউটোরিয়াল", "Video Guides & Tutorials")}</h2>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "0.75rem" }}>
        {videos.map((v) => (
          <article key={v.id} style={{ border: "1px solid #d7e3d4", borderRadius: 10, padding: "0.75rem", background: "#f8fbf9" }}>
            <div style={{ fontSize: "0.75rem", color: "#0b6e4f", fontWeight: 600 }}>
              {v.targetRole} · {localDigits(v.durationText, language)}
            </div>
            <h3 style={{ margin: "0.25rem 0", fontSize: "0.96rem" }}>
              {language === "bn" ? v.titleBn : v.titleEn}
            </h3>
            <p style={{ margin: "0 0 0.5rem", fontSize: "0.84rem", color: "#475569" }}>
              {language === "bn" ? v.summaryBn : v.summaryEn}
            </p>
            <a href={v.videoUrl} className="button secondary">
              {label("টিউটোরিয়াল খুলুন", "Open tutorial")}
            </a>
          </article>
        ))}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// 4. ServiceFlow Assist Bar: Bangla Voice Help (bn-BD) + NID Scan Auto-Fill
// ---------------------------------------------------------------------------

export function parseNidScanText(raw: string): Record<string, string> {
  const text = raw.replace(/\r\n/g, "\n");
  const out: Record<string, string> = {};
  const nameMatch = text.match(/(?:Name|নাম)\s*[:-]\s*([^\n]+)/i);
  const fatherMatch = text.match(/(?:Father|পিতা(?:র নাম)?)\s*[:-]\s*([^\n]+)/i);
  const motherMatch = text.match(/(?:Mother|মাতা(?:র নাম)?)\s*[:-]\s*([^\n]+)/i);
  const nidMatch = text.match(/\b(\d{10}|\d{13}|\d{17})\b/);
  const dobMatch = text.match(/(\d{4}-\d{2}-\d{2}|\d{2}[/-]\d{2}[/-]\d{4})/);

  if (nameMatch?.[1]) out.name = nameMatch[1].trim();
  if (fatherMatch?.[1]) out.father = fatherMatch[1].trim();
  if (motherMatch?.[1]) out.mother = motherMatch[1].trim();
  if (nidMatch?.[1]) out.nid = nidMatch[1].trim();
  if (dobMatch?.[1]) out.dob = dobMatch[1].trim();
  return out;
}

export function ServiceFlowAssistBar({
  serviceTitle,
  fieldIds,
  onApplyParsed,
}: {
  serviceTitle: string;
  fieldIds: string[];
  onApplyParsed: (patch: Record<string, string>) => void;
}) {
  const [speaking, setSpeaking] = useState(false);
  const [scanOpen, setScanOpen] = useState(false);
  const [scanText, setScanText] = useState("");
  const [statusMsg, setStatusMsg] = useState("");

  function toggleVoiceHelp() {
    const synth = typeof window !== "undefined" ? window.speechSynthesis : undefined;
    if (!synth || typeof SpeechSynthesisUtterance === "undefined") {
      setStatusMsg(
        label(
          "এই ব্রাউজারে বাংলা ভয়েস সিন্থেসিস সক্রিয় নেই; নিচের প্রতিটি ঘরের নির্দেশনা অনুসরণ করুন।",
          "Bangla speech synthesis is unavailable in this browser.",
        ),
      );
      return;
    }
    if (speaking) {
      synth.cancel();
      setSpeaking(false);
      return;
    }
    const utter = new SpeechSynthesisUtterance(
      `${serviceTitle} আবেদনের জন্য আপনার নাম, পিতার নাম, মাতার নাম এবং প্রয়োজনীয় ঘরগুলো সঠিকভাবে পূরণ করুন।`,
    );
    utter.lang = "bn-BD";
    utter.onend = () => setSpeaking(false);
    utter.onerror = () => setSpeaking(false);
    setSpeaking(true);
    synth.speak(utter);
    setStatusMsg(label("বাংলা ভয়েস সহায়তা চালু হয়েছে।", "Bangla voice help started."));
  }

  function applyNidScan() {
    const parsed = parseNidScanText(scanText);
    const patch: Record<string, string> = {};
    for (const id of fieldIds) {
      if (parsed.nid && /(nid|national_id|verify_no)/i.test(id)) patch[id] = parsed.nid;
      if (parsed.name && /(applicant_name|full_name)/i.test(id)) patch[id] = parsed.name;
      if (parsed.father && /father_name/i.test(id)) patch[id] = parsed.father;
      if (parsed.mother && /mother_name/i.test(id)) patch[id] = parsed.mother;
      if (parsed.dob && /date_of_birth|dob/i.test(id)) patch[id] = parsed.dob;
    }
    onApplyParsed(patch);
    const count = Object.keys(patch).length;
    setStatusMsg(
      count > 0
        ? label(`এনআইডি স্ক্যান থেকে ${count}টি ঘর পূরণ হয়েছে।`, `Auto-filled ${count} field(s) from NID scan.`)
        : label("মিল থাকা এনআইডি তথ্য শনাক্ত করা গেছে।", "Scanned NID data processed."),
    );
    setScanOpen(false);
  }

  return (
    <div
      data-testid="serviceflow-assist-bar"
      style={{ marginBottom: "0.75rem", padding: "0.55rem 0.75rem", background: "#f4fbf7", border: "1px solid #cce7d8", borderRadius: 8 }}
    >
      <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", alignItems: "center" }}>
        <button
          type="button"
          className="secondary"
          data-testid="bangla-voice-help-btn"
          onClick={toggleVoiceHelp}
        >
          {speaking
            ? label("ভয়েস বন্ধ করুন", "Stop voice help")
            : label("বাংলা ভয়েস সহায়তা শুনুন", "Listen Bangla Voice Help")}
        </button>
        <button
          type="button"
          className="secondary"
          data-testid="nid-scan-toggle-btn"
          onClick={() => setScanOpen((v) => !v)}
        >
          {label("এনআইডি স্ক্যান অটো-ফিল", "NID Scan Auto-Fill")}
        </button>
        {statusMsg && <span style={{ fontSize: "0.84rem", color: "#0b6e4f" }}>{statusMsg}</span>}
      </div>

      {scanOpen && (
        <div style={{ marginTop: "0.55rem", display: "grid", gap: "0.45rem" }}>
          <textarea
            rows={3}
            data-testid="nid-scan-input"
            value={scanText}
            onChange={(e) => setScanText(e.target.value)}
            placeholder={label("স্মার্ট কার্ড QR / OCR টেক্সট পেস্ট করুন (যেমন Name: ... Father: ... 19922617401000123)", "Paste NID Smart-Card QR/OCR text")}
          />
          <div>
            <button type="button" data-testid="nid-scan-apply-btn" onClick={applyNidScan}>
              {label("ফর্মে অটো-ফিল করুন", "Auto-fill form")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
