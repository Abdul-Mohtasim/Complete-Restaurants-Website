import { Prisma, OrderStatus, PaymentStatus } from '@prisma/client'
import { randomUUID } from 'node:crypto'
import { prisma } from '../../db/client.js'
import { calculateCheckout, clearCartItems, createOrderRecord, serializeOrder } from '../checkout/checkout.service.js'
import type { PaymentIntentInput } from '../checkout/checkout.schemas.js'
import { createSandboxPaymentIntent, assertSandboxEnabled, signSandboxWebhook, verifySandboxWebhook, type SandboxWebhookPayload } from './payment.provider.js'
import { createSafepayPayment, verifySafepayWebhook, type SafepayWebhookPayload } from './safepay.provider.js'

export class PaymentError extends Error {
  constructor(message: string, public readonly statusCode = 400) {
    super(message)
    this.name = 'PaymentError'
  }
}

function providerError(error: unknown): PaymentError {
  return new PaymentError(error instanceof Error ? error.message : 'Payment provider is unavailable.', 503)
}

type PaymentRecord = {
  id: string
  provider: string
  providerPaymentId: string | null
  checkoutUrl: string | null
  status: PaymentStatus
  amount: Prisma.Decimal
  currency: string
}

function paymentResponse(payment: PaymentRecord, order: Prisma.OrderGetPayload<{}>) {
  return {
    paymentId: payment.id,
    provider: payment.provider,
    providerPaymentId: payment.providerPaymentId,
    checkoutUrl: payment.checkoutUrl,
    paymentStatus: payment.status,
    amount: payment.amount.toString(),
    currency: payment.currency,
    order: serializeOrder(order),
  }
}

async function createSafepayPaymentIntent(userId: string, input: PaymentIntentInput) {
  const created = await prisma.$transaction(async (tx) => {
    const result = await calculateCheckout(tx, userId, input, true)
    const order = await createOrderRecord(tx, userId, input, result)
    const payment = await tx.payment.create({
      data: {
        orderId: order.id,
        provider: 'safepay',
        providerPaymentId: null,
        checkoutUrl: null,
        idempotencyKey: input.idempotencyKey,
        method: 'CARD',
        status: PaymentStatus.PENDING,
        amount: result.total,
        currency: result.restaurant.currency,
      },
    })
    return { payment, order }
  })

  let hosted: { providerPaymentId: string; checkoutUrl: string }
  try {
    hosted = await createSafepayPayment({
      amount: created.payment.amount,
      currency: created.payment.currency,
      orderId: created.order.id,
      paymentId: created.payment.id,
      orderNumber: created.order.orderNumber,
    })
  } catch (error) {
    await prisma.payment.update({ where: { id: created.payment.id }, data: { status: PaymentStatus.FAILED } }).catch(() => undefined)
    throw providerError(error)
  }

  const payment = await prisma.payment.update({
    where: { id: created.payment.id },
    data: { providerPaymentId: hosted.providerPaymentId, checkoutUrl: hosted.checkoutUrl },
    include: { order: true },
  })
  return paymentResponse(payment, payment.order)
}

export async function createPaymentIntent(userId: string, input: PaymentIntentInput) {
  const existing = await prisma.payment.findUnique({ where: { idempotencyKey: input.idempotencyKey }, include: { order: true } })
  if (existing) {
    if (existing.order.userId !== userId) throw new PaymentError('That idempotency key belongs to another customer.', 409)
    return paymentResponse(existing, existing.order)
  }

  if ((process.env.PAYMENT_PROVIDER ?? 'sandbox') === 'safepay') {
    try {
      return await createSafepayPaymentIntent(userId, input)
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const retry = await prisma.payment.findUnique({ where: { idempotencyKey: input.idempotencyKey }, include: { order: true } })
        if (retry && retry.order.userId === userId) return paymentResponse(retry, retry.order)
      }
      throw error
    }
  }

  try {
    assertSandboxEnabled()
  } catch (error) {
    throw providerError(error)
  }

  const intent = createSandboxPaymentIntent()
  try {
    const created = await prisma.$transaction(async (tx) => {
      const result = await calculateCheckout(tx, userId, input, true)
      const order = await createOrderRecord(tx, userId, input, result)
      const payment = await tx.payment.create({
        data: {
          orderId: order.id,
          provider: intent.provider,
          providerPaymentId: intent.providerPaymentId,
          idempotencyKey: input.idempotencyKey,
          method: 'CARD',
          status: PaymentStatus.PENDING,
          amount: result.total,
          currency: result.restaurant.currency,
        },
      })
      return { payment, order }
    })
    return paymentResponse(created.payment, created.order)
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      const retry = await prisma.payment.findUnique({ where: { idempotencyKey: input.idempotencyKey }, include: { order: true } })
      if (retry && retry.order.userId === userId) return paymentResponse(retry, retry.order)
    }
    throw error
  }
}

const webhookStatus = (payload: SandboxWebhookPayload) => payload.data.status === 'succeeded' ? PaymentStatus.PAID : PaymentStatus.FAILED

export async function processSandboxWebhook(rawBody: Buffer, signature: string | undefined) {
  let payload: SandboxWebhookPayload
  try {
    assertSandboxEnabled()
    payload = verifySandboxWebhook(rawBody, signature)
  } catch (error) {
    throw new PaymentError(error instanceof Error ? error.message : 'Invalid payment webhook.', 400)
  }

  if (!['payment.succeeded', 'payment.failed'].includes(payload.type) || payload.type !== `payment.${payload.data.status}`) {
    throw new PaymentError('Unsupported payment webhook event.', 400)
  }

  return prisma.$transaction(async (tx) => {
    const duplicate = await tx.paymentEvent.findUnique({ where: { providerEventId: payload.id } })
    if (duplicate) {
      const payment = await tx.payment.findUnique({ where: { id: duplicate.paymentId }, include: { order: true } })
      if (!payment) throw new PaymentError('Payment for webhook event was not found.', 404)
      return { ...paymentResponse(payment, payment.order), duplicate: true }
    }

    const payment = await tx.payment.findUnique({ where: { providerPaymentId: payload.data.providerPaymentId }, include: { order: true } })
    if (!payment) throw new PaymentError('Payment for webhook event was not found.', 404)
    if (payment.amount.toString() !== new Prisma.Decimal(payload.data.amount).toString() || payment.currency.toUpperCase() !== payload.data.currency.toUpperCase()) {
      throw new PaymentError('Payment webhook amount or currency does not match the order.', 400)
    }

    const nextStatus = webhookStatus(payload)
    await tx.paymentEvent.create({
      data: {
        paymentId: payment.id,
        providerEventId: payload.id,
        eventType: payload.type,
        payload: { providerPaymentId: payload.data.providerPaymentId, amount: payload.data.amount, currency: payload.data.currency, status: payload.data.status },
      },
    })

    const updatedPayment = await tx.payment.update({ where: { id: payment.id }, data: { status: nextStatus }, include: { order: true } })
    if (nextStatus === PaymentStatus.PAID && payment.order.status === OrderStatus.PENDING) {
      const updatedOrder = await tx.order.update({ where: { id: payment.order.id }, data: { status: OrderStatus.CONFIRMED }, include: { items: true } })
      await tx.orderStatusEvent.create({ data: { orderId: payment.order.id, from: OrderStatus.PENDING, to: OrderStatus.CONFIRMED, note: 'Payment verified by provider webhook' } })
      await clearCartItems(tx, (await tx.cart.findUnique({ where: { userId: payment.order.userId }, select: { id: true } }))?.id ?? '')
      return { ...paymentResponse(updatedPayment, updatedOrder), duplicate: false }
    }

    return { ...paymentResponse(updatedPayment, updatedPayment.order), duplicate: false }
  })
}

function safepayEventAmount(payload: SafepayWebhookPayload) {
  if (payload.data.amount === undefined) return null
  return new Prisma.Decimal(payload.data.amount)
}

export async function processSafepayWebhook(rawBody: Buffer, signature: string | undefined) {
  let payload: SafepayWebhookPayload
  try {
    payload = verifySafepayWebhook(rawBody, signature)
  } catch (error) {
    throw new PaymentError(error instanceof Error ? error.message : 'Invalid Safepay webhook.', 400)
  }

  const successful = payload.type === 'payment.succeeded' && payload.data.state === 'TRACKER_ENDED'
  if (payload.type === 'payment.succeeded' && !successful) throw new PaymentError('Safepay payment has not reached its completed state.', 400)

  return prisma.$transaction(async (tx) => {
    const duplicate = await tx.paymentEvent.findUnique({ where: { providerEventId: payload.token } })
    if (duplicate) {
      const payment = await tx.payment.findUnique({ where: { id: duplicate.paymentId }, include: { order: true } })
      if (!payment) throw new PaymentError('Payment for webhook event was not found.', 404)
      return { ...paymentResponse(payment, payment.order), duplicate: true }
    }

    const payment = await tx.payment.findUnique({ where: { providerPaymentId: payload.data.tracker }, include: { order: true } })
    if (!payment) throw new PaymentError('Payment for Safepay webhook was not found.', 404)
    const metadataOrderId = payload.data.metadata?.order_id
    if (metadataOrderId && String(metadataOrderId) !== payment.orderId) throw new PaymentError('Safepay webhook order does not match the payment.', 400)
    const eventAmount = safepayEventAmount(payload)
    if (eventAmount && !eventAmount.eq(payment.amount)) throw new PaymentError('Safepay webhook amount does not match the order.', 400)
    if (payment.currency.toUpperCase() !== payload.data.currency.toUpperCase()) throw new PaymentError('Safepay webhook currency does not match the order.', 400)

    const nextStatus = payment.status === PaymentStatus.PAID ? PaymentStatus.PAID : successful ? PaymentStatus.PAID : PaymentStatus.FAILED
    await tx.paymentEvent.create({
      data: {
        paymentId: payment.id,
        providerEventId: payload.token,
        eventType: payload.type,
        payload: payload as unknown as Prisma.InputJsonValue,
      },
    })
    const updatedPayment = await tx.payment.update({ where: { id: payment.id }, data: { status: nextStatus }, include: { order: true } })

    if (nextStatus === PaymentStatus.PAID && payment.order.status === OrderStatus.PENDING) {
      const updatedOrder = await tx.order.update({ where: { id: payment.order.id }, data: { status: OrderStatus.CONFIRMED }, include: { items: true } })
      await tx.orderStatusEvent.create({ data: { orderId: payment.order.id, from: OrderStatus.PENDING, to: OrderStatus.CONFIRMED, note: 'Payment verified by Safepay webhook' } })
      await clearCartItems(tx, (await tx.cart.findUnique({ where: { userId: payment.order.userId }, select: { id: true } }))?.id ?? '')
      return { ...paymentResponse(updatedPayment, updatedOrder), duplicate: false }
    }

    return { ...paymentResponse(updatedPayment, updatedPayment.order), duplicate: false }
  })
}

export async function getPayment(userId: string, paymentId: string) {
  const payment = await prisma.payment.findUnique({ where: { id: paymentId }, include: { order: true } })
  if (!payment || payment.order.userId !== userId) throw new PaymentError('Payment was not found.', 404)
  return paymentResponse(payment, payment.order)
}

export async function completeSandboxPayment(userId: string, paymentId: string) {
  try {
    assertSandboxEnabled()
  } catch (error) {
    throw providerError(error)
  }
  const payment = await prisma.payment.findUnique({ where: { id: paymentId }, include: { order: true } })
  if (!payment || payment.order.userId !== userId) throw new PaymentError('Payment was not found.', 404)
  if (payment.status === PaymentStatus.PAID) return { ...paymentResponse(payment, payment.order), duplicate: true }
  if (payment.status !== PaymentStatus.PENDING) throw new PaymentError('This payment cannot be completed.', 409)

  const payload: SandboxWebhookPayload = {
    id: `sandbox_event_${randomUUID()}`,
    type: 'payment.succeeded',
    data: { providerPaymentId: payment.providerPaymentId!, amount: payment.amount.toString(), currency: payment.currency, status: 'succeeded' },
  }
  const signed = signSandboxWebhook(payload)
  return processSandboxWebhook(Buffer.from(signed.body), signed.header)
}
