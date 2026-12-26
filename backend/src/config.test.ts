import assert from 'node:assert/strict'
import { test } from 'node:test'
import { validateEnvironment } from './config.js'

const baseEnvironment = {
  NODE_ENV: 'development',
  PORT: '4000',
  CORS_ORIGIN: 'http://localhost:5173',
  DATABASE_URL: 'postgresql://localhost:5432/ember_grain',
  RESTAURANT_SLUG: 'ember-grain',
  JWT_ACCESS_SECRET: 'a'.repeat(48),
  JWT_REFRESH_SECRET: 'b'.repeat(48),
  PAYMENT_PROVIDER: 'sandbox',
  PAYMENT_WEBHOOK_SECRET: 'local-payment-webhook-secret',
  TRUST_PROXY: 'false',
}

test('accepts the local development environment', () => {
  const config = validateEnvironment(baseEnvironment)
  assert.equal(config.NODE_ENV, 'development')
  assert.equal(config.TRUST_PROXY, false)
  assert.equal(config.PAYMENT_PROVIDER, 'sandbox')
})

test('rejects unsafe production configuration', () => {
  assert.throws(() => validateEnvironment({
    ...baseEnvironment,
    NODE_ENV: 'production',
  }), /Deployment environment validation failed/)
})

test('accepts a complete HTTPS staging configuration', () => {
  const config = validateEnvironment({
    ...baseEnvironment,
    NODE_ENV: 'staging',
    CORS_ORIGIN: 'https://staging.example.test',
    PAYMENT_PROVIDER: 'safepay',
    TRUST_PROXY: 'true',
    REDIS_URL: 'redis://redis.example.test:6379',
    SAFEPAY_ENVIRONMENT: 'sandbox',
    SAFEPAY_MERCHANT_API_KEY: 'merchant-api-key',
    SAFEPAY_MERCHANT_SECRET: 'merchant-secret',
    SAFEPAY_WEBHOOK_SECRET: 'webhook-secret',
    SAFEPAY_SUCCESS_URL: 'https://staging.example.test/payment/success?payment_id={paymentId}',
    SAFEPAY_CANCEL_URL: 'https://staging.example.test/payment/cancel?payment_id={paymentId}',
  })
  assert.equal(config.NODE_ENV, 'staging')
  assert.equal(config.TRUST_PROXY, true)
  assert.equal(config.SAFEPAY_ENVIRONMENT, 'sandbox')
})

test('requires Redis in staging', () => {
  assert.throws(() => validateEnvironment({
    ...baseEnvironment,
    NODE_ENV: 'staging',
    CORS_ORIGIN: 'https://staging.example.test',
    TRUST_PROXY: 'true',
    PAYMENT_PROVIDER: 'sandbox',
    PAYMENT_WEBHOOK_SECRET: 'staging-webhook-secret',
  }), /REDIS_URL is required/)
})

test('accepts a complete HTTPS production configuration', () => {
  const config = validateEnvironment({
    ...baseEnvironment,
    NODE_ENV: 'production',
    CORS_ORIGIN: 'https://app.example.test',
    PAYMENT_PROVIDER: 'safepay',
    TRUST_PROXY: 'true',
    REDIS_URL: 'redis://redis.example.test:6379',
    SAFEPAY_ENVIRONMENT: 'production',
    SAFEPAY_MERCHANT_API_KEY: 'merchant-api-key',
    SAFEPAY_MERCHANT_SECRET: 'merchant-secret',
    SAFEPAY_WEBHOOK_SECRET: 'webhook-secret',
    SAFEPAY_SUCCESS_URL: 'https://app.example.test/payment/success?payment_id={paymentId}',
    SAFEPAY_CANCEL_URL: 'https://app.example.test/payment/cancel?payment_id={paymentId}',
  })
  assert.equal(config.NODE_ENV, 'production')
  assert.equal(config.TRUST_PROXY, true)
  assert.equal(config.SAFEPAY_ENVIRONMENT, 'production')
})
