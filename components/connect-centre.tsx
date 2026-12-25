'use client'

import { useEffect, useMemo, useState } from 'react'
import {
  Braces,
  Check,
  CheckCircle2,
  CircleAlert,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  LoaderCircle,
  PlugZap,
  Server,
  ShieldCheck,
  Terminal,
  Wrench,
} from 'lucide-react'
import { createClient } from '@/lib/supabase/client'

const CITIES = ['Bengaluru', 'Chennai', 'Delhi', 'Hyderabad', 'Mumbai', 'Pune'] as const
const DIETS = [
  { value: 'veg', label: 'Vegetarian' },
  { value: 'jain', label: 'Jain' },
  { value: 'eggetarian', label: 'Eggetarian' },
  { value: 'nonveg', label: 'Non-vegetarian' },
] as const
const ALLERGENS = [
  { value: 'dairy', label: 'Dairy / milk' },
  { value: 'egg', label: 'Egg' },
  { value: 'gluten', label: 'Gluten / wheat' },
  { value: 'peanut', label: 'Peanut' },
  { value: 'shellfish', label: 'Shellfish' },
  { value: 'soy', label: 'Soy' },
  { value: 'tree_nut', label: 'Tree nuts' },
] as const

type ConnectionStatus = 'idle' | 'testing' | 'connected' | 'error'

type ToolAnnotation = {
  readOnlyHint?: boolean
  destructiveHint?: boolean
  idempotentHint?: boolean
  openWorldHint?: boolean
}

type ToolInfo = {
  name: string
  title?: string
  description?: string
  inputSchema?: { type?: string; properties?: Record<string, unknown>; required?: string[] }
  annotations?: ToolAnnotation
}

type ConnectionState = {
  status: ConnectionStatus
  serverName?: string
  serverVersion?: string
  protocolVersion?: string
  latencyMs?: number
  tools?: ToolInfo[]
  error?: string
}

type TokenSource = 'evaluation' | 'session' | null

function decodeJwtExpiry(token: string): Date | null {
  try {
    const segment = token.split('.')[1]
    if (!segment) return null
    const normalized = segment.replace(/-/g, '+').replace(/_/g, '/')
    const payload = JSON.parse(atob(normalized)) as { exp?: number }
    return typeof payload.exp === 'number' ? new Date(payload.exp * 1000) : null
  } catch {
    return null
  }
}

async function mcpRequest(token: string, body: Record<string, unknown>) {
  const response = await fetch('/mcp', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify(body),
  })
  const contentType = response.headers.get('content-type') ?? ''
  const text = await response.text()
  let payload: Record<string, unknown> = {}
  if (text) {
    if (contentType.includes('text/event-stream')) {
      const dataLines = text.split('\n').filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trim()).filter(Boolean)
      const last = dataLines[dataLines.length - 1]
      payload = last ? JSON.parse(last) as Record<string, unknown> : {}
    } else {
      payload = JSON.parse(text) as Record<string, unknown>
    }
  }
  const rpcError = payload.error as { message?: string } | undefined
  if (!response.ok || rpcError) {
    throw new Error(rpcError?.message ?? `Connection failed (HTTP ${response.status}).`)
  }
  return payload
}

function annotationBadges(annotations?: ToolAnnotation) {
  if (!annotations) return []
  const badges: { label: string; tone: 'read' | 'write' | 'warn' }[] = []
  badges.push(annotations.readOnlyHint ? { label: 'Read-only', tone: 'read' } : { label: 'Writes state', tone: 'write' })
  if (annotations.destructiveHint) badges.push({ label: 'Destructive', tone: 'warn' })
  if (annotations.idempotentHint) badges.push({ label: 'Idempotent', tone: 'read' })
  return badges
}

export function ConnectCentre() {
  const [origin] = useState(() => (typeof window === 'undefined' ? '' : window.location.origin))
  const [diet, setDiet] = useState('veg')
  const [allergens, setAllergens] = useState<string[]>([])
  const [city, setCity] = useState('Bengaluru')
  const [budget, setBudget] = useState('600')
  const [generating, setGenerating] = useState(false)
  const [generateError, setGenerateError] = useState('')
  const [token, setToken] = useState('')
  const [tokenSource, setTokenSource] = useState<TokenSource>(null)
  const [revealed, setRevealed] = useState(false)
  const [copied, setCopied] = useState('')
  const [connection, setConnection] = useState<ConnectionState>({ status: 'idle' })
  const [sessionEmail, setSessionEmail] = useState<string | null>(null)
  const [sessionChecked, setSessionChecked] = useState(false)
  const [sessionLoading, setSessionLoading] = useState(false)

  useEffect(() => {
    const supabase = createClient()
    void supabase.auth.getSession().then(({ data }) => {
      setSessionEmail(data.session?.user.email ?? null)
      setSessionChecked(true)
    })
  }, [])

  const endpoint = origin ? `${origin}/mcp` : '/mcp'
  const tokenExpiry = useMemo(() => (token ? decodeJwtExpiry(token) : null), [token])

  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(''), 2000)
    return () => window.clearTimeout(timer)
  }, [copied])

  async function copyText(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(key)
    } catch {
      setCopied('')
    }
  }

  async function testConnection(accessToken: string) {
    if (!accessToken) return
    setConnection({ status: 'testing' })
    const started = performance.now()
    try {
      const initialize = await mcpRequest(accessToken, {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-06-18',
          capabilities: {},
          clientInfo: { name: 'twiggy-connect-centre', version: '1.0.0' },
        },
      })
      const initResult = (initialize.result ?? {}) as {
        protocolVersion?: string
        serverInfo?: { name?: string; version?: string }
      }
      await fetch('/mcp', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
      })
      const list = await mcpRequest(accessToken, { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} })
      const tools = ((list.result as { tools?: ToolInfo[] } | undefined)?.tools ?? [])
      setConnection({
        status: 'connected',
        serverName: initResult.serverInfo?.name ?? 'twiggy-genie',
        serverVersion: initResult.serverInfo?.version,
        protocolVersion: initResult.protocolVersion,
        latencyMs: Math.round(performance.now() - started),
        tools,
      })
    } catch (error) {
      setConnection({
        status: 'error',
        error: error instanceof Error ? error.message : 'The connection test failed.',
      })
    }
  }

  async function generateEvaluationToken() {
    setGenerating(true)
    setGenerateError('')
    try {
      const response = await fetch('/api/eval/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ diet, allergens, city, budget: Number(budget) }),
      })
      const payload = await response.json().catch(() => ({})) as { token?: string; error?: string }
      if (!response.ok || !payload.token) {
        setGenerateError(payload.error ?? 'Could not create an evaluation token.')
        return
      }
      setToken(payload.token)
      setTokenSource('evaluation')
      setRevealed(false)
      await testConnection(payload.token)
    } catch {
      setGenerateError('The connection was interrupted while creating a token. Please try again.')
    } finally {
      setGenerating(false)
    }
  }

  async function applySessionToken() {
    setSessionLoading(true)
    setGenerateError('')
    try {
      const { data } = await createClient().auth.getSession()
      const accessToken = data.session?.access_token
      if (!accessToken) {
        setGenerateError('Sign in first to use your session token.')
        return
      }
      setToken(accessToken)
      setTokenSource('session')
      setRevealed(false)
      await testConnection(accessToken)
    } finally {
      setSessionLoading(false)
    }
  }

  const displayToken = token ? (revealed ? token : `${token.slice(0, 10)}${'•'.repeat(24)}${token.slice(-6)}`) : ''
  const clientConfig = JSON.stringify({
    mcpServers: {
      'twiggy-genie': {
        url: endpoint,
        headers: { Authorization: `Bearer ${token || '<YOUR_TOKEN>'}` },
      },
    },
  }, null, 2)
  const curlInitialize = `curl -s ${endpoint} \\
  -H "Authorization: Bearer ${token || '$TWIGGY_TOKEN'}" \\
  -H "Content-Type: application/json" \\
  -H "Accept: application/json, text/event-stream" \\
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"curl","version":"1.0.0"}}}'`
  const curlToken = `curl -s ${origin || 'https://your-app'}/api/eval/token \\
  -H "Content-Type: application/json" \\
  -d '{"diet":"veg","allergens":[],"city":"Bengaluru","budget":600}'`

  return (
    <section className="mx-auto max-w-6xl px-5 py-8 sm:px-8 sm:py-10">
      <div className="flex flex-wrap items-end justify-between gap-6 border-b border-border pb-7">
        <div className="max-w-2xl">
          <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-primary">Developer connections</p>
          <h1 className="mt-2 text-balance font-serif text-4xl font-semibold tracking-[-0.05em]">Bring Twiggy Genie into your own tools.</h1>
          <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
            One authenticated, stateless Streamable HTTP endpoint exposes the real cart and ordering ledger: eight tools, server-enforced food guardrails, bound confirmations and live order tracking.
          </p>
        </div>
        <div className="flex flex-wrap gap-2 font-mono text-[10px] uppercase tracking-[0.12em]">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-1.5"><ShieldCheck aria-hidden="true" className="size-3.5 text-primary" /> Bearer only</span>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-1.5"><Server aria-hidden="true" className="size-3.5 text-primary" /> Stateless HTTP</span>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-1.5"><Braces aria-hidden="true" className="size-3.5 text-primary" /> 8 tools</span>
        </div>
      </div>

      <div className="mt-7 overflow-hidden rounded-2xl bg-foreground text-background">
        <div className="flex items-center justify-between gap-4 border-b border-background/15 px-4 py-2.5">
          <span className="inline-flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.14em] text-background/70"><Terminal aria-hidden="true" className="size-3.5" /> MCP endpoint</span>
          <button
            type="button"
            onClick={() => void copyText('endpoint', endpoint)}
            className="inline-flex items-center gap-1.5 rounded-full border border-background/25 px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.1em] text-background transition-colors hover:bg-background/10"
          >
            {copied === 'endpoint' ? <Check aria-hidden="true" className="size-3" /> : <Copy aria-hidden="true" className="size-3" />}
            {copied === 'endpoint' ? 'Copied' : 'Copy URL'}
          </button>
        </div>
        <div className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="min-w-0 break-all font-mono text-sm"><span className="mr-2 rounded bg-primary px-1.5 py-0.5 text-[10px] font-semibold uppercase text-primary-foreground">POST</span>{endpoint}</p>
          <p className="shrink-0 font-mono text-[10px] text-background/60">JSON-RPC 2.0 · initialize → tools/list → tools/call</p>
        </div>
      </div>

      <div className="mt-7 grid gap-5 lg:grid-cols-2">
        <div className="rounded-2xl border border-border bg-card p-5 sm:p-6">
          <div className="flex items-center gap-2">
            <span className="grid size-8 place-items-center rounded-lg bg-secondary"><KeyRound aria-hidden="true" className="size-4" /></span>
            <div>
              <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">Step 1</p>
              <h2 className="font-semibold">Create an access token</h2>
            </div>
          </div>

          <form
            className="mt-5"
            onSubmit={(event) => {
              event.preventDefault()
              if (!generating) void generateEvaluationToken()
            }}
          >
            <p className="text-xs leading-relaxed text-muted-foreground">Generate an isolated evaluation profile and its Supabase session token. The token acts on behalf of that user only and expires with the session.</p>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="connect-diet" className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">Food preference</label>
                <select id="connect-diet" value={diet} onChange={(event) => setDiet(event.target.value)} className="mt-1.5 h-10 w-full rounded-xl border border-border bg-background px-3 text-sm outline-none focus:border-primary">
                  {DIETS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="connect-city" className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">City</label>
                <select id="connect-city" value={city} onChange={(event) => setCity(event.target.value)} className="mt-1.5 h-10 w-full rounded-xl border border-border bg-background px-3 text-sm outline-none focus:border-primary">
                  {CITIES.map((option) => <option key={option} value={option}>{option}</option>)}
                </select>
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="connect-budget" className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">Order budget (INR)</label>
                <input id="connect-budget" type="number" min={0} max={1000000} step={1} inputMode="numeric" value={budget} onChange={(event) => setBudget(event.target.value)} className="mt-1.5 h-10 w-full rounded-xl border border-border bg-background px-3 text-sm outline-none focus:border-primary" />
              </div>
            </div>
            <fieldset className="mt-4">
              <legend className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">Allergens to avoid</legend>
              <div className="mt-2 flex flex-wrap gap-2">
                {ALLERGENS.map((allergen) => {
                  const active = allergens.includes(allergen.value)
                  return (
                    <button
                      key={allergen.value}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setAllergens((current) => active ? current.filter((item) => item !== allergen.value) : [...current, allergen.value])}
                      className={`rounded-full border px-3 py-1.5 text-xs transition-colors ${active ? 'border-foreground bg-foreground text-background' : 'border-border text-muted-foreground hover:bg-secondary hover:text-foreground'}`}
                    >
                      {allergen.label}
                    </button>
                  )
                })}
              </div>
            </fieldset>
            <button
              type="submit"
              disabled={generating || budget.trim() === ''}
              className="mt-5 inline-flex h-11 w-full items-center justify-center gap-2 rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-45"
            >
              {generating ? <LoaderCircle aria-hidden="true" className="size-4 animate-spin" /> : <KeyRound aria-hidden="true" className="size-4" />}
              {tokenSource === 'evaluation' && token ? 'Replace evaluation token' : 'Generate evaluation token'}
            </button>
          </form>

          <div className="mt-5 border-t border-border pt-4">
            <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">Already signed in?</p>
            {!sessionChecked ? (
              <p className="mt-2 text-xs text-muted-foreground">Checking your session…</p>
            ) : sessionEmail ? (
              <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-muted-foreground">Use your own profile as <span className="text-foreground">{sessionEmail}</span>.</p>
                <button
                  type="button"
                  onClick={() => void applySessionToken()}
                  disabled={sessionLoading || generating}
                  className="inline-flex h-9 items-center justify-center gap-2 rounded-full border border-border px-4 text-xs font-semibold hover:bg-secondary disabled:opacity-45"
                >
                  {sessionLoading ? <LoaderCircle aria-hidden="true" className="size-3.5 animate-spin" /> : <ShieldCheck aria-hidden="true" className="size-3.5" />}
                  Use session token
                </button>
              </div>
            ) : (
              <p className="mt-2 text-xs leading-relaxed text-muted-foreground">Sign in to reuse your saved profile and delivery address with an MCP client. Evaluation profiles start without a delivery address, so pass <code className="font-mono text-[11px] text-foreground">delivery_address</code> to <code className="font-mono text-[11px] text-foreground">preview_order</code>.</p>
            )}
          </div>

          {generateError && <p role="alert" className="mt-4 rounded-xl border border-primary/30 bg-primary/5 px-3 py-2.5 text-xs leading-relaxed text-primary">{generateError}</p>}

          {token && (
            <div className="mt-5 rounded-xl border border-border bg-background p-3">
              <div className="flex items-center justify-between gap-3">
                <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">{tokenSource === 'session' ? 'Session token' : 'Evaluation token'} · sensitive</p>
                {tokenExpiry && <p className="font-mono text-[10px] text-muted-foreground">expires {tokenExpiry.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}</p>}
              </div>
              <div className="mt-2 flex items-start gap-2">
                <code className="min-w-0 flex-1 break-all font-mono text-[11px] leading-relaxed">{displayToken}</code>
                <button type="button" onClick={() => setRevealed((value) => !value)} aria-label={revealed ? 'Hide token' : 'Reveal token'} className="rounded-lg border border-border p-1.5 text-muted-foreground hover:bg-secondary hover:text-foreground">
                  {revealed ? <EyeOff aria-hidden="true" className="size-3.5" /> : <Eye aria-hidden="true" className="size-3.5" />}
                </button>
                <button type="button" onClick={() => void copyText('token', token)} aria-label="Copy token" className="rounded-lg border border-border p-1.5 text-muted-foreground hover:bg-secondary hover:text-foreground">
                  {copied === 'token' ? <Check aria-hidden="true" className="size-3.5 text-primary" /> : <Copy aria-hidden="true" className="size-3.5" />}
                </button>
              </div>
              <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">Treat it like a password. Anyone holding it can act as this user until it expires; never commit it or paste it into shared logs.</p>
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-border bg-card p-5 sm:p-6">
          <div className="flex items-center gap-2">
            <span className="grid size-8 place-items-center rounded-lg bg-secondary"><PlugZap aria-hidden="true" className="size-4" /></span>
            <div>
              <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">Step 2</p>
              <h2 className="font-semibold">Test the live connection</h2>
            </div>
          </div>
          <p className="mt-4 text-xs leading-relaxed text-muted-foreground">Runs <code className="font-mono text-[11px] text-foreground">initialize</code>, then <code className="font-mono text-[11px] text-foreground">tools/list</code> against this deployment using the token above. The catalogue below is not copied from docs; it is whatever the server actually advertises.</p>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => void testConnection(token)}
              disabled={!token || connection.status === 'testing'}
              className="inline-flex h-11 items-center justify-center gap-2 rounded-full bg-foreground px-5 text-sm font-semibold text-background transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
            >
              {connection.status === 'testing' ? <LoaderCircle aria-hidden="true" className="size-4 animate-spin" /> : <PlugZap aria-hidden="true" className="size-4" />}
              {connection.status === 'testing' ? 'Testing…' : 'Test connection'}
            </button>
            {!token && <span className="text-xs text-muted-foreground">Create or load a token first.</span>}
          </div>

          <div aria-live="polite" className="mt-4">
            {connection.status === 'idle' && (
              <p className="rounded-xl border border-dashed border-border px-4 py-4 text-xs leading-relaxed text-muted-foreground">No test yet. Generating a token tests the connection automatically.</p>
            )}
            {connection.status === 'error' && (
              <p role="alert" className="flex items-start gap-2 rounded-xl border border-primary/30 bg-primary/5 px-4 py-3 text-xs leading-relaxed text-primary">
                <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" /> {connection.error ?? 'The connection test failed.'}
              </p>
            )}
            {connection.status === 'connected' && (
              <dl className="grid grid-cols-2 gap-x-4 gap-y-3 rounded-xl border border-border bg-background p-4 text-xs">
                <div><dt className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">Status</dt><dd className="mt-1 inline-flex items-center gap-1.5 font-semibold"><CheckCircle2 aria-hidden="true" className="size-3.5 text-primary" /> Connected</dd></div>
                <div><dt className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">Round trip</dt><dd className="mt-1 font-mono">{connection.latencyMs} ms</dd></div>
                <div><dt className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">Server</dt><dd className="mt-1 font-mono">{connection.serverName} {connection.serverVersion ? `v${connection.serverVersion}` : ''}</dd></div>
                <div><dt className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">Protocol</dt><dd className="mt-1 font-mono">{connection.protocolVersion ?? 'negotiated'}</dd></div>
                <div className="col-span-2"><dt className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">Tools discovered</dt><dd className="mt-1 font-semibold">{connection.tools?.length ?? 0}</dd></div>
              </dl>
            )}
          </div>
        </div>
      </div>

      <div className="mt-9">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-primary">Live catalogue</p>
            <h2 className="mt-1 font-serif text-2xl font-semibold tracking-[-0.03em]">Tools this server actually exposes</h2>
          </div>
          {connection.status === 'connected' && (
            <span className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">
              <Wrench aria-hidden="true" className="size-3.5" /> fetched from {endpoint}
            </span>
          )}
        </div>

        {connection.status === 'connected' && connection.tools?.length ? (
          <div className="mt-5 grid gap-4 md:grid-cols-2">
            {connection.tools.map((tool) => (
              <article key={tool.name} className="flex flex-col rounded-2xl border border-border bg-card p-5">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="font-mono text-[11px] text-primary">{tool.name}</p>
                    <h3 className="mt-1 font-semibold">{tool.title ?? tool.name}</h3>
                  </div>
                  <div className="flex flex-wrap justify-end gap-1.5">
                    {annotationBadges(tool.annotations).map((badge) => (
                      <span
                        key={badge.label}
                        className={`rounded-full border px-2 py-0.5 font-mono text-[9px] uppercase tracking-[0.08em] ${badge.tone === 'warn' ? 'border-primary/40 text-primary' : badge.tone === 'write' ? 'border-foreground/30 text-foreground' : 'border-border text-muted-foreground'}`}
                      >
                        {badge.label}
                      </span>
                    ))}
                  </div>
                </div>
                <p className="mt-3 flex-1 text-xs leading-relaxed text-muted-foreground">{tool.description}</p>
                <div className="mt-4 border-t border-border pt-3">
                  <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">Inputs</p>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {(tool.inputSchema?.required ?? []).map((field) => (
                      <span key={field} className="rounded-md bg-secondary px-2 py-1 font-mono text-[10px]">{field}</span>
                    ))}
                    {Object.keys(tool.inputSchema?.properties ?? {}).filter((field) => !(tool.inputSchema?.required ?? []).includes(field)).map((field) => (
                      <span key={field} className="rounded-md border border-border px-2 py-1 font-mono text-[10px] text-muted-foreground">{field}?</span>
                    ))}
                    {!Object.keys(tool.inputSchema?.properties ?? {}).length && <span className="text-[11px] text-muted-foreground">No inputs</span>}
                  </div>
                </div>
              </article>
            ))}
          </div>
        ) : (
          <div className="mt-5 rounded-2xl border border-dashed border-border px-6 py-10 text-center">
            <span className="mx-auto grid size-11 place-items-center rounded-full bg-secondary"><Wrench aria-hidden="true" className="size-5 text-muted-foreground" /></span>
            <p className="mt-3 text-sm font-medium">{connection.status === 'testing' ? 'Asking the server for its tools…' : 'Connect once to load the live catalogue'}</p>
            <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-muted-foreground">Tool names, descriptions, input schemas and safety annotations appear here straight from <code className="font-mono">tools/list</code>.</p>
          </div>
        )}
      </div>

      <div className="mt-9 grid gap-5 lg:grid-cols-2">
        <div className="flex flex-col rounded-2xl border border-border bg-card p-5 sm:p-6">
          <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-primary">Client configuration</p>
          <h2 className="mt-1 font-serif text-xl font-semibold tracking-[-0.03em]">Cursor and compatible MCP clients</h2>
          <p className="mt-2 text-xs leading-relaxed text-muted-foreground">Example for clients that support remote Streamable HTTP MCP servers with custom headers, such as Cursor&apos;s MCP configuration. Client support varies; verify against your client&apos;s current documentation.</p>
          <div className="relative mt-4 min-w-0 flex-1 overflow-hidden rounded-xl bg-foreground text-background">
            <div className="flex items-center justify-between border-b border-background/15 px-3 py-2">
              <span className="font-mono text-[10px] uppercase tracking-[0.12em] text-background/70">mcp config</span>
              <button
                type="button"
                onClick={() => void copyText('config', clientConfig)}
                className="inline-flex items-center gap-1.5 rounded-full border border-background/25 px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.1em] transition-colors hover:bg-background/10"
              >
                {copied === 'config' ? <Check aria-hidden="true" className="size-3" /> : <Copy aria-hidden="true" className="size-3" />}
                {copied === 'config' ? 'Copied' : 'Copy JSON'}
              </button>
            </div>
            <pre className="max-h-72 overflow-auto px-4 py-3 font-mono text-[11px] leading-relaxed"><code>{clientConfig}</code></pre>
          </div>
          <p className="mt-3 text-[11px] leading-relaxed text-muted-foreground">This config includes your current token if one is loaded. Re-copy after generating a new token.</p>
        </div>

        <div className="flex flex-col rounded-2xl border border-border bg-card p-5 sm:p-6">
          <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-primary">Inspector</p>
          <h2 className="mt-1 font-serif text-xl font-semibold tracking-[-0.03em]">Test with MCP Inspector</h2>
          <ol className="mt-4 flex flex-col gap-3 text-xs leading-relaxed">
            <li className="flex gap-3"><span className="font-mono text-primary">1.</span><span>Run <code className="rounded bg-secondary px-1.5 py-0.5 font-mono text-[11px]">npx @modelcontextprotocol/inspector</code> locally and open the inspector URL it prints.</span></li>
            <li className="flex gap-3"><span className="font-mono text-primary">2.</span><span>Set <strong>Transport Type</strong> to <code className="rounded bg-secondary px-1.5 py-0.5 font-mono text-[11px]">Streamable HTTP</code> and <strong>URL</strong> to <code className="break-all rounded bg-secondary px-1.5 py-0.5 font-mono text-[11px]">{endpoint}</code>.</span></li>
            <li className="flex gap-3"><span className="font-mono text-primary">3.</span><span>Under <strong>Authentication</strong>, set <strong>Header Name</strong> to <code className="rounded bg-secondary px-1.5 py-0.5 font-mono text-[11px]">Authorization</code> and <strong>Bearer Token</strong> to the token from step 1, then connect and open the <strong>Tools</strong> tab.</span></li>
          </ol>
          <div className="mt-4 overflow-hidden rounded-xl bg-foreground text-background">
            <div className="flex items-center justify-between border-b border-background/15 px-3 py-2">
              <span className="font-mono text-[10px] uppercase tracking-[0.12em] text-background/70">curl · initialize</span>
              <button
                type="button"
                onClick={() => void copyText('curl', curlInitialize)}
                className="inline-flex items-center gap-1.5 rounded-full border border-background/25 px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.1em] transition-colors hover:bg-background/10"
              >
                {copied === 'curl' ? <Check aria-hidden="true" className="size-3" /> : <Copy aria-hidden="true" className="size-3" />}
                {copied === 'curl' ? 'Copied' : 'Copy'}
              </button>
            </div>
            <pre className="max-h-56 overflow-auto px-4 py-3 font-mono text-[11px] leading-relaxed"><code>{curlInitialize}</code></pre>
          </div>
        </div>
      </div>

      <div className="mt-5 grid gap-5 lg:grid-cols-2">
        <div className="rounded-2xl border border-border p-5 sm:p-6">
          <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-primary">Evaluation tokens</p>
          <h2 className="mt-1 font-serif text-xl font-semibold tracking-[-0.03em]">Issue a token from the command line</h2>
          <p className="mt-2 text-xs leading-relaxed text-muted-foreground">Allowed diets: veg, jain, eggetarian, nonveg. Allowed allergens: dairy, egg, gluten, peanut, shellfish, soy, tree_nut. Budgets are integer rupees, capped at 10,00,000. Responses are <code className="font-mono">{'{ token }'}</code>; the endpoint is rate limited to five tokens per minute per IP.</p>
          <div className="mt-4 overflow-hidden rounded-xl bg-foreground text-background">
            <div className="flex items-center justify-between border-b border-background/15 px-3 py-2">
              <span className="font-mono text-[10px] uppercase tracking-[0.12em] text-background/70">curl · POST /api/eval/token</span>
              <button
                type="button"
                onClick={() => void copyText('token-curl', curlToken)}
                className="inline-flex items-center gap-1.5 rounded-full border border-background/25 px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.1em] transition-colors hover:bg-background/10"
              >
                {copied === 'token-curl' ? <Check aria-hidden="true" className="size-3" /> : <Copy aria-hidden="true" className="size-3" />}
                {copied === 'token-curl' ? 'Copied' : 'Copy'}
              </button>
            </div>
            <pre className="max-h-56 overflow-auto px-4 py-3 font-mono text-[11px] leading-relaxed"><code>{curlToken}</code></pre>
          </div>
          <p className="mt-3 text-[11px] leading-relaxed text-muted-foreground">Evaluation users have no saved delivery address; send <code className="font-mono">delivery_address</code> with <code className="font-mono">preview_order</code> or update the profile first.</p>
        </div>

        <div className="rounded-2xl border border-border p-5 sm:p-6">
          <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-primary">Compatibility notes</p>
          <h2 className="mt-1 font-serif text-xl font-semibold tracking-[-0.03em]">Claude and other remote clients</h2>
          <ul className="mt-4 flex flex-col gap-3 text-xs leading-relaxed text-muted-foreground">
            <li className="flex gap-2.5"><ShieldCheck aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-primary" /><span>Twiggy Genie requires <code className="font-mono text-foreground">Authorization: Bearer &lt;token&gt;</code> on every request and validates the token with Supabase before any MCP method runs.</span></li>
            <li className="flex gap-2.5"><CircleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-primary" /><span><strong className="text-foreground">Claude (web and Desktop)</strong> can connect to remote MCP servers as custom connectors on plans that include them, but custom request headers are not supported consistently across those clients. If your Claude client cannot attach an Authorization header, use an MCP client that supports custom headers instead. This server was not tested against Claude in this environment.</span></li>
            <li className="flex gap-2.5"><ShieldCheck aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-primary" /><span>The transport is stateless Streamable HTTP: no session ID, no server-side conversation state, POST-only JSON-RPC, 64 KB request limit and same-origin browser protection. Some older MCP clients that only speak stdio or SSE-only transports will not connect.</span></li>
          </ul>
        </div>
      </div>
    </section>
  )
}
