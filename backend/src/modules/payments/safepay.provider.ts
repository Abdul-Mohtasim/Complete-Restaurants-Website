import { createHmac, timingSafeEqual } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { z } from 'zod'

export class SafepayProviderError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SafepayProviderError'
  }
}

type SafepayConfig = {
  apiBaseUrl: string
  environment: 'sandbox' | 'production'
  merchantApiKey: string
  merchantSecret: string
  webhookSecret: string
  successUrl: string
  cancelUrl: string
}

type SafepaySdkClient = new (secret: string, options: { authType: 'secret'; host: string }) => {
  checkouts: {
    payment: {
      create(input: {
        tracker: string
        tbt: string
        environment: 'sandbox' | 'production'
        source: 'hosted'
        redirect_url: string
        cancel_url: string
      }): string | Promise<string>
    }
  }
}

export type SafepayWebhookPayload = {
  token: string
  version?: string
  merchant_api_key?: string
  type: 'payment.succeeded' | 'payment.failed'
  data: {
    tracker: string
    intent?: string
    state: string
    amount?: number | string
    currency: string
    metadata?: Record<string, unknown>
    [key: string]: unknown
  }
  [key: string]: unknown
}

const trackerResponseSchema = z.object({
  data: z.object({
    tracker: z.object({ token: z.string().min(10) }),
  }),
})

const tokenResponseSchema = z.object({ data: z.string().min(10) })

const webhookSchema = z.object({
  token: z.string().min(10).max(200),
  version: z.string().optional(),
  merchant_api_key: z.string().optional(),
  type: z.enum(['payment.succeeded', 'payment.failed']),
  data: z.object({
    tracker: z.string().min(10).max(200),
    intent: z.string().optional(),
    state: z.string().min(1).max(100),
    amount: z.union([
      z.number().int().nonnegative(),
      z.string().regex(/^\d+(\.\d{1,2})?$/),
    ]).optional(),
    currency: z.string().length(3),
    metadata: z.record(z.string(), z.unknown()).optional(),
  }).passthrough(),
}).passthrough()

function required(name: string, value: string | undefined) {
  if (!value || value.startsWith('replace-with-')) throw new SafepayProviderError(`${name} must be configured before Safepay payments can run.`)
  return value
}

function config(requireWebhookSecret = false): SafepayConfig {
  const environment = process.env.SAFEPAY_ENVIRONMENT === 'production' ? 'production' : 'sandbox'
  const apiBaseUrl = process.env.SAFEPAY_API_BASE_URL ?? (environment === 'production' ? 'https://api.getsafepay.com' : 'https://sandbox.api.getsafepay.com')
  return {
    apiBaseUrl: apiBaseUrl.replace(/\/$/, ''),
    environment,
    merchantApiKey: required('SAFEPAY_MERCHANT_API_KEY', process.env.SAFEPAY_MERCHANT_API_KEY),
    merchantSecret: required('SAFEPAY_MERCHANT_SECRET', process.env.SAFEPAY_MERCHANT_SECRET),
    webhookSecret: requireWebhookSecret ? required('SAFEPAY_WEBHOOK_SECRET', process.env.SAFEPAY_WEBHOOK_SECRET) : process.env.SAFEPAY_WEBHOOK_SECRET ?? '',
    successUrl: required('SAFEPAY_SUCCESS_URL', process.env.SAFEPAY_SUCCESS_URL),
    cancelUrl: required('SAFEPAY_CANCEL_URL', process.env.SAFEPAY_CANCEL_URL),
  }
}

async function requestJson(path: string, init: RequestInit): Promise<unknown> {
  let response: Response
  try {
    response = await fetch(path, { ...init, signal: AbortSignal.timeout(15000) })
  } catch {
    throw new SafepayProviderError('Safepay is unavailable. Please try again.')
  }

  const text = await response.text()
  let body: unknown = {}
  try {
    body = text ? JSON.parse(text) : {}
  } catch {
    throw new SafepayProviderError('Safepay returned an invalid response.')
  }
  if (!response.ok) throw new SafepayProviderError(`Safepay rejected the payment request (${response.status}).`)
  return body
}

function resolveReturnUrl(template: string, paymentId: string, orderNumber: string) {
  return template.replaceAll('{paymentId}', encodeURIComponent(paymentId)).replaceAll('{orderNumber}', encodeURIComponent(orderNumber))
}

async function createCheckoutUrl(configured: SafepayConfig, tracker: string, tbt: string, paymentId: string, orderNumber: string) {
  const moduleName: string = '@sfpy/node-core'
  let loaded: Record<string, unknown>
  try {
    loaded = await import(moduleName) as Record<string, unknown>
  } catch {
    throw new SafepayProviderError('Install the official @sfpy/node-core package before using Safepay hosted checkout.')
  }
  const Constructor = (loaded.default ?? loaded) as SafepaySdkClient
  const client = new Constructor(configured.merchantSecret, { authType: 'secret', host: configured.apiBaseUrl })
  return Promise.resolve(client.checkouts.payment.create({
    tracker,
    tbt,
    environment: configured.environment,
    source: 'hosted',
    redirect_url: resolveReturnUrl(configured.successUrl, paymentId, orderNumber),
    cancel_url: resolveReturnUrl(configured.cancelUrl, paymentId, orderNumber),
  }))
}

export async function createSafepayPayment(input: { amount: Prisma.Decimal; currency: string; orderId: string; paymentId: string; orderNumber: string }) {
  const configured = config()
  if (input.currency.toUpperCase() !== 'PKR') throw new SafepayProviderError('Safepay checkout requires the restaurant currency to be PKR.')
  if (!input.amount.eq(input.amount.toDecimalPlaces(0))) throw new SafepayProviderError('Safepay checkout requires whole-number PKR amounts.')

  const trackerResponse = await requestJson(`${configured.apiBaseUrl}/order/payments/v3/`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-SFPY-MERCHANT-SECRET': configured.merchantSecret,
    },
    body: JSON.stringify({
      merchant_api_key: configured.merchantApiKey,
      intent: 'CYBERSOURCE',
      mode: 'payment',
      currency: input.currency.toUpperCase(),
      amount: input.amount.toNumber(),
      entry_mode: 'raw',
      metadata: { source: 'ember_grain_platform', order_id: input.orderId },
    }),
  })
  const tracker = trackerResponseSchema.parse(trackerResponse).data.tracker.token

  const tokenResponse = await requestJson(`${configured.apiBaseUrl}/client/passport/v1/token`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'X-SFPY-MERCHANT-SECRET': configured.merchantSecret },
  })
  const tbt = tokenResponseSchema.parse(tokenResponse).data
  const checkoutUrl = await createCheckoutUrl(configured, tracker, tbt, input.paymentId, input.orderNumber)
  if (!checkoutUrl.startsWith('http')) throw new SafepayProviderError('Safepay returned an invalid checkout URL.')
  return { providerPaymentId: tracker, checkoutUrl }
}

export function verifySafepayWebhook(rawBody: Buffer, signature: string | undefined): SafepayWebhookPayload {
  const configured = config(true)
  if (!signature) throw new SafepayProviderError('Safepay webhook signature is required.')
  const received = signature.trim().replace(/^sha512=/i, '')
  if (!/^[a-f0-9]{128}$/i.test(received)) throw new SafepayProviderError('Safepay webhook signature is invalid.')
  const expected = createHmac('sha512', configured.webhookSecret).update(rawBody).digest('hex')
  const expectedBuffer = Buffer.from(expected, 'hex')
  const receivedBuffer = Buffer.from(received, 'hex')
  if (!timingSafeEqual(expectedBuffer, receivedBuffer)) throw new SafepayProviderError('Safepay webhook signature is invalid.')

  const payload = webhookSchema.parse(JSON.parse(rawBody.toString('utf8')))
  if (payload.merchant_api_key && payload.merchant_api_key !== configured.merchantApiKey) throw new SafepayProviderError('Safepay webhook merchant does not match this restaurant.')
  return payload as SafepayWebhookPayload
}
