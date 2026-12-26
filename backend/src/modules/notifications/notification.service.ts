import { prisma } from '../../db/client.js'

export class NotificationError extends Error {
  constructor(message: string, public readonly statusCode = 400) {
    super(message)
    this.name = 'NotificationError'
  }
}

export async function listNotifications(userId: string, unreadOnly = false) {
  const notifications = await prisma.notification.findMany({
    where: { userId, ...(unreadOnly ? { readAt: null } : {}) },
    orderBy: { createdAt: 'desc' },
    take: 50,
  })
  return notifications.map((notification) => ({ ...notification, createdAt: notification.createdAt.toISOString(), readAt: notification.readAt?.toISOString() ?? null }))
}

export async function markNotificationRead(userId: string, notificationId: string) {
  const notification = await prisma.notification.findFirst({ where: { id: notificationId, userId } })
  if (!notification) throw new NotificationError('Notification was not found.', 404)
  const updated = await prisma.notification.update({ where: { id: notification.id }, data: { readAt: notification.readAt ?? new Date() } })
  return { ...updated, createdAt: updated.createdAt.toISOString(), readAt: updated.readAt?.toISOString() ?? null }
}

export async function markAllNotificationsRead(userId: string) {
  const result = await prisma.notification.updateMany({ where: { userId, readAt: null }, data: { readAt: new Date() } })
  return { updated: result.count }
}
