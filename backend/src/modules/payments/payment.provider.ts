import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'

export type SandboxPaymentIntent = {
  provider: 'sandbox'
  providerPaymentId: string
  status: 'PENDING'
}

export type SandboxWebhookPayload = {
  id: string
  type: 'payment.succeeded' | 'payment.failed'
  data: {
    providerPaymentId: string
    amount: string
    currency: string
    status: 'succeeded' | 'failed'
  }
}

const sandboxWebhookSchema = z.object({
  id: z.string().min(10).max(200),
  type: z.enum(['payment.succeeded', 'payment.failed']),
  data: z.object({
    providerPaymentId: z.string().min(10).max(200),
    amount: z.string().regex(/^\d+(\.\d{1,2})?$/),
    currency: z.string().length(3),
    status: z.enum(['succeeded', 'failed']),
  }),
})

export function assertSandboxEnabled() {
  const provider = process.env.PAYMENT_PROVIDER ?? 'sandbox'
  if (provider !== 'sandbox') throw new Error(`Unsupported payment provider '${provider}'.`)
  if (process.env.NODE_ENV === 'production') throw new Error('The sandbox payment provider is disabled in production.')
  if (!process.env.PAYMENT_WEBHOOK_SECRET || process.env.PAYMENT_WEBHOOK_SECRET.startsWith('replace-with-')) {
    throw new Error('PAYMENT_WEBHOOK_SECRET must be configured before sandbox payments can run.')
  }
}

export function createSandboxPaymentIntent(): SandboxPaymentIntent {
  assertSandboxEnabled()
  return {
    provider: 'sandbox',
    providerPaymentId: `sandbox_pi_${randomBytes(16).toString('hex')}`,
    status: 'PENDING',
  }
}

function secret() {
  const value = process.env.PAYMENT_WEBHOOK_SECRET
  if (!value || value.startsWith('replace-with-')) throw new Error('PAYMENT_WEBHOOK_SECRET is not configured.')
  return value
}

export function signSandboxWebhook(payload: SandboxWebhookPayload, timestamp = Math.floor(Date.now() / 1000)) {
  const body = JSON.stringify(payload)
  const signature = createHmac('sha256', secret()).update(`${timestamp}.${body}`).digest('hex')
  return { body, header: `t=${timestamp},v1=${signature}` }
}

export function verifySandboxWebhook(rawBody: Buffer, header: string | undefined): SandboxWebhookPayload {
  if (!header) throw new Error('Sandbox webhook signature is required.')
  const values = new Map(header.split(',').map((part) => part.split('=').map((value) => value.trim()) as [string, string]))
  const timestamp = Number(values.get('t'))
  const received = values.get('v1')
  if (!Number.isInteger(timestamp) || !received || Math.abs(Date.now() / 1000 - timestamp) > 300) {
    throw new Error('Sandbox webhook signature is invalid or expired.')
  }
  const expected = createHmac('sha256', secret()).update(`${timestamp}.${rawBody.toString('utf8')}`).digest('hex')
  const expectedBuffer = Buffer.from(expected, 'utf8')
  const receivedBuffer = Buffer.from(received, 'utf8')
  if (expectedBuffer.length !== receivedBuffer.length || !timingSafeEqual(expectedBuffer, receivedBuffer)) {
    throw new Error('Sandbox webhook signature is invalid or expired.')
  }
  return sandboxWebhookSchema.parse(JSON.parse(rawBody.toString('utf8')))
}
