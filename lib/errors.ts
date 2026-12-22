export type PublicErrorCode =
  | 'BAD_REQUEST'
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'RATE_LIMITED'
  | 'INTERNAL_ERROR'
  | 'CONFIGURATION_ERROR'

const httpStatusByCode: Record<PublicErrorCode, number> = {
  BAD_REQUEST: 400,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  RATE_LIMITED: 429,
  INTERNAL_ERROR: 500,
  CONFIGURATION_ERROR: 500,
}

export class AppError extends Error {
  readonly status: number

  constructor(
    readonly code: PublicErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options)
    this.name = 'AppError'
    this.status = httpStatusByCode[code]
  }
}

export function toPublicError(error: unknown) {
  if (error instanceof AppError && error.status < 500) {
    return {
      status: error.status,
      body: { error: { code: error.code, message: error.message } },
    }
  }

  return {
    status: 500,
    body: {
      error: {
        code: 'INTERNAL_ERROR' as const,
        message: 'Something went wrong. Please try again.',
      },
    },
  }
}
