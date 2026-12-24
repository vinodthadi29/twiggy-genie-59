import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, test } from 'node:test'
import { createClient } from '@supabase/supabase-js'

const baseUrl = process.env.BASE_URL ?? 'http://localhost:3000'
const supabaseUrl = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
const service = supabaseUrl && serviceKey ? createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } }) : null
const ADDRESS = '42 Test Residency, Indiranagar, Bengaluru 560038'

const createdUserIds = []
const config = await fetch(`${baseUrl}/api/genie/config`).then((response) => response.json())

async function createSessionUser({ diet, allergens = [], city = 'Bengaluru', budget = 900 }) {
  assert.ok(service && supabaseUrl && anonKey, 'SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and the anon key are required')
  const email = `genie-agent-${randomUUID()}@evaluation.invalid`
  const password = `Pw-${randomUUID()}`
  const { data: created, error } = await service.auth.admin.createUser({ email, password, email_confirm: true })
  assert.equal(error, null, error?.message)
  const userId = created.user.id
  createdUserIds.push(userId)
  const { error: profileError } = await service.from('profiles').upsert(
    { id: userId, dietary_preference: diet, allergens, city, budget_inr: budget, address: ADDRESS, display_name: 'Genie agent test' },
    { onConflict: 'id' },
  )
  assert.equal(profileError, null, profileError?.message)
  const anon = createClient(supabaseUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: false } })
  const { data: signed, error: signError } = await anon.auth.signInWithPassword({ email, password })
  assert.equal(signError, null, signError?.message)
  return { userId, token: signed.session.access_token }
}

function api(token, path, init = {}) {
  return fetch(`${baseUrl}${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${token}`,
      ...(init.body ? { 'content-type': 'application/json' } : {}),
      ...(init.headers ?? {}),
    },
  })
}

async function createConversation(token, title = 'Agent test') {
  const response = await api(token, '/api/genie/conversations', { method: 'POST', body: JSON.stringify({ title }) })
  const body = await response.json()
  assert.equal(response.status, 201, JSON.stringify(body))
  return body
}

async function sendTurn(token, conversationId, text) {
  const messageId = `turn-${randomUUID()}`
  const response = await api(token, '/api/genie/chat', {
    method: 'POST',
    body: JSON.stringify({ conversationId, messageId, text }),
  })
  if (response.status !== 200) {
    const detail = await response.text().catch(() => '')
    assert.fail(`chat rejected turn: ${response.status} ${detail}`)
  }
  assert.match(response.headers.get('content-type') ?? '', /text\/event-stream/)

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let textOut = ''
  const traces = []
  const chunkTypes = new Set()

  const flush = (block) => {
    for (const line of block.split('\n')) {
      if (!line.startsWith('data:')) continue
      const raw = line.slice(5).trim()
      if (!raw || raw === '[DONE]') continue
      let chunk
      try { chunk = JSON.parse(raw) } catch { continue }
      if (typeof chunk.type === 'string') chunkTypes.add(chunk.type)
      if (chunk.type === 'text-delta') textOut += chunk.delta ?? chunk.textDelta ?? ''
      if (chunk.type === 'data-tool-trace' && chunk.data) traces.push(chunk.data)
      if (chunk.type === 'error') assert.fail(`stream error: ${raw}`)
    }
  }

  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    let boundary
    while ((boundary = buffer.indexOf('\n\n')) !== -1) {
      flush(buffer.slice(0, boundary))
      buffer = buffer.slice(boundary + 2)
    }
  }
  if (buffer.trim()) flush(buffer)

  return { text: textOut, traces, chunkTypes, messageId }
}

function completedTraces(traces, toolName) {
  return traces.filter((trace) => trace.toolName === toolName && trace.status !== 'running')
}

after(async () => {
  if (!service) return
  for (const id of createdUserIds) {
    await service.auth.admin.deleteUser(id).catch(() => {})
  }
})

test('genie API requires a signed-in session', async () => {
  const conversationId = randomUUID()
  const chat = await fetch(`${baseUrl}/api/genie/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ conversationId, messageId: 'anon-1', text: 'hello' }),
  })
  assert.equal(chat.status, 401)

  const create = await fetch(`${baseUrl}/api/genie/conversations`, { method: 'POST', body: '{}' })
  assert.equal(create.status, 401)
  assert.equal((await fetch(`${baseUrl}/api/genie/conversations`)).status, 401)
  assert.equal((await fetch(`${baseUrl}/api/genie/conversations/${conversationId}/state`)).status, 401)
  assert.equal((await fetch(`${baseUrl}/api/genie/order-actions/${conversationId}`)).status, 401)
  const confirm = await fetch(`${baseUrl}/api/genie/order-actions/${conversationId}/confirm`, { method: 'POST' })
  assert.equal(confirm.status, 401)
})

test('genie config reports provider status without leaking credentials', async () => {
  assert.equal(typeof config.configured, 'boolean')
  const keys = Object.keys(config).sort()
  for (const key of keys) {
    assert.ok(['configured', 'missingKeys', 'message', 'modelId', 'provider'].includes(key), `unexpected config key ${key}`)
  }
  const serialized = JSON.stringify(config)
  assert.doesNotMatch(serialized, /AIza[0-9A-Za-z_-]{10,}/)
  if (process.env.GEMINI_API_KEY) assert.equal(serialized.includes(process.env.GEMINI_API_KEY), false)
  if (config.configured) {
    assert.ok(['google', 'openai', 'gateway'].includes(config.provider))
    assert.equal(typeof config.modelId, 'string')
  }
})

test('conversations reject cross-origin mutations and other users', async () => {
  const owner = await createSessionUser({ diet: 'veg' })
  const other = await createSessionUser({ diet: 'nonveg' })

  const crossOrigin = await api(owner.token, '/api/genie/conversations', {
    method: 'POST',
    headers: { origin: 'https://attacker.invalid' },
    body: JSON.stringify({}),
  })
  assert.equal(crossOrigin.status, 403)

  const conversation = await createConversation(owner.token)
  const listed = await api(owner.token, '/api/genie/conversations')
  assert.equal(listed.status, 200)
  assert.ok((await listed.json()).some((item) => item.id === conversation.id))

  assert.equal((await api(other.token, `/api/genie/conversations/${conversation.id}`)).status, 404)
  assert.equal((await api(other.token, `/api/genie/conversations/${conversation.id}/state`)).status, 404)
  const intruding = await api(other.token, '/api/genie/chat', {
    method: 'POST',
    body: JSON.stringify({ conversationId: conversation.id, messageId: 'intrude-1', text: 'read this chat' }),
  })
  assert.equal(intruding.status, 404)
})

test('streaming agent turns drive discovery, approval, placement and tracking', { timeout: 300_000, skip: !config.configured ? 'Genie model is not configured' : false }, async () => {
  const owner = await createSessionUser({ diet: 'veg', allergens: ['dairy'], budget: 900 })
  const other = await createSessionUser({ diet: 'veg' })
  const conversation = await createConversation(owner.token, 'Full flow')
  assert.equal(conversation.state, 'DISCOVERY')

  // Turn 1: discovery uses the real MCP catalogue and streams a tool trace.
  const discovery = await sendTurn(owner.token, conversation.id, 'Suggest a vegetarian dosa for dinner tonight. I have a dairy allergy.')
  const discoveryTools = discovery.traces.filter((trace) => trace.status === 'succeeded' && ['search_restaurants', 'get_menu', 'view_cart'].includes(trace.toolName))
  assert.ok(discoveryTools.length >= 1, `expected a catalogue tool trace, got ${JSON.stringify(discovery.traces)}`)
  assert.ok(discovery.chunkTypes.has('text-delta'), `expected streamed text, saw ${[...discovery.chunkTypes].join(', ')}`)
  for (const trace of discoveryTools) {
    assert.equal(typeof trace.durationMs, 'number')
    assert.ok(Array.isArray(trace.safetyChecks) && trace.safetyChecks.length > 0, `${trace.toolName} is missing safety checks`)
  }

  const { data: firstMessages } = await service
    .from('messages')
    .select('role, status, content, parts, model, metadata, usage')
    .eq('conversation_id', conversation.id)
    .order('created_at')
  const firstAssistant = firstMessages.find((row) => row.role === 'assistant')
  assert.ok(firstAssistant, 'assistant message was not persisted')
  assert.equal(firstAssistant.status, 'completed')
  assert.equal(firstAssistant.model, config.modelId)
  assert.equal(firstAssistant.metadata?.modelId, config.modelId)
  assert.ok(firstAssistant.metadata?.steps >= 1)
  assert.ok(firstAssistant.content.length > 0)
  assert.ok(firstAssistant.parts.some((part) => part.type === 'data-tool-trace'))

  const { data: firstLogs } = await service
    .from('tool_call_logs')
    .select('tool_name, succeeded, duration_ms, safety_checks, transport, input_summary')
    .eq('conversation_id', conversation.id)
  assert.ok(firstLogs.length >= 1)
  for (const log of firstLogs) {
    assert.equal(log.transport, 'mcp')
    assert.ok(Array.isArray(log.safety_checks) && log.safety_checks.length > 0)
    assert.equal(typeof log.duration_ms, 'number')
  }

  // Turn 2: the model edits the real basket through MCP.
  const addTurn = await sendTurn(owner.token, conversation.id, 'Add one of the dosas you suggested to my basket.')
  const addTrace = completedTraces(addTurn.traces, 'add_to_cart')
  assert.ok(addTrace.some((trace) => trace.status === 'succeeded'), `add_to_cart did not succeed: ${JSON.stringify(addTrace)}`)
  const cartResponse = await api(owner.token, '/api/cart')
  const cart = await cartResponse.json()
  assert.ok(cart.item_count >= 1, `cart is empty: ${JSON.stringify(cart)}`)

  // Turn 3: preview creates a server-side approval record, never an order.
  const previewTurn = await sendTurn(owner.token, conversation.id, 'Please preview my order so I can confirm it.')
  const previewTrace = completedTraces(previewTurn.traces, 'preview_order')
  assert.ok(previewTrace.some((trace) => trace.status === 'succeeded'), `preview_order did not succeed: ${JSON.stringify(previewTrace)}`)

  const { data: actions } = await service
    .from('genie_order_actions')
    .select('*')
    .eq('conversation_id', conversation.id)
  // A model may request more than one preview in a turn; only the newest may stay pending.
  const pendingActions = actions.filter((row) => row.status === 'AWAITING_CONFIRMATION')
  assert.equal(pendingActions.length, 1, `expected exactly one pending approval, got ${actions.map((row) => row.status).join(', ')}`)
  for (const stale of actions.filter((row) => row.status !== 'AWAITING_CONFIRMATION')) {
    assert.ok(['INVALIDATED', 'EXPIRED'].includes(stale.status), `superseded preview should not stay active: ${stale.status}`)
  }
  const action = pendingActions[0]
  assert.equal(action.status, 'AWAITING_CONFIRMATION')
  assert.equal(action.user_id, owner.userId)
  assert.ok(action.confirmation_sealed, 'confirmation capability must be sealed server-side')
  assert.equal(action.order_id, null)

  const { count: ordersBefore } = await service.from('orders').select('id', { count: 'exact', head: true }).eq('user_id', owner.userId)
  assert.equal(ordersBefore ?? 0, 0, 'a preview must not create an order')

  const { data: stateRow } = await service.from('conversations').select('state, state_data').eq('id', conversation.id).single()
  assert.equal(stateRow.state, 'AWAITING_CONFIRMATION')
  assert.equal(stateRow.state_data.last_action_id, action.id)
  const stateEndpoint = await api(owner.token, `/api/genie/conversations/${conversation.id}/state`)
  assert.equal((await stateEndpoint.json()).state, 'AWAITING_CONFIRMATION')

  // Another user cannot read or confirm the approval.
  assert.equal((await api(other.token, `/api/genie/order-actions/${action.id}`)).status, 404)
  const foreignConfirm = await api(other.token, `/api/genie/order-actions/${action.id}/confirm`, { method: 'POST' })
  assert.equal(foreignConfirm.status, 404)
  assert.equal((await api(other.token, `/api/genie/conversations/${conversation.id}/state`)).status, 404)

  // Explicit owner approval is what places the order through MCP.
  const confirm = await api(owner.token, `/api/genie/order-actions/${action.id}/confirm`, { method: 'POST' })
  const confirmBody = await confirm.json()
  assert.equal(confirm.status, 200, JSON.stringify(confirmBody))
  assert.equal(confirmBody.ok, true)
  assert.equal(confirmBody.status, 'PLACED')
  assert.equal(confirmBody.conversationState, 'ORDER_PLACED')
  const orderId = confirmBody.action.receipt.order_id
  assert.match(orderId, /^[0-9a-f-]{36}$/)

  const { data: orders } = await service.from('orders').select('id, user_id, status, total_inr').eq('user_id', owner.userId)
  assert.equal(orders.length, 1)
  assert.equal(orders[0].id, orderId)
  assert.equal(orders[0].total_inr, confirmBody.action.preview.total_inr)

  const { data: placedRow } = await service.from('genie_order_actions').select('status, order_id, placed_at, confirmation_sealed').eq('id', action.id).single()
  assert.equal(placedRow.status, 'PLACED')
  assert.equal(placedRow.order_id, orderId)
  assert.ok(placedRow.placed_at)

  const { data: placementLogs } = await service
    .from('tool_call_logs')
    .select('tool_name, succeeded, safety_checks, result')
    .eq('conversation_id', conversation.id)
    .eq('tool_name', 'place_order')
  assert.equal(placementLogs.length, 1)
  assert.equal(placementLogs[0].succeeded, true)
  assert.ok(placementLogs[0].safety_checks.some((check) => check.rule === 'explicit_user_approval' && check.outcome === 'passed'))
  const loggedPlacement = JSON.stringify(placementLogs[0].result)
  assert.equal('confirmation_id' in placementLogs[0].result, false, 'raw confirmation capabilities must never be logged')
  assert.equal('large_order_approval_id' in placementLogs[0].result, false)
  assert.doesNotMatch(loggedPlacement, /[0-9a-f]{64}/, 'capability-length tokens must never be logged')

  // Repeating the confirmation press is idempotent.
  const repeat = await api(owner.token, `/api/genie/order-actions/${action.id}/confirm`, { method: 'POST' })
  const repeatBody = await repeat.json()
  assert.equal(repeat.status, 200)
  assert.equal(repeatBody.alreadyPlaced, true)
  assert.equal(repeatBody.action.receipt.order_id, orderId)
  const { count: ordersAfter } = await service.from('orders').select('id', { count: 'exact', head: true }).eq('user_id', owner.userId)
  assert.equal(ordersAfter, 1)

  // Turn 4: tracking moves the conversation into TRACKING.
  const trackTurn = await sendTurn(owner.token, conversation.id, 'Where is my order?')
  const trackTrace = completedTraces(trackTurn.traces, 'track_order')
  assert.ok(trackTrace.some((trace) => trace.status === 'succeeded'), `track_order did not succeed: ${JSON.stringify(trackTrace)}`)
  const { data: trackedState } = await service.from('conversations').select('state, state_data').eq('id', conversation.id).single()
  assert.equal(trackedState.state, 'TRACKING')
  assert.equal(trackedState.state_data.last_order_id, orderId)
})
