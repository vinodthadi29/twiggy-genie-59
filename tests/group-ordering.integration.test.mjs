import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { after, before, test } from 'node:test'
import { createClient } from '@supabase/supabase-js'

const baseUrl = process.env.BASE_URL ?? 'http://localhost:3000'
const supabaseUrl = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
const service = supabaseUrl && serviceKey ? createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } }) : null

if (!service) throw new Error('SUPABASE_SERVICE_ROLE_KEY is required for group ordering integration tests')

const ADDRESS = '42 Test Residency, Indiranagar, Bengaluru 560038'

const state = {
  ownerToken: '', ownerUserId: '',
  memberToken: '', memberUserId: '',
  jainToken: '', jainUserId: '',
  outsiderToken: '', outsiderUserId: '',
  bigToken: '', bigUserId: '',
  restaurantId: '',
  dishes: {},
  groupId: '',
}

function hash(token) {
  return createHash('sha256').update(token).digest('hex')
}

async function createEvalUser(profile, ip, label) {
  const response = await fetch(`${baseUrl}/api/eval/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-real-ip': ip },
    body: JSON.stringify(profile),
  })
  const body = await response.json().catch(() => ({}))
  assert.equal(response.status, 200, `${label} token creation failed: ${response.status} ${JSON.stringify(body)}`)
  const { data, error } = await service.auth.getUser(body.token)
  assert.equal(error, null, `${label} token lookup failed: ${error?.message}`)
  return { token: body.token, userId: data.user.id }
}

async function api(token, path, { method = 'GET', body } = {}) {
  const headers = {}
  if (token) headers.authorization = `Bearer ${token}`
  if (body !== undefined) headers['content-type'] = 'application/json'
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const parsed = await response.json().catch(() => ({}))
  return { status: response.status, body: parsed }
}

const act = (token, groupId, payload) => api(token, `/api/group/${groupId}`, { method: 'POST', body: payload })

async function invite(token, groupId) {
  const response = await act(token, groupId, { action: 'create_invite', ttl_seconds: 600 })
  assert.equal(response.status, 200, `invite failed: ${JSON.stringify(response.body)}`)
  return response.body
}

async function join(token, inviteToken) {
  return api(token, '/api/group/join', { method: 'POST', body: { token: inviteToken } })
}

async function view(token, groupId) {
  const response = await api(token, `/api/group/${groupId}`)
  assert.equal(response.status, 200, `view failed: ${JSON.stringify(response.body)}`)
  return response.body
}

async function groupItems(groupId) {
  const { data, error } = await service.from('group_items').select('group_id, user_id, dish_id, quantity').eq('group_id', groupId)
  assert.equal(error, null, error?.message)
  return data
}

async function groupOrders(groupId) {
  const { data, error } = await service.from('order_items').select('order_id').eq('group_id', groupId)
  assert.equal(error, null, error?.message)
  return [...new Set((data ?? []).map((row) => row.order_id))]
}

before(async () => {
  const [owner, member, jain, outsider, big] = await Promise.all([
    createEvalUser({ diet: 'nonveg', allergens: [], city: 'Bengaluru', budget: 5000 }, '198.51.100.11', 'owner'),
    createEvalUser({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 600 }, '198.51.100.12', 'member'),
    createEvalUser({ diet: 'jain', allergens: [], city: 'Mumbai', budget: 400 }, '198.51.100.13', 'jain'),
    createEvalUser({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 1000 }, '198.51.100.14', 'outsider'),
    createEvalUser({ diet: 'nonveg', allergens: [], city: 'Bengaluru', budget: 50000 }, '198.51.100.15', 'big'),
  ])
  state.ownerToken = owner.token; state.ownerUserId = owner.userId
  state.memberToken = member.token; state.memberUserId = member.userId
  state.jainToken = jain.token; state.jainUserId = jain.userId
  state.outsiderToken = outsider.token; state.outsiderUserId = outsider.userId
  state.bigToken = big.token; state.bigUserId = big.userId

  const restaurant = await service
    .from('restaurants')
    .select('id, name, city, is_open, is_published')
    .eq('city', 'Bengaluru')
    .eq('is_open', true)
    .eq('is_published', true)
    .ilike('name', 'Chaat Hub 1')
    .maybeSingle()
  assert.ok(restaurant.data, 'Chaat Hub 1 must be an open, published Bengaluru restaurant')
  state.restaurantId = restaurant.data.id

  const { data: dishes, error } = await service
    .from('dishes')
    .select('id, name, price_inr, veg_type, jain_friendly, allergens, allergens_complete, is_available, is_published')
    .eq('restaurant_id', state.restaurantId)
    .eq('is_published', true)
    .eq('is_available', true)
  assert.equal(error, null, error?.message)

  const jainVeg = dishes.find((dish) => dish.veg_type === 'veg' && dish.jain_friendly && !dish.allergens.includes('peanut') && dish.allergens.length === 0 && dish.price_inr >= 100 && dish.price_inr <= 300)
  const memberDish = dishes.find((dish) => dish.veg_type === 'veg' && dish.jain_friendly && !dish.allergens.includes('peanut') && dish.allergens.includes('gluten') && dish.price_inr >= 100 && dish.price_inr <= 300)
  const nonJainVeg = dishes.find((dish) => dish.veg_type === 'veg' && !dish.jain_friendly && !dish.allergens.includes('peanut'))
  const peanutVeg = dishes.find((dish) => dish.veg_type === 'veg' && dish.allergens.includes('peanut'))
  const nonVeg = dishes.find((dish) => dish.veg_type === 'nonveg')
  const pricey = [...dishes].sort((a, b) => b.price_inr - a.price_inr)[0]
  assert.ok(jainVeg && memberDish && peanutVeg && nonVeg && pricey, 'expected dish fixtures at Chaat Hub 1')

  const otherRestaurant = await service
    .from('restaurants')
    .select('id')
    .eq('city', 'Bengaluru')
    .eq('is_open', true)
    .eq('is_published', true)
    .neq('id', state.restaurantId)
    .limit(1)
    .single()
  const otherDish = await service
    .from('dishes')
    .select('id')
    .eq('restaurant_id', otherRestaurant.data.id)
    .eq('is_published', true)
    .eq('is_available', true)
    .limit(1)
    .single()

  state.dishes = {
    jainVeg, memberDish, nonJainVeg, peanutVeg, nonVeg, pricey,
    otherRestaurantDishId: otherDish.data.id,
  }

  const created = await api(state.ownerToken, '/api/group', {
    method: 'POST',
    body: { name: 'Sunday Feast', restaurant_id: state.restaurantId },
  })
  assert.equal(created.status, 200, `group creation failed: ${JSON.stringify(created.body)}`)
  state.groupId = created.body.group_id
})

after(async () => {
  for (const userId of [state.ownerUserId, state.memberUserId, state.jainUserId, state.outsiderUserId, state.bigUserId]) {
    if (userId) await service.auth.admin.deleteUser(userId).catch(() => {})
  }
})

test('group creation, invite, join and private access boundaries', async () => {
  const created = await view(state.ownerToken, state.groupId)
  assert.equal(created.me.is_owner, true)
  assert.equal(created.group.status, 'OPEN')
  assert.equal(created.members.length, 1)
  assert.ok(created.disclaimer.includes('cross-contact'))

  const badName = await api(state.ownerToken, '/api/group', { method: 'POST', body: { name: '   ' } })
  assert.equal(badName.status, 400)

  // Outsiders cannot read or touch the group.
  const outsiderView = await api(state.outsiderToken, `/api/group/${state.groupId}`)
  assert.equal(outsiderView.status, 404)
  const outsiderItem = await act(state.outsiderToken, state.groupId, { action: 'item', dish_id: state.dishes.memberDish.id, mode: 'add', quantity: 1 })
  assert.equal(outsiderItem.status, 404)
  const unauthenticated = await api(null, `/api/group/${state.groupId}`)
  assert.equal(unauthenticated.status, 401)

  const firstInvite = await invite(state.ownerToken, state.groupId)
  assert.match(firstInvite.path, /^\/group\/join\/[a-f0-9]{64}$/)

  const joined = await join(state.memberToken, firstInvite.token)
  assert.equal(joined.status, 200, JSON.stringify(joined.body))
  assert.equal(joined.body.joined, true)
  assert.equal(joined.body.group_id, state.groupId)

  const repeatJoin = await join(state.memberToken, firstInvite.token)
  assert.equal(repeatJoin.status, 200)
  assert.equal(repeatJoin.body.already_member, true)

  const joinedJain = await join(state.jainToken, firstInvite.token)
  assert.equal(joinedJain.status, 200)
  assert.equal(joinedJain.body.joined, true)

  const memberView = await view(state.memberToken, state.groupId)
  assert.equal(memberView.me.is_owner, false)
  assert.equal(memberView.members.length, 3)
  assert.ok(memberView.members.some((member) => member.user_id === state.ownerUserId && member.is_owner))

  // Members cannot perform host-only actions.
  const memberInvite = await act(state.memberToken, state.groupId, { action: 'create_invite' })
  assert.equal(memberInvite.status, 404)
  const memberRestaurant = await act(state.memberToken, state.groupId, { action: 'set_restaurant', restaurant_id: state.restaurantId })
  assert.equal(memberRestaurant.status, 404)
  const memberPreview = await act(state.memberToken, state.groupId, { action: 'preview' })
  assert.equal(memberPreview.status, 404)
  const memberCancel = await act(state.memberToken, state.groupId, { action: 'cancel' })
  assert.equal(memberCancel.status, 404)
})

test('invitation tokens expire, revoke and reject malformed values', async () => {
  const invalid = await join(state.outsiderToken, 'ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff')
  assert.equal(invalid.status, 404)
  assert.equal(invalid.body.code, 'INVITE_INVALID')

  const badShape = await join(state.outsiderToken, 'not-a-token')
  assert.equal(badShape.status, 404)

  const second = await invite(state.ownerToken, state.groupId)
  // Creating a new link revoked the previous one.
  const firstToken = (await service.from('group_invites').select('id, revoked_at').eq('group_id', state.groupId).order('created_at', { ascending: false })).data
  assert.ok(firstToken.filter((row) => row.revoked_at !== null).length >= 1, 'previous invite links must be revoked')

  const newest = await invite(state.ownerToken, state.groupId)
  // second was revoked when newest was created.
  const revoked = await join(state.outsiderToken, second.token)
  assert.equal(revoked.status, 410)
  assert.equal(revoked.body.code, 'INVITE_REVOKED')

  const { error } = await service.from('group_invites').update({ expires_at: new Date(Date.now() - 60_000).toISOString() }).eq('id', newest.invite_id)
  assert.equal(error, null, error?.message)
  const expired = await join(state.outsiderToken, newest.token)
  assert.equal(expired.status, 410)
  assert.equal(expired.body.code, 'INVITE_EXPIRED')

  const manualRevoke = await invite(state.ownerToken, state.groupId)
  const revokedByOwner = await act(state.ownerToken, state.groupId, { action: 'revoke_invite', invite_id: manualRevoke.invite_id })
  assert.equal(revokedByOwner.status, 200)
  const afterRevoke = await join(state.outsiderToken, manualRevoke.token)
  assert.equal(afterRevoke.status, 410)
  assert.equal(afterRevoke.body.code, 'INVITE_REVOKED')
})

test('member safety, budget, restaurant and diet rules are enforced on the backend', async () => {
  const beforeRows = await groupItems(state.groupId)

  // Non-vegetarian dish for a vegetarian member.
  const nonVegAttempt = await act(state.memberToken, state.groupId, { action: 'item', dish_id: state.dishes.nonVeg.id, mode: 'add', quantity: 1 })
  assert.equal(nonVegAttempt.status, 422)
  assert.equal(nonVegAttempt.body.code, 'DIET_VIOLATION')

  // Peanut-containing vegetarian dish for a peanut-allergic member.
  const peanutAttempt = await act(state.memberToken, state.groupId, { action: 'item', dish_id: state.dishes.peanutVeg.id, mode: 'add', quantity: 1 })
  assert.equal(peanutAttempt.status, 422)
  assert.equal(peanutAttempt.body.code, 'ALLERGEN_VIOLATION')

  // Dish from a different restaurant.
  const otherRestaurantAttempt = await act(state.memberToken, state.groupId, { action: 'item', dish_id: state.dishes.otherRestaurantDishId, mode: 'add', quantity: 1 })
  assert.equal(otherRestaurantAttempt.status, 422)
  assert.equal(otherRestaurantAttempt.body.code, 'GROUP_RESTAURANT_MISMATCH')

  assert.equal((await groupItems(state.groupId)).length, beforeRows.length, 'rejected items must not be persisted')

  // Member adds an eligible dish, then blows their own budget by raising quantity.
  const added = await act(state.memberToken, state.groupId, { action: 'item', dish_id: state.dishes.memberDish.id, mode: 'add', quantity: 1 })
  assert.equal(added.status, 200, JSON.stringify(added.body))
  assert.equal(added.body.quantity, 1)

  const budgetAttempt = await act(state.memberToken, state.groupId, { action: 'item', dish_id: state.dishes.memberDish.id, mode: 'set', quantity: 10 })
  assert.equal(budgetAttempt.status, 409)
  assert.equal(budgetAttempt.body.code, 'BUDGET_EXCEEDED')
  assert.equal(budgetAttempt.body.detail, 'PARTICIPANT_BUDGET')

  const memberRow = (await groupItems(state.groupId)).find((row) => row.user_id === state.memberUserId && row.dish_id === state.dishes.memberDish.id)
  assert.equal(memberRow.quantity, 1, 'a rejected budget change must not change the stored quantity')

  // Jain member from another city can still add a jain-friendly dish in the host's city.
  const jainAdd = await act(state.jainToken, state.groupId, { action: 'item', dish_id: state.dishes.jainVeg.id, mode: 'add', quantity: 1 })
  assert.equal(jainAdd.status, 200, JSON.stringify(jainAdd.body))

  if (state.dishes.nonJainVeg) {
    const jainViolation = await act(state.jainToken, state.groupId, { action: 'item', dish_id: state.dishes.nonJainVeg.id, mode: 'add', quantity: 1 })
    assert.equal(jainViolation.status, 422)
    assert.equal(jainViolation.body.code, 'DIET_VIOLATION')
  }

  // Owner adds their own line; a cross-member edit only ever touches the caller's own row.
  const ownerAdd = await act(state.ownerToken, state.groupId, { action: 'item', dish_id: state.dishes.memberDish.id, mode: 'add', quantity: 1 })
  assert.equal(ownerAdd.status, 200)
  const memberBefore = (await groupItems(state.groupId)).find((row) => row.user_id === state.memberUserId && row.dish_id === state.dishes.memberDish.id)
  const ownerBefore = (await groupItems(state.groupId)).find((row) => row.user_id === state.ownerUserId && row.dish_id === state.dishes.memberDish.id)
  assert.equal(memberBefore.quantity, 1)
  assert.equal(ownerBefore.quantity, 1)

  const ownerSet = await act(state.ownerToken, state.groupId, { action: 'item', dish_id: state.dishes.memberDish.id, mode: 'set', quantity: 2 })
  assert.equal(ownerSet.status, 200)
  const rows = await groupItems(state.groupId)
  assert.equal(rows.find((row) => row.user_id === state.memberUserId && row.dish_id === state.dishes.memberDish.id).quantity, 1)
  assert.equal(rows.find((row) => row.user_id === state.ownerUserId && row.dish_id === state.dishes.memberDish.id).quantity, 2)

  // Menu filters dishes by the requesting member's own restrictions.
  const menu = await api(state.memberToken, `/api/group/${state.groupId}/menu`)
  assert.equal(menu.status, 200, JSON.stringify(menu.body))
  assert.ok(menu.body.dishes.length > 0)
  assert.ok(menu.body.dishes.every((dish) => dish.veg_type === 'veg'))
  assert.ok(menu.body.dishes.every((dish) => !dish.allergens.includes('peanut')))
  assert.ok(menu.body.filtered_out > 0)
  assert.ok(menu.body.dishes.every((dish) => dish.price_inr <= 600))
})

test('concurrent cart updates from two members are both persisted', async () => {
  const before = await view(state.ownerToken, state.groupId)
  const [ownerUpdate, memberUpdate] = await Promise.all([
    act(state.ownerToken, state.groupId, { action: 'item', dish_id: state.dishes.jainVeg.id, mode: 'add', quantity: 1 }),
    act(state.memberToken, state.groupId, { action: 'item', dish_id: state.dishes.jainVeg.id, mode: 'add', quantity: 1 }),
  ])
  assert.equal(ownerUpdate.status, 200, JSON.stringify(ownerUpdate.body))
  assert.equal(memberUpdate.status, 200, JSON.stringify(memberUpdate.body))
  const after = await view(state.ownerToken, state.groupId)
  assert.equal(after.group.cart_version, before.group.cart_version + 2)
  const rows = (await groupItems(state.groupId)).filter((row) => row.dish_id === state.dishes.jainVeg.id && [state.ownerUserId, state.memberUserId].includes(row.user_id))
  assert.equal(rows.length, 2, 'one row per contributing member')
})

test('confirmations bind to cart version, expiry and membership, and safety is re-checked at preview', async () => {
  const stalePreview = await act(state.ownerToken, state.groupId, { action: 'preview', delivery_address: ADDRESS })
  assert.equal(stalePreview.status, 200, JSON.stringify(stalePreview.body))
  assert.match(stalePreview.body.confirmation_id, /^[a-f0-9]{64}$/)
  assert.ok(stalePreview.body.lines.every((line) => typeof line.added_by_name === 'string'))

  // No order is created by preview alone.
  assert.equal((await groupOrders(state.groupId)).length, 0)

  // Member changes the cart → confirmation invalidated.
  const memberChange = await act(state.memberToken, state.groupId, { action: 'item', dish_id: state.dishes.jainVeg.id, mode: 'remove', quantity: 1 })
  assert.equal(memberChange.status, 200)
  const stalePlace = await act(state.ownerToken, state.groupId, { action: 'place', confirmation_id: stalePreview.body.confirmation_id })
  assert.equal(stalePlace.status, 409)
  assert.equal(stalePlace.body.code, 'CONFIRMATION_INVALIDATED')
  assert.equal((await groupOrders(state.groupId)).length, 0)
  assert.equal((await view(state.ownerToken, state.groupId)).group.status, 'OPEN')

  // Expired confirmation.
  const expiring = await act(state.ownerToken, state.groupId, { action: 'preview', delivery_address: ADDRESS })
  assert.equal(expiring.status, 200)
  const { error: expireError } = await service
    .from('group_confirmations')
    .update({ expires_at: new Date(Date.now() - 60_000).toISOString() })
    .eq('token_hash', hash(expiring.body.confirmation_id))
  assert.equal(expireError, null, expireError?.message)
  const expiredPlace = await act(state.ownerToken, state.groupId, { action: 'place', confirmation_id: expiring.body.confirmation_id })
  assert.equal(expiredPlace.status, 409)
  assert.equal(expiredPlace.body.code, 'CONFIRMATION_EXPIRED')
  assert.equal((await groupOrders(state.groupId)).length, 0)

  // Membership change invalidates the confirmation.
  const memberBound = await act(state.ownerToken, state.groupId, { action: 'preview', delivery_address: ADDRESS })
  assert.equal(memberBound.status, 200)
  const left = await act(state.jainToken, state.groupId, { action: 'leave' })
  assert.equal(left.status, 200, JSON.stringify(left.body))
  const memberStale = await act(state.ownerToken, state.groupId, { action: 'place', confirmation_id: memberBound.body.confirmation_id })
  assert.equal(memberStale.status, 409)
  assert.equal(memberStale.body.code, 'CONFIRMATION_INVALIDATED')
  assert.equal((await groupOrders(state.groupId)).length, 0)

  // A profile change that makes a member's item unsafe blocks preview (fail closed).
  await service.from('profiles').update({ allergens: ['gluten'] }).eq('id', state.memberUserId)
  const unsafePreview = await act(state.ownerToken, state.groupId, { action: 'preview', delivery_address: ADDRESS })
  assert.equal(unsafePreview.status, 422, JSON.stringify(unsafePreview.body))
  assert.equal(unsafePreview.body.code, 'ALLERGEN_VIOLATION')
  assert.equal((await groupOrders(state.groupId)).length, 0)
  assert.equal((await view(state.ownerToken, state.groupId)).group.status, 'OPEN')
  await service.from('profiles').update({ allergens: ['peanut'] }).eq('id', state.memberUserId)

  const ownerLeaves = await act(state.ownerToken, state.groupId, { action: 'leave' })
  assert.equal(ownerLeaves.status, 409)
  assert.equal(ownerLeaves.body.code, 'OWNER_CANNOT_LEAVE')
})

test('the host places exactly one order with per-member attribution and replay is rejected', async () => {
  const preview = await act(state.ownerToken, state.groupId, { action: 'preview', delivery_address: ADDRESS })
  assert.equal(preview.status, 200, JSON.stringify(preview.body))
  const placed = await act(state.ownerToken, state.groupId, { action: 'place', confirmation_id: preview.body.confirmation_id })
  assert.equal(placed.status, 200, JSON.stringify(placed.body))
  assert.equal(placed.body.status, 'PLACED')
  assert.ok(placed.body.order_id)
  assert.match(placed.body.order_number, /^[0-9a-f]{8}$/)

  const { data: order, error: orderError } = await service.from('orders').select('id, user_id, status, total_inr, restaurant_id').eq('id', placed.body.order_id).single()
  assert.equal(orderError, null, orderError?.message)
  assert.equal(order.user_id, state.ownerUserId)
  assert.equal(order.status, 'PLACED')
  assert.equal(order.restaurant_id, state.restaurantId)
  assert.equal(order.total_inr, preview.body.total_inr)

  const { data: lines, error: lineError } = await service.from('order_items').select('dish_id, quantity, added_by_user_id, group_id, line_total_inr').eq('order_id', placed.body.order_id)
  assert.equal(lineError, null, lineError?.message)
  assert.ok(lines.length >= 2)
  assert.ok(lines.every((line) => line.group_id === state.groupId))
  assert.ok(lines.some((line) => line.added_by_user_id === state.ownerUserId))
  assert.ok(lines.some((line) => line.added_by_user_id === state.memberUserId))
  const expectedTotal = lines.reduce((sum, line) => sum + line.line_total_inr, 0)
  assert.equal(order.total_inr, expectedTotal)

  const groupRow = await view(state.ownerToken, state.groupId)
  assert.equal(groupRow.group.status, 'PLACED')
  assert.equal(groupRow.group.order_id, placed.body.order_id)

  const replay = await act(state.ownerToken, state.groupId, { action: 'place', confirmation_id: preview.body.confirmation_id })
  assert.equal(replay.status, 409)
  const replayItems = await act(state.memberToken, state.groupId, { action: 'item', dish_id: state.dishes.memberDish.id, mode: 'add', quantity: 1 })
  assert.equal(replayItems.status, 409)
  assert.equal(replayItems.body.code, 'GROUP_CLOSED')
  const cancelPlaced = await act(state.ownerToken, state.groupId, { action: 'cancel' })
  assert.equal(cancelPlaced.status, 409)
  assert.equal((await groupOrders(state.groupId)).length, 1)
})

test('concurrent place_order requests for one confirmation create exactly one order', async () => {
  const created = await api(state.ownerToken, '/api/group', { method: 'POST', body: { name: 'Race Night', restaurant_id: state.restaurantId } })
  assert.equal(created.status, 200)
  const raceGroup = created.body.group_id
  const add = await act(state.ownerToken, raceGroup, { action: 'item', dish_id: state.dishes.memberDish.id, mode: 'add', quantity: 1 })
  assert.equal(add.status, 200)
  const preview = await act(state.ownerToken, raceGroup, { action: 'preview', delivery_address: ADDRESS })
  assert.equal(preview.status, 200, JSON.stringify(preview.body))

  const before = (await groupOrders(raceGroup)).length
  const [first, second] = await Promise.all([
    act(state.ownerToken, raceGroup, { action: 'place', confirmation_id: preview.body.confirmation_id }),
    act(state.ownerToken, raceGroup, { action: 'place', confirmation_id: preview.body.confirmation_id }),
  ])
  const statuses = [first.status, second.status].sort()
  assert.deepEqual(statuses, [200, 409])
  const afterCount = (await groupOrders(raceGroup)).length
  assert.equal(afterCount, before + 1, 'exactly one order must be created')

  const { data: groupRow } = await service.from('group_orders').select('status, order_id').eq('id', raceGroup).single()
  assert.equal(groupRow.status, 'PLACED')
  const { data: items } = await service.from('order_items').select('id').eq('group_id', raceGroup)
  assert.equal(items.length, 1)
})

test('orders above INR 2,000 require a separate explicit host approval', async () => {
  const created = await api(state.bigToken, '/api/group', { method: 'POST', body: { name: 'Big Celebration', restaurant_id: state.restaurantId } })
  assert.equal(created.status, 200)
  const bigGroup = created.body.group_id
  const add = await act(state.bigToken, bigGroup, { action: 'item', dish_id: state.dishes.pricey.id, mode: 'add', quantity: 10 })
  assert.equal(add.status, 200, JSON.stringify(add.body))
  const preview = await act(state.bigToken, bigGroup, { action: 'preview', delivery_address: ADDRESS })
  assert.equal(preview.status, 200, JSON.stringify(preview.body))
  assert.equal(preview.body.requires_large_order_approval, true)
  assert.ok(preview.body.total_inr > 2000)

  const withoutApproval = await act(state.bigToken, bigGroup, { action: 'place', confirmation_id: preview.body.confirmation_id })
  assert.equal(withoutApproval.status, 409)
  assert.equal(withoutApproval.body.code, 'ADDITIONAL_APPROVAL_REQUIRED')
  assert.equal((await groupOrders(bigGroup)).length, 0)

  const approved = await act(state.bigToken, bigGroup, { action: 'approve', confirmation_id: preview.body.confirmation_id })
  assert.equal(approved.status, 200, JSON.stringify(approved.body))
  assert.equal(approved.body.total_inr, preview.body.total_inr)

  const wrongApproval = await act(state.bigToken, bigGroup, {
    action: 'place',
    confirmation_id: preview.body.confirmation_id,
    large_order_approval_id: 'a'.repeat(64),
  })
  assert.equal(wrongApproval.status, 409)
  assert.equal(wrongApproval.body.code, 'ADDITIONAL_APPROVAL_REQUIRED')
  assert.equal((await groupOrders(bigGroup)).length, 0)

  const placed = await act(state.bigToken, bigGroup, {
    action: 'place',
    confirmation_id: preview.body.confirmation_id,
    large_order_approval_id: approved.body.large_order_approval_id,
  })
  assert.equal(placed.status, 200, JSON.stringify(placed.body))
  assert.equal(placed.body.total_inr, preview.body.total_inr)
  assert.equal((await groupOrders(bigGroup)).length, 1)
})

test('host can cancel an open group and nobody can add items afterwards', async () => {
  const created = await api(state.ownerToken, '/api/group', { method: 'POST', body: { name: 'Called Off' } })
  assert.equal(created.status, 200)
  const cancelTarget = created.body.group_id
  const inviteForCancel = await invite(state.ownerToken, cancelTarget)
  const memberJoin = await join(state.memberToken, inviteForCancel.token)
  assert.equal(memberJoin.status, 200)
  const inviteForOutsider = await invite(state.ownerToken, cancelTarget)

  const noRestaurant = await act(state.memberToken, cancelTarget, { action: 'item', dish_id: state.dishes.memberDish.id, mode: 'add', quantity: 1 })
  assert.equal(noRestaurant.status, 409)
  assert.equal(noRestaurant.body.code, 'GROUP_RESTAURANT_REQUIRED')

  const restaurant = await act(state.ownerToken, cancelTarget, { action: 'set_restaurant', restaurant_id: state.restaurantId })
  assert.equal(restaurant.status, 200, JSON.stringify(restaurant.body))
  const swapped = await act(state.ownerToken, cancelTarget, { action: 'set_restaurant', restaurant_id: state.restaurantId })
  assert.equal(swapped.status, 200)

  const cancelled = await act(state.ownerToken, cancelTarget, { action: 'cancel' })
  assert.equal(cancelled.status, 200)
  assert.equal(cancelled.body.status, 'CANCELLED')
  const afterCancel = await act(state.memberToken, cancelTarget, { action: 'item', dish_id: state.dishes.memberDish.id, mode: 'add', quantity: 1 })
  assert.equal(afterCancel.status, 409)
  assert.equal(afterCancel.body.code, 'GROUP_CLOSED')

  // An invite issued before cancellation can no longer be redeemed.
  const closedJoin = await join(state.outsiderToken, inviteForOutsider.token)
  assert.equal(closedJoin.status, 409)
  assert.equal(closedJoin.body.code, 'GROUP_CLOSED')
})
