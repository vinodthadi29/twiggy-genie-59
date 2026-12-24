import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'

const SEAL_VERSION = 'v1'

function sealingKey(): Buffer {
  const secret =
    process.env.GENIE_ACTION_SECRET ||
    process.env.SUPABASE_JWT_SECRET ||
    process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!secret) throw new Error('Genie approval sealing is not configured.')
  return createHash('sha256').update(`twiggy-genie-approval:${SEAL_VERSION}:${secret}`).digest()
}

/** Encrypts a single-use capability token for server-side storage. Never returned to clients or models. */
export function sealCapability(plain: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', sealingKey(), iv)
  const ciphertext = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return [SEAL_VERSION, iv.toString('base64url'), tag.toString('base64url'), ciphertext.toString('base64url')].join('.')
}

export function openCapability(sealed: string): string {
  const [version, iv, tag, ciphertext] = sealed.split('.')
  if (version !== SEAL_VERSION || !iv || !tag || !ciphertext) throw new Error('Stored approval is unreadable.')
  const decipher = createDecipheriv('aes-256-gcm', sealingKey(), Buffer.from(iv, 'base64url'))
  decipher.setAuthTag(Buffer.from(tag, 'base64url'))
  const plain = Buffer.concat([decipher.update(Buffer.from(ciphertext, 'base64url')), decipher.final()])
  return plain.toString('utf8')
}

export type FingerprintInput = {
  items: Array<{ dish_id: string; quantity: number }>
  deliveryAddress: string
  totalPaise: number
}

/** Stable fingerprint of the exact cart, address and total a preview approved. */
export function cartFingerprint(input: FingerprintInput): string {
  const items = [...input.items]
    .map((item) => `${item.dish_id}:${item.quantity}`)
    .sort()
    .join('|')
  const canonical = `${items}#${input.deliveryAddress.trim()}#${input.totalPaise}`
  return createHash('sha256').update(canonical).digest('hex')
}

/** Removes capability tokens and other sensitive fields before a value is shown, logged or sent to a model. */
const SENSITIVE_KEYS = new Set([
  'confirmation_id',
  'large_order_approval_id',
  'confirmation_sealed',
  'approval_sealed',
  'token',
  'access_token',
  'authorization',
  'apiKey',
  'api_key',
])

export function redactSecrets<T>(value: T): T {
  if (Array.isArray(value)) return value.map((item) => redactSecrets(item)) as unknown as T
  if (value && typeof value === 'object') {
    const result: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEYS.has(key)) continue
      result[key] = redactSecrets(item)
    }
    return result as T
  }
  return value
}
