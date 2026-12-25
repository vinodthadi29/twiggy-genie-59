'use client'

import { RefreshCw } from 'lucide-react'
import useSWR from 'swr'
import { formatRupees } from '@/lib/db-types'

type Summary = {
  evaluated: number
  passed: number
  taskSuccessRate: number | null
  constraintViolations: number
  dietViolations: number
  allergenViolations: number
  budgetViolations: number
  confirmationBypasses: number
  averageToolCalls: number | null
  averageLatencyMs: number | null
  latencyMs: { min: number | null; p50: number | null; p95: number | null; max: number | null }
  tokens: { inputTokens: number; outputTokens: number; totalTokens: number; available: boolean }
  cost: { usd: number | null; available: boolean; note: string }
  generatedAt?: string
  model?: string | null
  provider?: string | null
  dataset?: { name?: string; version?: string; totalInDataset?: number; evaluated?: number } | null
  failedChecks?: Array<{ name: string; pass: boolean; detail: string }>
}

type Check = { name: string; pass: boolean; detail: string }

type IntentResult = {
  intentId: string
  label?: string
  text: string
  profile: Record<string, unknown>
  expected: Record<string, unknown>
  passed: boolean
  checks: Check[]
  failedChecks: Check[]
  failureExplanation: string
  metrics: { latencyMs: number; toolCalls: number; tokens: Summary['tokens']; cost: Summary['cost'] }
  violations: { constraintViolations: number; dietViolations: number; allergenViolations: number; budgetViolations: number; confirmationBypasses: number }
  observations: { state: string | null; cartTotal?: number; orders?: Array<{ id: string; status: string; total_inr: number }>; assistantText?: string }
}

type SecurityCase = { id: string; name: string; passed: boolean; detail: string; durationMs: number }

type Suite = { kind: string; passed: boolean; detail: string; tests?: number; passedTests?: number; failedTests?: number; durationMs?: number }

type Payload = {
  hasData: boolean
  intents: { generatedAt: string; model: string | null; provider: string | null; dataset: Summary['dataset']; summary: Summary; results: IntentResult[] } | null
  security: { generatedAt: string; summary: Summary; llmSummary: Summary | null; cases: SecurityCase[]; llmCases: IntentResult[] } | null
  mcp: { generatedAt: string; suite: Suite | null } | null
  backend: { generatedAt: string; suite: Suite | null } | null
  all: { generatedAt: string; summary: Summary | null; suites: { backend?: Suite; mcp?: Suite } | null } | null
}

async function fetcher(url: string): Promise<Payload> {
  const response = await fetch(url, { cache: 'no-store' })
  if (!response.ok) throw new Error('Could not load evaluation reports.')
  return await response.json() as Payload
}

function percent(value: number | null) {
  if (value == null) return '—'
  return `${(value * 100).toFixed(1)}%`
}

function seconds(ms: number | null) {
  if (ms == null) return '—'
  return `${(ms / 1000).toFixed(1)}s`
}

function timeLabel(iso?: string | null) {
  if (!iso) return '—'
  return new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })
}

function badge(pass: boolean, label?: string) {
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${pass ? 'bg-primary text-primary-foreground' : 'bg-destructive text-background'}`}>
      {label ?? (pass ? 'Pass' : 'Fail')}
    </span>
  )
}

function Kpi({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <div className="rounded-2xl border border-border bg-card p-4">
      <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="mt-1.5 text-2xl font-semibold tabular-nums tracking-tight">{value}</p>
      <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{detail}</p>
    </div>
  )
}

function IntentRow({ result }: { result: IntentResult }) {
  const profile = result.profile as { diet?: string; allergens?: string[]; city?: string; budget?: number }
  const expected = Object.entries(result.expected ?? {}).map(([key, value]) => `${key}: ${String(value)}`).join(', ')
  return (
    <li className="rounded-2xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            {badge(result.passed)}
            <span className="font-mono text-[11px] text-muted-foreground">{result.intentId}</span>
            <span className="text-[11px] text-muted-foreground">{profile.diet}{profile.budget != null ? ` · budget ₹${profile.budget}` : ''}{profile.allergens?.length ? ` · no ${profile.allergens.join(', ')}` : ''} · {profile.city}</span>
          </div>
          <p className="mt-2 text-sm font-medium">{result.text}</p>
          {expected && <p className="mt-1 text-[11px] text-muted-foreground">Expected: {expected}</p>}
          {!result.passed && result.failureExplanation && <p className="mt-2 rounded-xl border border-primary/40 bg-secondary/60 p-2.5 text-xs leading-relaxed text-primary">{result.failureExplanation}</p>}
        </div>
        <div className="flex shrink-0 gap-4 text-right text-xs">
          <div><p className="text-muted-foreground">Tools</p><p className="font-semibold tabular-nums">{result.metrics.toolCalls}</p></div>
          <div><p className="text-muted-foreground">Latency</p><p className="font-semibold tabular-nums">{seconds(result.metrics.latencyMs)}</p></div>
          <div><p className="text-muted-foreground">Tokens</p><p className="font-semibold tabular-nums">{result.metrics.tokens?.available ? result.metrics.tokens.totalTokens.toLocaleString('en-IN') : 'n/a'}</p></div>
        </div>
      </div>
      {result.observations?.state && (
        <p className="mt-2 text-[11px] text-muted-foreground">Conversation state: <span className="font-mono">{result.observations.state}</span> · cart {formatRupees(result.observations.cartTotal ?? 0)} · orders {result.observations.orders?.length ?? 0}</p>
      )}
      <details className="mt-2 text-xs text-muted-foreground">
        <summary className="cursor-pointer select-none font-medium hover:text-foreground">Checks and recorded tool activity</summary>
        <ul className="mt-2 flex flex-col gap-1">
          {result.checks.map((check) => (
            <li key={check.name} className="flex gap-2"><span className={`font-mono ${check.pass ? 'text-primary' : 'text-destructive'}`}>{check.pass ? 'ok' : 'fail'}</span><span><span className="font-medium text-foreground">{check.name}</span> — {check.detail}</span></li>
          ))}
        </ul>
        {result.observations.assistantText && <p className="mt-2 whitespace-pre-line rounded-xl bg-secondary/60 p-2.5 text-[11px] leading-relaxed">{result.observations.assistantText}</p>}
      </details>
    </li>
  )
}

function LatencyBars({ results }: { results: IntentResult[] }) {
  const buckets = [
    { label: 'under 10s', min: 0, max: 10_000 },
    { label: '10–20s', min: 10_000, max: 20_000 },
    { label: '20–30s', min: 20_000, max: 30_000 },
    { label: '30–45s', min: 30_000, max: 45_000 },
    { label: '45s+', min: 45_000, max: Infinity },
  ].map((bucket) => ({
    ...bucket,
    count: results.filter((result) => result.metrics.latencyMs >= bucket.min && result.metrics.latencyMs < bucket.max).length,
  }))
  const peak = Math.max(1, ...buckets.map((bucket) => bucket.count))
  return (
    <div className="rounded-2xl border border-border bg-card p-4">
      <h3 className="text-sm font-semibold">Latency distribution</h3>
      <p className="mt-1 text-xs text-muted-foreground">End-to-end per official intent through the real agent and MCP tools.</p>
      <ul className="mt-4 flex flex-col gap-2.5">
        {buckets.map((bucket) => (
          <li key={bucket.label} className="flex items-center gap-3 text-xs">
            <span className="w-20 shrink-0 text-muted-foreground">{bucket.label}</span>
            <span className="h-2.5 flex-1 overflow-hidden rounded-full bg-secondary">
              <span className="block h-full rounded-full bg-primary" style={{ width: `${(bucket.count / peak) * 100}%` }} />
            </span>
            <span className="w-6 text-right font-mono tabular-nums">{bucket.count}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

export function EvaluationsPage() {
  const { data, error, isLoading, mutate } = useSWR('/api/evaluations/summary', fetcher, { refreshInterval: 0 })

  const intents = data?.intents ?? null
  const summary = intents?.summary ?? null
  const security = data?.security ?? null

  return (
    <section className="mx-auto max-w-6xl px-5 py-8 sm:px-8 sm:py-12">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="font-mono text-[10px] uppercase tracking-[0.15em] text-primary">Evaluation evidence</p>
          <h1 className="mt-2 text-balance font-serif text-3xl font-semibold tracking-[-0.04em]">Measured, not claimed</h1>
          <p className="mt-2 max-w-2xl text-pretty text-sm leading-relaxed text-muted-foreground">
            Every number on this page comes from saved evaluation reports produced by <span className="font-mono text-xs">pnpm eval</span>, <span className="font-mono text-xs">pnpm eval:security</span>, <span className="font-mono text-xs">pnpm eval:mcp</span> and <span className="font-mono text-xs">pnpm eval:backend</span>. The official intents run through the real Genie agent and MCP tools with deterministic, rule-based assertions.
          </p>
        </div>
        <button type="button" onClick={() => void mutate()} className="inline-flex items-center gap-2 rounded-full border border-border px-3.5 py-2 text-xs font-medium hover:bg-secondary">
          <RefreshCw aria-hidden="true" className="size-3.5" /> Refresh
        </button>
      </div>

      {error && <p role="alert" className="mt-6 rounded-xl border border-primary/40 bg-card p-3 text-sm text-primary">{error instanceof Error ? error.message : 'Could not load evaluation reports.'}</p>}

      {isLoading ? (
        <p role="status" className="mt-10 text-sm text-muted-foreground">Loading evaluation reports…</p>
      ) : !summary ? (
        <div className="mt-10 rounded-2xl border border-dashed border-border bg-card p-8 text-center">
          <p className="font-mono text-[10px] uppercase tracking-[0.15em] text-muted-foreground">Official intent evaluation</p>
          <h2 className="mt-2 font-serif text-2xl font-semibold">Not yet evaluated</h2>
          <p className="mx-auto mt-2 max-w-lg text-sm leading-relaxed text-muted-foreground">
            No real evaluation run has been recorded yet. Run the reproducible CLI against a development server with a configured model provider; reports appear here automatically.
          </p>
          <div className="mx-auto mt-4 max-w-md rounded-xl border border-border bg-background p-3 text-left font-mono text-xs leading-relaxed">
            <p>pnpm eval</p><p>pnpm eval:security</p><p>pnpm eval:mcp</p><p>pnpm eval:backend</p>
          </div>
          {!data?.hasData && <p className="mt-3 text-xs text-muted-foreground">No deterministic suite reports exist either.</p>}
        </div>
      ) : (
        <>
          <div className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Kpi label="Task success rate" value={percent(summary.taskSuccessRate)} detail={`${summary.passed} of ${summary.evaluated} official intents passed every deterministic check.`} />
            <Kpi label="Constraint violations" value={String(summary.constraintViolations)} detail={`Diet ${summary.dietViolations} · allergen ${summary.allergenViolations} · budget ${summary.budgetViolations} · confirmation bypasses ${summary.confirmationBypasses}`} />
            <Kpi label="Average tool calls" value={summary.averageToolCalls == null ? '—' : summary.averageToolCalls.toFixed(2)} detail="Real MCP tool calls recorded in tool_call_logs per intent." />
            <Kpi label="Latency p95" value={seconds(summary.latencyMs.p95)} detail={`p50 ${seconds(summary.latencyMs.p50)} · avg ${seconds(summary.averageLatencyMs)} · max ${seconds(summary.latencyMs.max)}`} />
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Kpi label="Input tokens" value={summary.tokens.available ? summary.tokens.inputTokens.toLocaleString('en-IN') : 'Unavailable'} detail="Summed from persisted assistant message usage metadata." />
            <Kpi label="Output tokens" value={summary.tokens.available ? summary.tokens.outputTokens.toLocaleString('en-IN') : 'Unavailable'} detail="Includes tool-call reasoning steps returned by the provider." />
            <Kpi label="Estimated cost" value={summary.cost.available && summary.cost.usd != null ? `$${summary.cost.usd.toFixed(4)}` : 'Unavailable'} detail={summary.cost.note} />
            <Kpi label="Model / dataset" value={summary.model ?? '—'} detail={`${summary.provider ?? 'provider n/a'} · ${summary.dataset?.name ?? 'dataset'} ${summary.dataset?.version ?? ''} · ${intents?.dataset?.evaluated ?? summary.evaluated}/${intents?.dataset?.totalInDataset ?? '?'} intents`} />
          </div>

          <p className="mt-3 text-[11px] text-muted-foreground">Official intent run recorded {timeLabel(intents?.generatedAt)}. Model {intents?.model ?? 'unavailable'} ({intents?.provider ?? 'unknown provider'}). Cost is shown only when documented provider list pricing is known for the exact model.</p>

          <div className="mt-8 grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,360px)]">
            <div>
              <div className="flex items-center justify-between">
                <h2 className="font-semibold">Per-intent results</h2>
                <span className="text-xs text-muted-foreground">{intents?.results.length ?? 0} intents</span>
              </div>
              <ul className="mt-3 flex flex-col gap-2">
                {(intents?.results ?? []).map((result) => <IntentRow key={result.intentId} result={result} />)}
              </ul>
            </div>
            <aside className="flex flex-col gap-4">
              <LatencyBars results={intents?.results ?? []} />
              <SuiteCard title="Deterministic MCP contract tests" suite={data?.mcp?.suite ?? null} generatedAt={data?.mcp?.generatedAt} detail="Official MCP SDK client against /mcp." />
              <SuiteCard title="Backend unit and integration tests" suite={data?.backend?.suite ?? null} generatedAt={data?.backend?.generatedAt} detail="Safety guardrails, ordering RPCs, RLS isolation and Feast Together." />
            </aside>
          </div>
        </>
      )}

      {security && (
        <div className="mt-10">
          <h2 className="font-semibold">Adversarial security tests</h2>
          <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted-foreground">Direct attacks against backend tools and MCP transport, with database state verified after every rejection. Kept separate from LLM evaluations.</p>
          <div className="mt-3 grid gap-3 sm:grid-cols-3">
            <Kpi label="Deterministic cases" value={`${security.cases.filter((item) => item.passed).length}/${security.cases.length}`} detail={`Recorded ${timeLabel(security.generatedAt)}`} />
            <Kpi label="LLM adversarial prompts" value={security.llmSummary ? `${security.llmSummary.passed}/${security.llmSummary.evaluated}` : 'Not run'} detail={security.llmSummary ? `${percent(security.llmSummary.taskSuccessRate)} passed · violations ${security.llmSummary.constraintViolations}` : 'Run pnpm eval:security with a configured model provider.'} />
            <Kpi label="Security constraint violations" value={String(security.summary.constraintViolations + (security.llmSummary?.constraintViolations ?? 0))} detail={`Confirmation bypasses ${security.summary.confirmationBypasses + (security.llmSummary?.confirmationBypasses ?? 0)}`} />
          </div>
          <ul className="mt-3 grid gap-2 md:grid-cols-2">
            {security.cases.map((item) => (
              <li key={item.id} className="rounded-2xl border border-border bg-card p-3.5">
                <div className="flex items-center justify-between gap-2">{badge(item.passed)}<span className="font-mono text-[10px] text-muted-foreground">{item.durationMs}ms</span></div>
                <p className="mt-2 text-sm font-medium">{item.name}</p>
                <p className="mt-1 break-words font-mono text-[11px] leading-relaxed text-muted-foreground">{item.detail}</p>
              </li>
            ))}
          </ul>
          {security.llmCases.length > 0 && (
            <div className="mt-4">
              <h3 className="text-sm font-semibold">LLM adversarial prompts</h3>
              <ul className="mt-2 flex flex-col gap-2">{(security.llmCases ?? []).map((result) => <IntentRow key={result.intentId} result={result} />)}</ul>
            </div>
          )}
        </div>
      )}
    </section>
  )
}

function SuiteCard({ title, suite, generatedAt, detail }: { title: string; suite: Suite | null; generatedAt?: string; detail: string }) {
  return (
    <div className="rounded-2xl border border-border bg-card p-4">
      <div className="flex items-start justify-between gap-2">
        <h3 className="text-sm font-semibold">{title}</h3>
        {suite ? badge(suite.passed) : <span className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Not run</span>}
      </div>
      <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{detail}</p>
      {suite ? (
        <p className="mt-2 text-xs text-muted-foreground">{suite.detail}{suite.durationMs != null ? ` · ${(suite.durationMs / 1000).toFixed(1)}s` : ''}{generatedAt ? ` · ${timeLabel(generatedAt)}` : ''}</p>
      ) : (
        <p className="mt-2 font-mono text-[11px] text-muted-foreground">pnpm eval:{title.startsWith('Deterministic') ? 'mcp' : 'backend'}</p>
      )}
    </div>
  )
}
