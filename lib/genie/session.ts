import type { AuthenticatedUserContext } from '@/lib/auth/user-context'

const BEARER_PATTERN = /^Bearer\s+([A-Za-z0-9._~-]+)$/i

/**
 * Resolves a bearer credential the Genie runtime can present to the real /mcp
 * endpoint on behalf of the signed-in user. Cookie sessions reuse the current
 * Supabase access token; no new identity is minted.
 */
export async function resolveGenieAccessToken(request: Request, context: AuthenticatedUserContext): Promise<string | null> {
  const header = request.headers.get('authorization')
  if (header) {
    const match = BEARER_PATTERN.exec(header)
    return match?.[1] ?? null
  }
  if (context.source !== 'cookie') return null
  try {
    const { data } = await context.supabase.auth.getSession()
    return data.session?.access_token ?? null
  } catch {
    return null
  }
}

export function mcpUrlForRequest(request: Request): string {
  const configured = process.env.GENIE_MCP_URL?.trim()
  if (configured) {
    try {
      return new URL(configured).toString()
    } catch {
      // fall through to the request origin
    }
  }
  return new URL('/mcp', request.url).toString()
}
