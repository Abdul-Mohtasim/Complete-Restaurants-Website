import { Router } from 'express'
import { z } from 'zod'
import { requireAuth } from '../../middleware/auth.js'
import { asyncHandler } from '../../utils/async-handler.js'
import { paymentIntentSchema } from '../checkout/checkout.schemas.js'
import { completeSandboxPayment, createPaymentIntent, getPayment, processSafepayWebhook, processSandboxWebhook } from './payment.service.js'

const router = Router()

router.post('/webhooks/sandbox', asyncHandler(async (request, response) => {
  if (!request.rawBody) {
    response.status(400).json({ error: 'Raw webhook body is required.' })
    return
  }
  response.json({ data: await processSandboxWebhook(request.rawBody, request.header('x-sandbox-signature')) })
}))

router.post('/webhooks/safepay', asyncHandler(async (request, response) => {
  if (!request.rawBody) {
    response.status(400).json({ error: 'Raw webhook body is required.' })
    return
  }
  response.json({ data: await processSafepayWebhook(request.rawBody, request.header('x-sfpy-signature')) })
}))

router.use(requireAuth)

router.post('/intents', asyncHandler(async (request, response) => {
  response.status(201).json({ data: await createPaymentIntent(request.auth!.userId, paymentIntentSchema.parse(request.body)) })
}))

router.get('/:id', asyncHandler(async (request, response) => {
  const paymentId = z.string().min(1).parse(request.params.id)
  response.json({ data: await getPayment(request.auth!.userId, paymentId) })
}))

router.post('/:id/sandbox/complete', asyncHandler(async (request, response) => {
  const paymentId = z.string().min(1).parse(request.params.id)
  response.json({ data: await completeSandboxPayment(request.auth!.userId, paymentId) })
}))

export default router
