import { Router } from 'express'
import { z } from 'zod'
import { requireAuth } from '../../middleware/auth.js'
import { asyncHandler } from '../../utils/async-handler.js'
import { listNotifications, markAllNotificationsRead, markNotificationRead } from './notification.service.js'

const router = Router()
router.use(requireAuth)

router.get('/', asyncHandler(async (request, response) => {
  const unreadOnly = request.query.unreadOnly === 'true'
  response.json({ data: await listNotifications(request.auth!.userId, unreadOnly) })
}))

router.patch('/:notificationId/read', asyncHandler(async (request, response) => {
  response.json({ data: await markNotificationRead(request.auth!.userId, z.string().parse(request.params.notificationId)) })
}))

router.post('/read-all', asyncHandler(async (request, response) => {
  response.json({ data: await markAllNotificationsRead(request.auth!.userId) })
}))

export default router
