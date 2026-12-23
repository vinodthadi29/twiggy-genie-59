import assert from 'node:assert/strict'
import test from 'node:test'

const baseUrl = process.env.BASE_URL ?? 'http://localhost:3000'

test('MCP rejects requests without a bearer token', async () => {
  const response = await fetch(`${baseUrl}/mcp`)
  assert.equal(response.status, 401)
  assert.equal(response.headers.get('www-authenticate'), 'Bearer')
})

test('MCP rejects malformed and invalid bearer tokens', async () => {
  for (const authorization of ['Basic abc', 'Bearer not-a-valid-token']) {
    const response = await fetch(`${baseUrl}/mcp`, { headers: { authorization } })
    assert.equal(response.status, 401)
    assert.equal(response.headers.get('www-authenticate'), 'Bearer')
  }
})

test('evaluation token endpoint rejects invalid input without creating a user', async () => {
  const response = await fetch(`${baseUrl}/api/eval/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ diet: 'carnivore', allergens: [], city: 'Atlantis', budget: -1 }),
  })
  assert.equal(response.status, 400)
  assert.deepEqual(Object.keys(await response.json()), ['error'])
})

test('profile updates require authentication and reject cross-origin requests', async () => {
  const unauthenticated = await fetch(`${baseUrl}/api/profile`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({}),
  })
  assert.equal(unauthenticated.status, 401)

  const crossOrigin = await fetch(`${baseUrl}/api/profile`, {
    method: 'PATCH',
    headers: { origin: 'https://attacker.invalid', 'content-type': 'application/json' },
    body: JSON.stringify({}),
  })
  assert.equal(crossOrigin.status, 403)
})

test('order endpoints require authentication and reject malformed confirmation tokens', async () => {
  const preview = await fetch(`${baseUrl}/api/orders/preview`, { method: 'POST' })
  assert.equal(preview.status, 401)

  const malformed = await fetch(`${baseUrl}/api/orders/place`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ confirmation_id: 'not-a-capability' }),
  })
  assert.equal(malformed.status, 400)

  const unauthenticated = await fetch(`${baseUrl}/api/orders/place`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ confirmation_id: 'a'.repeat(64) }),
  })
  assert.equal(unauthenticated.status, 401)

  const malformedApproval = await fetch(`${baseUrl}/api/orders/approve`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ confirmation_id: 'not-a-capability' }),
  })
  assert.equal(malformedApproval.status, 400)

  const unauthenticatedApproval = await fetch(`${baseUrl}/api/orders/approve`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ confirmation_id: 'a'.repeat(64) }),
  })
  assert.equal(unauthenticatedApproval.status, 401)

  const unauthenticatedTrack = await fetch(`${baseUrl}/api/orders/00000000-0000-4000-8000-000000000000`)
  assert.equal(unauthenticatedTrack.status, 401)

  const unauthenticatedCancel = await fetch(`${baseUrl}/api/orders/00000000-0000-4000-8000-000000000000/cancel`, { method: 'POST' })
  assert.equal(unauthenticatedCancel.status, 401)

  const unauthenticatedList = await fetch(`${baseUrl}/api/orders`)
  assert.equal(unauthenticatedList.status, 401)
})

test('evaluation token endpoint enforces the actual request-body limit', async () => {
  const oversizedBody = `{"padding":"${'x'.repeat(4096)}"}`
  const response = await fetch(`${baseUrl}/api/eval/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: oversizedBody,
  })
  assert.equal(response.status, 413)
})
