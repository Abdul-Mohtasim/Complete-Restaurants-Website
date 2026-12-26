import { Router } from 'express'
import { z } from 'zod'
import { requireAuth, requireRoles } from '../../middleware/auth.js'
import { asyncHandler } from '../../utils/async-handler.js'
import {
  createCatalogProduct,
  createDeliveryAssignment,
  getStaffOrder,
  listCatalogForStaff,
  listDeliveryAssignments,
  listStaffInvites,
  createStaffInvite,
  updateStaffMember,
  listStaffOrders,
  listTeam,
  updateCatalogProduct,
  updateDeliveryStatus,
  updateOrderStatus,
} from './staff.service.js'
import {
  deliveryAssignmentCreateSchema,
  deliveryStatusUpdateSchema,
  orderStatusUpdateSchema,
  productCreateSchema,
  productUpdateSchema,
  staffInviteCreateSchema,
  staffMemberUpdateSchema,
  staffOrderQuerySchema,
} from './staff.schemas.js'

const router = Router()
router.use(requireAuth)

router.get('/orders', requireRoles('ADMIN', 'KITCHEN', 'DELIVERY', 'SUPPORT'), asyncHandler(async (request, response) => {
  response.json({ data: await listStaffOrders(request.auth!.userId, staffOrderQuerySchema.parse(request.query)) })
}))

router.get('/orders/:orderId', requireRoles('ADMIN', 'KITCHEN', 'DELIVERY', 'SUPPORT'), asyncHandler(async (request, response) => {
  response.json({ data: await getStaffOrder(request.auth!.userId, z.string().parse(request.params.orderId)) })
}))

router.patch('/orders/:orderId/status', requireRoles('ADMIN', 'KITCHEN', 'DELIVERY'), asyncHandler(async (request, response) => {
  response.json({ data: await updateOrderStatus(request.auth!.userId, z.string().parse(request.params.orderId), orderStatusUpdateSchema.parse(request.body)) })
}))

router.get('/delivery/assignments', requireRoles('ADMIN', 'DELIVERY', 'SUPPORT'), asyncHandler(async (request, response) => {
  response.json({ data: await listDeliveryAssignments(request.auth!.userId) })
}))

router.post('/delivery/assignments', requireRoles('ADMIN'), asyncHandler(async (request, response) => {
  response.status(201).json({ data: await createDeliveryAssignment(request.auth!.userId, deliveryAssignmentCreateSchema.parse(request.body)) })
}))

router.patch('/delivery/assignments/:assignmentId', requireRoles('ADMIN', 'DELIVERY'), asyncHandler(async (request, response) => {
  response.json({ data: await updateDeliveryStatus(request.auth!.userId, z.string().parse(request.params.assignmentId), deliveryStatusUpdateSchema.parse(request.body)) })
}))

router.get('/invites', requireRoles('ADMIN'), asyncHandler(async (request, response) => {
  response.json({ data: await listStaffInvites(request.auth!.userId) })
}))

router.post('/invites', requireRoles('ADMIN'), asyncHandler(async (request, response) => {
  response.status(201).json({ data: await createStaffInvite(request.auth!.userId, staffInviteCreateSchema.parse(request.body)) })
}))

router.patch('/team/:userId', requireRoles('ADMIN'), asyncHandler(async (request, response) => {
  response.json({ data: await updateStaffMember(request.auth!.userId, z.string().parse(request.params.userId), staffMemberUpdateSchema.parse(request.body)) })
}))

router.get('/team', requireRoles('ADMIN', 'SUPPORT'), asyncHandler(async (request, response) => {
  response.json({ data: await listTeam(request.auth!.userId) })
}))

router.get('/catalog', requireRoles('ADMIN'), asyncHandler(async (request, response) => {
  response.json({ data: await listCatalogForStaff(request.auth!.userId) })
}))

router.post('/catalog/products', requireRoles('ADMIN'), asyncHandler(async (request, response) => {
  response.status(201).json({ data: await createCatalogProduct(request.auth!.userId, productCreateSchema.parse(request.body)) })
}))

router.patch('/catalog/products/:productId', requireRoles('ADMIN'), asyncHandler(async (request, response) => {
  response.json({ data: await updateCatalogProduct(request.auth!.userId, z.string().parse(request.params.productId), productUpdateSchema.parse(request.body)) })
}))

export default router
