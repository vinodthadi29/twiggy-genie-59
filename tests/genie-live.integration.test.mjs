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

async function createSessionUser() {
  assert.ok(service && supabaseUrl && anonKey, 'SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and the anon key are required')
  const email = `genie-live-${randomUUID()}@evaluation.invalid`
  const password = `Pw-${randomUUID()}`
  const { data: created, error } = await service.auth.admin.createUser({ email, password, email_confirm: true })
  assert.equal(error, null, error?.message)
  const userId = created.user.id
  createdUserIds.push(userId)
  const { error: profileError } = await service.from('profiles').upsert(
    { id: userId, dietary_preference: 'veg', allergens: [], city: 'Bengaluru', budget_inr: 900, address: ADDRESS, display_name: 'Live tracking test' },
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

async function pickEligibleDish() {
  const { data: restaurants } = await service
    .from('restaurants')
    .select('id')
    .eq('city', 'Bengaluru')
    .eq('is_published', true)
    .eq('is_open', true)
    .limit(40)
  const restaurantIds = (restaurants ?? []).map((row) => row.id)
  assert.ok(restaurantIds.length > 0, 'expected open Bengaluru restaurants in the seeded catalogue')
  const { data: dishes } = await service
    .from('dishes')
    .select('id, name, price_inr, allergens, restaurant_id')
    .in('restaurant_id', restaurantIds)
    .eq('is_published', true)
    .eq('is_available', true)
    .eq('allergens_complete', true)
    .eq('veg_type', 'veg')
    .lte('price_inr', 600)
    .limit(60)
  const dish = (dishes ?? []).find((row) => Array.isArray(row.allergens) && row.allergens.length === 0) ?? (dishes ?? [])[0]
  assert.ok(dish, 'expected at least one eligible veg dish')
  return dish
}

async function placeOrder(token, dish, quantity = 1) {
  const add = await api(token, '/api/cart/items', { method: 'POST', body: JSON.stringify({ dishId: dish.id, action: 'add', quantity }) })
  const added = await add.json()
  assert.equal(add.status, 200, JSON.stringify(added))
  const previewResponse = await api(token, '/api/orders/preview', { method: 'POST', body: JSON.stringify({}) })
  const preview = await previewResponse.json()
  assert.equal(previewResponse.status, 200, JSON.stringify(preview))
  const placeResponse = await api(token, '/api/orders/place', { method: 'POST', body: JSON.stringify({ confirmation_id: preview.confirmation_id }) })
  const placed = await placeResponse.json()
  assert.equal(placeResponse.status, 200, JSON.stringify(placed))
  return placed.order_id
}

after(async () => {
  if (!service) return
  for (const id of createdUserIds) {
    await service.auth.admin.deleteUser(id).catch(() => {})
  }
})

test('Genie Live: lifecycle progression, refresh recovery, conversation push, cancellation, reorder and cross-user denial', { skip: !service, timeout: 90_000 }, async () => {
  const owner = await createSessionUser()
  const stranger = await createSessionUser()
  const dish = await pickEligibleDish()
  const orderId = await placeOrder(owner.token, dish)
  assert.match(orderId, /^[0-9a-f-]{36}$/)

  // ---- Initial persisted state -------------------------------------------------
  const first = await api(owner.token, `/api/orders/${orderId}`)
  const firstBody = await first.json()
  assert.equal(first.status, 200, JSON.stringify(firstBody))
  assert.equal(firstBody.order.status, 'PLACED')
  assert.equal(firstBody.order.delivery_address, ADDRESS)
  assert.ok(firstBody.items.length >= 1)
  assert.equal(firstBody.events.filter((event) => event.status === 'PLACED').length, 1)
  assert.equal(firstBody.order.can_cancel, true)

  // ---- Cross-user tracking denial (REST + SSE) ---------------------------------
  const denied = await api(stranger.token, `/api/orders/${orderId}`)
  assert.equal(denied.status, 404)
  assert.equal((await denied.json()).code, 'ORDER_NOT_FOUND')
  const deniedStream = await api(stranger.token, `/api/orders/${orderId}/stream`)
  assert.equal(deniedStream.status, 404)
  const deniedCancel = await api(stranger.token, `/api/orders/${orderId}/cancel`, { method: 'POST', body: JSON.stringify({}) })
  assert.equal(deniedCancel.status, 404)
  const deniedReorder = await api(stranger.token, `/api/orders/${orderId}/reorder`, { method: 'POST', body: JSON.stringify({}) })
  assert.equal(deniedReorder.status, 404)

  // ---- Authenticated SSE stream emits the real order ---------------------------
  const controller = new AbortController()
  const streamResponse = await fetch(`${baseUrl}/api/orders/${orderId}/stream`, {
    headers: { authorization: `Bearer ${owner.token}` },
    signal: controller.signal,
  })
  assert.equal(streamResponse.status, 200)
  assert.match(streamResponse.headers.get('content-type') ?? '', /text\/event-stream/)
  const reader = streamResponse.body.getReader()
  const decoder = new TextDecoder()
  let streamText = ''
  for (let attempt = 0; attempt < 4 && !streamText.includes('event: order'); attempt += 1) {
    const { value, done } = await reader.read()
    if (done) break
    streamText += decoder.decode(value, { stream: true })
  }
  controller.abort()
  assert.match(streamText, /retry: 4000/)
  assert.match(streamText, /event: order/)
  assert.match(streamText, /"status":"PLACED"/)

  // ---- Link the order to a Genie conversation, then move time forward -----------
  const conversationResponse = await api(owner.token, '/api/genie/conversations', { method: 'POST', body: JSON.stringify({ title: 'Live tracking test' }) })
  const conversation = await conversationResponse.json()
  assert.equal(conversationResponse.status, 201, JSON.stringify(conversation))
  const { data: existingConversation } = await service.from('conversations').select('state_data').eq('id', conversation.id).single()
  const { error: linkError } = await service
    .from('conversations')
    .update({ state: 'TRACKING', state_data: { ...(existingConversation?.state_data ?? {}), last_order_id: orderId } })
    .eq('id', conversation.id)
  assert.equal(linkError, null, linkError?.message)

  // Simulate 200 seconds passing: ACCEPTED (+60s) and PREPARING (+180s) become due.
  const backdated = new Date(Date.now() - 200_000).toISOString()
  const { error: backdateError } = await service.from('orders').update({ created_at: backdated }).eq('id', orderId)
  assert.equal(backdateError, null, backdateError?.message)

  const advanced = await api(owner.token, `/api/orders/${orderId}`)
  const advancedBody = await advanced.json()
  assert.equal(advancedBody.order.status, 'PREPARING')
  assert.ok(advancedBody.events.some((event) => event.status === 'ACCEPTED'))
  assert.ok(advancedBody.events.some((event) => event.status === 'PREPARING'))
  assert.equal(advancedBody.order.can_cancel, true)

  // Refresh recovery: reading again returns the same persisted state with no duplicate events.
  const refreshed = await api(owner.token, `/api/orders/${orderId}`)
  const refreshedBody = await refreshed.json()
  assert.equal(refreshedBody.order.status, 'PREPARING')
  assert.equal(refreshedBody.events.length, advancedBody.events.length)

  // Real status changes were pushed into the linked Genie conversation as structured updates.
  const { data: pushed } = await service
    .from('messages')
    .select('ui_message_id, parts')
    .eq('conversation_id', conversation.id)
    .in('ui_message_id', [`tracking:${orderId}:ACCEPTED`, `tracking:${orderId}:PREPARING`])
  assert.equal((pushed ?? []).length, 2, JSON.stringify(pushed))
  const prepared = pushed.find((row) => row.ui_message_id === `tracking:${orderId}:PREPARING`)
  assert.ok(prepared.parts.some((part) => part.type === 'data-tracking-update' && part.data.status === 'PREPARING'))
  assert.ok(prepared.parts.some((part) => part.type === 'text' && part.text.includes('being prepared')))

  // Reading again does not duplicate the pushed update.
  await api(owner.token, `/api/orders/${orderId}`)
  const { data: pushedAgain } = await service
    .from('messages')
    .select('id')
    .eq('conversation_id', conversation.id)
    .in('ui_message_id', [`tracking:${orderId}:ACCEPTED`, `tracking:${orderId}:PREPARING`])
  assert.equal((pushedAgain ?? []).length, 2)

  // ---- Reorder re-validates against current prices / profile / availability -----
  const reorderPreviewResponse = await api(owner.token, `/api/orders/${orderId}/reorder`, { method: 'POST', body: JSON.stringify({}) })
  const reorderPreview = await reorderPreviewResponse.json()
  assert.equal(reorderPreviewResponse.status, 200, JSON.stringify(reorderPreview))
  assert.equal(reorderPreview.can_apply, true, JSON.stringify(reorderPreview.blockers))
  assert.equal(reorderPreview.lines[0].dish_id, dish.id)
  assert.equal(reorderPreview.price_changed, false)
  const reorderApplyResponse = await api(owner.token, `/api/orders/${orderId}/reorder`, { method: 'POST', body: JSON.stringify({ apply: true }) })
  const reorderApplied = await reorderApplyResponse.json()
  assert.equal(reorderApplyResponse.status, 200, JSON.stringify(reorderApplied))
  assert.ok(reorderApplied.cart.items.some((item) => item.dish_id === dish.id))

  // ---- Cancellation is allowed while PREPARING and is idempotent ----------------
  const cancel = await api(owner.token, `/api/orders/${orderId}/cancel`, { method: 'POST', body: JSON.stringify({ reason: 'Changed my mind' }) })
  const cancelled = await cancel.json()
  assert.equal(cancel.status, 200, JSON.stringify(cancelled))
  assert.equal(cancelled.order.status, 'CANCELLED')
  assert.equal(cancelled.order.can_cancel, false)
  assert.equal(cancelled.already_cancelled, false)
  assert.equal(cancelled.events.filter((event) => event.status === 'CANCELLED').length, 1)
  assert.ok(cancelled.events.find((event) => event.status === 'CANCELLED').note.includes('Changed my mind'))

  const cancelAgain = await api(owner.token, `/api/orders/${orderId}/cancel`, { method: 'POST', body: JSON.stringify({}) })
  const cancelledAgain = await cancelAgain.json()
  assert.equal(cancelAgain.status, 200, JSON.stringify(cancelledAgain))
  assert.equal(cancelledAgain.already_cancelled, true)
  assert.equal(cancelledAgain.events.filter((event) => event.status === 'CANCELLED').length, 1)

  // Reorder still works for a cancelled past order (it creates a fresh basket).
  const afterCancel = await api(owner.token, `/api/orders/${orderId}/reorder`, { method: 'POST', body: JSON.stringify({}) })
  const afterCancelBody = await afterCancel.json()
  assert.equal(afterCancel.status, 200, JSON.stringify(afterCancelBody))
  assert.equal(afterCancelBody.can_apply, true)
})

test('Genie Live: reorder is blocked when the saved diet no longer allows the dish', { skip: !service, timeout: 60_000 }, async () => {
  const user = await createSessionUser()
  const dish = await pickEligibleDish()
  const orderId = await placeOrder(user.token, dish)

  // Change the saved profile after placement: the same dish must now fail re-validation.
  const { error } = await service.from('profiles').update({ dietary_preference: 'jain', allergens: ['dairy', 'gluten', 'peanut', 'tree_nut', 'egg', 'soy', 'shellfish'] }).eq('id', user.userId)
  assert.equal(error, null, error?.message)

  const previewResponse = await api(user.token, `/api/orders/${orderId}/reorder`, { method: 'POST', body: JSON.stringify({}) })
  const preview = await previewResponse.json()
  assert.equal(previewResponse.status, 200, JSON.stringify(preview))
  assert.equal(preview.can_apply, false)
  assert.ok(preview.blockers.length > 0)
  assert.ok(preview.blockers.every((blocker) => ['DIET_VIOLATION', 'ALLERGEN_VIOLATION', 'ALLERGEN_DATA_UNKNOWN'].includes(blocker.code)), JSON.stringify(preview.blockers))

  const applyResponse = await api(user.token, `/api/orders/${orderId}/reorder`, { method: 'POST', body: JSON.stringify({ apply: true }) })
  assert.notEqual(applyResponse.status, 200)
  const cart = await api(user.token, '/api/cart')
  const cartBody = await cart.json()
  assert.equal(cartBody.item_count ?? 0, 0)
})
