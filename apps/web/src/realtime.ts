import { io } from 'socket.io-client'
import { getAccessToken } from './api'

export type RealtimeOrderEvent = {
  orderNumber: string
  status: string
  updatedAt?: string
}

export type RealtimeDeliveryEvent = {
  orderNumber: string
  status: string
}

type RealtimeHandlers = {
  onOrderUpdated?: (event: RealtimeOrderEvent) => void
  onDeliveryUpdated?: (event: RealtimeDeliveryEvent) => void
  onNotification?: () => void
}

function realtimeOrigin() {
  const configured = import.meta.env.VITE_REALTIME_URL
  if (configured) return configured
  return import.meta.env.DEV ? 'http://localhost:4000' : window.location.origin
}

export function connectRealtime(handlers: RealtimeHandlers) {
  const token = getAccessToken()
  if (!token) return () => undefined

  const socket = io(realtimeOrigin(), {
    auth: { token },
    transports: ['websocket', 'polling'],
  })
  if (handlers.onOrderUpdated) socket.on('order.updated', handlers.onOrderUpdated)
  if (handlers.onDeliveryUpdated) socket.on('delivery.updated', handlers.onDeliveryUpdated)
  if (handlers.onNotification) socket.on('notification.created', handlers.onNotification)

  return () => {
    socket.disconnect()
  }
}
