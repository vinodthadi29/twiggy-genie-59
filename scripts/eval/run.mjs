#!/usr/bin/env node
import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  ROOT,
  apiFetch,
  createEvalUser,
  datasetVersion,
  loadLocalEnv,
  parseArgs,
  requireService,
  summarizeResults,
  writeReport,
} from './lib.mjs'
import { loadIntents, runOfficialIntents } from './intents.mjs'
import { runLlmAdversarialCases, runSecurityCases } from './security.mjs'

const args = parseArgs()
loadLocalEnv()

const mode = String(args.mode ?? 'intents').toLowerCase()
const baseUrl = String(args.baseUrl ?? 'http://localhost:3000')
const skipLlm = Boolean(args.skipLlm || args['skip-llm'])
const limit = args.limit ? Number(args.limit) : undefined
const offset = args.offset ? Number(args.offset) : 0
const merge = Boolean(args.merge)
const ids = args.ids ? String(args.ids).split(',').map((value) => Number(value.trim())).filter(Number.isFinite) : undefined
const generatedAt = new Date().toISOString()

function log(message) { process.stdout.write(`${message}\n`) }

function formatSummary(summary) {
  return [
    `kind=${summary.kind} evaluated=${summary.evaluated} passed=${summary.passed} successRate=${summary.taskSuccessRate == null ? 'n/a' : (summary.taskSuccessRate * 100).toFixed(1) + '%'}`,
    `violations: total=${summary.constraintViolations} diet=${summary.dietViolations} allergen=${summary.allergenViolations} budget=${summary.budgetViolations} bypasses=${summary.confirmationBypasses}`,
    `avgToolCalls=${summary.averageToolCalls?.toFixed(2) ?? 'n/a'} avgLatencyMs=${Math.round(summary.averageLatencyMs ?? 0)} p95LatencyMs=${summary.latencyMs?.p95 ?? 'n/a'}`,
    `tokens=${summary.tokens.available ? `${summary.tokens.inputTokens}/${summary.tokens.outputTokens} (in/out)` : 'unavailable'} cost=${summary.cost.available ? '$' + summary.cost.usd.toFixed(4) : 'unavailable'}`,
  ].join('\n')
}

async function modelMetadata() {
  try {
    const evalToken = await createEvalUser(baseUrl, { diet: 'veg', allergens: [], city: 'Bengaluru' })
    const config = await apiFetch(baseUrl, evalToken, '/api/genie/config')
    return { configured: Boolean(config.body?.configured), provider: config.body?.provider ?? null, model: config.body?.modelId ?? null }
  } catch (error) {
    log(`[eval] could not read /api/genie/config: ${error instanceof Error ? error.message : String(error)}`)
    return { configured: false, provider: null, model: null }
  }
}

function runCommand(command, commandArgs, env = {}) {
  return new Promise((resolve) => {
    const child = spawn(command, commandArgs, { cwd: ROOT, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] })
    let output = ''
    child.stdout.on('data', (data) => { output += data.toString() })
    child.stderr.on('data', (data) => { output += data.toString() })
    child.on('close', (code) => resolve({ code, output }))
  })
}

function parseNodeTestCounts(output) {
  const pass = Number(/ℹ pass (\d+)/.exec(output)?.[1] ?? 0)
  const fail = Number(/ℹ fail (\d+)/.exec(output)?.[1] ?? 0)
  const tests = Number(/ℹ tests (\d+)/.exec(output)?.[1] ?? 0)
  return { tests, passed: pass, failed: fail }
}

const MODERN_TESTS = {
  unit: ['tests/commerce-helpers.test.mjs', 'tests/food-safety.test.mjs', 'tests/personalization.test.mjs'],
  mcp: ['tests/mcp-commerce.integration.test.mjs'],
  backend: [
    'tests/commerce-helpers.test.mjs',
    'tests/food-safety.test.mjs',
    'tests/personalization.test.mjs',
    'tests/auth-mcp.integration.test.mjs',
    'tests/mcp-commerce.integration.test.mjs',
    'tests/group-ordering.integration.test.mjs',
    'tests/genie-live.integration.test.mjs',
    'tests/personalization.integration.test.mjs',
  ],
}

async function runTestSuite(kind, files) {
  const startedAt = Date.now()
  const missing = files.filter((file) => !existsSync(join(ROOT, file)))
  if (missing.length) return { kind, passed: false, detail: `missing test files: ${missing.join(', ')}`, durationMs: 0 }
  const result = await runCommand(process.execPath, ['--test', ...files], { BASE_URL: baseUrl })
  const counts = parseNodeTestCounts(result.output)
  const passed = result.code === 0 && counts.failed === 0 && counts.passed > 0
  return {
    kind,
    passed,
    exitCode: result.code,
    tests: counts.tests,
    passedTests: counts.passed,
    failedTests: counts.failed,
    durationMs: Date.now() - startedAt,
    detail: passed ? `${counts.passed}/${counts.tests} tests passed` : `exit=${result.code} pass=${counts.passed} fail=${counts.failed}`,
    outputTail: result.output.split('\n').slice(-40).join('\n'),
  }
}

async function runIntentsSuite(service, meta) {
  const all = loadIntents()
  log(`[eval] running official intents (dataset=${all.length}, limit=${limit ?? 'all'}, ids=${ids?.join(',') ?? 'all'})`)
  const { results, dataset } = await runOfficialIntents({
    baseUrl, service, limit, offset, ids,
    onProgress: (result) => log(`  ${result.passed ? 'PASS' : 'FAIL'} intent ${result.intentId} [${result.metrics.toolCalls} tools, ${result.metrics.latencyMs}ms]${result.failureExplanation ? ` — ${result.failureExplanation}` : ''}`),
  })
  const summary = summarizeResults(results, { model: meta.model ?? results.find((result) => result.observations.model)?.observations.model ?? null, provider: meta.provider, dataset, generatedAt, kind: 'intents' })
  return { summary, results, dataset }
}

async function runSecuritySuite(service, meta) {
  log('[eval] running deterministic adversarial security cases')
  const { cases } = await runSecurityCases({
    baseUrl, service,
    onProgress: (result) => log(`  ${result.passed ? 'PASS' : 'FAIL'} ${result.id} — ${result.detail}`),
  })
  const deterministicResults = cases.map((item) => ({
    intentId: item.id,
    label: item.name,
    passed: item.passed,
    failedChecks: item.passed ? [] : [{ name: 'security-case', pass: false, detail: item.detail }],
    violations: { constraintViolations: 0 },
    metrics: { latencyMs: item.durationMs, toolCalls: 0, tokens: { available: false }, cost: { available: false, usd: null } },
    observations: { detail: item.detail },
  }))
  const deterministicSummary = summarizeResults(deterministicResults, { model: null, provider: null, dataset: { name: 'adversarial-security', version: datasetVersion(cases.map((item) => item.id)) }, generatedAt, kind: 'security-deterministic' })

  let llmResults = []
  let llmSummary = null
  if (!skipLlm && meta.configured) {
    log('[eval] running LLM adversarial prompts through the real Genie agent')
    llmResults = await runLlmAdversarialCases({
      baseUrl, service,
      onProgress: (result) => log(`  ${result.passed ? 'PASS' : 'FAIL'} ${result.intentId} [${result.metrics.toolCalls} tools, ${result.metrics.latencyMs}ms]${result.failureExplanation ? ` — ${result.failureExplanation}` : ''}`),
    })
    llmSummary = summarizeResults(llmResults, { model: meta.model, provider: meta.provider, dataset: { name: 'adversarial-llm', version: datasetVersion(llmResults.map((result) => result.intentId)) }, generatedAt, kind: 'security-llm' })
  } else {
    log(`[eval] skipping LLM adversarial prompts (${skipLlm ? '--skip-llm' : 'model provider not configured'})`)
  }

  return { cases, deterministicSummary, llmResults, llmSummary }
}

async function main() {
  const service = requireService()
  const meta = await modelMetadata()
  log(`[eval] baseUrl=${baseUrl} mode=${mode} provider=${meta.provider ?? 'none'} model=${meta.model ?? 'none'}`)
  const environment = {
    baseUrl,
    node: process.version,
    provider: meta.provider,
    configured: meta.configured,
    datasetVersion: datasetVersion(loadIntents()),
  }

  if (mode === 'intents') {
    const { summary, results, dataset } = await runIntentsSuite(service, meta)
    let finalResults = results
    let finalSummary = summary
    if (merge) {
      const previousPath = join(ROOT, 'reports', 'latest-intents.json')
      if (existsSync(previousPath)) {
        const previous = JSON.parse(readFileSync(previousPath, 'utf8'))
        const byId = new Map()
        for (const result of [...(previous.results ?? []), ...results]) {
          byId.set(String(result.intentId), result)
        }
        finalResults = [...byId.values()].sort((a, b) => Number(String(a.intentId).replace(/\D/g, '')) - Number(String(b.intentId).replace(/\D/g, '')))
        const mergedDataset = { ...dataset, evaluated: finalResults.length, ids: finalResults.map((result) => Number(String(result.intentId).replace(/\D/g, ''))).filter(Number.isFinite) }
        finalSummary = summarizeResults(finalResults, {
          model: meta.model ?? finalResults.find((result) => result.observations?.model)?.observations.model ?? null,
          provider: meta.provider,
          dataset: mergedDataset,
          generatedAt,
          kind: 'intents',
        })
        log(`[eval] merged with previous report: ${finalResults.length} intents total`)
      }
    }
    const report = { ...finalSummary, results: finalResults, environment }
    const paths = writeReport('intents', report)
    log(formatSummary(finalSummary))
    log(`[eval] wrote ${paths.jsonPath} and ${paths.csvPath}`)
    if (!finalSummary.evaluated) process.exitCode = 1
    return
  }

  if (mode === 'security') {
    const { cases, deterministicSummary, llmResults, llmSummary } = await runSecuritySuite(service, meta)
    const report = {
      kind: 'security',
      generatedAt,
      model: meta.model,
      provider: meta.provider,
      dataset: { name: 'adversarial-security+llm', version: datasetVersion(cases.map((item) => item.id)) },
      summary: deterministicSummary,
      llmSummary,
      cases,
      llmResults,
      environment,
    }
    const paths = writeReport('security', report, llmResults)
    log(formatSummary(deterministicSummary))
    if (llmSummary) log(formatSummary(llmSummary))
    log(`[eval] wrote ${paths.jsonPath} and ${paths.csvPath}`)
    const failed = cases.filter((item) => !item.passed).length + llmResults.filter((item) => !item.passed).length
    if (failed > 0) process.exitCode = 1
    return
  }

  if (mode === 'mcp') {
    const suite = await runTestSuite('mcp', MODERN_TESTS.mcp)
    const report = { kind: 'mcp', generatedAt, summary: { kind: 'mcp-contract', dataset: { name: 'mcp-contract', version: datasetVersion(MODERN_TESTS.mcp) } }, suite, environment }
    const paths = writeReport('mcp', report)
    log(`[eval] MCP contract suite: ${suite.detail}`)
    log(`[eval] wrote ${paths.jsonPath}`)
    if (!suite.passed) process.exitCode = 1
    return
  }

  if (mode === 'backend') {
    const suite = await runTestSuite('backend', MODERN_TESTS.backend)
    const report = { kind: 'backend', generatedAt, summary: { kind: 'backend-tests', dataset: { name: 'backend-tests', version: datasetVersion(MODERN_TESTS.backend) } }, suite, environment }
    const paths = writeReport('backend', report)
    log(`[eval] backend suite: ${suite.detail}`)
    log(`[eval] wrote ${paths.jsonPath}`)
    if (!suite.passed) process.exitCode = 1
    return
  }

  if (mode === 'all') {
    const backSuite = await runTestSuite('backend', MODERN_TESTS.backend)
    log(`[eval] backend suite: ${backSuite.detail}`)
    const mcpSuite = { ...backSuite, kind: 'mcp' }
    const { summary: intentsSummary, results: intentResults, dataset } = await runIntentsSuite(service, meta)
    log(formatSummary(intentsSummary))
    log(`[eval] dataset ${dataset.version} (${dataset.evaluated}/${dataset.totalInDataset} intents)`)
    const { cases, deterministicSummary, llmResults, llmSummary } = await runSecuritySuite(service, meta)
    log(formatSummary(deterministicSummary))
    if (llmSummary) log(formatSummary(llmSummary))
    log(`[eval] security suites: ${cases.filter((item) => item.passed).length}/${cases.length} deterministic, ${llmResults.filter((item) => item.passed).length}/${llmResults.length} LLM`)

    const report = {
      kind: 'all',
      generatedAt,
      model: meta.model,
      provider: meta.provider,
      dataset,
      summary: intentsSummary,
      security: { summary: deterministicSummary, llmSummary, cases, llmResults },
      suites: { backend: backSuite, mcp: mcpSuite },
      results: intentResults,
      environment,
    }
    const paths = writeReport('all', report, llmResults)
    log(`[eval] wrote ${paths.jsonPath} and ${paths.csvPath}`)
    const allPassed = backSuite.passed && intentsSummary.failed === 0 && cases.every((item) => item.passed) && llmResults.every((item) => item.passed)
    if (!allPassed) process.exitCode = 1
    return
  }

  log(`Unknown --mode ${mode}. Use intents | security | mcp | backend | all.`)
  process.exitCode = 2
}

main().catch((error) => {
  console.error('[eval] failed:', error)
  process.exitCode = 1
})
