import { safetyMessage, type SafetyCode } from '@/lib/guardrails/food-safety'
import { httpStatusForCode } from './protocol'

export {
  CANCELLABLE_STATUSES,
  CANCELLATION_POLICY,
  CONFIRMATION_TTL_DEFAULT_SECONDS,
  CONFIRMATION_TTL_MAX_SECONDS,
  CONFIRMATION_TTL_MIN_SECONDS,
  LARGE_ORDER_APPROVAL_TTL_SECONDS,
  LARGE_ORDER_THRESHOLD_INR,
  LARGE_ORDER_THRESHOLD_PAISE,
  ORDER_STATUSES,
  TOKEN_PATTERN,
  confirmationTtlSeconds,
  escapeLike,
  generateCapabilityToken,
  hashCapabilityToken,
  httpStatusForCode,
  isUuid,
  paiseToInr,
} from './protocol'

export class CommerceError extends Error {
  code: string
  status: number
  detail?: string
  extra: Record<string, unknown>

  constructor(code: string, detail?: string, extra: Record<string, unknown> = {}, message?: string) {
    super(message ?? safetyMessage(code))
    this.name = 'CommerceError'
    this.code = code
    this.detail = detail
    this.extra = extra
    this.status = httpStatusForCode(code)
  }

  toPayload(): Record<string, unknown> {
    return {
      ok: false,
      code: this.code,
      message: this.message,
      ...(this.detail ? { detail: this.detail } : {}),
      ...this.extra,
    }
  }
}

export function failure(code: string, detail?: string, extra: Record<string, unknown> = {}, message?: string): CommerceError {
  return new CommerceError(code, detail, extra, message)
}

export function rpcFailure(name: string, error: { code?: string; message?: string } | null): CommerceError {
  console.error(`[commerce] rpc ${name} failed`, { code: error?.code ?? 'unknown' })
  return new CommerceError('SERVICE_UNAVAILABLE')
}

export function isSafetyCode(value: unknown): value is SafetyCode {
  return typeof value === 'string' && value.length > 0
}

export function commerceErrorResponse(error: unknown, headers: Record<string, string> = {}): Response {
  if (error instanceof CommerceError) {
    return Response.json(error.toPayload(), {
      status: error.status,
      headers: { 'Cache-Control': 'no-store', ...headers },
    })
  }
  console.error('[commerce] unexpected failure', { type: error instanceof Error ? error.name : typeof error })
  return Response.json(new CommerceError('SERVICE_UNAVAILABLE').toPayload(), {
    status: 503,
    headers: { 'Cache-Control': 'no-store', ...headers },
  })
}

export async function readOptionalLimitedJson(request: Request, maxBytes: number): Promise<unknown> {
  const declaredLength = Number(request.headers.get('content-length') ?? 0)
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    const error = new Error('Request body exceeds the configured limit.')
    error.name = 'RequestBodyTooLargeError'
    throw error
  }
  if (!request.body) return {}
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let totalBytes = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      totalBytes += value.byteLength
      if (totalBytes > maxBytes) {
        await reader.cancel()
        const error = new Error('Request body exceeds the configured limit.')
        error.name = 'RequestBodyTooLargeError'
        throw error
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  if (totalBytes === 0) return {}
  const body = new Uint8Array(totalBytes)
  let offset = 0
  for (const chunk of chunks) {
    body.set(chunk, offset)
    offset += chunk.byteLength
  }
  const text = new TextDecoder('utf-8', { fatal: true }).decode(body)
  if (!text.trim()) return {}
  return JSON.parse(text)
}

export function sameOriginOrNoOrigin(request: Request): boolean {
  const origin = request.headers.get('origin')
  if (!origin) return true
  return origin === new URL(request.url).origin
}

export type { SafetyCode }
