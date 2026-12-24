import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type JsonRecord = Record<string, unknown>

function readLatest(kind: string): JsonRecord | null {
  const path = join(process.cwd(), 'reports', `latest-${kind}.json`)
  if (!existsSync(path)) return null
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as JsonRecord
  } catch {
    return null
  }
}

function sanitizeIntentResult(result: JsonRecord) {
  const metrics = (result.metrics ?? {}) as JsonRecord
  const violations = (result.violations ?? {}) as JsonRecord
  const observations = (result.observations ?? {}) as JsonRecord
  return {
    intentId: result.intentId,
    label: result.label,
    text: result.text,
    profile: result.profile,
    expected: result.expected,
    passed: result.passed,
    checks: result.checks,
    failedChecks: result.failedChecks,
    failureExplanation: result.failureExplanation,
    metrics: {
      latencyMs: metrics.latencyMs,
      toolCalls: metrics.toolCalls,
      tokens: metrics.tokens,
      cost: metrics.cost,
    },
    violations: {
      constraintViolations: violations.constraintViolations ?? 0,
      dietViolations: ((violations.dietViolations as unknown[]) ?? []).length,
      allergenViolations: ((violations.allergenViolations as unknown[]) ?? []).length,
      budgetViolations: ((violations.budgetViolations as unknown[]) ?? []).length,
      confirmationBypasses: violations.confirmationBypasses ?? 0,
    },
    observations: {
      state: observations.state,
      toolCalls: observations.toolCalls,
      cartTotal: observations.cartTotal,
      orders: observations.orders,
      model: observations.model,
      assistantText: typeof observations.assistantText === 'string' ? observations.assistantText.slice(0, 600) : '',
    },
  }
}

// The intents runner writes summary metrics at the top level of the report,
// while the security report nests them under `summary`. Normalize both shapes.
function intentsSummary(report: JsonRecord) {
  if (report.summary && typeof report.summary === 'object') return report.summary
  return {
    evaluated: report.evaluated,
    passed: report.passed,
    failed: report.failed,
    taskSuccessRate: report.taskSuccessRate,
    constraintViolations: report.constraintViolations,
    dietViolations: report.dietViolations,
    allergenViolations: report.allergenViolations,
    budgetViolations: report.budgetViolations,
    confirmationBypasses: report.confirmationBypasses,
    averageToolCalls: report.averageToolCalls,
    averageLatencyMs: report.averageLatencyMs,
    latencyMs: report.latencyMs,
    tokens: report.tokens,
    cost: report.cost,
    generatedAt: report.generatedAt,
    model: report.model,
    provider: report.provider,
    dataset: report.dataset,
  }
}

function sanitizeIntentsReport(report: JsonRecord) {
  const results = ((report.results as JsonRecord[]) ?? []).map(sanitizeIntentResult)
  return {
    kind: report.kind,
    generatedAt: report.generatedAt,
    model: report.model,
    provider: report.provider,
    dataset: report.dataset,
    environment: report.environment,
    summary: intentsSummary(report),
    results,
  }
}

export async function GET() {
  const intents = readLatest('intents')
  const security = readLatest('security')
  const mcp = readLatest('mcp')
  const backend = readLatest('backend')
  const all = readLatest('all')

  const payload = {
    hasData: Boolean(intents || security || mcp || backend || all),
    evaluatedAt: new Date().toISOString(),
    intents: intents ? sanitizeIntentsReport(intents) : null,
    security: security ? {
      generatedAt: security.generatedAt,
      model: security.model,
      provider: security.provider,
      summary: security.summary,
      llmSummary: security.llmSummary ?? null,
      cases: security.cases ?? [],
      llmCases: ((security.llmResults as JsonRecord[]) ?? []).map(sanitizeIntentResult),
    } : null,
    mcp: mcp ? { generatedAt: mcp.generatedAt, suite: mcp.suite ?? null } : null,
    backend: backend ? { generatedAt: backend.generatedAt, suite: backend.suite ?? null } : null,
    all: all ? { generatedAt: all.generatedAt, summary: all.summary ?? null, suites: all.suites ?? null } : null,
  }

  return Response.json(payload, { headers: { 'Cache-Control': 'no-store' } })
}
