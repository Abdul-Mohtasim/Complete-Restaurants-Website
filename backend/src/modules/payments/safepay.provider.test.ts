import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { test } from 'node:test'
import { verifySafepayWebhook, type SafepayWebhookPayload } from './safepay.provider.js'

process.env.NODE_ENV = 'test'
process.env.PAYMENT_PROVIDER = 'safepay'
process.env.SAFEPAY_ENVIRONMENT = 'sandbox'
process.env.SAFEPAY_MERCHANT_API_KEY = 'test-merchant-api-key'
process.env.SAFEPAY_MERCHANT_SECRET = 'test-merchant-secret'
process.env.SAFEPAY_WEBHOOK_SECRET = 'test-safepay-webhook-secret'
process.env.SAFEPAY_SUCCESS_URL = 'http://localhost:5173/payment/success?payment_id={paymentId}'
process.env.SAFEPAY_CANCEL_URL = 'http://localhost:5173/payment/cancel?payment_id={paymentId}'

const payload: SafepayWebhookPayload = {
  token: 'safepay_event_12345',
  version: '1.0',
  merchant_api_key: 'test-merchant-api-key',
  type: 'payment.succeeded',
  data: {
    tracker: 'safepay_tracker_12345',
    state: 'TRACKER_ENDED',
    amount: '5000',
    currency: 'PKR',
    metadata: { order_id: 'order_12345' },
  },
}

function signedBody(value: unknown) {
  const body = JSON.stringify(value)
  const signature = createHmac('sha512', process.env.SAFEPAY_WEBHOOK_SECRET!).update(body).digest('hex')
  return { body, signature }
}

test('accepts a valid Safepay webhook signature', () => {
  const signed = signedBody(payload)
  assert.deepEqual(verifySafepayWebhook(Buffer.from(signed.body), signed.signature), payload)
})

test('accepts the documented sha512 signature prefix when present', () => {
  const signed = signedBody(payload)
  assert.deepEqual(verifySafepayWebhook(Buffer.from(signed.body), `sha512=${signed.signature}`), payload)
})

test('rejects a tampered Safepay webhook signature', () => {
  const signed = signedBody(payload)
  const tampered = signed.signature.replace(/.$/, signed.signature.endsWith('0') ? '1' : '0')
  assert.throws(() => verifySafepayWebhook(Buffer.from(signed.body), tampered), /signature is invalid/)
})

test('rejects a body changed after the signature was generated', () => {
  const signed = signedBody(payload)
  assert.throws(() => verifySafepayWebhook(Buffer.from(`${signed.body} `), signed.signature), /signature is invalid/)
})

test('rejects a Safepay payload with an unsupported state shape', () => {
  const invalid = { ...payload, data: { ...payload.data, state: '' } }
  const signed = signedBody(invalid)
  assert.throws(() => verifySafepayWebhook(Buffer.from(signed.body), signed.signature))
})
