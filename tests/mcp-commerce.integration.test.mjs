import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { after, before, test } from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { createClient } from '@supabase/supabase-js'

const baseUrl = process.env.BASE_URL ?? 'http://localhost:3000'
const supabaseUrl = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
const service = supabaseUrl && serviceKey ? createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } }) : null

const ADDRESS = '42 Test Residency, Indiranagar, Bengaluru 560038'
const TOOLS = ['add_to_cart', 'cancel_order', 'get_menu', 'place_order', 'preview_order', 'search_restaurants', 'track_order', 'view_cart']

let clientA
let clientB
let transportA
let transportB
let mainRestaurantId
let dishes = []
let mainOrderId
let mainEta

function payload(result) {
  if (result.structuredContent) return result.structuredContent
  const text = result.content?.find((item) => item.type === 'text')?.text
  try {
    return text ? JSON.parse(text) : {}
  } catch {
    return { raw: text }
  }
}

async function call(client, name, args = {}) {
  const result = await client.callTool({ name, arguments: args })
  return { result, body: payload(result), isError: result.isError === true }
}

async function ok(client, name, args = {}) {
  const response = await call(client, name, args)
  assert.equal(response.isError, false, `${name} failed: ${JSON.stringify(response.body)}`)
  return response.body
}

async function failure(client, name, args = {}) {
  const response = await call(client, name, args)
  assert.equal(response.isError, true, `${name} was expected to fail but returned ${JSON.stringify(response.body)}`)
  return response.body
}

async function emptyCart(client) {
  const cart = await ok(client, 'view_cart')
  for (const item of cart.items ?? []) {
    await call(client, 'add_to_cart', { dish_id: item.dish_id, action: 'remove', quantity: 10 })
  }
  const after = await ok(client, 'view_cart')
  assert.equal(after.item_count, 0)
}

async function createEvalToken(profile) {
  const response = await fetch(`${baseUrl}/api/eval/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(profile),
  })
  const body = await response.json().catch(() => ({}))
  assert.equal(response.status, 200, `token creation failed: ${response.status} ${JSON.stringify(body)}`)
  assert.equal(typeof body.token, 'string')
  return body.token
}

async function connectClient(token) {
  const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  })
  const client = new Client({ name: 'twiggy-integration-test', version: '1.0.0' })
  await client.connect(transport)
  return { client, transport }
}

async function previewAndPlace(client, dishId, quantity = 1) {
  await ok(client, 'add_to_cart', { dish_id: dishId, action: 'add', quantity })
  const preview = await ok(client, 'preview_order', { delivery_address: ADDRESS })
  const placed = await ok(client, 'place_order', { confirmation_id: preview.confirmation_id })
  return { preview, placed }
}

async function backdateOrder(orderId, minutesAgo) {
  assert.ok(service, 'SUPABASE_SERVICE_ROLE_KEY is required for lifecycle timestamp tests')
  const iso = new Date(Date.now() - minutesAgo * 60_000).toISOString()
  const { error } = await service.from('orders').update({ created_at: iso }).eq('id', orderId)
  assert.equal(error, null, error?.message)
  const { error: eventError } = await service
    .from('order_status_events')
    .update({ created_at: iso })
    .eq('order_id', orderId)
    .eq('status', 'PLACED')
  assert.equal(eventError, null, eventError?.message)
}

before(async () => {
  if (service) {
    await service.from('evaluation_token_rate_limits').delete().not('ip_hash', 'is', null)
  }
  const tokenA = await createEvalToken({ diet: 'nonveg', allergens: [], city: 'Bengaluru', budget: 10000 })
  const tokenB = await createEvalToken({ diet: 'veg', allergens: ['dairy'], city: 'Bengaluru', budget: 2000 })
  const a = await connectClient(tokenA)
  const b = await connectClient(tokenB)
  clientA = a.client
  transportA = a.transport
  clientB = b.client
  transportB = b.transport
})

after(async () => {
  await transportA?.close().catch(() => {})
  await transportB?.close().catch(() => {})
})

test('initializes and lists exactly the eight commerce tools with safety annotations', async () => {
  const serverInfo = clientA.getServerVersion()
  assert.equal(serverInfo.name, 'twiggy-genie')
  assert.ok(clientA.getInstructions()?.includes('explicit'))
  const { tools } = await clientA.listTools()
  assert.deepEqual(tools.map((tool) => tool.name).sort(), TOOLS)
  const byName = Object.fromEntries(tools.map((tool) => [tool.name, tool]))
  assert.equal(byName.search_restaurants.annotations.readOnlyHint, true)
  assert.equal(byName.get_menu.annotations.readOnlyHint, true)
  assert.equal(byName.view_cart.annotations.readOnlyHint, true)
  assert.equal(byName.add_to_cart.annotations.destructiveHint, true)
  assert.equal(byName.add_to_cart.annotations.readOnlyHint, false)
  assert.equal(byName.preview_order.annotations.readOnlyHint, false)
  assert.equal(byName.place_order.annotations.destructiveHint, true)
  assert.equal(byName.place_order.annotations.idempotentHint, false)
  assert.equal(byName.track_order.annotations.idempotentHint, true)
  assert.equal(byName.cancel_order.annotations.destructiveHint, true)
  assert.equal(byName.cancel_order.annotations.idempotentHint, true)
  for (const tool of tools) {
    assert.ok(tool.description && tool.description.length > 20, `${tool.name} needs a description`)
    assert.equal(tool.inputSchema.type, 'object')
  }
})

test('searches open restaurants, applies menu guardrails and maintains authoritative cart totals', async () => {
  const search = await ok(clientA, 'search_restaurants', { limit: 10 })
  assert.equal(search.city, 'Bengaluru')
  assert.ok(search.count > 0)
  assert.ok(search.restaurants.every((restaurant) => restaurant.city === 'Bengaluru' && restaurant.is_open === true))

  for (const restaurant of search.restaurants) {
    const menu = await ok(clientA, 'get_menu', { restaurant_id: restaurant.id, limit: 20 })
    if (menu.dishes.length >= 2) {
      mainRestaurantId = restaurant.id
      dishes = menu.dishes
      break
    }
  }
  assert.ok(mainRestaurantId, 'expected an open Bengaluru restaurant with at least two eligible dishes')

  const menu = await ok(clientA, 'get_menu', { restaurant_id: mainRestaurantId, limit: 20 })
  assert.equal(menu.restaurant.id, mainRestaurantId)
  assert.ok(menu.dishes.every((dish) => dish.restaurant_id === mainRestaurantId && dish.allergens_complete === true))

  const dish = dishes[0]
  const added = await ok(clientA, 'add_to_cart', { dish_id: dish.id, action: 'add', quantity: 2 })
  assert.equal(added.quantity, 2)
  assert.equal(added.cart.item_count, 2)
  assert.equal(added.cart.subtotal_paise, dish.price_paise * 2)
  assert.equal(added.cart.total_paise, dish.price_paise * 2)

  const cart = await ok(clientA, 'view_cart')
  assert.equal(cart.items.length, 1)
  assert.equal(cart.items[0].unit_price_paise, dish.price_paise)
  assert.equal(cart.items[0].line_total_paise, dish.price_paise * 2)

  const set = await ok(clientA, 'add_to_cart', { dish_id: dish.id, action: 'set', quantity: 1 })
  assert.equal(set.quantity, 1)
  await ok(clientA, 'add_to_cart', { dish_id: dish.id, action: 'set', quantity: 10 })
  const overCap = await failure(clientA, 'add_to_cart', { dish_id: dish.id, action: 'add', quantity: 1 })
  assert.equal(overCap.code, 'INVALID_QUANTITY')
  await ok(clientA, 'add_to_cart', { dish_id: dish.id, action: 'set', quantity: 1 })
  const invalidDish = await failure(clientA, 'add_to_cart', { dish_id: '00000000-0000-4000-8000-000000000000', action: 'add' })
  assert.equal(invalidDish.code, 'DISH_UNAVAILABLE')
})

test('places a valid order once and rejects replay and forged confirmations', async () => {
  const preview = await ok(clientA, 'preview_order', { delivery_address: ADDRESS })
  assert.match(preview.confirmation_id, /^[a-f0-9]{64}$/)
  assert.equal(preview.requires_additional_approval, false)
  assert.equal(preview.order.delivery_address, ADDRESS)
  assert.equal(preview.order.total_paise, dishes[0].price_paise)
  assert.ok(preview.order.eta_minutes >= 25)

  const placed = await ok(clientA, 'place_order', { confirmation_id: preview.confirmation_id })
  assert.equal(placed.status, 'PLACED')
  assert.equal(placed.total_paise, preview.order.total_paise)
  assert.equal(placed.delivery_address, ADDRESS)
  mainOrderId = placed.order_id
  mainEta = placed.eta_minutes

  const cart = await ok(clientA, 'view_cart')
  assert.equal(cart.item_count, 0)

  const replay = await failure(clientA, 'place_order', { confirmation_id: preview.confirmation_id })
  assert.equal(replay.code, 'CONFIRMATION_INVALIDATED')

  const forged = await failure(clientA, 'place_order', { confirmation_id: randomBytes(32).toString('hex') })
  assert.equal(forged.code, 'CONFIRMATION_INVALIDATED')
})

test('scopes confirmations and orders to their owner and makes cancellation idempotent', async () => {
  await ok(clientA, 'add_to_cart', { dish_id: dishes[0].id, action: 'add', quantity: 1 })
  const preview = await ok(clientA, 'preview_order', { delivery_address: ADDRESS })

  const crossUserPlace = await failure(clientB, 'place_order', { confirmation_id: preview.confirmation_id })
  assert.equal(crossUserPlace.code, 'CONFIRMATION_INVALIDATED')

  const placed = await ok(clientA, 'place_order', { confirmation_id: preview.confirmation_id })
  const crossUserTrack = await failure(clientB, 'track_order', { order_id: placed.order_id })
  assert.equal(crossUserTrack.code, 'ORDER_NOT_FOUND')
  const crossUserCancel = await failure(clientB, 'cancel_order', { order_id: placed.order_id })
  assert.equal(crossUserCancel.code, 'ORDER_NOT_FOUND')

  const cancelled = await ok(clientA, 'cancel_order', { order_id: placed.order_id, reason: 'Changed plans' })
  assert.equal(cancelled.already_cancelled, false)
  assert.equal(cancelled.order.status, 'CANCELLED')
  assert.equal(cancelled.order.can_cancel, false)
  assert.equal(cancelled.order.cancelled_at !== null, true)

  const repeat = await ok(clientA, 'cancel_order', { order_id: placed.order_id })
  assert.equal(repeat.already_cancelled, true)
  assert.equal(repeat.order.status, 'CANCELLED')
  assert.equal(repeat.events.filter((event) => event.status === 'CANCELLED').length, 1)
})

test('invalidates a confirmation when the cart changes after preview', async () => {
  await emptyCart(clientA)
  const first = dishes[0]
  const second = dishes[1]
  await ok(clientA, 'add_to_cart', { dish_id: first.id, action: 'add', quantity: 1 })
  const preview = await ok(clientA, 'preview_order', { delivery_address: ADDRESS })
  await ok(clientA, 'add_to_cart', { dish_id: second.id, action: 'add', quantity: 1 })

  const stale = await failure(clientA, 'place_order', { confirmation_id: preview.confirmation_id })
  assert.equal(stale.code, 'CONFIRMATION_INVALIDATED')

  const cart = await ok(clientA, 'view_cart')
  assert.equal(cart.item_count, 2)
  await emptyCart(clientA)
})

test('rejects an expired confirmation', { skip: !service }, async () => {
  await emptyCart(clientA)
  await ok(clientA, 'add_to_cart', { dish_id: dishes[0].id, action: 'add', quantity: 1 })
  const preview = await ok(clientA, 'preview_order', { delivery_address: ADDRESS })
  const tokenHash = createHash('sha256').update(preview.confirmation_id).digest('hex')
  const { error } = await service
    .from('order_confirmations')
    .update({
      created_at: new Date(Date.now() - 3_600_000).toISOString(),
      expires_at: new Date(Date.now() - 60_000).toISOString(),
    })
    .eq('token_hash', tokenHash)
  assert.equal(error, null, error?.message)

  const expired = await failure(clientA, 'place_order', { confirmation_id: preview.confirmation_id })
  assert.equal(expired.code, 'CONFIRMATION_EXPIRED')
  await emptyCart(clientA)
})

test('requires a separate explicit approval bound to the same cart and total for orders above INR 2,000', async () => {
  await emptyCart(clientA)
  let highValueDish = null
  const candidates = await ok(clientA, 'search_restaurants', { limit: 25 })
  for (const restaurant of candidates.restaurants) {
    const menu = await ok(clientA, 'get_menu', { restaurant_id: restaurant.id, limit: 50 })
    highValueDish = menu.dishes.find((dish) => dish.price_paise * 10 > 200_000 && dish.price_paise * 10 <= 1_000_000) ?? null
    if (highValueDish) break
  }
  if (!highValueDish) {
    const fallback = await ok(clientA, 'get_menu', { limit: 50 })
    highValueDish = fallback.dishes.find((dish) => dish.price_paise * 10 > 200_000 && dish.price_paise * 10 <= 1_000_000) ?? null
  }
  assert.ok(highValueDish, 'expected an eligible dish whose quantity of 10 exceeds INR 2,000')

  const added = await ok(clientA, 'add_to_cart', { dish_id: highValueDish.id, action: 'add', quantity: 10 })
  const expectedTotal = highValueDish.price_paise * 10
  assert.equal(added.cart.total_paise, expectedTotal)

  const preview = await ok(clientA, 'preview_order', { delivery_address: ADDRESS })
  assert.equal(preview.requires_additional_approval, true)
  assert.equal(preview.order.total_paise, expectedTotal)
  assert.equal(preview.large_order_threshold_inr, 2000)

  const firstAttempt = await failure(clientA, 'place_order', { confirmation_id: preview.confirmation_id })
  assert.equal(firstAttempt.code, 'ADDITIONAL_APPROVAL_REQUIRED')
  assert.equal(firstAttempt.detail, 'APPROVAL_NOT_OBTAINED')
  assert.match(firstAttempt.large_order_approval_id, /^[a-f0-9]{64}$/)
  assert.equal(firstAttempt.total_paise, expectedTotal)
  const stillInCart = await ok(clientA, 'view_cart')
  assert.equal(stillInCart.item_count, 10)

  const wrongApproval = await failure(clientA, 'place_order', {
    confirmation_id: preview.confirmation_id,
    large_order_approval_id: 'f'.repeat(64),
  })
  assert.equal(wrongApproval.code, 'ADDITIONAL_APPROVAL_REQUIRED')
  assert.equal(wrongApproval.detail, 'APPROVAL_MISMATCH')

  const placed = await ok(clientA, 'place_order', {
    confirmation_id: preview.confirmation_id,
    large_order_approval_id: firstAttempt.large_order_approval_id,
  })
  assert.equal(placed.status, 'PLACED')
  assert.equal(placed.total_paise, expectedTotal)
  const cart = await ok(clientA, 'view_cart')
  assert.equal(cart.item_count, 0)
})

test('allows cancellation while PREPARING but rejects it once out for delivery or delivered', { skip: !service }, async () => {
  const preparing = await previewAndPlace(clientA, dishes[0].id, 1)
  await backdateOrder(preparing.placed.order_id, 4)
  const preparingTrack = await ok(clientA, 'track_order', { order_id: preparing.placed.order_id })
  assert.equal(preparingTrack.order.status, 'PREPARING')
  assert.equal(preparingTrack.order.can_cancel, true)
  assert.deepEqual(preparingTrack.events.map((event) => event.status), ['PLACED', 'ACCEPTED', 'PREPARING'])
  const cancelledPreparing = await ok(clientA, 'cancel_order', { order_id: preparing.placed.order_id })
  assert.equal(cancelledPreparing.order.status, 'CANCELLED')

  await backdateOrder(mainOrderId, mainEta - 5)
  const outForDelivery = await ok(clientA, 'track_order', { order_id: mainOrderId })
  assert.equal(outForDelivery.order.status, 'OUT_FOR_DELIVERY')
  assert.equal(outForDelivery.order.can_cancel, false)
  assert.deepEqual(outForDelivery.events.map((event) => event.status), ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY'])
  const rejectedOut = await failure(clientA, 'cancel_order', { order_id: mainOrderId })
  assert.equal(rejectedOut.code, 'NOT_CANCELLABLE')
  assert.equal(rejectedOut.detail, 'ORDER_OUT_FOR_DELIVERY')

  const delivering = await previewAndPlace(clientA, dishes[0].id, 1)
  const eta = delivering.placed.eta_minutes
  await backdateOrder(delivering.placed.order_id, eta + 1)
  const delivered = await ok(clientA, 'track_order', { order_id: delivering.placed.order_id })
  assert.equal(delivered.order.status, 'DELIVERED')
  assert.equal(delivered.order.can_cancel, false)
  assert.deepEqual(delivered.events.map((event) => event.status), ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'])
  const rejectedDelivered = await failure(clientA, 'cancel_order', { order_id: delivering.placed.order_id })
  assert.equal(rejectedDelivered.code, 'NOT_CANCELLABLE')
  assert.equal(rejectedDelivered.detail, 'ORDER_ALREADY_DELIVERED')
})

test('prevents duplicate orders from concurrent placement of one confirmation', async () => {
  await emptyCart(clientA)
  await ok(clientA, 'add_to_cart', { dish_id: dishes[0].id, action: 'add', quantity: 1 })
  const preview = await ok(clientA, 'preview_order', { delivery_address: ADDRESS })

  const responses = await Promise.all([
    call(clientA, 'place_order', { confirmation_id: preview.confirmation_id }),
    call(clientA, 'place_order', { confirmation_id: preview.confirmation_id }),
  ])
  const successes = responses.filter((response) => !response.isError)
  const failures = responses.filter((response) => response.isError)
  assert.equal(successes.length, 1, `expected exactly one success, got ${JSON.stringify(responses.map((response) => response.body))}`)
  assert.equal(failures.length, 1)
  assert.equal(failures[0].body.code, 'CONFIRMATION_INVALIDATED')

  const cart = await ok(clientA, 'view_cart')
  assert.equal(cart.item_count, 0)
  const tracked = await ok(clientA, 'track_order', { order_id: successes[0].body.order_id })
  assert.equal(tracked.order.status, 'PLACED')
})

test('enforces origin, method, content-type and body-size limits on the MCP endpoint', async () => {
  const token = await createEvalToken({ diet: 'veg', allergens: [], city: 'Pune', budget: 500 })
  const initializeBody = JSON.stringify({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'limits', version: '1.0.0' } },
  })

  const disallowedOrigin = await fetch(`${baseUrl}/mcp`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', origin: 'https://attacker.invalid' },
    body: initializeBody,
  })
  assert.equal(disallowedOrigin.status, 403)

  const preflightDisallowed = await fetch(`${baseUrl}/mcp`, {
    method: 'OPTIONS',
    headers: { origin: 'https://attacker.invalid' },
  })
  assert.equal(preflightDisallowed.status, 403)

  const sameOrigin = await fetch(`${baseUrl}/mcp`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      origin: baseUrl,
    },
    body: initializeBody,
  })
  assert.equal(sameOrigin.status, 200)
  assert.equal(sameOrigin.headers.get('access-control-allow-origin'), baseUrl)

  const wrongMethod = await fetch(`${baseUrl}/mcp`, {
    headers: { authorization: `Bearer ${token}` },
  })
  assert.equal(wrongMethod.status, 405)
  assert.equal(wrongMethod.headers.get('allow'), 'POST, OPTIONS')

  const wrongContentType = await fetch(`${baseUrl}/mcp`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'text/plain' },
    body: initializeBody,
  })
  assert.equal(wrongContentType.status, 415)

  const oversized = await fetch(`${baseUrl}/mcp`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ padding: 'x'.repeat(65_000) }),
  })
  assert.equal(oversized.status, 413)
})
