import { Router } from 'express'
import { z } from 'zod'
import { requireAuth } from '../../middleware/auth.js'
import { asyncHandler } from '../../utils/async-handler.js'
import { addressSchemaForCreate, checkoutSchema } from './checkout.schemas.js'
import { createAddress, createOrder, getOrderDetail, listAddresses, listOrders, previewCheckout } from './checkout.service.js'

const router = Router()
router.use(requireAuth)

router.get('/addresses', asyncHandler(async (request, response) => {
  response.json({ data: await listAddresses(request.auth!.userId) })
}))

router.post('/addresses', asyncHandler(async (request, response) => {
  response.status(201).json({ data: await createAddress(request.auth!.userId, addressSchemaForCreate.parse(request.body)) })
}))

router.post('/checkout/preview', asyncHandler(async (request, response) => {
  response.json({ data: await previewCheckout(request.auth!.userId, checkoutSchema.parse(request.body)) })
}))

router.post('/orders', asyncHandler(async (request, response) => {
  response.status(201).json({ data: await createOrder(request.auth!.userId, checkoutSchema.parse(request.body)) })
}))

router.get('/orders/:orderNumber', asyncHandler(async (request, response) => {
  response.json({ data: await getOrderDetail(request.auth!.userId, z.string().parse(request.params.orderNumber)) })
}))

router.get('/orders', asyncHandler(async (request, response) => {
  response.json({ data: await listOrders(request.auth!.userId) })
}))

export default router
