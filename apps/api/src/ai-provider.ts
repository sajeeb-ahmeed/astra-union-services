/**
 * AI Support Assistant Provider Transport (Phase 1).
 *
 * Reads AI_PROVIDER and AI_API_KEY dynamically from process.env on each request.
 * When either is missing, reports configured=false and fails closed with AI_NOT_CONFIGURED
 * — never simulates an AI reply or leaks keys/URLs in errors or logs.
 */

export type AiProviderKind = "gemini" | "openai" | "anthropic" | "openai_compatible";

export type AiChatTurn = {
  role: "user" | "assistant";
  content: string;
};

const DEFAULT_MODELS: Record<AiProviderKind, string> = {
  gemini: "gemini-2.5-flash",
  openai: "gpt-4o-mini",
  anthropic: "claude-3-5-haiku-latest",
  openai_compatible: "gpt-4o-mini",
};

function codedError(code: string, message: string): Error {
  return Object.assign(new Error(message), { code });
}

function normalizedProvider(): AiProviderKind | null {
  const raw = String(process.env.AI_PROVIDER ?? "")
    .trim()
    .toLowerCase();
  if (
    raw === "gemini" ||
    raw === "openai" ||
    raw === "anthropic" ||
    raw === "openai_compatible"
  ) {
    return raw;
  }
  return null;
}

function timeoutMs(): number {
  const parsed = Number(process.env.AI_TIMEOUT_MS);
  return Number.isFinite(parsed) && parsed >= 1000 && parsed <= 60_000
    ? Math.floor(parsed)
    : 20_000;
}

function resolveCompatibleUrl(): string | null {
  const raw = String(process.env.AI_BASE_URL ?? "").trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    const isLocal =
      parsed.hostname === "127.0.0.1" ||
      parsed.hostname === "::1" ||
      parsed.hostname === "localhost";
    if (process.env.NODE_ENV === "production") {
      if (parsed.protocol !== "https:" || isLocal) return null;
    } else if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    return parsed.toString().replace(/\/$/, "");
  } catch {
    return null;
  }
}

export function aiProviderStatus(): {
  configured: boolean;
  provider: AiProviderKind | null;
  model: string | null;
} {
  const provider = normalizedProvider();
  const apiKey = String(process.env.AI_API_KEY ?? "").trim();
  if (!provider || !apiKey) {
    return { configured: false, provider: null, model: null };
  }
  if (provider === "openai_compatible" && !resolveCompatibleUrl()) {
    return { configured: false, provider: null, model: null };
  }
  const model = String(process.env.AI_MODEL ?? "").trim() || DEFAULT_MODELS[provider];
  return { configured: true, provider, model };
}

export async function generateAiCompletion({
  systemPrompt,
  messages,
  temperature = 0.35,
  maxTokens = 700,
}: {
  systemPrompt: string;
  messages: AiChatTurn[];
  temperature?: number;
  maxTokens?: number;
}): Promise<string> {
  const status = aiProviderStatus();
  const apiKey = String(process.env.AI_API_KEY ?? "").trim();
  if (!status.configured || !status.provider || !status.model || !apiKey) {
    throw codedError(
      "AI_NOT_CONFIGURED",
      "AI assistant is not configured on this server.",
    );
  }

  let res: Response;
  try {
    if (status.provider === "gemini") {
      const base = resolveCompatibleUrl() || "https://generativelanguage.googleapis.com";
      const url = `${base}/v1beta/models/${encodeURIComponent(status.model)}:generateContent`;
      res = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: messages.map((m) => ({
            role: m.role === "assistant" ? "model" : "user",
            parts: [{ text: m.content }],
          })),
          generationConfig: {
            temperature,
            maxOutputTokens: maxTokens,
          },
        }),
        signal: AbortSignal.timeout(timeoutMs()),
        redirect: "error",
      });
    } else if (status.provider === "anthropic") {
      const base = resolveCompatibleUrl() || "https://api.anthropic.com";
      res = await fetch(`${base}/v1/messages`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": apiKey,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model: status.model,
          system: systemPrompt,
          max_tokens: maxTokens,
          temperature,
          messages: messages.map((m) => ({ role: m.role, content: m.content })),
        }),
        signal: AbortSignal.timeout(timeoutMs()),
        redirect: "error",
      });
    } else {
      const base = resolveCompatibleUrl() || "https://api.openai.com/v1";
      const endpoint = base.endsWith("/chat/completions") ? base : `${base}/chat/completions`;
      res = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "User-Agent": "DigitalUnion-AI-Support/1.0",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: status.model,
          temperature,
          max_tokens: maxTokens,
          messages: [
            { role: "system", content: systemPrompt },
            ...messages.map((m) => ({ role: m.role, content: m.content })),
          ],
        }),
        signal: AbortSignal.timeout(timeoutMs()),
        redirect: "error",
      });
    }
  } catch {
    throw codedError(
      "AI_UNAVAILABLE",
      "AI provider service could not be reached right now.",
    );
  }

  if (!res.ok) {
    if (res.status === 401 || res.status === 403) {
      throw codedError("AI_AUTH_FAILED", "AI provider credentials were rejected.");
    }
    if (res.status === 429) {
      throw codedError("AI_RATE_LIMITED", "AI provider is busy right now. Please try again.");
    }
    throw codedError("AI_UNAVAILABLE", "AI provider failed to generate a reply.");
  }

  let data: any;
  try {
    data = await res.json();
  } catch {
    throw codedError("AI_INVALID_RESPONSE", "AI provider returned an unreadable response.");
  }

  let text = "";
  if (status.provider === "gemini") {
    text = String(data?.candidates?.[0]?.content?.parts?.[0]?.text ?? "").trim();
  } else if (status.provider === "anthropic") {
    const first = Array.isArray(data?.content)
      ? data.content.find((c: any) => c?.type === "text")
      : null;
    text = String(first?.text ?? "").trim();
  } else {
    text = String(data?.choices?.[0]?.message?.content ?? "").trim();
  }

  if (!text) {
    throw codedError("AI_EMPTY_REPLY", "AI provider returned an empty reply.");
  }
  return text;
}
