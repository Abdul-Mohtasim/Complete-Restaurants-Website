import 'dotenv/config'
import { createServer } from 'node:http'
import cookieParser from 'cookie-parser'
import cors from 'cors'
import express, { type ErrorRequestHandler } from 'express'
import helmet from 'helmet'
import { Prisma } from '@prisma/client'
import { ZodError, z } from 'zod'
import { prisma } from './db/client.js'
import { asyncHandler } from './utils/async-handler.js'
import { AuthError } from './modules/auth/auth.service.js'
import authRouter from './modules/auth/auth.routes.js'
import cartRouter from './modules/cart/cart.routes.js'
import checkoutRouter from './modules/checkout/checkout.routes.js'
import paymentRouter from './modules/payments/payment.routes.js'
import staffRouter from './modules/staff/staff.routes.js'
import notificationRouter from './modules/notifications/notification.routes.js'
import { CartError } from './modules/cart/cart.service.js'
import { CheckoutError } from './modules/checkout/checkout.service.js'
import { PaymentError } from './modules/payments/payment.service.js'
import { StaffError } from './modules/staff/staff.service.js'
import { NotificationError } from './modules/notifications/notification.service.js'
import { getAvailableProductsBySlug, getCatalog, getRestaurantMeta } from './modules/catalog/catalog.service.js'
import { setupRealtime } from './realtime.js'
import { createClient } from 'redis'
import type { RedisReply } from 'rate-limit-redis'
import { validateEnvironment } from './config.js'
import { createRateLimiters } from './middleware/rate-limit.js'
import { logApiError, requestLogger } from './middleware/request-logger.js'

const config = validateEnvironment()
const deploymentRequiresRedis = config.NODE_ENV === 'staging' || config.NODE_ENV === 'production'
const redisClient = config.REDIS_URL ? createClient({ url: config.REDIS_URL, socket: { connectTimeout: 5000, reconnectStrategy: false } }) : undefined
if (redisClient) {
  redisClient.on('error', (error) => {
    console.error(JSON.stringify({ event: 'redis.error', errorType: error instanceof Error ? error.name : 'UnknownError' }))
  })
  try {
    await redisClient.connect()
  } catch (error) {
    await redisClient.disconnect().catch(() => undefined)
    if (deploymentRequiresRedis) throw new Error('Redis is required and unavailable for the staging or production rate-limit store.')
    console.warn(JSON.stringify({ event: 'redis.unavailable', mode: 'memory-rate-limit-fallback', errorType: error instanceof Error ? error.name : 'UnknownError' }))
  }
}
const sendRedisCommand = redisClient?.isReady
  ? (...args: string[]) => redisClient.sendCommand(args) as Promise<RedisReply>
  : undefined
const { apiRateLimiter, authRateLimiter, paymentRateLimiter, staffInviteRateLimiter, webhookRateLimiter } = createRateLimiters(sendRedisCommand)
const app = express()
const port = config.PORT
const allowedOrigin = config.CORS_ORIGIN

app.disable('x-powered-by')
if (config.TRUST_PROXY) app.set('trust proxy', 1)
app.use(requestLogger)
app.use(helmet())
app.use(cors({ origin: allowedOrigin, credentials: true }))
app.use(cookieParser())
app.use(express.json({ limit: '100kb', verify: (request, _response, buffer) => {
  const rawBodyRequest = request as typeof request & { rawBody?: Buffer }
  rawBodyRequest.rawBody = Buffer.from(buffer)
} }))
app.use('/api/v1', apiRateLimiter)
app.use('/api/v1/auth', authRateLimiter, authRouter)
app.use('/api/v1/cart', cartRouter)

const orderPreviewSchema = z.object({
  items: z.array(z.object({ productId: z.string().min(1), quantity: z.number().int().min(1).max(50) })).min(1),
  orderType: z.enum(['delivery', 'pickup']),
})

app.get('/api/v1/health/live', (_request, response) => {
  response.json({ status: 'ok', service: 'ember-grain-api' })
})

const dependencyHealth = asyncHandler(async (_request, response) => {
  let databaseConnected = true
  try {
    await prisma.$queryRaw`SELECT 1`
  } catch {
    databaseConnected = false
  }

  const redisConnected = !deploymentRequiresRedis || redisClient?.isReady === true
  const ready = databaseConnected && redisConnected
  response.status(ready ? 200 : 503).json({
    status: ready ? 'ok' : 'unavailable',
    database: databaseConnected ? 'connected' : 'disconnected',
    redis: redisConnected ? 'connected' : 'disconnected',
    service: 'ember-grain-api',
  })
})

app.get('/api/v1/health', dependencyHealth)
app.get('/api/v1/health/ready', dependencyHealth)

app.get('/api/v1/catalog', asyncHandler(async (_request, response) => {
  const catalog = await getCatalog()
  response.json(catalog)
}))

app.post('/api/v1/orders/preview', asyncHandler(async (request, response) => {
  const parsed = orderPreviewSchema.safeParse(request.body)
  if (!parsed.success) {
    response.status(400).json({ error: 'Invalid order preview', details: parsed.error.flatten() })
    return
  }

  const products = await getAvailableProductsBySlug(parsed.data.items.map((item) => item.productId))
  const productsBySlug = new Map(products.map((product) => [product.slug, product]))
  const missing = parsed.data.items.find((item) => !productsBySlug.has(item.productId))
  if (missing) {
    response.status(400).json({ error: `Product '${missing.productId}' is unavailable` })
    return
  }

  const lines = parsed.data.items.map((item) => {
    const product = productsBySlug.get(item.productId)!
    const unitPrice = product.discountedPrice ?? product.price
    const lineTotal = unitPrice.mul(item.quantity)
    return { productId: product.slug, name: product.name, quantity: item.quantity, unitPrice: unitPrice.toString(), lineTotal: lineTotal.toString() }
  })
  const meta = await getRestaurantMeta()
  const subtotal = lines.reduce((sum, line) => sum.add(new Prisma.Decimal(line.lineTotal)), new Prisma.Decimal(0))
  response.json({ orderType: parsed.data.orderType, lines, subtotal: subtotal.toString(), currency: meta.currency, status: 'preview' })
}))

app.use('/api/v1/payments/intents', paymentRateLimiter)
app.use('/api/v1/payments/webhooks', webhookRateLimiter)
app.use('/api/v1/payments', paymentRouter)
app.use('/api/v1/staff/invites', staffInviteRateLimiter)
app.use('/api/v1/staff', staffRouter)
app.use('/api/v1/notifications', notificationRouter)
app.use('/api/v1', checkoutRouter)

app.use(logApiError)

const errorHandler: ErrorRequestHandler = (error, _request, response, _next) => {
  if (response.headersSent) return
  if (error instanceof AuthError || error instanceof CartError || error instanceof CheckoutError || error instanceof PaymentError || error instanceof StaffError || error instanceof NotificationError) {
    response.status(error.statusCode).json({ error: error.message })
    return
  }
  if (error instanceof ZodError) {
    response.status(400).json({ error: 'Invalid request', details: error.flatten() })
    return
  }
  response.status(500).json({ error: 'Internal server error' })
}
app.use(errorHandler)

const server = createServer(app)
const realtimeServer = setupRealtime(server, allowedOrigin)

await prisma.$connect()
await prisma.$queryRaw`SELECT 1`

server.listen(port, () => {
  console.log(JSON.stringify({ event: 'api.started', service: 'ember-grain-api', port, environment: config.NODE_ENV }))
})

let shuttingDown = false
async function shutdown(signal: string, exitCode = 0) {
  if (shuttingDown) return
  shuttingDown = true
  console.log(JSON.stringify({ event: 'api.shutdown', signal }))
  const timeout = setTimeout(() => process.exit(1), 10000)
  try {
    await new Promise<void>((resolve) => {
      realtimeServer.close(() => {
        server.close(() => resolve())
      })
    })
    await prisma.$disconnect()
    if (redisClient?.isOpen) await redisClient.quit()
    clearTimeout(timeout)
    process.exit(exitCode)
  } catch {
    clearTimeout(timeout)
    process.exit(1)
  }
}

process.on('SIGINT', () => void shutdown('SIGINT'))
process.on('SIGTERM', () => void shutdown('SIGTERM'))
process.on('uncaughtException', (error) => {
  console.error(JSON.stringify({ event: 'process.uncaught_exception', errorType: error instanceof Error ? error.name : 'UnknownError' }))
  void shutdown('uncaughtException', 1)
})
process.on('unhandledRejection', (reason) => {
  console.error(JSON.stringify({ event: 'process.unhandled_rejection', errorType: reason instanceof Error ? reason.name : typeof reason }))
  void shutdown('unhandledRejection', 1)
})
