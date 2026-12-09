import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "./api.js";
import { choose, useLanguage } from "./i18n.js";
import { navigate } from "./navigate.js";
import { measureImageClarity } from "./image-clarity.js";
import { localDigits } from "./ui/fmt.js";
import { useModalFocusTrap } from "./ui/useModalFocusTrap.js";

/** E13: internal markers and reasoning blocks never reach the screen. */
export function cleanAssistantText(raw: unknown): string {
  return String(raw ?? "")
    .replace(/<think>[\s\S]*?(<\/think>|$)/gi, "")
    .replace(/\[\[[^\]]*\]\]/g, "")
    .replace(/GROUNDED_CONTEXT|USER_MEMORY/g, "")
    .trim();
}
import "./ai-assistant.css";

interface AiSourceBadge {
  kind: string;
  labelBn: string;
  labelEn: string;
}

type AiReplyCard =
  | {
      type: "verify";
      valid: boolean;
      lookupNumber: string;
      kind: "certificate" | "application";
      status: string;
      serviceNo?: number;
      serviceBn?: string;
      serviceEn?: string;
      officeBn?: string;
      officeEn?: string;
      issuedAt?: string | null;
      createdAt?: string | null;
      maskedApplicant?: string | null;
      demo?: boolean;
    }
  | {
      type: "fee";
      serviceNo: number;
      serviceBn: string;
      serviceEn: string;
      officeBn?: string;
      officeEn?: string;
      bnTotalBdt: number;
      enTotalBdt: number;
      bilingualTotalBdt: number;
      statutoryBdt: number;
      processingBdt: number;
      emergencySurchargeBdt: number;
      digitalCopyFeeBdt: number;
      officeCollectionFeeBdt: number;
      charterDays: number | null;
      platformBnBdt?: number;
      platformEnBdt?: number;
      platformBilingualBdt?: number;
      platformLabelBn?: string;
      platformLabelEn?: string;
      platformEnabled?: boolean;
      officeCreditLabelBn?: string;
      officeCreditLabelEn?: string;
      officeCredits?: number;
    }
  | {
      type: "steps";
      serviceNo?: number;
      titleBn: string;
      titleEn: string;
      stepsBn: string[];
      stepsEn: string[];
      requiredDocs: Array<{ bn: string; en: string; uploaded?: boolean; scanState?: string }>;
      requiredDocsCount?: number;
      eligible?: boolean;
      action?: {
        labelBn: string;
        labelEn: string;
        path: string;
        workspacePage?: string;
        serviceNo?: number;
      };
    }
  | {
      type: "offices";
      query: string;
      offices: Array<{
        slug: string;
        nameBn: string;
        nameEn: string;
        division: string;
        district: string;
        upazila: string;
        officeType: string;
        hoursBn: string;
        hoursEn: string;
      }>;
      action: { labelBn: string; labelEn: string; path: string };
    }
  | {
      type: "report";
      scope: "admin" | "owner";
      titleBn: string;
      titleEn: string;
      metrics: Array<{ labelBn: string; labelEn: string; value: string }>;
      generatedAt: string;
    };

interface AiConfidenceMeta {
  level: "high" | "medium" | "low" | "unresolved";
  score: number;
  labelBn: string;
  labelEn: string;
}

interface AiContactAction {
  kind: "call" | "email" | "offices" | "verify";
  labelBn: string;
  labelEn: string;
  href: string;
  value?: string;
}

interface ChatMsg {
  id: string;
  sender: "user" | "assistant";
  content: string;
  cards?: AiReplyCard[];
  sources?: AiSourceBadge[];
  confidence?: AiConfidenceMeta;
  contactActions?: AiContactAction[];
  /** Part 1 G21: a failed turn keeps its question for a one-tap retry. */
  retry?: { message: string; ref: string | null };
  /** Part A #1: services to choose from when the question was ambiguous. */
  /** Reply language of THIS message — card/chip labels match it, not UI. */
  replyLanguageMode?: "bn" | "en" | "banglish";
  suggestions?: Array<{ serviceNo: number; labelBn: string; labelEn: string; message: string }>;
  clarityReport?: {
    issues?: string[];
    pixelChecked?: boolean;
    reading?:
      | { available: true; textBn: string; answeredBy: string }
      | { available: false; reasonBn: string; reasonEn: string };
    clear: boolean;
    width: number | null;
    height: number | null;
    sizeBytes: number;
    score: number;
    verdictBn: string;
    verdictEn: string;
    tipsBn: string[];
    tipsEn: string[];
  };
}

interface StatusNotif {
  reference: string | null;
  serviceNo: number;
  serviceBn: string;
  serviceEn: string;
  state: string;
  updatedAt: string;
}

interface Props {
  authenticated: boolean;
  role?: string;
  surface?: string;
  serviceNo?: number;
  currentPath?: string;
  onNavigatePage?: (page: string) => void;
}

function readCookie(name: string): string | null {
  if (typeof document === "undefined") return null;
  const target = `${name}=`;
  for (const part of document.cookie.split(";")) {
    const trimmed = part.trim();
    if (trimmed.startsWith(target)) {
      return decodeURIComponent(trimmed.slice(target.length));
    }
  }
  return null;
}

function writeCookie(name: string, value: string, maxAgeSeconds = 2592000): void {
  if (typeof document === "undefined") return;
  const secure = typeof location !== "undefined" && location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=${maxAgeSeconds}; SameSite=Lax${secure}`;
}

function readExistingGuestDeviceId(): string | null {
  const existing = readCookie("astra_ai_device");
  if (existing && /^[A-Za-z0-9_-]{12,120}$/.test(existing)) return existing;
  return null;
}

function getOrCreateAiDeviceId(): string {
  const existing = readExistingGuestDeviceId();
  if (existing) return existing;
  const generated =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? `dev_${crypto.randomUUID().replace(/-/g, "")}`
      : `dev_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
  writeCookie("astra_ai_device", generated);
  return generated;
}

export function AiAssistantWidget({ authenticated, role = "public", surface = "portal", serviceNo, currentPath, onNavigatePage }: Props) {
  const [language] = useLanguage();
  const bn = language === "bn";
  const lbl = (bnText: string, enText: string) => choose({ bn: bnText, en: enText });

  const [open, setOpen] = useState(false);
  const drawerRef = useRef<HTMLDivElement>(null);
  // R30 (BUG-8a): a stable onClose identity — the trap hook no longer
  // depends on the callback at all, but a stable reference also stops
  // the drawer subtree re-rendering on every parent render.
  const closeDrawer = useCallback(() => setOpen(false), []);
  useModalFocusTrap(open, drawerRef, closeDrawer);
  // R30 (BUG-8c/d): the chat input owns focus — on open, and again
  // after every send completes, so type → Enter → type works with no
  // mouse. The textarea also carries data-autofocus, which the trap
  // hook honours for its initial focus.
  const inputRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);
  const [theme, setTheme] = useState<"light" | "dark">(() =>
    readCookie("astra_ai_theme") === "dark" ? "dark" : "light",
  );
  const [autoSpeak, setAutoSpeak] = useState(false);
  // Part A2 (Md add-on): a hands-free voice conversation — speak, the
  // assistant answers aloud, then listens again. Mic denied → text fallback.
  const [voiceMode, setVoiceMode] = useState(false);
  const voiceModeRef = useRef(false);
  useEffect(() => {
    voiceModeRef.current = voiceMode;
  }, [voiceMode]);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [listening, setListening] = useState(false);

  const [statusLoading, setStatusLoading] = useState(true);
  const [aiAvailable, setAiAvailable] = useState(false);
  const [disabledReason, setDisabledReason] = useState("");
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [notifications, setNotifications] = useState<StatusNotif[]>([]);
  const [memoryName, setMemoryName] = useState<string | undefined>(undefined);

  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [docChecking, setDocChecking] = useState(false);
  const [errorBanner, setErrorBanner] = useState("");

  const [showTicketForm, setShowTicketForm] = useState(false);
  const [ticketSubject, setTicketSubject] = useState("");
  const [ticketCategory, setTicketCategory] = useState<"certificate" | "payment" | "account" | "technical" | "other">("certificate");
  const [ticketMessage, setTicketMessage] = useState("");
  const [ticketSubmitting, setTicketSubmitting] = useState(false);
  const [ticketCreatedNo, setTicketCreatedNo] = useState("");

  const deviceId = useMemo(
    () => (authenticated ? readExistingGuestDeviceId() : open ? getOrCreateAiDeviceId() : readExistingGuestDeviceId()),
    [authenticated, open],
  );
  const bodyEndRef = useRef<HTMLDivElement | null>(null);
  const docInputRef = useRef<HTMLInputElement | null>(null);
  const voiceRecRef = useRef<any>(null);

  const hasSpeechRec =
    typeof window !== "undefined" && Boolean((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);
  const hasSpeechSynth = typeof window !== "undefined" && "speechSynthesis" in window;

  useEffect(() => {
    if (theme === "dark") {
      writeCookie("astra_ai_theme", "dark");
    } else if (readCookie("astra_ai_theme")) {
      writeCookie("astra_ai_theme", "light", 0);
    }
  }, [theme]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setStatusLoading(true);
      try {
        const st = await api<any>("/ai/status");
        if (cancelled) return;
        setAiAvailable(Boolean(st.available));
        if (!st.available) {
          setDisabledReason(
            bn
              ? st.messageBn || "AI সহায়ক বর্তমানে কনফিগার করা নেই (AI_PROVIDER / AI_API_KEY অনুপস্থিত)।"
              : st.messageEn || "AI Assistant is currently offline (AI_PROVIDER / AI_API_KEY unset).",
          );
        } else {
          setDisabledReason("");
        }
      } catch {
        if (!cancelled) {
          setAiAvailable(false);
          setDisabledReason(lbl("AI স্ট্যাটাস যাচাই করা যায়নি।", "Could not check AI availability."));
        }
      } finally {
        if (!cancelled) setStatusLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [bn]);

  // Load persisted encrypted chat history & claim guest history cleanly on login
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    (async () => {
      try {
        if (authenticated) {
          if (deviceId) {
            await api("/ai/claim-guest", "POST", { deviceId }).catch(() => null);
            writeCookie("astra_ai_device", "", 0);
          }
          const hist = await api<any>("/ai/history");
          if (cancelled) return;
          if (hist?.session?.id) setSessionId(hist.session.id);
          if (Array.isArray(hist?.messages)) {
            setMessages(
              hist.messages.map((m: any) => ({
                id: m.id,
                sender: m.sender,
                content: m.content,
                cards: Array.isArray(m.contextJson?.cards) ? m.contextJson.cards : undefined,
                sources: Array.isArray(m.contextJson?.sources) ? m.contextJson.sources : undefined,
              })),
            );
          }
          if (Array.isArray(hist?.notifications)) setNotifications(hist.notifications);
          if (hist?.memory?.preferredName) setMemoryName(hist.memory.preferredName);
        } else {
          const activeDev = deviceId || getOrCreateAiDeviceId();
          const hist = await api<any>(`/ai/public/history?deviceId=${encodeURIComponent(activeDev)}`);
          if (cancelled) return;
          if (hist?.session?.id) setSessionId(hist.session.id);
          if (Array.isArray(hist?.messages)) {
            setMessages(
              hist.messages.map((m: any) => ({
                id: m.id,
                sender: m.sender,
                content: m.content,
                cards: Array.isArray(m.contextJson?.cards) ? m.contextJson.cards : undefined,
                sources: Array.isArray(m.contextJson?.sources) ? m.contextJson.sources : undefined,
              })),
            );
          }
          setNotifications([]);
          if (hist?.memory?.preferredName) setMemoryName(hist.memory.preferredName);
        }
      } catch {
        // non-blocking history fetch
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, authenticated, deviceId]);

  useEffect(() => {
    if (open) {
      bodyEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages, sending, open]);

  function speakText(msgId: string, text: string) {
    if (!hasSpeechSynth) return;
    try {
      window.speechSynthesis.cancel();
      if (speakingId === msgId) {
        setSpeakingId(null);
        return;
      }
      const utt = new SpeechSynthesisUtterance(text);
      utt.lang = bn ? "bn-BD" : "en-US";
      // Prefer an installed Bangla voice when the browser has one.
      const voice = window.speechSynthesis
        .getVoices()
        .find((v) => v.lang?.toLowerCase().startsWith(bn ? "bn" : "en"));
      if (voice) utt.voice = voice;
      utt.rate = 0.98;
      utt.onend = () => {
        setSpeakingId(null);
        // Voice conversation: after the spoken answer, listen for the next question.
        if (voiceModeRef.current) window.setTimeout(() => startListening(true), 250);
      };
      utt.onerror = () => setSpeakingId(null);
      setSpeakingId(msgId);
      window.speechSynthesis.speak(utt);
    } catch {
      setSpeakingId(null);
    }
  }

  function toggleVoiceInput() {
    if (!hasSpeechRec) return;
    if (listening && voiceRecRef.current) {
      try {
        voiceRecRef.current.stop();
      } catch {
        // ignore
      }
      setListening(false);
      return;
    }
    startListening(false);
  }

  function startListening(conversation: boolean) {
    const RecCtor = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!RecCtor) return;
    const rec = new RecCtor();
    rec.lang = bn ? "bn-BD" : "en-US";
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = (evt: any) => {
      const spoken = String(evt?.results?.[0]?.[0]?.transcript ?? "").trim();
      setListening(false);
      if (!spoken) return;
      // In a voice conversation the question is sent at once (same security
      // rules as typed text — it goes through the same chat endpoint).
      if (conversation && voiceModeRef.current) void sendMessage(spoken, true);
      else setInput((prev) => (prev ? `${prev} ${spoken}` : spoken));
    };
    rec.onerror = (evt: any) => {
      setListening(false);
      if (evt?.error === "not-allowed" || evt?.error === "service-not-allowed" || evt?.error === "audio-capture") {
        setVoiceMode(false);
        setErrorBanner(
          lbl(
            "মাইক্রোফোন ব্যবহারের অনুমতি পাওয়া যায়নি — লিখে প্রশ্ন করুন, আমি উত্তর দেব।",
            "Microphone access was not allowed — type your question and I will answer.",
          ),
        );
      }
    };
    rec.onend = () => setListening(false);
    voiceRecRef.current = rec;
    setListening(true);
    try {
      rec.start();
    } catch {
      setListening(false);
    }
  }

  function toggleVoiceConversation() {
    if (!hasSpeechRec) return;
    if (voiceMode) {
      setVoiceMode(false);
      try {
        voiceRecRef.current?.stop();
        window.speechSynthesis?.cancel();
      } catch {
        // ignore
      }
      return;
    }
    setVoiceMode(true);
    voiceModeRef.current = true;
    startListening(true);
  }

  function handleActionNavigation(action: NonNullable<Extract<AiReplyCard, { type: "steps" }>["action"]> | { path: string; workspacePage?: string; serviceNo?: number }) {
    if (authenticated && action.workspacePage) {
      if (onNavigatePage) {
        onNavigatePage(action.workspacePage);
      } else {
        window.location.hash = `#/${action.workspacePage}`;
      }
      setOpen(false);
      return;
    }
    if (action.path.startsWith("#")) {
      window.location.hash = action.path;
      setOpen(false);
      return;
    }
    navigate(action.path);
    setOpen(false);
  }

  // Part 1 (5 Dec): never drop a question. A send while a reply is pending is
  // queued; a send that failed keeps its question for a one-tap retry and is
  // carried to the next send so the assistant answers it too.
  const queuedRef = useRef<string[]>([]);
  const unansweredRef = useRef<string | null>(null);
  const freshNextRef = useRef(false);
  async function sendMessage(overrideText?: string, fromVoice = false) {
    const trimmed = (overrideText ?? input).trim();
    if (!trimmed || !aiAvailable) return;
    if (sending) {
      queuedRef.current.push(trimmed);
      if (!overrideText) setInput("");
      setMessages((prev) => [...prev, { id: "u_q_" + Date.now(), sender: "user", content: trimmed }]);
      return;
    }
    setErrorBanner("");
    setTicketCreatedNo("");
    if (!overrideText) setInput("");

    const tempUserId = `u_${Date.now()}`;
    setMessages((prev) => [...prev, { id: tempUserId, sender: "user", content: trimmed }]);
    setSending(true);

    try {
      const endpoint = authenticated ? "/ai/chat" : "/ai/public/chat";
      const activeDev = deviceId || (!authenticated ? getOrCreateAiDeviceId() : undefined);
      const surf = serviceNo ? `${surface}:svc-${serviceNo}` : currentPath ? `${surface}:${currentPath}` : surface;
      const unanswered = unansweredRef.current && unansweredRef.current !== trimmed ? unansweredRef.current : null;
      const fresh = freshNextRef.current;
      const res = await api<any>(endpoint, "POST", {
        ...(sessionId && !fresh ? { sessionId } : {}),
        ...(activeDev ? { deviceId: activeDev } : {}),
        message: trimmed,
        surface: surf,
        language,
        ...(fresh ? { newSession: true } : {}),
        ...(unanswered ? { unansweredQuestion: unanswered } : {}),
      });
      freshNextRef.current = false;
      unansweredRef.current = res.failed ? trimmed : null;
      if (res.sessionId) setSessionId(res.sessionId);
      if (Array.isArray(res.notifications)) setNotifications(res.notifications);
      if (res.memorySummary?.preferredName) setMemoryName(res.memorySummary.preferredName);

      const botId = `a_${Date.now()}`;
      const botMsg: ChatMsg = {
        id: botId,
        sender: "assistant",
        // E13: defence in depth — internal markers never reach the screen.
        content: cleanAssistantText(res.reply),
        retry: res.failed ? { message: res.retryMessage ?? trimmed, ref: res.errorRef ?? null } : undefined,
        cards: Array.isArray(res.cards) ? res.cards : undefined,
        sources: Array.isArray(res.sources) ? res.sources.slice(0, 3) : undefined,
        confidence: res.confidence ?? undefined,
        contactActions: Array.isArray(res.contactActions) ? res.contactActions.slice(0, 3) : undefined,
        replyLanguageMode: res.replyLanguageMode ?? undefined,
        suggestions: Array.isArray(res.suggestions) && res.suggestions.length ? res.suggestions : undefined,
      };
      setMessages((prev) => [...prev, botMsg]);

      if (autoSpeak || (fromVoice && voiceModeRef.current)) {
        speakText(botId, res.reply);
      }

      if (res.escalationSuggested) {
        setShowTicketForm(true);
        setTicketCategory(res.suggestedTicketCategory || "other");
        setTicketSubject(res.suggestedTicketSubject || lbl("সহায়তা অনুরোধ", "Support Request"));
        if (!ticketMessage) {
          setTicketMessage(trimmed);
        }
      }
    } catch (e: any) {
      // G21: a friendly message in the conversation, the question kept for retry.
      unansweredRef.current = trimmed;
      setMessages((prev) => [
        ...prev,
        {
          id: "a_err_" + Date.now(),
          sender: "assistant",
          // Md never-error rule: even a network failure answers like a
          // human assistant, never a "sorry/problem/connection" surface.
          content: lbl(
            "এটা নিয়ে আমি এখনই নিশ্চিত করে বলতে পারছি না — ভুল তথ্য দিতে চাই না। তবে ইউনিয়ন পরিষদের ৪৭টি সেবার ফি, কাগজপত্র আর আবেদনের অবস্থা নিয়ে আমি সাহায্য করতে পারি। কোন সেবাটা নিয়ে জানতে চান বলুন?",
            "I can't say that for sure right now, and I don't want to give you wrong information. I can help with the fees, documents and application status of the 47 Union Parishad services though — which service would you like to know about?",
          ),
        },
      ]);
    } finally {
      setSending(false);
      // R30 (BUG-8d): focus returns to the input the moment the reply
      // lands, so the next question starts typing with no mouse. The
      // queued follow-up (50ms) sends from the queue, not the input.
      inputRef.current?.focus();
      const next = queuedRef.current.shift();
      if (next) window.setTimeout(() => void sendMessage(next), 50);
    }
  }

  async function handleDocumentFileCheck(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setDocChecking(true);
    setErrorBanner("");
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = () => reject(new Error("File read failed"));
        reader.readAsDataURL(file);
      });
      // Part A #6: blur / dark / crop measured on a canvas in this browser.
      const pixelMetrics = await measureImageClarity(file);
      const endpoint = authenticated ? "/ai/check-document" : "/ai/public/check-document";
      const activeDev = deviceId || (!authenticated ? getOrCreateAiDeviceId() : undefined);
      const report = await api<any>(endpoint, "POST", {
        ...(pixelMetrics ? { pixelMetrics } : {}),
        imageDataUrl: dataUrl,
        documentLabel: file.name,
        ...(activeDev ? { deviceId: activeDev } : {}),
        language,
      });
      setMessages((prev) => [
        ...prev,
        { id: `u_doc_${Date.now()}`, sender: "user", content: lbl(`ছবি/নথি যাচাই: ${file.name}`, `Document check: ${file.name}`) },
        {
          id: `a_doc_${Date.now()}`,
          sender: "assistant",
          content: bn ? report.verdictBn : report.verdictEn,
          clarityReport: report,
          sources: [{ kind: "in_memory_check", labelBn: "ইন-মেমোরি ছবি/NID মান যাচাই", labelEn: "In-Memory Clarity Check" }],
        },
      ]);
    } catch (err: any) {
      setErrorBanner(err?.message || lbl("ছবি যাচাই করা যায়নি।", "Could not inspect document."));
    } finally {
      setDocChecking(false);
    }
  }

  async function submitTicket(e: React.FormEvent) {
    e.preventDefault();
    if (!authenticated) {
      setErrorBanner(lbl("হেল্পডেস্ক টিকেট পাঠাতে অনুগ্রহ করে আগে লগইন করুন।", "Please sign in first to submit a helpdesk ticket."));
      return;
    }
    if (!ticketSubject.trim() || ticketMessage.trim().length < 5) return;
    setTicketSubmitting(true);
    setErrorBanner("");
    try {
      const res = await api<any>("/ai/escalate", "POST", {
        ...(sessionId ? { sessionId } : {}),
        subject: ticketSubject.trim(),
        category: ticketCategory,
        message: ticketMessage.trim(),
        priority: "normal",
      });
      const tNo = res?.ticket?.ticketNo || "";
      setTicketCreatedNo(tNo);
      setShowTicketForm(false);
      setTicketMessage("");
    } catch (err: any) {
      setErrorBanner(err?.message || lbl("টিকেট পাঠানো যায়নি।", "Failed to submit ticket."));
    } finally {
      setTicketSubmitting(false);
    }
  }

  const quickChips = useMemo(() => {
    if (role === "owner") {
      return [
        lbl("ওনার রিপোর্ট — মোট আবেদন ও আয় কত?", "Owner report: total applications & revenue"),
        lbl("ফি কত?", "How much is the fee?"),
        lbl("কাগজপত্র কী লাগবে?", "What documents are required?"),
        lbl("স্ট্যাটাস জানতে চাই", "Check application status"),
      ];
    }
    if (["admin", "approver", "reviewer", "staff", "finance"].includes(role)) {
      return [
        lbl("আজকের পেন্ডিং ও দৈনিক অফিস রিপোর্ট দিন", "Show today's pending & daily office report"),
        lbl("ওয়ারিশ সনদের ফি কত?", "Warish certificate fee?"),
        lbl("কাগজপত্র কী লাগবে?", "Required documents?"),
        lbl("স্ট্যাটাস জানতে চাই", "Track application status"),
      ];
    }
    return [
      lbl("ফি কত?", "How much is the fee?"),
      lbl("কাগজপত্র কী লাগবে?", "What documents are needed?"),
      lbl("স্ট্যাটাস জানতে চাই", "Check my status"),
    ];
  }, [role, language]);

  return (
    <>
      <button
        type="button"
        className="ai-chat-launcher"
        data-testid="ai-chat-launcher-btn"
        aria-label={lbl("সহায়িকা AI চ্যাট", "Sohayika AI Assistant")}
        onClick={() => setOpen((v) => !v)}
      >
        <span>💬</span>
        <span>{lbl("সহায়িকা AI", "Sohayika AI")}</span>
        <span className="ai-chat-badge">24/7</span>
      </button>

      {open && (
        <div
          ref={drawerRef}
          role="dialog"
          aria-modal="true"
          className="ai-chat-drawer"
          data-testid="ai-chat-drawer"
          data-theme={theme}
          aria-label={lbl("সহায়িকা AI সাপোর্ট চ্যাট", "Sohayika AI Support Chat")}
        >
          <div className="ai-chat-header">
            <div style={{ minWidth: 0, flex: "1 1 auto" }}>
              <div className="ai-chat-header-title">
                {lbl("সহায়িকা", "Sohayika")}
              </div>
              {/* Part 2 E1: an honest one-line identity with an online dot. */}
              <div className="ai-chat-header-sub">
                <span className="ai-online-dot" aria-hidden="true" />
                {memoryName
                  ? lbl(`AI সহকারী — মানুষ নই · স্বাগতম ${memoryName}`, `AI assistant — not a person · Welcome ${memoryName}`)
                  : lbl("AI সহকারী — মানুষ নই · ৪৭টি সেবা, ফি ও সনদ যাচাই", "AI assistant — not a person · 47 services, fees & verification")}
              </div>
            </div>
            <div className="ai-header-actions" style={{ flex: "0 0 auto" }}>
              <button
                type="button"
                className="ai-icon-btn"
                data-testid="ai-theme-toggle-btn"
                title={lbl("থিম পরিবর্তন করুন", "Toggle light/dark theme")}
                aria-label={lbl("থিম পরিবর্তন করুন", "Toggle light/dark theme")}
                onClick={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
              >
                {theme === "dark" ? "☀️" : "🌙"}
              </button>
              {hasSpeechSynth && (
                <button
                  type="button"
                  className="ai-icon-btn"
                  data-testid="ai-voice-auto-btn"
                  title={lbl("স্বয়ংক্রিয় ভয়েস উত্তর", "Auto-speak answers")}
                  aria-label={lbl("স্বয়ংক্রিয় ভয়েস উত্তর", "Auto-speak answers")}
                  onClick={() => setAutoSpeak((v) => !v)}
                >
                  {autoSpeak ? "🔊" : "🔇"}
                </button>
              )}
              <button
                type="button"
                className="ai-icon-btn"
                data-testid="ai-new-chat-btn"
                onClick={() => {
                  // C7: the next message starts a truly fresh conversation on the server too.
                  freshNextRef.current = true;
                  unansweredRef.current = null;
                  queuedRef.current = [];
                  setSessionId(null);
                  setMessages([]);
                  setShowTicketForm(false);
                  setErrorBanner("");
                }}
              >
                {lbl("নতুন", "New")}
              </button>
              <button
                type="button"
                className="ai-icon-btn"
                aria-label={lbl("বন্ধ করুন", "Close")}
                onClick={() => setOpen(false)}
              >
                ✕
              </button>
            </div>
          </div>

          {authenticated && notifications.length > 0 && (
            <div className="ai-proactive-notif" data-testid="ai-proactive-notifications">
              {notifications.slice(0, 2).map((n, idx) => (
                <div className="ai-notif-pill" key={`${n.reference || n.serviceNo}_${idx}`}>
                  <span>
                    🔔 <strong>{bn ? n.serviceBn : n.serviceEn}</strong> ({n.reference || `#${n.serviceNo}`})
                  </span>
                  <span>{n.state}</span>
                </div>
              ))}
            </div>
          )}

          {!statusLoading && !aiAvailable && (
            <div className="ai-status-banner error" data-testid="ai-disabled-notice">
              {disabledReason}
            </div>
          )}

          {errorBanner && (
            <div className="ai-status-banner error" role="alert">
              {errorBanner}
            </div>
          )}

          {ticketCreatedNo && (
            <div className="ai-status-banner success">
              {lbl(
                `হেল্পডেস্ক টিকেট #${ticketCreatedNo} সফলভাবে জমা হয়েছে (চ্যাটের কথোপকথনসহ)। আপনার অফিস অ্যাডমিন শীঘ্রই উত্তর দেবেন।`,
                `Helpdesk ticket #${ticketCreatedNo} submitted with chat transcript. Your union office will respond soon.`,
              )}
            </div>
          )}

          <div className="ai-chat-body">
            {messages.length === 0 && (
              <div className="ai-msg assistant">
                {memoryName
                  ? lbl(
                      `আসসালামু আলাইকুম ${memoryName}! আবার কথা বলে ভালো লাগলো। আজ কোন সনদ, ফি হিসাব, সনদ যাচাই বা ফরম পূরণে আপনাকে সাহায্য করতে পারি?`,
                      `Hello ${memoryName}, welcome back! How can I assist you with certificates, fees, verification, or forms today?`,
                    )
                  : lbl(
                      "আসসালামু আলাইকুম! আমি আপনার ইউনিয়ন পরিষদ ডিজিটাল সেবার সহায়ক। বাংলা, বাংলিশ বা ইংরেজিতে যেকোনো প্রশ্ন করুন — আমি ফি হিসাব, প্রয়োজনীয় কাগজপত্র, সনদ/আবেদন যাচাই ও ধাপে ধাপে ফরম পূরণে সাহায্য করতে পারি।",
                      "Hello! I am your Union Parishad support assistant. Ask in Bangla, Banglish, or English about service fees, required documents, verification, or application steps.",
                    )}
              </div>
            )}

            {messages.map((m) => { const mbn = m.replyLanguageMode ? m.replyLanguageMode === "bn" : bn; return (
              <div key={m.id} className={`ai-msg ${m.sender}${m.retry ? " failed" : ""}`}>
                <div>{m.content}</div>

                {m.clarityReport && (
                  <div
                    className={`ai-card ${m.clarityReport.clear ? "valid" : "invalid"}`}
                    data-testid="ai-card-clarity"
                    style={{ marginTop: 8 }}
                  >
                    <div className="ai-card-head">
                      <span>{lbl("ছবি/NID ক্লিয়ারিটি স্কোর", "Document Clarity Score")}</span>
                      <strong>{m.clarityReport.score}/100</strong>
                    </div>
                    {m.clarityReport.width && m.clarityReport.height && (
                      <div>
                        {m.clarityReport.width}×{m.clarityReport.height}px · {Math.round(m.clarityReport.sizeBytes / 1024)} KB
                      </div>
                    )}
                    <ul style={{ margin: "4px 0 0 16px", padding: 0 }}>
                      {(mbn ? m.clarityReport.tipsBn : m.clarityReport.tipsEn).map((t, i) => (
                        <li key={i}>{t}</li>
                      ))}
                    </ul>
                    {m.clarityReport.reading ? (
                      <div className="ai-doc-reading" data-testid="ai-doc-reading">
                        {m.clarityReport.reading.available ? (
                          <>
                            <strong>{lbl("ছবিতে যা পড়া গেল", "What the image shows")}</strong>
                            <p style={{ whiteSpace: "pre-wrap", margin: "4px 0" }}>{m.clarityReport.reading.textBn}</p>
                            <small>{m.clarityReport.reading.answeredBy}</small>
                          </>
                        ) : (
                          <small>{mbn ? m.clarityReport.reading.reasonBn : m.clarityReport.reading.reasonEn}</small>
                        )}
                      </div>
                    ) : null}
                    <small>{lbl("ফাইলটি কোথাও সংরক্ষণ করা হয়নি।", "The file was not saved anywhere.")}</small>
                  </div>
                )}

                {m.retry && (
                  <div className="ai-retry" data-testid="ai-retry">
                    <button type="button" className="ai-chip-btn" disabled={sending} onClick={() => void sendMessage(m.retry!.message)}>
                      {lbl("আবার পাঠান", "Send again")}
                    </button>
                    {m.retry.ref ? <small className="ai-ref">ref {m.retry.ref}</small> : null}
                  </div>
                )}

                {m.suggestions && m.suggestions.length > 0 && (
                  <div className="ai-quick-replies" data-testid="ai-clarify-chips">
                    {m.suggestions.map((sg) => (
                      <button key={sg.serviceNo} type="button" className="ai-chip-btn" onClick={() => void sendMessage(sg.message)}>
                        {mbn ? sg.labelBn : sg.labelEn}
                      </button>
                    ))}
                  </div>
                )}

                {m.cards && m.cards.length > 0 && (
                  <div className="ai-cards-stack">
                    {m.cards.map((card, cIdx) => {
                      if (card.type === "verify") {
                        return (
                          <div
                            key={cIdx}
                            className={`ai-card ${card.valid ? "valid" : "invalid"}`}
                            data-testid="ai-card-verify"
                          >
                            <div className="ai-card-head">
                              <span>
                                {card.valid
                                  ? lbl("✅ বৈধ রেকর্ড পাওয়া গেছে", "✅ Valid Record Found")
                                  : lbl("❌ নম্বর খুঁজে পাওয়া যায়নি", "❌ Record Not Found")}
                              </span>
                              <span>{card.status}</span>
                            </div>
                            <div>
                              <strong>#{card.lookupNumber}</strong> ({card.kind})
                            </div>
                            {card.serviceBn && (
                              <div>{mbn ? card.serviceBn : card.serviceEn}</div>
                            )}
                            {card.officeBn && (
                              <div>{mbn ? card.officeBn : card.officeEn}</div>
                            )}
                            {card.maskedApplicant && (
                              <div>
                                {lbl("আবেদনকারী:", "Applicant:")} {card.maskedApplicant}
                              </div>
                            )}
                            {card.issuedAt && (
                              <div>
                                {lbl("ইস্যু তারিখ:", "Issued:")} {new Date(card.issuedAt).toLocaleDateString()}
                              </div>
                            )}
                          </div>
                        );
                      }
                      if (card.type === "fee") {
                        return (
                          // Part 2 E1 (approved 5 Dec): one fee table, digits in the UI language.
                          // The owner's platform-fee label stays visible; its figures are
                          // repeated only when they differ from the totals.
                          <div key={cIdx} className="ai-card fee" data-testid="ai-card-fee">
                            <div className="ai-card-head">
                              <span>
                                {lbl(
                                  `💰 ফি হিসাব — ${card.serviceBn} (সেবা ${localDigits(card.serviceNo, "bn")})`,
                                  `💰 Fee — ${card.serviceEn} (#${card.serviceNo})`,
                                )}
                              </span>
                              {card.charterDays ? (
                                <span>
                                  {localDigits(card.charterDays, language)} {lbl("কর্মদিবস", "days")}
                                </span>
                              ) : null}
                            </div>
                            <table className="ai-fee-table">
                              <tbody>
                                <tr>
                                  <th scope="row">{lbl("বাংলা", "Bangla")}</th>
                                  <td>৳{localDigits(card.bnTotalBdt, language)}</td>
                                </tr>
                                <tr>
                                  <th scope="row">{lbl("ইংরেজি", "English")}</th>
                                  <td>৳{localDigits(card.enTotalBdt, language)}</td>
                                </tr>
                                <tr>
                                  <th scope="row">{lbl("দুটোই", "Both")}</th>
                                  <td>৳{localDigits(card.bilingualTotalBdt, language)}</td>
                                </tr>
                              </tbody>
                            </table>
                            {card.statutoryBdt || card.processingBdt || card.digitalCopyFeeBdt ? (
                              <div className="ai-fee-note">
                                {lbl(
                                  `সরকারি ফি ৳${localDigits(card.statutoryBdt, "bn")} · প্রসেসিং ৳${localDigits(card.processingBdt, "bn")} · ডিজিটাল কপি ৳${localDigits(card.digitalCopyFeeBdt, "bn")}`,
                                  `Statutory ৳${card.statutoryBdt} · Processing ৳${card.processingBdt} · Digital ৳${card.digitalCopyFeeBdt}`,
                                )}
                              </div>
                            ) : null}
                            {/* Add-on 3: both owner-managed charges, each under its own owner-set name. */}
                            {card.platformLabelBn ? (
                              <div className="ai-fee-note" data-testid="ai-fee-platform-line">
                                {mbn ? card.platformLabelBn : card.platformLabelEn}:{" "}
                                {card.platformEnabled === false
                                  ? lbl("প্রযোজ্য নয়", "not charged")
                                  : card.platformBnBdt === card.bnTotalBdt &&
                                      card.platformEnBdt === card.enTotalBdt &&
                                      card.platformBilingualBdt === card.bilingualTotalBdt
                                    ? lbl("ওপরের হিসাবেই ধরা আছে", "included in the figures above")
                                    : lbl(
                                        `বাংলা ৳${localDigits(card.platformBnBdt ?? 0, "bn")} · ইংরেজি ৳${localDigits(card.platformEnBdt ?? 0, "bn")} · দুটোই ৳${localDigits(card.platformBilingualBdt ?? 0, "bn")}`,
                                        `Bangla ৳${card.platformBnBdt} · English ৳${card.platformEnBdt} · Both ৳${card.platformBilingualBdt}`,
                                      )}
                              </div>
                            ) : null}
                            {card.officeCreditLabelBn ? (
                              <div className="ai-fee-note" data-testid="ai-fee-office-line">
                                {mbn ? card.officeCreditLabelBn : card.officeCreditLabelEn}:{" "}
                                {card.officeCredits
                                  ? lbl(
                                      `${localDigits(card.officeCredits, "bn")} ক্রেডিট (অফিসের ওয়ালেট থেকে)`,
                                      `${card.officeCredits} credit(s) (from the office wallet)`,
                                    )
                                  : lbl("প্রযোজ্য নয়", "not charged")}
                              </div>
                            ) : null}
                            <div className="ai-card-btn-row">
                              <button
                                type="button"
                                className="ai-card-action-btn"
                                onClick={() =>
                                  handleActionNavigation({
                                    path: authenticated ? "#/services" : "/services",
                                    workspacePage: authenticated ? "services" : undefined,
                                    serviceNo: card.serviceNo,
                                  })
                                }
                              >
                                {lbl("আবেদন করুন", "Apply")} →
                              </button>
                              <button
                                type="button"
                                className="ai-card-action-btn secondary"
                                onClick={() => handleActionNavigation({ path: "/verify" })}
                              >
                                {lbl("ট্র্যাক করুন", "Track")}
                              </button>
                            </div>
                          </div>
                        );
                      }
                      if (card.type === "steps") {
                        return (
                          <div key={cIdx} className="ai-card steps" data-testid="ai-card-steps">
                            <div className="ai-card-head">
                              <span>{mbn ? card.titleBn : card.titleEn}</span>
                              {typeof card.requiredDocsCount === "number" && (
                                <span className="ai-docs-count" data-testid="ai-required-docs-count">
                                  {lbl(
                                    `${localDigits(card.requiredDocsCount, "bn")}টি কাগজ`,
                                    `${card.requiredDocsCount} docs`,
                                  )}
                                </span>
                              )}
                            </div>
                            <ol style={{ margin: "4px 0 6px 18px", padding: 0 }}>
                              {(mbn ? card.stepsBn : card.stepsEn).map((stText, i) => (
                                <li key={i}>{stText}</li>
                              ))}
                            </ol>
                            <div>
                              <strong>{lbl("প্রয়োজনীয় কাগজপত্র:", "Required documents:")}</strong>
                              {card.requiredDocs.length === 0 ? (
                                <p style={{ margin: "4px 0 0" }} data-testid="ai-no-published-docs">
                                  {lbl(
                                    "অফিস আলাদা করে কোনো কাগজপত্রের তালিকা প্রকাশ করেনি — আবেদন ফরমে যা চাওয়া হয়েছে তা দিন।",
                                    "The office has not published a separate document list — provide what the application form asks for.",
                                  )}
                                </p>
                              ) : null}
                              <ul style={{ margin: "4px 0 0 16px", padding: 0 }}>
                                {card.requiredDocs.map((d, i) => (
                                  <li key={i}>
                                    {mbn ? d.bn : d.en}{" "}
                                    {d.uploaded ? (
                                      <span style={{ color: "#16a34a", fontWeight: 600 }}>
                                        ({lbl("আপলোড সম্পন্ন", "Uploaded")} · {d.scanState})
                                      </span>
                                    ) : null}
                                  </li>
                                ))}
                              </ul>
                            </div>
                            {card.action && card.eligible !== false && (
                              <div className="ai-card-btn-row">
                                <button
                                  type="button"
                                  className="ai-card-action-btn"
                                  data-testid="ai-card-action-btn"
                                  onClick={() => handleActionNavigation(card.action!)}
                                >
                                  {mbn ? card.action.labelBn : card.action.labelEn} →
                                </button>
                                <button
                                  type="button"
                                  className="ai-card-action-btn secondary"
                                  onClick={() => handleActionNavigation({ path: "/verify" })}
                                >
                                  {lbl("ট্র্যাক", "Track")}
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      }
                      if (card.type === "offices") {
                        return (
                          <div key={cIdx} className="ai-card offices" data-testid="ai-card-offices">
                            <div className="ai-card-head">
                              <span>{lbl("🏢 ইউনিয়ন অফিস ও সময়সূচি", "🏢 Union Offices & Hours")}</span>
                            </div>
                            {card.offices.map((o) => (
                              <div key={o.slug} style={{ marginBottom: 6 }}>
                                <strong>{mbn ? o.nameBn : o.nameEn}</strong> — {o.upazila}, {o.district}
                                <div style={{ fontSize: 11.5, opacity: 0.85 }}>
                                  🕒 {mbn ? o.hoursBn : o.hoursEn}
                                </div>
                              </div>
                            ))}
                            <button
                              type="button"
                              className="ai-card-action-btn"
                              onClick={() => handleActionNavigation({ path: card.action.path })}
                            >
                              {mbn ? card.action.labelBn : card.action.labelEn} →
                            </button>
                          </div>
                        );
                      }
                      if (card.type === "report") {
                        return (
                          <div key={cIdx} className="ai-card report" data-testid="ai-card-report">
                            <div className="ai-card-head">
                              <span>{mbn ? card.titleBn : card.titleEn}</span>
                            </div>
                            <div className="ai-metric-grid">
                              {card.metrics.map((met, i) => (
                                <div className="ai-metric-tile" key={i}>
                                  <small>{mbn ? met.labelBn : met.labelEn}</small>
                                  <strong>{met.value}</strong>
                                </div>
                              ))}
                            </div>
                          </div>
                        );
                      }
                      return null;
                    })}
                  </div>
                )}

                {m.sender === "assistant" && (
                  <>
                    {m.contactActions && m.contactActions.length > 0 && (
                      <div className="ai-contact-actions" data-testid="ai-contact-actions">
                        {m.contactActions.slice(0, 3).map((act, aIdx) =>
                          act.kind === "call" || act.kind === "email" ? (
                            <a key={aIdx} href={act.href} className="ai-chip-btn ai-contact-link">
                              {mbn ? act.labelBn : act.labelEn}
                            </a>
                          ) : (
                            <button
                              key={aIdx}
                              type="button"
                              className="ai-chip-btn"
                              onClick={() => handleActionNavigation({ path: act.href })}
                            >
                              {mbn ? act.labelBn : act.labelEn}
                            </button>
                          ),
                        )}
                      </div>
                    )}
                    <div className="ai-msg-meta">
                      <div style={{ display: "flex", flexWrap: "wrap", gap: 4, alignItems: "center" }}>
                        {m.confidence && (
                          <span
                            className={`ai-confidence-badge level-${m.confidence.level}`}
                            data-testid="ai-confidence-badge"
                          >
                            {mbn ? m.confidence.labelBn : m.confidence.labelEn}
                          </span>
                        )}
                        {m.sources && m.sources.length > 0 && (
                          <div className="ai-sources-row" data-testid="ai-sources-list">
                            {m.sources.slice(0, 3).map((src, i) => (
                              <span className="ai-source-chip" key={i}>
                                📌 {mbn ? src.labelBn : src.labelEn}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                      {hasSpeechSynth && (
                        <button
                          type="button"
                          className="ai-speak-btn"
                          data-testid="ai-voice-speak-btn"
                          onClick={() => speakText(m.id, m.content)}
                        >
                          {speakingId === m.id ? "⏹️" : "🔊"} {speakingId === m.id ? lbl("থামান", "Stop") : lbl("শুনুন", "Listen")}
                        </button>
                      )}
                    </div>
                  </>
                )}
              </div>
            ); })}

            {sending && (
              <div className="ai-typing-indicator" data-testid="ai-typing-indicator" aria-label={lbl("সহায়িকা লিখছে...", "Typing...")}>
                <span className="ai-typing-dot" />
                <span className="ai-typing-dot" />
                <span className="ai-typing-dot" />
              </div>
            )}

            <div ref={bodyEndRef} />
          </div>

          {messages.length === 0 && aiAvailable && (
            <div className="ai-quick-replies" data-testid="ai-quick-replies">
              {quickChips.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  className="ai-chip-btn"
                  onClick={() => void sendMessage(chip)}
                >
                  {chip}
                </button>
              ))}
            </div>
          )}

          {showTicketForm && (
            <form className="ai-ticket-box" data-testid="ai-ticket-form" onSubmit={(e) => void submitTicket(e)}>
              <strong>{lbl("হেল্পডেস্ক টিকেট (চ্যাট ইতিহাসসহ যাবে)", "Helpdesk Ticket (Includes Transcript)")}</strong>
              <input
                type="text"
                placeholder={lbl("টিকেট বিষয়", "Subject")}
                value={ticketSubject}
                onChange={(e) => setTicketSubject(e.target.value)}
                required
              />
              <select
                value={ticketCategory}
                onChange={(e) => setTicketCategory(e.target.value as any)}
              >
                <option value="certificate">{lbl("সনদ সংক্রান্ত", "Certificate")}</option>
                <option value="payment">{lbl("পেমেন্ট সংক্রান্ত", "Payment")}</option>
                <option value="account">{lbl("অ্যাকাউন্ট", "Account")}</option>
                <option value="technical">{lbl("কারিগরি", "Technical")}</option>
                <option value="other">{lbl("অন্যান্য", "Other")}</option>
              </select>
              <textarea
                rows={2}
                placeholder={lbl("সমস্যার বিস্তারিত লিখুন…", "Describe your issue…")}
                value={ticketMessage}
                onChange={(e) => setTicketMessage(e.target.value)}
                required
              />
              <div style={{ display: "flex", gap: 8 }}>
                <button
                  type="submit"
                  className="ai-chat-send-btn"
                  data-testid="ai-ticket-submit-btn"
                  disabled={ticketSubmitting}
                  style={{ padding: "6px 12px" }}
                >
                  {ticketSubmitting ? lbl("পাঠানো হচ্ছে…", "Submitting…") : lbl("টিকেট পাঠান", "Submit Ticket")}
                </button>
                <button
                  type="button"
                  className="ai-chip-btn"
                  onClick={() => setShowTicketForm(false)}
                >
                  {lbl("বাতিল", "Cancel")}
                </button>
              </div>
            </form>
          )}

          <div className="ai-chat-toolbar">
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              <input
                ref={docInputRef}
                type="file"
                accept="image/*,.pdf"
                data-testid="ai-doc-check-input"
                style={{ display: "none" }}
                onChange={(e) => void handleDocumentFileCheck(e)}
              />
              <button
                type="button"
                className="ai-tool-btn"
                data-testid="ai-doc-check-btn"
                disabled={docChecking}
                onClick={() => docInputRef.current?.click()}
              >
                📷 {docChecking ? lbl("যাচাই চলছে…", "Checking…") : lbl("ছবি/NID মান যাচাই", "Check Photo/NID")}
              </button>
              {hasSpeechRec && (
                <button
                  type="button"
                  className={`ai-tool-btn ${listening ? "listening" : ""}`}
                  data-testid="ai-voice-input-btn"
                  disabled={!aiAvailable}
                  onClick={toggleVoiceInput}
                >
                  🎤 {listening ? lbl("শুনছি…", "Listening…") : lbl("ভয়েস", "Voice")}
                </button>
              )}
              {hasSpeechRec && hasSpeechSynth && (
                <button
                  type="button"
                  className={`ai-tool-btn ${voiceMode ? "listening" : ""}`}
                  data-testid="ai-voice-conversation-btn"
                  aria-pressed={voiceMode}
                  disabled={!aiAvailable}
                  onClick={toggleVoiceConversation}
                >
                  🗣️ {voiceMode ? lbl("কথোপকথন বন্ধ", "Stop talking") : lbl("কথা বলে জিজ্ঞাসা", "Talk to me")}
                </button>
              )}
            </div>
            {authenticated && (
              <button
                type="button"
                className="ai-tool-btn"
                data-testid="ai-open-ticket-btn"
                onClick={() => setShowTicketForm((v) => !v)}
              >
                🎫 {lbl("টিকেট খুলুন", "Open Ticket")}
              </button>
            )}
          </div>

          <div className="ai-chat-input-bar">
            <textarea
              ref={inputRef}
              data-autofocus
              data-testid="ai-chat-input"
              placeholder={lbl("বাংলা, বাংলিশ বা ইংরেজিতে প্রশ্ন লিখুন…", "Type in Bangla, Banglish, or English…")}
              value={input}
              disabled={!aiAvailable}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void sendMessage();
                }
              }}
            />
            <button
              type="button"
              className="ai-chat-send-btn"
              data-testid="ai-chat-send-btn"
              disabled={!aiAvailable || sending || !input.trim()}
              onClick={() => void sendMessage()}
            >
              {sending ? "…" : lbl("পাঠান", "Send")}
            </button>
          </div>
        </div>
      )}
    </>
  );
}
