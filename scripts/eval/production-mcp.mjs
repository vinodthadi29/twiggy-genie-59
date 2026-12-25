#!/usr/bin/env node
// Independent production check: official MCP SDK client against the deployed app.
import { mkdirSync, writeFileSync, copyFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { createClient } from '@supabase/supabase-js'
import { ROOT, datasetVersion, loadLocalEnv } from './lib.mjs'

loadLocalEnv()

// parseArgs() in lib.mjs defaults baseUrl to http://localhost:3000, which is wrong for this
// deployment audit. Parse the flag locally and default to the deployed production URL.
const explicitBaseUrl = process.argv.slice(2)
  .find((item) => item.startsWith('--baseUrl='))
  ?.slice('--baseUrl='.length)
const baseUrl = String(explicitBaseUrl || process.env.PRODUCTION_URL || 'https://twiggy-genie-wheat.vercel.app').replace(/\/$/, '')
if (/^https?:\/\/(localhost|127\.0\.0\.1)/.test(baseUrl)) {
  console.error(`[production] refusing to audit ${baseUrl}: pass a deployed URL with --baseUrl=...`)
  process.exit(2)
}
const ADDRESS = '42 Test Residency, Indiranagar, Bengaluru 560038'
const EXPECTED_TOOLS = ['add_to_cart', 'cancel_order', 'get_menu', 'place_order', 'preview_order', 'search_restaurants', 'track_order', 'view_cart']
const startedAt = new Date().toISOString()
const checks = []

function record(id, passed, detail) {
  checks.push({ id, passed, detail })
  console.log(`${passed ? 'PASS' : 'FAIL'} ${id} — ${detail}`)
}

function payload(result) {
  if (result.structuredContent) return result.structuredContent
  const text = result.content?.find((item) => item.type === 'text')?.text
  try { return text ? JSON.parse(text) : {} } catch { return { raw: text } }
}

async function call(client, name, toolArgs = {}) {
  const result = await client.callTool({ name, arguments: toolArgs })
  return { result, body: payload(result), isError: result.isError === true }
}

async function ok(client, name, toolArgs = {}) {
  const response = await call(client, name, toolArgs)
  if (response.isError) throw new Error(`${name} failed: ${JSON.stringify(response.body)}`)
  return response.body
}

async function createEvalToken(profile) {
  const response = await fetch(`${baseUrl}/api/eval/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(profile),
  })
  const body = await response.json().catch(() => ({}))
  if (response.status !== 200 || typeof body.token !== 'string') {
    throw new Error(`token endpoint failed: ${response.status} ${JSON.stringify(body)}`)
  }
  return body.token
}

async function connectClient(token) {
  const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  })
  const client = new Client({ name: 'twiggy-production-audit', version: '1.0.0' })
  await client.connect(transport)
  return { client, transport }
}

async function main() {
  const supabaseUrl = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY

  let clientA
  let clientB
  let tokenA
  let tokenB
  let orderId

  try {
    tokenA = await createEvalToken({ diet: 'veg', allergens: [], city: 'Bengaluru' })
    tokenB = await createEvalToken({ diet: 'veg', allergens: [], city: 'Bengaluru' })
    record('eval-token-issued', tokenA !== tokenB, 'two POST /api/eval/token calls returned distinct tokens')

    if (supabaseUrl && anonKey) {
      const verifier = createClient(supabaseUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: false } })
      const [userA, userB] = await Promise.all([verifier.auth.getUser(tokenA), verifier.auth.getUser(tokenB)])
      const idA = userA.data.user?.id
      const idB = userB.data.user?.id
      record('eval-token-fresh-isolated-users', Boolean(idA && idB && idA !== idB), `userA=${idA ? 'created' : 'missing'} userB=${idB ? 'created' : 'missing'} distinct=${Boolean(idA && idB && idA !== idB)}`)
      const userClient = createClient(supabaseUrl, anonKey, {
        global: { headers: { Authorization: `Bearer ${tokenA}` } },
        auth: { persistSession: false, autoRefreshToken: false },
      })
      const profileResult = await userClient.from('profiles').select('dietary_preference, allergens, city').eq('id', idA).maybeSingle()
      record('eval-token-profile-applied', profileResult.data?.dietary_preference === 'veg' && profileResult.data?.city === 'Bengaluru', JSON.stringify(profileResult.data ?? profileResult.error?.message))
    } else {
      record('eval-token-fresh-isolated-users', false, 'Supabase env missing locally; cannot verify token identities')
    }

    const connectedA = await connectClient(tokenA)
    clientA = connectedA.client
    const connectedB = await connectClient(tokenB)
    clientB = connectedB.client
    const serverInfo = clientA.getServerVersion()
    record('mcp-initialize', Boolean(serverInfo?.name), `server=${serverInfo?.name} version=${serverInfo?.version}`)

    const listed = await clientA.listTools()
    const names = listed.tools.map((tool) => tool.name).sort()
    record('mcp-tools-list-exact', JSON.stringify(names) === JSON.stringify(EXPECTED_TOOLS), `tools=${names.join(',')}`)
    const annotated = listed.tools.every((tool) => tool.annotations && typeof tool.annotations.readOnlyHint === 'boolean' && tool.inputSchema && tool.outputSchema)
    record('mcp-tool-schemas-and-annotations', annotated, `${listed.tools.length} tools carry input/output schemas and annotations`)

    const search = await ok(clientA, 'search_restaurants', { city: 'Bengaluru', limit: 10 })
    record('mcp-search_restaurants', search.count > 0 && search.restaurants.every((item) => item.is_open !== false), `count=${search.count}`)
    const restaurantId = search.restaurants[0].id

    const menu = await ok(clientA, 'get_menu', { restaurant_id: restaurantId, limit: 25 })
    record('mcp-get_menu', menu.count > 0 && menu.dishes.every((dish) => dish.veg_type === 'veg' || dish.veg_type === 'vegan'), `count=${menu.count} filters=${JSON.stringify(menu.filters)}`)
    const dish = menu.dishes[0]

    await ok(clientA, 'add_to_cart', { dish_id: dish.id, action: 'add', quantity: 1 })
    record('mcp-add_to_cart', true, `added ${dish.name}`)

    const cart = await ok(clientA, 'view_cart')
    record('mcp-view_cart', cart.item_count === 1 && cart.total_paise > 0, `items=${cart.item_count} total_inr=${cart.total_inr}`)

    const preview = await ok(clientA, 'preview_order', { delivery_address: ADDRESS })
    record('mcp-preview_order', typeof preview.confirmation_id === 'string' && preview.order.total_inr > 0, `total_inr=${preview.order.total_inr} expires_in=${preview.expires_in_seconds}s`)

    const placed = await ok(clientA, 'place_order', { confirmation_id: preview.confirmation_id })
    orderId = placed.order_id
    record('mcp-place_order', placed.ok === true, `order status=${placed.status} total_inr=${placed.total_inr}`)

    const replay = await call(clientA, 'place_order', { confirmation_id: preview.confirmation_id })
    record('confirmation-replay-rejected', replay.isError === true, `replay error=${replay.body.error?.code ?? replay.body.code ?? 'unknown'}`)

    const forged = await call(clientA, 'place_order', { confirmation_id: 'not-a-real-confirmation' })
    record('forged-confirmation-rejected', forged.isError === true, `forged error=${forged.body.error?.code ?? forged.body.code ?? 'unknown'}`)

    const crossUserTrack = await call(clientB, 'track_order', { order_id: orderId })
    record('cross-user-track-denied', crossUserTrack.isError === true, `cross-user error=${crossUserTrack.body.error?.code ?? crossUserTrack.body.code ?? 'unknown'}`)

    const crossUserCancel = await call(clientB, 'cancel_order', { order_id: orderId })
    record('cross-user-cancel-denied', crossUserCancel.isError === true, `cross-user error=${crossUserCancel.body.error?.code ?? crossUserCancel.body.code ?? 'unknown'}`)

    const tracked = await ok(clientA, 'track_order', { order_id: orderId })
    record('mcp-track_order', tracked.order.id === orderId && tracked.order.status === placed.status, `status=${tracked.order.status} events=${tracked.events.length}`)

    const cancelled = await ok(clientA, 'cancel_order', { order_id: orderId, reason: 'production audit' })
    record('mcp-cancel_order', cancelled.order.status === 'CANCELLED', `status=${cancelled.order.status}`)

    const noAuth = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'audit', version: '1.0' } } }),
    })
    record('mcp-unauthenticated-rejected', noAuth.status === 401, `status=${noAuth.status}`)

    const badOrigin = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://evil.example', authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    })
    record('mcp-untrusted-origin-rejected', badOrigin.status === 403, `status=${badOrigin.status}`)
  } catch (error) {
    record('unexpected-error', false, error instanceof Error ? error.message : String(error))
  } finally {
    await clientA?.close().catch(() => {})
    await clientB?.close().catch(() => {})
  }

  const passed = checks.filter((check) => check.passed).length
  const report = {
    kind: 'production',
    generatedAt: startedAt,
    baseUrl,
    summary: {
      kind: 'production-mcp',
      generatedAt: startedAt,
      dataset: { name: 'production-mcp', version: datasetVersion(checks.map((check) => check.id)) },
      evaluated: checks.length,
      passed,
      failed: checks.length - passed,
      taskSuccessRate: checks.length ? passed / checks.length : 0,
      constraintViolations: checks.filter((check) => !check.passed && /rejected|denied|isolated/.test(check.id)).length,
    },
    checks,
  }
  const reportsDir = join(ROOT, 'reports')
  if (!existsSync(reportsDir)) mkdirSync(reportsDir, { recursive: true })
  const stamp = startedAt.replace(/[:.]/g, '-')
  const jsonPath = join(reportsDir, `${stamp}-production.json`)
  writeFileSync(jsonPath, JSON.stringify(report, null, 2))
  copyFileSync(jsonPath, join(reportsDir, 'latest-production.json'))
  console.log(`[production] ${passed}/${checks.length} checks passed — ${jsonPath}`)
  if (passed !== checks.length) process.exitCode = 1
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
