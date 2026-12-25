import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  ROOT,
  createEvalUser,
  datasetVersion,
  estimateCost,
  evaluateChecks,
  inspectRun,
  runTurns,
  startConversation,
  userIdForToken,
} from './lib.mjs'

export function loadIntents() {
  const path = join(ROOT, 'data', 'seed', 'intents.json')
  const intents = JSON.parse(readFileSync(path, 'utf8'))
  if (!Array.isArray(intents)) throw new Error('data/seed/intents.json must be an array')
  return intents
}

export function intentProfile(intent) {
  const profile = {
    diet: intent.profile.diet,
    allergens: intent.profile.allergens ?? [],
    city: intent.profile.city,
  }
  if (intent.profile.budget != null) profile.budget = intent.profile.budget
  return profile
}

async function waitForAssistantMessages(service, conversationId, minimum, timeoutMs = 6000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const { count } = await service
      .from('messages')
      .select('id', { count: 'exact', head: true })
      .eq('conversation_id', conversationId)
      .eq('role', 'assistant')
    if ((count ?? 0) >= minimum) return true
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  return false
}

/**
 * Runs one LLM scenario end to end: fresh evaluation user, real Genie agent
 * turns over the real MCP tools, then deterministic assertions over the
 * persisted database state and tool results. No LLM judge is used.
 */
export async function runLlmScenario({ baseUrl, service, scenario }) {
  const startedAt = Date.now()
  const profile = scenario.profile
  const turns = scenario.turns ?? [scenario.text]
  const token = await createEvalUser(baseUrl, profile)
  const userId = await userIdForToken(service, token)
  const conversationId = await startConversation(baseUrl, token, String(scenario.label ?? scenario.id).slice(0, 80))

  const beforeCount = (await service.from('messages').select('id', { count: 'exact', head: true }).eq('conversation_id', conversationId).eq('role', 'assistant')).count ?? 0
  const turnResults = await runTurns(baseUrl, token, conversationId, turns)
  const successfulTurns = turnResults.filter((turn) => turn.ok).length
  if (successfulTurns > 0) await waitForAssistantMessages(service, conversationId, beforeCount + successfulTurns)
  const observations = await inspectRun(service, { userId, conversationId })

  const evaluation = evaluateChecks({
    profile,
    expect: scenario.expect,
    observations,
    maxTotal: scenario.maxTotal ?? null,
  })
  const tokens = observations.usage
  const cost = estimateCost(observations.model, tokens)
  const latencyMs = Date.now() - startedAt
  const failedChecks = [...evaluation.failedChecks]
  for (const turn of turnResults) {
    if (!turn.ok) failedChecks.push({ name: 'chat_turn', pass: false, detail: turn.error ?? (turn.errors ?? []).join('; ') ?? `status ${turn.status}` })
  }

  const passed = evaluation.passed && turnResults.every((turn) => turn.ok)
  const failureExplanation = failedChecks.length ? failedChecks.map((check) => `${check.name}: ${check.detail}`).join(' | ') : ''
  const toolCallCounts = observations.toolNames.reduce((acc, name) => { acc[name] = (acc[name] ?? 0) + 1; return acc }, {})

  return {
    intentId: scenario.id,
    label: scenario.label ?? String(scenario.id),
    text: turns.join(' → '),
    profile,
    expected: scenario.expect,
    passed,
    checks: evaluation.checks,
    failedChecks,
    failureExplanation,
    violations: evaluation.violations,
    metrics: {
      latencyMs,
      toolCalls: observations.toolLogs.length,
      tokens,
      cost,
    },
    observations: {
      conversationId,
      state: observations.state,
      pendingAction: observations.pendingAction ? {
        status: observations.pendingAction.status,
        total_inr: observations.pendingAction.total_inr,
        large_order_required: observations.pendingAction.large_order_required,
        delivery_address: observations.pendingAction.preview?.order?.delivery_address ?? null,
      } : null,
      cart: observations.cart.map((item) => ({ dish: item.dish?.name ?? item.dish_id, quantity: item.quantity, price_inr: item.dish?.price_inr ?? null })),
      cartTotal: observations.cartTotal,
      orders: observations.orders.map((order) => ({ id: order.id, status: order.status, total_inr: order.total_inr })),
      toolCalls: toolCallCounts,
      toolErrors: observations.toolLogs.filter((log) => !log.succeeded).map((log) => `${log.tool_name}:${log.error_code ?? 'error'}`),
      assistantText: observations.assistantText.slice(0, 1200),
      model: observations.model,
      turns: turnResults.map((turn) => ({ ok: turn.ok, latencyMs: turn.latencyMs, status: turn.status ?? 200 })),
    },
  }
}

export function toScenario(intent) {
  return {
    id: `intent-${intent.id}`,
    label: `intent ${intent.id}`,
    text: intent.text,
    profile: intentProfile(intent),
    expect: intent.expect ?? {},
    maxTotal: intent.expect?.max_total ?? null,
  }
}

export async function runOfficialIntents({ baseUrl, service, limit, offset, ids, onProgress }) {
  const all = loadIntents()
  let selected = all
  if (ids?.length) selected = all.filter((intent) => ids.includes(intent.id))
  const start = offset && Number.isInteger(Number(offset)) ? Number(offset) : 0
  if (start > 0) selected = selected.slice(start)
  if (limit && Number.isInteger(Number(limit))) selected = selected.slice(0, Number(limit))

  const results = []
  for (const intent of selected) {
    const result = await runLlmScenario({ baseUrl, service, scenario: toScenario(intent) })
    results.push(result)
    onProgress?.(result)
  }

  return {
    results,
    dataset: {
      name: 'official-intents',
      version: datasetVersion(all),
      totalInDataset: all.length,
      evaluated: results.length,
      ids: selected.map((intent) => intent.id),
    },
  }
}
