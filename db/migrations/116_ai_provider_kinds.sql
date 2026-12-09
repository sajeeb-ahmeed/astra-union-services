-- Md 2026-12-09: the owner dashboard AI fallback chain must offer every
-- provider he uses (Gemini, GroqCloud, OpenRouter, OpenCode Zen, NVIDIA NIM,
-- Cerebras, SambaNova, Mistral, Z.AI, Cohere, Cloudflare Workers AI, Vercel
-- AI Gateway, Alibaba DashScope, OpenAI, Anthropic, Ollama/LM Studio local,
-- Custom/Hermes), not just the four kinds migration 105 allowed. Widen the
-- provider CHECK to the full AiProviderKind list (apps/api/src/ai-provider.ts).
-- Existing rows (gemini/openai/anthropic/openai_compatible) stay valid.
-- Multiple slots may share one provider + key with different models — there
-- is deliberately no unique constraint on (provider, model).

ALTER TABLE ai_provider_slots DROP CONSTRAINT IF EXISTS ai_provider_slots_provider_check;
ALTER TABLE ai_provider_slots ADD CONSTRAINT ai_provider_slots_provider_check CHECK (
  provider IN (
    'gemini', 'groq', 'openrouter', 'opencode', 'nvidia', 'cerebras',
    'sambanova', 'mistral', 'zai', 'cohere', 'cloudflare', 'vercel',
    'alibaba', 'openai', 'anthropic', 'ollama', 'lmstudio', 'openai_compatible'
  )
);
