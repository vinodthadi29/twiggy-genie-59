import assert from 'node:assert/strict'
import test from 'node:test'
import {
  confirmationTtlSeconds,
  generateCapabilityToken,
  hashCapabilityToken,
  httpStatusForCode,
  isUuid,
  paiseToInr,
  TOKEN_PATTERN,
} from '../lib/commerce/protocol.ts'

test('capability tokens are 256-bit lowercase hex and stored only as stable SHA-256 hashes', () => {
  const token = generateCapabilityToken()
  assert.match(token, TOKEN_PATTERN)
  assert.equal(token.length, 64)
  const hash = hashCapabilityToken(token)
  assert.match(hash, /^[a-f0-9]{64}$/)
  assert.notEqual(hash, token)
  assert.equal(hashCapabilityToken(token), hash)
  assert.notEqual(hashCapabilityToken(generateCapabilityToken()), hash)
})

test('confirmation TTL stays inside the documented safety window', () => {
  const previous = process.env.ORDER_CONFIRMATION_TTL_SECONDS
  try {
    delete process.env.ORDER_CONFIRMATION_TTL_SECONDS
    assert.equal(confirmationTtlSeconds(), 300)
    process.env.ORDER_CONFIRMATION_TTL_SECONDS = '5'
    assert.equal(confirmationTtlSeconds(), 30)
    process.env.ORDER_CONFIRMATION_TTL_SECONDS = '99999'
    assert.equal(confirmationTtlSeconds(), 900)
    process.env.ORDER_CONFIRMATION_TTL_SECONDS = '120'
    assert.equal(confirmationTtlSeconds(), 120)
    process.env.ORDER_CONFIRMATION_TTL_SECONDS = 'not-a-number'
    assert.equal(confirmationTtlSeconds(), 300)
  } finally {
    if (previous === undefined) delete process.env.ORDER_CONFIRMATION_TTL_SECONDS
    else process.env.ORDER_CONFIRMATION_TTL_SECONDS = previous
  }
})

test('commerce error codes map to stable HTTP statuses and helpers validate inputs', () => {
  assert.equal(httpStatusForCode('UNAUTHORIZED'), 401)
  assert.equal(httpStatusForCode('ORDER_NOT_FOUND'), 404)
  assert.equal(httpStatusForCode('CONFIRMATION_EXPIRED'), 409)
  assert.equal(httpStatusForCode('ADDITIONAL_APPROVAL_REQUIRED'), 409)
  assert.equal(httpStatusForCode('NOT_CANCELLABLE'), 409)
  assert.equal(httpStatusForCode('APPROVAL_NOT_REQUIRED'), 400)
  assert.equal(httpStatusForCode('ALLERGEN_VIOLATION'), 422)
  assert.equal(httpStatusForCode('SERVICE_UNAVAILABLE'), 503)
  assert.equal(isUuid('00000000-0000-4000-8000-000000000000'), true)
  assert.equal(isUuid('not-a-uuid'), false)
  assert.equal(paiseToInr(15600), 156)
})
