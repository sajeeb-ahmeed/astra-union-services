import React, { useEffect, useState } from "react";
import { api } from "./api.js";
import { ConfirmDialog } from "./ConfirmDialog.js";
import { choose, useLanguage } from "./i18n.js";
import { localDigits } from "./ui/fmt.js";

/**
 * Part A2 (Md add-on, 3 Dec 2026), Owner Platform Health: the AI fallback
 * chain. The owner adds a model by entering its API key + provider/model; the
 * assistant tries them top to bottom and falls back on quota (429), errors
 * and timeouts. Each row shows the model's live status. Keys are write-only —
 * only the last 4 characters are ever shown.
 */
const label = (bn: string, en: string) => choose({ bn, en });
const PROVIDERS = [
  { value: "openai_compatible", bn: "OpenAI-সামঞ্জস্যপূর্ণ (Groq, OpenRouter ইত্যাদি)", en: "OpenAI-compatible (Groq, OpenRouter …)" },
  { value: "openai", bn: "OpenAI", en: "OpenAI" },
  { value: "gemini", bn: "Google Gemini", en: "Google Gemini" },
  { value: "anthropic", bn: "Anthropic", en: "Anthropic" },
];
const STATUS: Record<string, [string, string, string]> = {
  ok: ["সচল", "Working", "ok"],
  untested: ["পরীক্ষা হয়নি", "Not tested", "muted"],
  rate_limited: ["কোটা/সীমা শেষ (429)", "Quota / rate limited (429)", "warn"],
  unavailable: ["সাড়া নেই (5xx)", "Unavailable (5xx)", "bad"],
  timeout: ["সময় শেষ", "Timed out", "bad"],
  auth_failed: ["কী প্রত্যাখ্যাত", "Key rejected", "bad"],
  invalid_reply: ["অপাঠযোগ্য উত্তর", "Unreadable reply", "bad"],
};

export function OwnerAiProviders() {
  const [language] = useLanguage();
  const [data, setData] = useState<any>(null);
  const [confirmRemove, setConfirmRemove] = useState<any | null>(null);
  const [form, setForm] = useState({
    label: "",
    provider: "openai_compatible",
    model: "",
    apiKey: "",
    baseUrl: "",
    supportsVision: false,
  });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const load = () =>
    api("/owner/ai-providers")
      .then(setData)
      .catch((e) => setError((e as Error).message));
  useEffect(() => {
    void load();
    const t = window.setInterval(() => void load(), 30_000);
    return () => window.clearInterval(t);
  }, []);
  const run = (p: Promise<unknown>, done?: string) => {
    setBusy(true);
    setError("");
    setMessage("");
    p.then(() => {
      if (done) setMessage(done);
      return load();
    })
      .catch((e) => setError((e as Error).message))
      .finally(() => setBusy(false));
  };
  const status = (s: string) => {
    const [bn, en, tone] = STATUS[s] ?? [s, s, "muted"];
    return <span className={`status-pill ${tone}`}>{label(bn, en)}</span>;
  };
  const slots: any[] = data?.slots ?? [];
  const canAdd =
    form.label.trim() && form.model.trim() && form.apiKey.trim().length >= 8 && (form.provider !== "openai_compatible" || form.baseUrl.trim());
  return (
    <section className="panel" aria-labelledby="owner-ai-providers-title" data-testid="owner-ai-providers">
      <h3 id="owner-ai-providers-title">{label("AI মডেল ও ফলব্যাক চেইন", "AI models & fallback chain")}</h3>
      <p className="hint">
        {label(
          "সহায়িকা AI উপর থেকে নিচে মডেলগুলো চেষ্টা করে; কোনোটির কোটা শেষ (429), ত্রুটি বা সময় শেষ হলে পরেরটি উত্তর দেয়। নতুন মডেল যোগ করতে শুধু তার API কী, প্রোভাইডার ও মডেলের নাম দিন। ছবি পড়তে (vision) সক্ষম মডেল যোগ করলে নথির ছবি পড়া চালু হয়।",
          "Sohayika AI tries the models top to bottom; when one hits its quota (429), errors or times out, the next one answers. To add a model, enter its API key, provider and model name. Adding a vision-capable model turns on document image reading.",
        )}
      </p>
      {data?.env?.configured ? (
        <p className="hint">
          {label("সার্ভারের মূল মডেল (সবার আগে)", "Server primary model (tried first)")}: <strong>{data.env.model}</strong> {status(data.env.lastStatus)}
        </p>
      ) : null}
      {data === null && !error ? (
        <p className="hint" role="status">{label("AI মডেল তালিকা লোড হচ্ছে…", "Loading AI models…")}</p>
      ) : slots.length > 0 ? (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>#</th>
                <th>{label("নাম", "Name")}</th>
                <th>{label("মডেল", "Model")}</th>
                <th>{label("কী", "Key")}</th>
                <th>{label("অবস্থা", "Status")}</th>
                <th>{label("সফল / ব্যর্থ", "OK / failed")}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {slots.map((s, i) => (
                <tr key={s.id} className={s.enabled ? "" : "muted"}>
                  <td>{localDigits(String(s.position), language)}</td>
                  <td>
                    {s.label}
                    {s.supportsVision ? <span className="status-pill ok">{label(" ছবি পড়ে", " vision")}</span> : null}
                  </td>
                  <td>
                    <code>{s.model}</code>
                  </td>
                  <td>
                    <code>{s.keyHint}</code>
                  </td>
                  <td>
                    {s.enabled ? status(s.status) : <span className="status-pill muted">{label("বন্ধ", "Off")}</span>}
                    {s.lastLatencyMs != null ? <small> {localDigits(String(s.lastLatencyMs), language)} ms</small> : null}
                  </td>
                  <td>
                    {localDigits(String(s.successCount), language)} / {localDigits(String(s.failureCount), language)}
                  </td>
                  <td className="actions">
                    <button type="button" className="secondary" disabled={busy} onClick={() => run(api(`/owner/ai-providers/${s.id}/test`, "POST", {}))}>
                      {label("পরীক্ষা", "Test")}
                    </button>
                    <button
                      type="button"
                      className="secondary"
                      disabled={busy || i === 0}
                      aria-label={label("উপরে নিন", "Move up")}
                      onClick={() =>
                        run(
                          Promise.all([
                            api(`/owner/ai-providers/${s.id}`, "PATCH", { position: slots[i - 1].position }),
                            api(`/owner/ai-providers/${slots[i - 1].id}`, "PATCH", { position: s.position }),
                          ]),
                        )
                      }
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      className="secondary"
                      disabled={busy}
                      onClick={() => run(api(`/owner/ai-providers/${s.id}`, "PATCH", { enabled: !s.enabled }))}
                    >
                      {s.enabled ? label("বন্ধ করুন", "Turn off") : label("চালু করুন", "Turn on")}
                    </button>
                    <button
                      type="button"
                      className="danger"
                      disabled={busy}
                      onClick={() => setConfirmRemove(s)}
                    >
                      {label("মুছুন", "Remove")}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="hint">{label("এখনো কোনো অতিরিক্ত মডেল যোগ করা হয়নি।", "No extra models added yet.")}</p>
      )}
      {data?.answeredLast24h?.length ? (
        <p className="hint">
          {label("গত ২৪ ঘণ্টায় উত্তর দিয়েছে", "Answered in the last 24 h")}:{" "}
          {data.answeredLast24h.map((r: any) => `${r.answeredBy} (${localDigits(String(r.count), language)})`).join(" · ")}
        </p>
      ) : null}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          run(
            api("/owner/ai-providers", "POST", {
              label: form.label.trim(),
              provider: form.provider,
              model: form.model.trim(),
              apiKey: form.apiKey.trim(),
              baseUrl: form.baseUrl.trim() || null,
              supportsVision: form.supportsVision,
            }).then(() => setForm({ ...form, label: "", model: "", apiKey: "", baseUrl: "" })),
            label("মডেল যোগ হয়েছে — 'পরীক্ষা' চাপুন।", "Model added — press Test."),
          );
        }}
      >
        <div className="form-grid">
          <div className="field">
            <label htmlFor="ai-slot-label">{label("নাম", "Name")}</label>
            <input id="ai-slot-label" value={form.label} maxLength={60} onChange={(e) => setForm({ ...form, label: e.target.value })} />
          </div>
          <div className="field">
            <label htmlFor="ai-slot-provider">{label("প্রোভাইডার", "Provider")}</label>
            <select id="ai-slot-provider" value={form.provider} onChange={(e) => setForm({ ...form, provider: e.target.value })}>
              {PROVIDERS.map((p) => (
                <option key={p.value} value={p.value}>
                  {label(p.bn, p.en)}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="ai-slot-model">{label("মডেলের নাম", "Model name")}</label>
            <input id="ai-slot-model" value={form.model} maxLength={120} onChange={(e) => setForm({ ...form, model: e.target.value })} />
          </div>
          <div className="field">
            <label htmlFor="ai-slot-key">{label("API কী", "API key")}</label>
            <input
              id="ai-slot-key"
              type="password"
              autoComplete="off"
              value={form.apiKey}
              onChange={(e) => setForm({ ...form, apiKey: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="ai-slot-url">{label("বেস URL (OpenAI-সামঞ্জস্যপূর্ণ হলে)", "Base URL (OpenAI-compatible)")}</label>
            <input
              id="ai-slot-url"
              placeholder="https://api.groq.com/openai/v1"
              value={form.baseUrl}
              onChange={(e) => setForm({ ...form, baseUrl: e.target.value })}
            />
          </div>
          <div className="field checkbox">
            <label>
              <input type="checkbox" checked={form.supportsVision} onChange={(e) => setForm({ ...form, supportsVision: e.target.checked })} />{" "}
              {label("এই মডেল ছবি পড়তে পারে (vision)", "This model can read images (vision)")}
            </label>
          </div>
        </div>
        <button disabled={busy || !canAdd}>{label("মডেল যোগ করুন", "Add model")}</button>
      </form>
      {message && (
        <p className="notice" role="status">
          {message}
        </p>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <ConfirmDialog
        open={Boolean(confirmRemove)}
        title={{ bn: "AI মডেল মুছে ফেলবেন?", en: "Remove AI model?" }}
        message={{
          bn: `“${confirmRemove?.label ?? ""}” মডেলটি ফলব্যাক তালিকা থেকে মুছে ফেলতে চান?`,
          en: `Remove “${confirmRemove?.label ?? ""}” from the AI fallback chain?`,
        }}
        confirmLabel={{ bn: "হ্যাঁ, মুছুন", en: "Yes, remove" }}
        cancelLabel={{ bn: "বাতিল", en: "Cancel" }}
        danger
        busy={busy}
        onConfirm={() => {
          const target = confirmRemove;
          setConfirmRemove(null);
          if (target) {
            run(api(`/owner/ai-providers/${target.id}`, "DELETE"), label("মুছে ফেলা হয়েছে।", "Removed."));
          }
        }}
        onCancel={() => setConfirmRemove(null)}
      />
    </section>
  );
}
