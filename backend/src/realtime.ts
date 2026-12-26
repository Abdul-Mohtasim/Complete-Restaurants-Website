import type { Server as HttpServer } from 'node:http'
import { Server } from 'socket.io'
import { prisma } from './db/client.js'
import { verifyAccessToken, type AccessClaims } from './modules/auth/auth.service.js'

type RealtimeSocketData = {
  auth: AccessClaims
  restaurantId: string | null
}

type RealtimePayload = Record<string, unknown>

const staffRoles = new Set(['ADMIN', 'KITCHEN', 'DELIVERY', 'SUPPORT'])
let realtime: Server | null = null

export function setupRealtime(server: HttpServer, allowedOrigin: string) {
  const io = new Server(server, {
    cors: { origin: allowedOrigin, credentials: true },
  })
  realtime = io

  io.use(async (socket, next) => {
    const authToken = typeof socket.handshake.auth?.token === 'string'
      ? socket.handshake.auth.token
      : typeof socket.handshake.headers.authorization === 'string'
        ? socket.handshake.headers.authorization.replace(/^Bearer\s+/i, '')
        : ''

    try {
      if (!authToken) throw new Error('Missing access token')
      const auth = await verifyAccessToken(authToken)
      const user = await prisma.user.findUnique({
        where: { id: auth.userId },
        select: { status: true, restaurantId: true },
      })
      if (!user || user.status !== 'ACTIVE') throw new Error('Inactive account')
      socket.data = { auth, restaurantId: user.restaurantId } satisfies RealtimeSocketData
      next()
    } catch {
      next(new Error('Authentication required.'))
    }
  })

  io.on('connection', (socket) => {
    const data = socket.data as RealtimeSocketData
    socket.join(`user:${data.auth.userId}`)
    if (!data.restaurantId) return

    socket.join(`restaurant:${data.restaurantId}`)
    if (data.auth.roles.some((role) => staffRoles.has(role))) {
      socket.join(`staff:${data.restaurantId}`)
    }
  })

  return io
}

export function emitOrderUpdated(restaurantId: string, customerId: string, staffPayload: RealtimePayload, customerPayload: RealtimePayload) {
  realtime?.to(`staff:${restaurantId}`).emit('order.updated', staffPayload)
  realtime?.to(`user:${customerId}`).emit('order.updated', customerPayload)
}

export function emitDeliveryUpdated(restaurantId: string, customerId: string, staffPayload: RealtimePayload, customerPayload: RealtimePayload) {
  realtime?.to(`staff:${restaurantId}`).emit('delivery.updated', staffPayload)
  realtime?.to(`user:${customerId}`).emit('delivery.updated', customerPayload)
}

export function emitNotificationRefresh(userId: string) {
  realtime?.to(`user:${userId}`).emit('notification.created', { refresh: true })
}
