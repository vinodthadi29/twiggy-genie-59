import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import { getAuthenticatedUserContext } from '@/lib/auth/user-context'
import { createTwiggyMcpServer } from '@/lib/mcp/server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const MAX_BODY_BYTES = 64_000
const ALLOWED_METHODS = 'POST, OPTIONS'

function allowedOrigins(): string[] {
  return (process.env.MCP_ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)
}

function resolveOrigin(request: Request): { allowed: boolean; corsOrigin: string | null } {
  const origin = request.headers.get('origin')
  if (!origin) return { allowed: true, corsOrigin: null }
  const selfOrigin = new URL(request.url).origin
  if (origin === selfOrigin || allowedOrigins().includes(origin)) {
    return { allowed: true, corsOrigin: origin }
  }
  return { allowed: false, corsOrigin: null }
}

function corsHeaders(corsOrigin: string | null): Record<string, string> {
  if (!corsOrigin) return {}
  return {
    'Access-Control-Allow-Origin': corsOrigin,
    'Access-Control-Allow-Methods': ALLOWED_METHODS,
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept, MCP-Protocol-Version, Mcp-Session-Id',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin',
  }
}

function unauthorized(corsOrigin: string | null): Response {
  return Response.json(
    { jsonrpc: '2.0', id: null, error: { code: -32001, message: 'A valid Supabase bearer token is required.' } },
    { status: 401, headers: { 'WWW-Authenticate': 'Bearer', 'Cache-Control': 'no-store', ...corsHeaders(corsOrigin) } },
  )
}

export async function OPTIONS(request: Request) {
  const { allowed, corsOrigin } = resolveOrigin(request)
  if (!allowed) return new Response(null, { status: 403 })
  return new Response(null, { status: 204, headers: { ...corsHeaders(corsOrigin), Allow: ALLOWED_METHODS } })
}

export async function POST(request: Request) {
  const { allowed, corsOrigin } = resolveOrigin(request)
  if (!allowed) {
    return Response.json({ error: 'This origin is not allowed to connect.' }, { status: 403, headers: { 'Cache-Control': 'no-store' } })
  }

  const authorization = request.headers.get('authorization')
  if (!authorization || !/^Bearer\s+[A-Za-z0-9._~-]+$/i.test(authorization)) return unauthorized(corsOrigin)
  const context = await getAuthenticatedUserContext(request)
  if (!context || context.source !== 'bearer') return unauthorized(corsOrigin)

  const contentType = request.headers.get('content-type') ?? ''
  if (!contentType.toLowerCase().includes('application/json')) {
    return Response.json(
      { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Content-Type must be application/json.' } },
      { status: 415, headers: { 'Cache-Control': 'no-store', ...corsHeaders(corsOrigin) } },
    )
  }

  const declaredLength = Number(request.headers.get('content-length') ?? 0)
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
    return Response.json(
      { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Request body is too large.' } },
      { status: 413, headers: { 'Cache-Control': 'no-store', ...corsHeaders(corsOrigin) } },
    )
  }

  try {
    const server = createTwiggyMcpServer(context)
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
      maxRequestBodySize: MAX_BODY_BYTES,
    })
    await server.connect(transport)
    const response = await transport.handleRequest(request)
    const headers = new Headers(response.headers)
    headers.set('Cache-Control', 'no-store')
    for (const [key, value] of Object.entries(corsHeaders(corsOrigin))) headers.set(key, value)
    return new Response(response.body, { status: response.status, headers })
  } catch (error) {
    console.error('[mcp] request failed', { type: error instanceof Error ? error.name : typeof error })
    return Response.json(
      { jsonrpc: '2.0', id: null, error: { code: -32603, message: 'Internal server error.' } },
      { status: 500, headers: { 'Cache-Control': 'no-store', ...corsHeaders(corsOrigin) } },
    )
  }
}

function methodNotAllowed(corsOrigin: string | null): Response {
  return Response.json(
    { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Use POST for stateless Streamable HTTP MCP requests.' } },
    { status: 405, headers: { Allow: ALLOWED_METHODS, 'Cache-Control': 'no-store', ...corsHeaders(corsOrigin) } },
  )
}

export async function GET(request: Request) {
  const { allowed, corsOrigin } = resolveOrigin(request)
  if (!allowed) return new Response(null, { status: 403 })
  const authorization = request.headers.get('authorization')
  if (!authorization || !/^Bearer\s+[A-Za-z0-9._~-]+$/i.test(authorization)) return unauthorized(corsOrigin)
  const context = await getAuthenticatedUserContext(request)
  if (!context || context.source !== 'bearer') return unauthorized(corsOrigin)
  return methodNotAllowed(corsOrigin)
}

export async function DELETE(request: Request) {
  const { allowed, corsOrigin } = resolveOrigin(request)
  if (!allowed) return new Response(null, { status: 403 })
  const authorization = request.headers.get('authorization')
  if (!authorization || !/^Bearer\s+[A-Za-z0-9._~-]+$/i.test(authorization)) return unauthorized(corsOrigin)
  const context = await getAuthenticatedUserContext(request)
  if (!context || context.source !== 'bearer') return unauthorized(corsOrigin)
  return methodNotAllowed(corsOrigin)
}

export async function PUT(request: Request) {
  const { allowed, corsOrigin } = resolveOrigin(request)
  if (!allowed) return new Response(null, { status: 403 })
  return methodNotAllowed(corsOrigin)
}
