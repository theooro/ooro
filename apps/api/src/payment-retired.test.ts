import assert from 'node:assert/strict'
import test from 'node:test'
import { app } from './server.js'

test('checkout verification is retired before request validation or payment handlers', async () => {
  for (const url of ['/api/public/campaign-orders/verify', '/api/public/campaign-orders/verify?x=1']) {
    const response = await app.inject({ method: 'POST', url })
    assert.equal(response.statusCode, 410, `${url}: ${response.body}`)
    assert.equal(response.json().error.code, 'PAYMENT_PROCESSING_RETIRED')
  }
})

test('payment-free order request validates input without exposing provider contract', async () => {
  const response = await app.inject({ method: 'POST', url: '/api/public/campaign-orders', payload: {} })
  assert.notEqual(response.statusCode, 410)
  assert.notEqual(response.statusCode, 500)
})

test('Razorpay webhook remains registered for outstanding reconciliation obligations', async () => {
  const response = await app.inject({ method: 'POST', url: '/api/webhooks/razorpay', payload: {} })
  assert.notEqual(response.statusCode, 410)
  assert.equal(response.statusCode, 400)
})
