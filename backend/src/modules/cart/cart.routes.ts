import { randomUUID } from 'node:crypto'
import { Router, type Request, type Response } from 'express'
import { z } from 'zod'
import { requireAuth, optionalAuth } from '../../middleware/auth.js'
import { asyncHandler } from '../../utils/async-handler.js'
import { addCartItem, getCartSnapshot, mergeGuestCart, removeCartItem, updateCartItem } from './cart.service.js'

const router = Router()
const cartCookieName = 'ember_cart_session'
const cartCookieOptions = {
  httpOnly: true,
  sameSite: 'lax' as const,
  secure: process.env.NODE_ENV === 'production' || process.env.NODE_ENV === 'staging',
  path: '/api/v1/cart',
  maxAge: 180 * 24 * 60 * 60 * 1000,
}

const addItemSchema = z.object({
  productId: z.string().min(1),
  quantity: z.number().int().min(1).max(50).default(1),
  specialNotes: z.string().trim().max(500).optional(),
})
const quantitySchema = z.object({ quantity: z.number().int().min(0).max(50) })

function identityFor(request: Request, response: Response) {
  if (request.auth?.userId) return { userId: request.auth.userId }
  let sessionId = request.cookies?.[cartCookieName] as string | undefined
  if (!sessionId) {
    sessionId = randomUUID()
    response.cookie(cartCookieName, sessionId, cartCookieOptions)
  }
  return { sessionId }
}

router.get('/', optionalAuth, asyncHandler(async (request, response) => {
  response.json({ data: await getCartSnapshot(identityFor(request, response)) })
}))

router.post('/items', optionalAuth, asyncHandler(async (request, response) => {
  const input = addItemSchema.parse(request.body)
  response.status(201).json({ data: await addCartItem(identityFor(request, response), input) })
}))

router.patch('/items/:id', optionalAuth, asyncHandler(async (request, response) => {
  const input = quantitySchema.parse(request.body)
  const cartItemId = z.string().min(1).parse(request.params.id)
  response.json({ data: await updateCartItem(identityFor(request, response), cartItemId, input.quantity) })
}))

router.delete('/items/:id', optionalAuth, asyncHandler(async (request, response) => {
  const cartItemId = z.string().min(1).parse(request.params.id)
  response.json({ data: await removeCartItem(identityFor(request, response), cartItemId) })
}))

router.post('/merge', requireAuth, asyncHandler(async (request, response) => {
  response.json({ data: await mergeGuestCart(request.auth!.userId, request.cookies?.[cartCookieName]) })
}))

export default router
