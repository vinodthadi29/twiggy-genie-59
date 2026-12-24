import type { LanguageModel } from 'ai'

export type GenieProviderName = 'google' | 'openai' | 'gateway'

export type GenieConfigStatus =
  | {
      configured: true
      provider: GenieProviderName
      modelId: string
      keySource: string
    }
  | {
      configured: false
      provider: GenieProviderName | null
      modelId: string | null
      missingKeys: string[]
      message: string
    }

const DEFAULT_GOOGLE_MODEL = 'gemini-3.5-flash-lite'
const DEFAULT_OPENAI_MODEL = 'gpt-4.1-mini'
const DEFAULT_GATEWAY_MODEL = 'google/gemini-3.5-flash'

function firstSet(...names: string[]): { name: string; value: string } | null {
  for (const name of names) {
    const value = process.env[name]?.trim()
    if (value) return { name, value }
  }
  return null
}

function selectedProvider(): GenieProviderName | null {
  const forced = process.env.GENIE_PROVIDER?.trim().toLowerCase()
  if (forced === 'google' || forced === 'gemini') return 'google'
  if (forced === 'openai' || forced === 'compatible') return 'openai'
  if (forced === 'gateway') return 'gateway'

  if (firstSet('GEMINI_API_KEY', 'GOOGLE_GENERATIVE_AI_API_KEY', 'GOOGLE_API_KEY')) return 'google'
  if (firstSet('OPENAI_API_KEY')) return 'openai'
  if (firstSet('AI_GATEWAY_API_KEY')) return 'gateway'
  return null
}

function keyFor(provider: GenieProviderName): { name: string; value: string } | null {
  if (provider === 'google') return firstSet('GEMINI_API_KEY', 'GOOGLE_GENERATIVE_AI_API_KEY', 'GOOGLE_API_KEY')
  if (provider === 'openai') return firstSet('OPENAI_API_KEY')
  return firstSet('AI_GATEWAY_API_KEY', 'VERCEL_OIDC_TOKEN')
}

function modelIdFor(provider: GenieProviderName): string {
  const configured = process.env.GENIE_MODEL?.trim()
  if (configured) return configured
  if (provider === 'google') return DEFAULT_GOOGLE_MODEL
  if (provider === 'openai') return DEFAULT_OPENAI_MODEL
  return DEFAULT_GATEWAY_MODEL
}

export function getGenieConfigStatus(): GenieConfigStatus {
  const provider = selectedProvider()
  if (!provider) {
    return {
      configured: false,
      provider: null,
      modelId: null,
      missingKeys: ['GEMINI_API_KEY'],
      message:
        'Genie is not connected to a language model yet. Add GEMINI_API_KEY (or GOOGLE_GENERATIVE_AI_API_KEY) to the server environment, then reload. You can also set OPENAI_API_KEY with GENIE_PROVIDER=openai.',
    }
  }
  const key = keyFor(provider)
  if (!key) {
    return {
      configured: false,
      provider,
      modelId: modelIdFor(provider),
      missingKeys: provider === 'google' ? ['GEMINI_API_KEY'] : provider === 'openai' ? ['OPENAI_API_KEY'] : ['AI_GATEWAY_API_KEY'],
      message: `Genie is set to use ${provider}, but its server API key is missing. Add the key to the server environment, then reload.`,
    }
  }
  return { configured: true, provider, modelId: modelIdFor(provider), keySource: key.name }
}

export type GenieProviderOptions = Parameters<typeof import('ai').streamText>[0]['providerOptions']

const THINKING_LEVELS = ['minimal', 'low', 'medium', 'high'] as const

/**
 * Gemini 3 flash models spend 15-25s thinking by default even for a greeting,
 * which blows past the chat's step timeout. A low thinking budget keeps tool
 * turns fast while still letting the model deliberate about safety trade-offs.
 */
function googleThinkingLevel(): (typeof THINKING_LEVELS)[number] {
  const configured = process.env.GENIE_THINKING_LEVEL?.trim().toLowerCase()
  return THINKING_LEVELS.find((level) => level === configured) ?? 'low'
}

export type ResolvedGenieModel =
  | { ok: true; model: LanguageModel; provider: GenieProviderName; modelId: string; providerOptions?: GenieProviderOptions }
  | { ok: false; status: GenieConfigStatus & { configured: false } }

export async function resolveGenieModel(): Promise<ResolvedGenieModel> {
  const status = getGenieConfigStatus()
  if (!status.configured) return { ok: false, status }

  const modelId = status.modelId
  if (status.provider === 'google') {
    const { createGoogleGenerativeAI } = await import('@ai-sdk/google')
    const key = keyFor('google')
    if (!key) return { ok: false, status: getGenieConfigStatus() as GenieConfigStatus & { configured: false } }
    const google = createGoogleGenerativeAI({ apiKey: key.value })
    const thinkingLevel = googleThinkingLevel()
    return {
      ok: true,
      model: google(modelId),
      provider: 'google',
      modelId,
      providerOptions: { google: { thinkingConfig: { thinkingLevel, includeThoughts: false } } },
    }
  }
  if (status.provider === 'openai') {
    const { createOpenAI } = await import('@ai-sdk/openai')
    const key = keyFor('openai')
    if (!key) return { ok: false, status: getGenieConfigStatus() as GenieConfigStatus & { configured: false } }
    const baseURL = process.env.OPENAI_BASE_URL?.trim() || undefined
    const openai = createOpenAI({ apiKey: key.value, ...(baseURL ? { baseURL } : {}) })
    return { ok: true, model: openai(modelId), provider: 'openai', modelId }
  }
  return { ok: true, model: modelId, provider: 'gateway', modelId }
}
