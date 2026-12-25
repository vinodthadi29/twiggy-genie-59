import { createHash, randomBytes } from 'node:crypto'

export const LARGE_ORDER_THRESHOLD_PAISE = 200_000
export const LARGE_ORDER_THRESHOLD_INR = 2000
export const CONFIRMATION_TTL_DEFAULT_SECONDS = 300
export const CONFIRMATION_TTL_MIN_SECONDS = 30
export const CONFIRMATION_TTL_MAX_SECONDS = 900
export const LARGE_ORDER_APPROVAL_TTL_SECONDS = 180
export const TOKEN_PATTERN = /^[a-f0-9]{64}$/
export const ORDER_STATUSES = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED'] as const
export const CANCELLABLE_STATUSES = ['PLACED', 'ACCEPTED', 'PREPARING'] as const
export const CANCELLATION_POLICY =
  'Orders can be cancelled while PLACED, ACCEPTED or PREPARING. Cancellation is not available once OUT_FOR_DELIVERY or DELIVERED.'

export function confirmationTtlSeconds(): number {
  const configured = Number(process.env.ORDER_CONFIRMATION_TTL_SECONDS)
  if (!Number.isInteger(configured)) return CONFIRMATION_TTL_DEFAULT_SECONDS
  return Math.min(CONFIRMATION_TTL_MAX_SECONDS, Math.max(CONFIRMATION_TTL_MIN_SECONDS, configured))
}

export function generateCapabilityToken(): string {
  return randomBytes(32).toString('hex')
}

export function hashCapabilityToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

const statusByCode: Partial<Record<string, number>> = {
  UNAUTHORIZED: 401,
  ORDER_NOT_FOUND: 404,
  INVALID_REQUEST: 400,
  APPROVAL_NOT_REQUIRED: 400,
  SERVICE_UNAVAILABLE: 503,
  EMPTY_CART: 409,
  ADDRESS_REQUIRED: 409,
  BUDGET_EXCEEDED: 409,
  BUDGET_LIMIT_EXCEEDED: 409,
  CONFIRMATION_INVALIDATED: 409,
  CONFIRMATION_EXPIRED: 409,
  ADDITIONAL_APPROVAL_REQUIRED: 409,
  NOT_CANCELLABLE: 409,
  DISH_UNAVAILABLE: 422,
  RESTAURANT_CLOSED: 422,
  ALLERGEN_DATA_UNKNOWN: 422,
  ALLERGEN_VIOLATION: 422,
  DIET_VIOLATION: 422,
  MIXED_RESTAURANTS: 422,
  CART_RESTAURANT_MISMATCH: 422,
  INVALID_QUANTITY: 422,
  OUTSIDE_PROFILE_CITY: 422,
  GROUP_NOT_FOUND: 404,
  GROUP_CLOSED: 409,
  GROUP_FULL: 409,
  GROUP_HAS_ITEMS: 409,
  GROUP_RESTAURANT_REQUIRED: 409,
  GROUP_RESTAURANT_MISMATCH: 422,
  OWNER_CANNOT_LEAVE: 409,
  INVITE_INVALID: 404,
  INVITE_EXPIRED: 410,
  INVITE_REVOKED: 410,
  CART_LIMIT_EXCEEDED: 409,
}

export function httpStatusForCode(code: string): number {
  return statusByCode[code] ?? (code === 'UNAUTHORIZED' ? 401 : 422)
}

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
}

export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (match) => `\\${match}`)
}

export function paiseToInr(paise: number): number {
  return Math.floor(paise / 100)
}
