import assert from 'node:assert/strict'
import { test } from 'node:test'
import { signSandboxWebhook, verifySandboxWebhook, type SandboxWebhookPayload } from './payment.provider.js'

process.env.NODE_ENV = 'test'
process.env.PAYMENT_PROVIDER = 'sandbox'
process.env.PAYMENT_WEBHOOK_SECRET = 'local-payment-test-secret-that-is-long-enough'

const payload: SandboxWebhookPayload = {
  id: 'sandbox_event_12345',
  type: 'payment.succeeded',
  data: {
    providerPaymentId: 'sandbox_pi_12345',
    amount: '41',
    currency: 'USD',
    status: 'succeeded',
  },
}

test('accepts a valid signed sandbox webhook', () => {
  const signed = signSandboxWebhook(payload)
  assert.deepEqual(verifySandboxWebhook(Buffer.from(signed.body), signed.header), payload)
})

test('rejects a tampered sandbox webhook signature', () => {
  const signed = signSandboxWebhook(payload)
  const tampered = signed.header.replace(/.$/, signed.header.endsWith('0') ? '1' : '0')
  assert.throws(() => verifySandboxWebhook(Buffer.from(signed.body), tampered), /invalid or expired/)
})

test('rejects an expired sandbox webhook signature', () => {
  const signed = signSandboxWebhook(payload, Math.floor(Date.now() / 1000) - 301)
  assert.throws(() => verifySandboxWebhook(Buffer.from(signed.body), signed.header), /invalid or expired/)
})

test('rejects payment amounts with more than two decimals', () => {
  const signed = signSandboxWebhook({ ...payload, data: { ...payload.data, amount: '41.000' } })
  assert.throws(() => verifySandboxWebhook(Buffer.from(signed.body), signed.header))
})
