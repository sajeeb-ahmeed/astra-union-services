import React, { useEffect, useRef, useState } from "react";
import { api } from "./api.js";
import { choose, useLanguage } from "./i18n.js";
import "./ai-assistant.css";

type ChatMessage = {
  id: string;
  sender: "user" | "assistant";
  content: string;
  escalationSuggested?: boolean;
  ticketNo?: string | null;
};

type SuggestedTicket = {
  subject: string;
  category: "certificate" | "payment" | "account" | "technical" | "other";
  message: string;
};

export function AiAssistantWidget({
  authenticated,
  role,
  surface,
  serviceNo,
  serviceTitle,
  currentPath,
  onNavigatePage,
}: {
  authenticated: boolean;
  role?: string;
  surface: "public" | "workspace";
  serviceNo?: number;
  serviceTitle?: string;
  currentPath?: string;
  onNavigatePage?: (page: string) => void;
}) {
  const [language] = useLanguage();
  const [open, setOpen] = useState(false);
  const [statusLoading, setStatusLoading] = useState(false);
  const [aiAvailable, setAiAvailable] = useState<boolean | null>(null);
  const [disabledMessage, setDisabledMessage] = useState("");
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [ticketForm, setTicketForm] = useState<SuggestedTicket | null>(null);
  const [ticketBusy, setTicketBusy] = useState(false);
  const [ticketSuccessNo, setTicketSuccessNo] = useState("");
  const bodyRef = useRef<HTMLDivElement>(null);

  const label = (bn: string, en: string) => choose({ bn, en });

  useEffect(() => {
    if (!open) return;
    let active = true;
    setStatusLoading(true);
    setError("");
    Promise.all([
      api<{
        available: boolean;
        messageBn?: string;
        messageEn?: string;
      }>("/ai/status"),
      authenticated
        ? api<{ session: { id: string } | null; messages: any[] }>("/ai/history").catch(() => null)
        : Promise.resolve(null),
    ])
      .then(([st, hist]) => {
        if (!active) return;
        setAiAvailable(Boolean(st?.available));
        if (!st?.available) {
          setDisabledMessage(
            language === "en"
              ? st?.messageEn ||
                  "AI assistant is disabled because AI_PROVIDER and AI_API_KEY are not configured."
              : st?.messageBn ||
                  "AI সহায়ক এখন চালু নেই — AI_PROVIDER ও AI_API_KEY সেট করা হয়নি।",
          );
        }
        if (hist?.session?.id) {
          setSessionId(hist.session.id);
        }
        if (Array.isArray(hist?.messages) && hist.messages.length > 0) {
          setMessages(
            hist.messages.map((m) => ({
              id: String(m.id ?? Math.random()),
              sender: m.sender === "user" ? "user" : "assistant",
              content: String(m.content ?? ""),
              escalationSuggested: Boolean(m.contextJson?.escalationSuggested),
              ticketNo: m.contextJson?.ticketNo ?? null,
            })),
          );
        }
      })
      .catch(() => {
        if (!active) return;
        setAiAvailable(false);
        setDisabledMessage(
          label(
            "AI সহায়ক এখন সংযুক্ত করা যাচ্ছে না — অনুগ্রহ করে হেল্পডেস্ক ব্যবহার করুন।",
            "Could not reach the AI assistant right now.",
          ),
        );
      })
      .finally(() => {
        if (active) setStatusLoading(false);
      });

    return () => {
      active = false;
    };
  }, [open, authenticated, language]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [open]);

  useEffect(() => {
    if (bodyRef.current) {
      bodyRef.current.scrollTop = bodyRef.current.scrollHeight;
    }
  }, [messages, open, ticketForm]);

  async function sendPrompt(textOverride?: string) {
    const trimmed = (textOverride ?? input).trim();
    if (!trimmed || sending || !aiAvailable) return;
    setError("");
    setTicketSuccessNo("");
    if (!textOverride) setInput("");

    const tempUser: ChatMessage = {
      id: `u-${Date.now()}`,
      sender: "user",
      content: trimmed,
    };
    setMessages((prev) => [...prev, tempUser]);
    setSending(true);

    try {
      const endpoint = authenticated ? "/ai/chat" : "/ai/public/chat";
      const res = await api<{
        sessionId: string | null;
        reply: string;
        escalationSuggested?: boolean;
        suggestedTicket?: SuggestedTicket | null;
      }>(endpoint, "POST", {
        message: trimmed,
        ...(authenticated && sessionId ? { sessionId } : {}),
        language,
        context: {
          path: currentPath || (typeof location !== "undefined" ? location.pathname : "/"),
          surface,
          ...(serviceNo ? { serviceNo } : {}),
          ...(serviceTitle ? { serviceTitle } : {}),
          ...(role ? { role } : {}),
        },
      });
      if (res.sessionId) setSessionId(res.sessionId);
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          sender: "assistant",
          content: res.reply,
          escalationSuggested: Boolean(res.escalationSuggested),
        },
      ]);
      if (res.escalationSuggested && res.suggestedTicket && authenticated) {
        setTicketForm(res.suggestedTicket);
      }
    } catch (e: any) {
      setError(
        e?.message ||
          label(
            "দুঃখিত, উত্তর তৈরি করা যায়নি। প্রয়োজনে হেল্পডেস্ক টিকেট খুলুন।",
            "Sorry, could not get an AI response right now.",
          ),
      );
    } finally {
      setSending(false);
    }
  }

  async function submitEscalationTicket(e: React.FormEvent) {
    e.preventDefault();
    if (!ticketForm || ticketBusy) return;
    setTicketBusy(true);
    setError("");
    try {
      const res = await api<{ ticket: { ticketNo: string } }>("/ai/escalate", "POST", {
        ...(sessionId ? { sessionId } : {}),
        subject: ticketForm.subject.trim() || "AI সহায়িকা থেকে সহায়তা অনুরোধ",
        category: ticketForm.category,
        message: ticketForm.message.trim(),
        priority: "normal",
      });
      const tNo = String(res?.ticket?.ticketNo ?? "");
      setTicketSuccessNo(tNo);
      setTicketForm(null);
      setMessages((prev) => [
        ...prev,
        {
          id: `t-${Date.now()}`,
          sender: "assistant",
          content: label(
            `আপনার হেল্পডেস্ক টিকেট #${tNo} খোলা হয়েছে। অফিস বা প্ল্যাটফর্ম অ্যাডমিন উত্তর দিলে হেল্পডেস্ক অংশে দেখতে পাবেন।`,
            `Helpdesk ticket #${tNo} has been created. You will see the admin reply in Helpdesk.`,
          ),
          ticketNo: tNo,
        },
      ]);
    } catch (e2: any) {
      setError(
        e2?.message ||
          label("টিকেট খোলা যায়নি। আবার চেষ্টা করুন।", "Could not create helpdesk ticket."),
      );
    } finally {
      setTicketBusy(false);
    }
  }

  const starterChips = [
    label("ওয়ারিশ সনদের ফি, কাগজ ও সময় কত?", "Heirship certificate fee, docs & days?"),
    label("আমার আবেদনের অবস্থা দেখতে চাই", "Track my application status"),
    label("আবেদন ফরমের ঘরগুলো কীভাবে পূরণ করবো?", "Guide me field-by-field on the form"),
    label("ইউনিয়ন অফিসের ঠিকানা ও সময়সূচি", "Union office address and hours"),
  ];

  const fabButton = (
    <button
      type="button"
      className="ai-fab-btn"
      data-testid="ai-chat-launcher-btn"
      aria-label={label("সহায়িকা AI চ্যাট", "Sohayika AI Assistant")}
      onClick={() => setOpen(true)}
    >
      <svg
        viewBox="0 0 24 24"
        width="18"
        height="18"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
        <path d="M8 9h8" />
        <path d="M8 13h5" />
      </svg>
      <span>{label("সহায়িকা AI", "AI Help")}</span>
    </button>
  );

  return (
    <>
      {surface === "public" ? (
        <div className="ai-fab-slot">{fabButton}</div>
      ) : (
        <div className="ai-fab-workspace-wrap">{fabButton}</div>
      )}

      {open && (
        <div
          className="ai-drawer-backdrop"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) setOpen(false);
          }}
        >
          <section
            className="ai-drawer"
            role="dialog"
            aria-modal="true"
            aria-label={label("সহায়িকা AI সহায়তা", "Sohayika AI Support Assistant")}
            data-testid="ai-chat-drawer"
          >
            <header className="ai-drawer-head">
              <div>
                <h3>{label("সহায়িকা — AI সহায়তা", "Sohayika — AI Assistant")}</h3>
                <p className="ai-drawer-subtitle">
                  {label(
                    "৪৭ সেবা, আবেদন ট্র্যাক, ফরম গাইড · কেবল তথ্য পাঠযোগ্য",
                    "47 services, tracking, form guide · Read-only",
                  )}
                </p>
              </div>
              <button
                type="button"
                className="ai-drawer-close"
                aria-label={label("বন্ধ করুন", "Close")}
                onClick={() => setOpen(false)}
              >
                ✕
              </button>
            </header>

            <div className="ai-drawer-body" ref={bodyRef}>
              {statusLoading && (
                <p style={{ margin: 0, fontSize: 13, color: "#475569" }}>
                  {label("AI সহায়ক প্রস্তুত হচ্ছে...", "Checking AI assistant availability...")}
                </p>
              )}

              {aiAvailable === false && (
                <div className="ai-status-banner" role="status" data-testid="ai-disabled-notice">
                  <strong>{label("AI চ্যাট বন্ধ আছে", "AI chat is turned off")}</strong>
                  <p style={{ margin: "6px 0 8px" }}>{disabledMessage}</p>
                  {authenticated && onNavigatePage ? (
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => {
                        setOpen(false);
                        onNavigatePage(role === "owner" ? "support" : "emergency");
                      }}
                    >
                      {label("হেল্পডেস্ক টিকেট খুলুন", "Open Helpdesk Tickets")}
                    </button>
                  ) : (
                    <a className="button secondary" href="/help">
                      {label("সাধারণ জিজ্ঞাসা ও সহায়তা", "Help & FAQ")}
                    </a>
                  )}
                </div>
              )}

              {aiAvailable && messages.length === 0 && (
                <>
                  <div className="ai-bubble assistant">
                    {label(
                      "আসসালামু আলাইকুম! আমি সহায়িকা। ৪৭টি সেবার ফি ও কাগজপত্র, আবেদনের বর্তমান অবস্থা, ফরমের কোন ঘরে কী লিখতে হবে বা ইউনিয়ন অফিসের সময়সূচি—কোন বিষয়টা নিয়ে জানতে চান বলুন, আমি সহজ করে বুঝিয়ে দিচ্ছি।",
                      "Hello! I'm Sohayika. Ask me about any of the 47 certificates (fees, documents, days), track an application reference, step-by-step form guidance, or union office hours.",
                    )}
                  </div>
                  <div className="ai-quick-chips">
                    {starterChips.map((chip) => (
                      <button
                        key={chip}
                        type="button"
                        className="ai-quick-chip"
                        onClick={() => void sendPrompt(chip)}
                      >
                        {chip}
                      </button>
                    ))}
                  </div>
                </>
              )}

              {messages.map((m) => (
                <div key={m.id} className={`ai-bubble ${m.sender}`}>
                  {m.content}
                </div>
              ))}

              {sending && (
                <div className="ai-bubble assistant" style={{ color: "#475569" }}>
                  {label("সহায়িকা লিখছেন…", "Typing reply…")}
                </div>
              )}

              {ticketSuccessNo && (
                <div className="ai-status-banner" style={{ background: "#ecfdf5", borderColor: "#6ee7b7", color: "#065f46" }}>
                  {label(
                    `টিকেট #${ticketSuccessNo} সফলভাবে জমা হয়েছে।`,
                    `Ticket #${ticketSuccessNo} submitted.`,
                  )}
                </div>
              )}

              {ticketForm && (
                <form
                  className="ai-ticket-card"
                  data-testid="ai-ticket-form"
                  onSubmit={(e) => void submitEscalationTicket(e)}
                >
                  <strong>
                    {label("হেল্পডেস্ক টিকেট খুলুন (অ্যাডমিন দেখবেন)", "Open Helpdesk Ticket")}
                  </strong>
                  <input
                    type="text"
                    required
                    minLength={3}
                    maxLength={160}
                    placeholder={label("বিষয় লিখুন", "Subject")}
                    value={ticketForm.subject}
                    onChange={(e) => setTicketForm({ ...ticketForm, subject: e.target.value })}
                  />
                  <select
                    value={ticketForm.category}
                    onChange={(e) =>
                      setTicketForm({
                        ...ticketForm,
                        category: e.target.value as SuggestedTicket["category"],
                      })
                    }
                  >
                    <option value="certificate">{label("সনদ / আবেদন", "Certificate")}</option>
                    <option value="payment">{label("পেমেন্ট / ফি", "Payment")}</option>
                    <option value="account">{label("অ্যাকাউন্ট / লগইন", "Account")}</option>
                    <option value="technical">{label("প্রযুক্তিগত সমস্যা", "Technical")}</option>
                    <option value="other">{label("অন্যান্য", "Other")}</option>
                  </select>
                  <textarea
                    rows={3}
                    required
                    minLength={5}
                    maxLength={2000}
                    placeholder={label("সমস্যার বিস্তারিত লিখুন...", "Describe your issue...")}
                    value={ticketForm.message}
                    onChange={(e) => setTicketForm({ ...ticketForm, message: e.target.value })}
                  />
                  <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => setTicketForm(null)}
                    >
                      {label("বাতিল", "Cancel")}
                    </button>
                    <button type="submit" disabled={ticketBusy} data-testid="ai-ticket-submit-btn">
                      {ticketBusy ? label("জমা হচ্ছে…", "Submitting…") : label("টিকেট পাঠান", "Submit Ticket")}
                    </button>
                  </div>
                </form>
              )}

              {error && (
                <p className="error" role="alert" style={{ margin: 0, fontSize: 13 }}>
                  {error}
                </p>
              )}
            </div>

            <footer className="ai-drawer-foot">
              <form
                className="ai-input-row"
                onSubmit={(e) => {
                  e.preventDefault();
                  void sendPrompt();
                }}
              >
                <textarea
                  rows={2}
                  data-testid="ai-chat-input"
                  disabled={!aiAvailable || sending}
                  placeholder={
                    aiAvailable
                      ? label("আপনার প্রশ্ন সহজ বাংলায় লিখুন...", "Ask your question in Bangla or English...")
                      : label("AI কী কনফিগার করা নেই", "AI key not configured")
                  }
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      void sendPrompt();
                    }
                  }}
                />
                <button
                  type="submit"
                  data-testid="ai-chat-send-btn"
                  disabled={!aiAvailable || sending || !input.trim()}
                >
                  {label("পাঠান", "Send")}
                </button>
              </form>
              <div className="ai-foot-meta">
                <span>
                  {label(
                    "নিরাপত্তা: সহায়িকা কেবল পড়তে পারে — পাসওয়ার্ড দেবেন না।",
                    "Read-only helper — never share passwords or OTP.",
                  )}
                </span>
                {authenticated && (
                  <button
                    type="button"
                    className="ai-foot-link"
                    data-testid="ai-open-ticket-btn"
                    onClick={() =>
                      setTicketForm({
                        subject: "",
                        category: "other",
                        message: input.trim() || "",
                      })
                    }
                  >
                    {label("হেল্পডেস্ক টিকেট খুলুন", "Create ticket")}
                  </button>
                )}
              </div>
            </footer>
          </section>
        </div>
      )}
    </>
  );
}
