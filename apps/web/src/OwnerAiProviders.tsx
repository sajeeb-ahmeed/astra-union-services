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
/**
 * Provider presets (Md 2026-12-09): every provider he uses, free-first.
 * Selecting one auto-fills base URL + a sensible default model (both stay
 * editable). Keep in sync with AI_PROVIDER_PRESETS in the API.
 */
type ProviderPreset = {
  value: string;
  bn: string;
  en: string;
  baseUrl: string;
  model: string;
  free?: boolean;
  localOnly?: boolean;
  template?: boolean;
  /** Verified suggested model ids (quick-pick only — the field stays free-text). */
  models?: string[];
};
const PROVIDERS: ProviderPreset[] = [
  { value: "gemini", bn: "Google Gemini", en: "Google Gemini", baseUrl: "", model: "gemini-2.5-flash", free: true },
  { value: "groq", bn: "GroqCloud", en: "GroqCloud", baseUrl: "https://api.groq.com/openai/v1", model: "openai/gpt-oss-120b", free: true, models: ["openai/gpt-oss-120b", "openai/gpt-oss-20b", "qwen/qwen3.8-27b"] },
  { value: "openrouter", bn: "OpenRouter", en: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1", model: "meta-llama/llama-3.3-70b-instruct:free", free: true },
  { value: "opencode", bn: "OpenCode Console (Zen)", en: "OpenCode Console (Zen)", baseUrl: "https://opencode.ai/zen/v1", model: "deepseek-v4.1-flash-free", free: true, models: ["deepseek-v4.1-flash-free", "deepseek-v4-flash-free", "mimo-v2.5-free", "big-pickle"] },
  { value: "nvidia", bn: "NVIDIA NIM", en: "NVIDIA NIM", baseUrl: "https://integrate.api.nvidia.com/v1", model: "meta/llama-3.3-70b-instruct", free: true },
  { value: "cerebras", bn: "Cerebras", en: "Cerebras", baseUrl: "https://api.cerebras.ai/v1", model: "llama-3.3-70b", free: true },
  { value: "sambanova", bn: "SambaNova Cloud", en: "SambaNova Cloud", baseUrl: "https://api.sambanova.ai/v1", model: "Meta-Llama-3.3-70B-Instruct", models: ["Meta-Llama-3.3-70B-Instruct", "gpt-oss-120b", "DeepSeek-V3.1"] },
  { value: "mistral", bn: "Mistral AI", en: "Mistral AI", baseUrl: "https://api.mistral.ai/v1", model: "mistral-small-latest", models: ["mistral-small-latest", "mistral-large-latest"] },
  { value: "zai", bn: "Z.AI (GLM)", en: "Z.AI (GLM)", baseUrl: "https://api.z.ai/api/paas/v4", model: "glm-4.5-flash", free: true, models: ["glm-4.5-flash", "glm-4.7-flash", "glm-4.6v-flash"] },
  { value: "cohere", bn: "Cohere", en: "Cohere", baseUrl: "https://api.cohere.com/compatibility/v1", model: "command-r7b-12-2024", free: true, models: ["command-r7b-12-2024", "command-r-08-2024", "command-r-plus-08-2024", "command-a-03-2025"] },
  {
    value: "cloudflare",
    bn: "Cloudflare Workers AI",
    en: "Cloudflare Workers AI",
    baseUrl: "https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/v1",
    model: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
    free: true,
    template: true,
    models: ["@cf/meta/llama-3.3-70b-instruct-fp8-fast", "@cf/meta/llama-3.1-8b-instruct-fp8"],
  },
  { value: "vercel", bn: "Vercel AI Gateway", en: "Vercel AI Gateway", baseUrl: "https://ai-gateway.vercel.sh/v1", model: "openai/gpt-4o-mini" },
  { value: "alibaba", bn: "Alibaba Model Studio (DashScope)", en: "Alibaba Model Studio (DashScope)", baseUrl: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1", model: "qwen-plus", models: ["qwen-plus", "qwen-flash", "qwen-max"] },
  { value: "openai", bn: "OpenAI", en: "OpenAI", baseUrl: "", model: "gpt-4o-mini" },
  { value: "anthropic", bn: "Anthropic (Claude)", en: "Anthropic (Claude)", baseUrl: "", model: "claude-3-5-haiku-latest" },
  { value: "ollama", bn: "Ollama (শুধু লোকাল)", en: "Ollama (local only)", baseUrl: "http://localhost:11434/v1", model: "llama3.1", localOnly: true },
  { value: "lmstudio", bn: "LM Studio (শুধু লোকাল)", en: "LM Studio (local only)", baseUrl: "http://localhost:1234/v1", model: "local-model", localOnly: true },
  { value: "openai_compatible", bn: "Custom / Hermes / নিজের API", en: "Custom / Hermes / your own API", baseUrl: "", model: "" },
];
const providerName = (value: string) => PROVIDERS.find((p) => p.value === value);
const STATUS: Record<string, [string, string, string]> = {
  ok: ["সচল", "Working", "ok"],
  untested: ["পরীক্ষা হয়নি", "Not tested", "muted"],
  rate_limited: ["কোটা/সীমা শেষ (429)", "Quota / rate limited (429)", "warn"],
  unavailable: ["সাড়া নেই (5xx)", "Unavailable (5xx)", "bad"],
  timeout: ["সময় শেষ", "Timed out", "bad"],
  auth_failed: ["কী প্রত্যাখ্যাত", "Key rejected", "bad"],
  invalid_reply: ["অপাঠযোগ্য উত্তর", "Unreadable reply", "bad"],
  invalid_request: ["মডেল/অনুরোধ বাতিল", "Model/request rejected", "bad"],
};

export function OwnerAiProviders() {
  const [language] = useLanguage();
  const [data, setData] = useState<any>(null);
  const [confirmRemove, setConfirmRemove] = useState<any | null>(null);
  const [form, setForm] = useState({
    label: "",
    provider: "gemini",
    model: "gemini-2.5-flash",
    apiKey: "",
    baseUrl: "",
    supportsVision: false,
  });
  const preset = providerName(form.provider);
  const pickProvider = (value: string) => {
    const p = providerName(value);
    setForm((f) => ({
      ...f,
      provider: value,
      baseUrl: p?.baseUrl ?? "",
      model: p?.model ?? "",
      label: f.label.trim() ? f.label : label(p?.bn ?? "", p?.en ?? ""),
    }));
  };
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
  const templateUnedited = form.baseUrl.includes("{account_id}");
  const canAdd =
    form.label.trim() &&
    form.model.trim() &&
    form.apiKey.trim().length >= 8 &&
    !templateUnedited &&
    (form.provider !== "openai_compatible" || form.baseUrl.trim());
  return (
    <section className="panel" aria-labelledby="owner-ai-providers-title" data-testid="owner-ai-providers">
      <h3 id="owner-ai-providers-title">{label("AI মডেল ও ফলব্যাক চেইন", "AI models & fallback chain")}</h3>
      <p className="hint">
        {label(
          "সহায়িকা AI উপর থেকে নিচে মডেলগুলো চেষ্টা করে; কোনোটির কোটা শেষ (429), ত্রুটি বা সময় শেষ হলে পরেরটি উত্তর দেয়। নতুন মডেল যোগ করতে শুধু তার API কী, প্রোভাইডার ও মডেলের নাম দিন। ছবি পড়তে (vision) সক্ষম মডেল যোগ করলে নথির ছবি পড়া চালু হয়।",
          "Sohayika AI tries the models top to bottom; when one hits its quota (429), errors or times out, the next one answers. To add a model, enter its API key, provider and model name. Adding a vision-capable model turns on document image reading.",
        )}
      </p>
      {data?.alerts?.length ? (
        <div className="hint" role="alert" data-testid="ai-provider-alerts">
          <strong>
            {label(
              `সতর্কতা: গত ২৪ ঘণ্টায় ${localDigits(String(data.alertCount24h ?? data.alerts.length), language)} বার সব AI প্রোভাইডার ব্যর্থ হয়েছে — নাগরিকরা তখন নির্ধারিত মানবিক উত্তর পেয়েছেন, কোনো এরর দেখেননি।`,
              `Alert: all AI providers failed ${data.alertCount24h ?? data.alerts.length} time(s) in the last 24h — citizens received a human deterministic answer, never an error.`,
            )}
          </strong>
          <ul>
            {(data.alerts[0].attempts ?? []).map((a: any, i: number) => (
              <li key={i}>
                {a.label} ({a.provider}/{a.model}): {a.failure}
                {a.detail ? ` — ${a.detail}` : ""}
              </li>
            ))}
          </ul>
          <button type="button" className="secondary" disabled={busy} onClick={() => run(api("/owner/ai-providers/alerts/ack", "POST", {}))}>
            {label("বুঝেছি, বন্ধ করুন", "Acknowledge")}
          </button>
        </div>
      ) : null}
      {data?.env?.configured ? (
        <p className="hint">
          {label("সার্ভারের মূল মডেল (সবার আগে)", "Server primary model (tried first)")}: <strong>{data.env.model}</strong> {status(data.env.lastStatus)}
        </p>
      ) : null}
      {data === null && !error ? (
        <p className="hint" role="status">{label("AI মডেল তালিকা লোড হচ্ছে…", "Loading AI models…")}</p>
      ) : slots.length > 0 ? (
        <div className="table-wrap ai-slots-wrap">
          <table className="table ai-slots-table">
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
                    <br />
                    <small>{providerName(s.provider) ? label(providerName(s.provider)!.bn, providerName(s.provider)!.en) : s.provider}</small>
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
                    {s.lastErrorDetail ? (
                      <>
                        <br />
                        <small>{s.lastErrorDetail}</small>
                      </>
                    ) : null}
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
            }).then(() => setForm({ ...form, label: "", apiKey: "" })),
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
            <select id="ai-slot-provider" value={form.provider} onChange={(e) => pickProvider(e.target.value)}>
              {PROVIDERS.map((p) => (
                <option key={p.value} value={p.value}>
                  {label(p.bn, p.en)}
                  {p.free ? label(" — ফ্রি", " — free") : ""}
                  {p.localOnly ? label(" — সার্ভারে চলবে না", " — won't run on server") : ""}
                </option>
              ))}
            </select>
            {preset?.localOnly ? (
              <p className="hint">
                {label(
                  "লোকাল মডেল: লাইভ সার্ভার আপনার PC-তে পৌঁছাতে পারে না, তাই প্রোডাকশনে এটি কাজ করবে না।",
                  "Local model: the live server cannot reach your PC, so this will not work in production.",
                )}
              </p>
            ) : null}
            {preset?.template ? (
              <p className="hint">
                {label(
                  "বেস URL-এ {account_id}-এর জায়গায় আপনার Cloudflare account ID বসান।",
                  "Replace {account_id} in the base URL with your Cloudflare account ID.",
                )}
              </p>
            ) : null}
            {form.provider === "openai_compatible" ? (
              <p className="hint">
                {label(
                  "নিজের যেকোনো OpenAI-সামঞ্জস্যপূর্ণ এন্ডপয়েন্ট (Hermes মডেলসহ): বেস URL ও মডেলের নাম নিজে লিখুন।",
                  "Any OpenAI-compatible endpoint of your own (including Hermes models): enter its base URL and model name.",
                )}
              </p>
            ) : null}
          </div>
          <div className="field">
            <label htmlFor="ai-slot-model">{label("মডেলের নাম (যেকোনো মডেল লেখা যাবে)", "Model name (any model, free text)")}</label>
            <input
              id="ai-slot-model"
              list="ai-slot-model-suggestions"
              value={form.model}
              maxLength={120}
              onChange={(e) => setForm({ ...form, model: e.target.value })}
            />
            <datalist id="ai-slot-model-suggestions">
              {(preset?.models ?? (preset?.model ? [preset.model] : [])).map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
            <p className="hint">
              {label(
                "একই প্রোভাইডার ও একই কী দিয়ে একাধিক মডেল যোগ করা যায় — প্রতিটি মডেলের জন্য আলাদা করে যোগ করুন, উপর থেকে নিচে ক্রমে চেষ্টা হবে।",
                "One provider + one key can carry many models — add each model separately; they are tried top to bottom.",
              )}
            </p>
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
            <label htmlFor="ai-slot-url">{label("বেস URL (প্রোভাইডার বাছলেই ভরে যায়, বদলানো যায়)", "Base URL (auto-filled from provider, editable)")}</label>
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
