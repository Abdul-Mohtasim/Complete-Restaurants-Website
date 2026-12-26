import { createHash, randomBytes } from 'node:crypto'
import { DeliveryStatus, OrderStatus, OrderType, PaymentStatus, Prisma, UserStatus } from '@prisma/client'
import { prisma } from '../../db/client.js'
import type { z } from 'zod'
import { emitDeliveryUpdated, emitNotificationRefresh, emitOrderUpdated } from '../../realtime.js'
import type {
  deliveryAssignmentCreateSchema,
  deliveryStatusUpdateSchema,
  orderStatusUpdateSchema,
  productCreateSchema,
  productUpdateSchema,
  staffInviteCreateSchema,
  staffMemberUpdateSchema,
  staffOrderQuerySchema,
} from './staff.schemas.js'

export class StaffError extends Error {
  constructor(message: string, public readonly statusCode = 400) {
    super(message)
    this.name = 'StaffError'
  }
}

type StaffOrderQuery = z.infer<typeof staffOrderQuerySchema>
type OrderStatusInput = z.infer<typeof orderStatusUpdateSchema>
type AssignmentInput = z.infer<typeof deliveryAssignmentCreateSchema>
type DeliveryStatusInput = z.infer<typeof deliveryStatusUpdateSchema>
type ProductCreateInput = z.infer<typeof productCreateSchema>
type ProductUpdateInput = z.infer<typeof productUpdateSchema>

type StaffContext = {
  userId: string
  restaurantId: string
  roles: string[]
}

const orderInclude = {
  user: { select: { id: true, firstName: true, lastName: true, email: true, phone: true } },
  address: true,
  items: { orderBy: { id: 'asc' as const } },
  payment: { select: { provider: true, status: true, amount: true, currency: true } },
  deliveryAssignment: {
    include: {
      staff: { include: { user: { select: { id: true, firstName: true, lastName: true, phone: true } } } },
    },
  },
  statusEvents: { orderBy: { createdAt: 'desc' as const }, take: 20 },
} as const

const assignmentInclude = {
  order: { select: { id: true, orderNumber: true, status: true, type: true, address: true, user: { select: { id: true, firstName: true, lastName: true, phone: true } } } },
  staff: { include: { user: { select: { id: true, firstName: true, lastName: true, email: true, phone: true } } } },
} as const

const STAFF_ROLES = ['KITCHEN', 'DELIVERY', 'SUPPORT'] as const

const orderTransitions: Record<OrderStatus, OrderStatus[]> = {
  [OrderStatus.PENDING]: [OrderStatus.CONFIRMED, OrderStatus.CANCELLED],
  [OrderStatus.CONFIRMED]: [OrderStatus.PREPARING, OrderStatus.CANCELLED],
  [OrderStatus.PREPARING]: [OrderStatus.READY_FOR_PICKUP, OrderStatus.CANCELLED],
  [OrderStatus.READY_FOR_PICKUP]: [OrderStatus.OUT_FOR_DELIVERY, OrderStatus.DELIVERED, OrderStatus.CANCELLED],
  [OrderStatus.OUT_FOR_DELIVERY]: [OrderStatus.DELIVERED, OrderStatus.CANCELLED],
  [OrderStatus.DELIVERED]: [],
  [OrderStatus.CANCELLED]: [],
  [OrderStatus.REFUND_REQUESTED]: [OrderStatus.REFUNDED],
  [OrderStatus.REFUNDED]: [],
}

const deliveryTransitions: Record<DeliveryStatus, DeliveryStatus[]> = {
  [DeliveryStatus.ASSIGNED]: [DeliveryStatus.ACCEPTED, DeliveryStatus.PICKED_UP, DeliveryStatus.FAILED],
  [DeliveryStatus.ACCEPTED]: [DeliveryStatus.PICKED_UP, DeliveryStatus.FAILED],
  [DeliveryStatus.PICKED_UP]: [DeliveryStatus.OUT_FOR_DELIVERY, DeliveryStatus.FAILED],
  [DeliveryStatus.OUT_FOR_DELIVERY]: [DeliveryStatus.DELIVERED, DeliveryStatus.FAILED],
  [DeliveryStatus.DELIVERED]: [],
  [DeliveryStatus.FAILED]: [],
}

async function getStaffContext(userId: string): Promise<StaffContext> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { restaurantId: true, roles: { select: { role: { select: { name: true } } } } },
  })
  if (!user?.restaurantId) throw new StaffError('This account is not assigned to a restaurant.', 403)
  return { userId, restaurantId: user.restaurantId, roles: user.roles.map(({ role }) => role.name) }
}

function hasRole(context: StaffContext, role: string) {
  return context.roles.includes(role)
}

function decimal(value: Prisma.Decimal) {
  return value.toString()
}

function serializeStaffOrder(order: Prisma.OrderGetPayload<{ include: typeof orderInclude }>) {
  return {
    id: order.id,
    orderNumber: order.orderNumber,
    type: order.type === OrderType.DELIVERY ? 'delivery' : 'pickup',
    status: order.status,
    paymentMethod: order.paymentMethod,
    subtotal: decimal(order.subtotal),
    taxTotal: decimal(order.taxTotal),
    deliveryFee: decimal(order.deliveryFee),
    total: decimal(order.total),
    currency: order.currency,
    customerNote: order.customerNote,
    createdAt: order.createdAt.toISOString(),
    updatedAt: order.updatedAt.toISOString(),
    customer: order.user,
    address: order.address ? { ...order.address, latitude: order.address.latitude?.toString() ?? null, longitude: order.address.longitude?.toString() ?? null } : null,
    items: order.items.map((item) => ({ ...item, unitPrice: decimal(item.unitPrice), lineTotal: decimal(item.lineTotal) })),
    payment: order.payment ? { ...order.payment, amount: decimal(order.payment.amount) } : null,
    deliveryAssignment: order.deliveryAssignment ? {
      id: order.deliveryAssignment.id,
      status: order.deliveryAssignment.status,
      assignedAt: order.deliveryAssignment.assignedAt.toISOString(),
      pickedUpAt: order.deliveryAssignment.pickedUpAt?.toISOString() ?? null,
      deliveredAt: order.deliveryAssignment.deliveredAt?.toISOString() ?? null,
      staff: order.deliveryAssignment.staff.user,
    } : null,
    statusEvents: order.statusEvents.map((event) => ({ ...event, createdAt: event.createdAt.toISOString() })),
  }
}

function serializeAssignment(assignment: Prisma.DeliveryAssignmentGetPayload<{ include: typeof assignmentInclude }>) {
  return {
    id: assignment.id,
    status: assignment.status,
    assignedAt: assignment.assignedAt.toISOString(),
    pickedUpAt: assignment.pickedUpAt?.toISOString() ?? null,
    deliveredAt: assignment.deliveredAt?.toISOString() ?? null,
    order: assignment.order,
    staff: assignment.staff.user,
  }
}

async function getOrderForRestaurant(orderId: string, restaurantId: string) {
  const order = await prisma.order.findFirst({ where: { id: orderId, restaurantId }, include: { payment: true } })
  if (!order) throw new StaffError('Order was not found.', 404)
  return order
}

export async function listStaffOrders(userId: string, query: StaffOrderQuery) {
  const context = await getStaffContext(userId)
  const where: Prisma.OrderWhereInput = { restaurantId: context.restaurantId }
  if (query.status) where.status = query.status
  if (hasRole(context, 'DELIVERY')) where.type = OrderType.DELIVERY
  const orders = await prisma.order.findMany({ where, include: orderInclude, orderBy: { createdAt: 'desc' }, take: query.limit })
  return orders.map(serializeStaffOrder)
}

export async function getStaffOrder(userId: string, orderId: string) {
  const context = await getStaffContext(userId)
  const order = await prisma.order.findFirst({ where: { id: orderId, restaurantId: context.restaurantId }, include: orderInclude })
  if (!order) throw new StaffError('Order was not found.', 404)
  return serializeStaffOrder(order)
}

function assertStatusPermission(context: StaffContext, status: OrderStatus) {
  if (hasRole(context, 'ADMIN')) return
  const kitchenStatuses: OrderStatus[] = [OrderStatus.PREPARING, OrderStatus.READY_FOR_PICKUP, OrderStatus.CANCELLED]
  const deliveryStatuses: OrderStatus[] = [OrderStatus.OUT_FOR_DELIVERY, OrderStatus.DELIVERED, OrderStatus.CANCELLED]
  if (hasRole(context, 'KITCHEN') && kitchenStatuses.includes(status)) return
  if (hasRole(context, 'DELIVERY') && deliveryStatuses.includes(status)) return
  throw new StaffError('This role cannot apply that order status.', 403)
}

export async function updateOrderStatus(userId: string, orderId: string, input: OrderStatusInput) {
  const context = await getStaffContext(userId)
  assertStatusPermission(context, input.status)
  const result = await prisma.$transaction(async (tx) => {
    const current = await tx.order.findFirst({ where: { id: orderId, restaurantId: context.restaurantId }, include: { payment: true } })
    if (!current) throw new StaffError('Order was not found.', 404)
    if (hasRole(context, 'DELIVERY') && !hasRole(context, 'ADMIN')) {
      const assignment = await tx.deliveryAssignment.findFirst({ where: { orderId: current.id, staff: { userId } } })
      if (!assignment) throw new StaffError('This delivery order is not assigned to you.', 403)
    }
    if (current.status === input.status) {
      const unchanged = await tx.order.findUniqueOrThrow({ where: { id: current.id }, include: orderInclude })
      return { order: serializeStaffOrder(unchanged), changed: false }
    }
    if (!orderTransitions[current.status].includes(input.status)) throw new StaffError(`Order cannot move from ${current.status} to ${input.status}.`, 409)
    if (input.status === OrderStatus.CONFIRMED && current.paymentMethod.toString() === 'CARD' && current.payment?.status !== PaymentStatus.PAID) {
      throw new StaffError('Card orders require verified payment before confirmation.', 409)
    }
    await tx.order.update({ where: { id: current.id }, data: { status: input.status } })
    await tx.orderStatusEvent.create({ data: { orderId: current.id, from: current.status, to: input.status, changedBy: userId, note: input.note ?? `Status changed by ${context.roles.join(', ')}` } })
    await tx.notification.create({ data: { userId: current.userId, type: 'ORDER_STATUS', title: `Order ${current.orderNumber}`, body: `Your order is now ${input.status.replaceAll('_', ' ').toLowerCase()}.` } })
    await tx.auditLog.create({ data: { restaurantId: context.restaurantId, actorId: userId, action: 'order.status.updated', entityType: 'Order', entityId: current.id, metadata: { from: current.status, to: input.status, note: input.note ?? null } } })
    const updated = await tx.order.findUniqueOrThrow({ where: { id: current.id }, include: orderInclude })
    return { order: serializeStaffOrder(updated), changed: true }
  })
  if (result.changed) {
    const event = { orderNumber: result.order.orderNumber, status: result.order.status, updatedAt: result.order.updatedAt }
    emitOrderUpdated(context.restaurantId, result.order.customer.id, event, event)
    emitNotificationRefresh(result.order.customer.id)
  }
  return result.order
}
export async function listDeliveryAssignments(userId: string) {
  const context = await getStaffContext(userId)
  const where: Prisma.DeliveryAssignmentWhereInput = { order: { restaurantId: context.restaurantId } }
  if (hasRole(context, 'DELIVERY') && !hasRole(context, 'ADMIN')) {
    const staff = await prisma.deliveryStaff.findUnique({ where: { userId } })
    if (!staff) throw new StaffError('This account is not registered as delivery staff.', 403)
    where.staffId = staff.id
  }
  const assignments = await prisma.deliveryAssignment.findMany({ where, include: assignmentInclude, orderBy: { assignedAt: 'desc' }, take: 100 })
  return assignments.map(serializeAssignment)
}

export async function createDeliveryAssignment(userId: string, input: AssignmentInput) {
  const context = await getStaffContext(userId)
  const order = await getOrderForRestaurant(input.orderId, context.restaurantId)
  if (order.type !== OrderType.DELIVERY) throw new StaffError('Only delivery orders can be assigned to delivery staff.', 400)
  const staff = await prisma.deliveryStaff.findFirst({ where: { id: input.staffUserId, restaurantId: context.restaurantId, isActive: true }, include: { user: true } })
  if (!staff) throw new StaffError('Active delivery staff member was not found.', 404)
  const assignment = await prisma.deliveryAssignment.upsert({
    where: { orderId: order.id },
    update: { staffId: staff.id, status: DeliveryStatus.ASSIGNED, pickedUpAt: null, deliveredAt: null },
    create: { orderId: order.id, staffId: staff.id },
    include: assignmentInclude,
  })
  await prisma.notification.create({ data: { userId: staff.userId, type: 'DELIVERY_ASSIGNMENT', title: `Delivery ${order.orderNumber}`, body: 'A delivery order has been assigned to you.' } })
  await prisma.auditLog.create({ data: { restaurantId: context.restaurantId, actorId: userId, action: 'delivery.assignment.created', entityType: 'DeliveryAssignment', entityId: assignment.id, metadata: { orderId: order.id, staffUserId: staff.userId } } })
  const serialized = serializeAssignment(assignment)
  const event = { assignmentId: serialized.id, orderNumber: order.orderNumber, status: serialized.status }
  emitDeliveryUpdated(context.restaurantId, order.userId, event, { orderNumber: order.orderNumber, status: serialized.status })
  emitNotificationRefresh(staff.userId)
  return serialized
}
export async function updateDeliveryStatus(userId: string, assignmentId: string, input: DeliveryStatusInput) {
  const context = await getStaffContext(userId)
  const result = await prisma.$transaction(async (tx) => {
    const assignment = await tx.deliveryAssignment.findFirst({ where: { id: assignmentId, order: { restaurantId: context.restaurantId } }, include: assignmentInclude })
    if (!assignment) throw new StaffError('Delivery assignment was not found.', 404)
    if (hasRole(context, 'DELIVERY') && !hasRole(context, 'ADMIN') && assignment.staff.user.id !== userId) throw new StaffError('This delivery assignment belongs to another staff member.', 403)
    if (assignment.status === input.status) return { assignment: serializeAssignment(assignment), changed: false, customerId: assignment.order.user.id, orderNumber: assignment.order.orderNumber, orderStatus: null }
    if (!deliveryTransitions[assignment.status].includes(input.status)) throw new StaffError(`Delivery cannot move from ${assignment.status} to ${input.status}.`, 409)
    const timestamps = {
      pickedUpAt: input.status === DeliveryStatus.PICKED_UP || input.status === DeliveryStatus.OUT_FOR_DELIVERY ? assignment.pickedUpAt ?? new Date() : assignment.pickedUpAt,
      deliveredAt: input.status === DeliveryStatus.DELIVERED ? new Date() : assignment.deliveredAt,
    }
    const updated = await tx.deliveryAssignment.update({ where: { id: assignment.id }, data: { status: input.status, ...timestamps }, include: assignmentInclude })
    const orderStatus = input.status === DeliveryStatus.OUT_FOR_DELIVERY ? OrderStatus.OUT_FOR_DELIVERY : input.status === DeliveryStatus.DELIVERED ? OrderStatus.DELIVERED : null
    if (orderStatus && assignment.order.status !== orderStatus) {
      if (!orderTransitions[assignment.order.status].includes(orderStatus)) {
        throw new StaffError(`Order cannot move from ${assignment.order.status} to ${orderStatus}.`, 409)
      }
      await tx.order.update({ where: { id: assignment.order.id }, data: { status: orderStatus } })
      await tx.orderStatusEvent.create({ data: { orderId: assignment.order.id, from: assignment.order.status, to: orderStatus, changedBy: userId, note: input.note ?? `Delivery status changed to ${input.status}` } })
      await tx.notification.create({ data: { userId: assignment.order.user.id, type: 'ORDER_STATUS', title: `Order ${assignment.order.orderNumber}`, body: `Your delivery is now ${input.status.replaceAll('_', ' ').toLowerCase()}.` } })
    }
    await tx.auditLog.create({ data: { restaurantId: context.restaurantId, actorId: userId, action: 'delivery.status.updated', entityType: 'DeliveryAssignment', entityId: assignment.id, metadata: { from: assignment.status, to: input.status, note: input.note ?? null } } })
    return { assignment: serializeAssignment(updated), changed: true, customerId: assignment.order.user.id, orderNumber: assignment.order.orderNumber, orderStatus }
  })
  if (result.changed) {
    const staffEvent = { assignmentId: result.assignment.id, orderNumber: result.orderNumber, status: result.assignment.status, orderStatus: result.orderStatus }
    emitDeliveryUpdated(context.restaurantId, result.customerId, staffEvent, { orderNumber: result.orderNumber, status: result.assignment.status })
    if (result.orderStatus) {
      emitOrderUpdated(context.restaurantId, result.customerId, { orderNumber: result.orderNumber, status: result.orderStatus }, { orderNumber: result.orderNumber, status: result.orderStatus })
      emitNotificationRefresh(result.customerId)
    }
  }
  return result.assignment
}
export async function listTeam(userId: string) {
  const context = await getStaffContext(userId)
  const users = await prisma.user.findMany({
    where: { restaurantId: context.restaurantId, roles: { some: { role: { name: { in: ['ADMIN', 'KITCHEN', 'DELIVERY', 'SUPPORT'] } } } } },
    select: { id: true, firstName: true, lastName: true, email: true, phone: true, status: true, roles: { select: { role: { select: { name: true } } } }, deliveryStaff: { select: { id: true, isActive: true, vehicleNote: true } } },
    orderBy: { firstName: 'asc' },
  })
  return users.map((user) => ({ ...user, roles: user.roles.map(({ role }) => role.name) }))
}

function hashStaffInviteToken(token: string) {
  return createHash('sha256').update(token).digest('hex')
}

export async function listStaffInvites(userId: string) {
  const context = await getStaffContext(userId)
  const invites = await prisma.staffInvite.findMany({
    where: { restaurantId: context.restaurantId, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
    select: { id: true, email: true, firstName: true, lastName: true, role: true, expiresAt: true, createdAt: true },
    orderBy: { createdAt: 'desc' },
    take: 50,
  })
  return invites.map((invite) => ({ ...invite, expiresAt: invite.expiresAt.toISOString(), createdAt: invite.createdAt.toISOString() }))
}

export async function createStaffInvite(userId: string, input: z.infer<typeof staffInviteCreateSchema>) {
  const context = await getStaffContext(userId)
  if (!hasRole(context, 'ADMIN')) throw new StaffError('Only administrators can invite staff members.', 403)
  const existing = await prisma.user.findUnique({ where: { email: input.email }, select: { id: true } })
  if (existing) throw new StaffError('An account with this email already exists. Manage the existing account instead.', 409)
  const token = randomBytes(32).toString('hex')
  const expiresAt = new Date(Date.now() + input.expiresInHours * 60 * 60 * 1000)
  await prisma.staffInvite.updateMany({
    where: { restaurantId: context.restaurantId, email: input.email, acceptedAt: null, revokedAt: null },
    data: { revokedAt: new Date() },
  })
  const invite = await prisma.staffInvite.create({
    data: { restaurantId: context.restaurantId, invitedById: userId, email: input.email, firstName: input.firstName, lastName: input.lastName, role: input.role, tokenHash: hashStaffInviteToken(token), expiresAt },
  })
  await prisma.auditLog.create({
    data: { restaurantId: context.restaurantId, actorId: userId, action: 'staff.invite.created', entityType: 'StaffInvite', entityId: invite.id, metadata: { email: input.email, role: input.role, expiresAt: expiresAt.toISOString() } },
  })
  const origin = (process.env.CORS_ORIGIN ?? 'http://localhost:5173').replace(/\/$/, '')
  return { id: invite.id, email: invite.email, firstName: invite.firstName, lastName: invite.lastName, role: invite.role, expiresAt: invite.expiresAt.toISOString(), inviteToken: token, inviteUrl: `${origin}/?staff_invite=${token}` }
}

export async function updateStaffMember(userId: string, targetUserId: string, input: z.infer<typeof staffMemberUpdateSchema>) {
  const context = await getStaffContext(userId)
  if (!hasRole(context, 'ADMIN')) throw new StaffError('Only administrators can manage staff members.', 403)
  if (targetUserId === userId) throw new StaffError('You cannot suspend or change your own administrator account here.', 400)
  const target = await prisma.user.findFirst({ where: { id: targetUserId, restaurantId: context.restaurantId }, include: { roles: { include: { role: true } } } })
  if (!target) throw new StaffError('Staff member was not found for this restaurant.', 404)
  const previousRoles = target.roles.map(({ role }) => role.name)
  if (previousRoles.includes('ADMIN')) throw new StaffError('Administrator roles cannot be changed from staff management.', 403)
  const roleRecords = await prisma.role.findMany({ where: { name: { in: [...input.roles] } } })
  if (roleRecords.length !== input.roles.length) throw new StaffError('One or more staff roles are not configured.', 400)
  await prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id: targetUserId }, data: { status: input.status as UserStatus } })
    const staffRoleRecords = await tx.role.findMany({ where: { name: { in: [...STAFF_ROLES] } }, select: { id: true } })
    await tx.userRole.deleteMany({ where: { userId: targetUserId, roleId: { in: staffRoleRecords.map((role) => role.id) } } })
    await tx.userRole.createMany({ data: roleRecords.map((role) => ({ userId: targetUserId, roleId: role.id })) })
    if (input.roles.includes('DELIVERY')) {
      await tx.deliveryStaff.upsert({ where: { userId: targetUserId }, update: { restaurantId: context.restaurantId, isActive: input.status === 'ACTIVE' }, create: { userId: targetUserId, restaurantId: context.restaurantId, isActive: input.status === 'ACTIVE' } })
    } else {
      await tx.deliveryStaff.updateMany({ where: { userId: targetUserId }, data: { isActive: false } })
    }
    await tx.refreshSession.updateMany({ where: { userId: targetUserId, revokedAt: null }, data: { revokedAt: new Date() } })
    await tx.auditLog.create({ data: { restaurantId: context.restaurantId, actorId: userId, action: 'staff.member.updated', entityType: 'User', entityId: targetUserId, metadata: { previousRoles, roles: input.roles, previousStatus: target.status, status: input.status } } })
  })
  const updated = await prisma.user.findUniqueOrThrow({ where: { id: targetUserId }, select: { id: true, firstName: true, lastName: true, email: true, phone: true, status: true, roles: { select: { role: { select: { name: true } } } }, deliveryStaff: { select: { id: true, isActive: true, vehicleNote: true } } } })
  return { ...updated, roles: updated.roles.map(({ role }) => role.name) }
}
export async function listCatalogForStaff(userId: string) {
  const context = await getStaffContext(userId)
  const [categories, products] = await Promise.all([
    prisma.category.findMany({ where: { restaurantId: context.restaurantId }, orderBy: { sortOrder: 'asc' } }),
    prisma.product.findMany({ where: { restaurantId: context.restaurantId }, include: { category: true }, orderBy: { createdAt: 'desc' } }),
  ])
  return {
    categories,
    products: products.map((product) => ({ ...product, price: decimal(product.price), discountedPrice: product.discountedPrice?.toString() ?? null })),
  }
}

function productData(input: ProductCreateInput | ProductUpdateInput) {
  const data: Record<string, unknown> = { ...input }
  if (input.price !== undefined) data.price = new Prisma.Decimal(input.price)
  if (input.discountedPrice !== undefined) data.discountedPrice = input.discountedPrice === null ? null : new Prisma.Decimal(input.discountedPrice)
  return data
}

export async function createCatalogProduct(userId: string, input: ProductCreateInput) {
  const context = await getStaffContext(userId)
  const category = await prisma.category.findFirst({ where: { id: input.categoryId, restaurantId: context.restaurantId } })
  if (!category) throw new StaffError('Category was not found for this restaurant.', 404)
  const product = await prisma.product.create({ data: { ...productData(input), restaurantId: context.restaurantId } as Prisma.ProductUncheckedCreateInput, include: { category: true } })
  return { ...product, price: decimal(product.price), discountedPrice: product.discountedPrice?.toString() ?? null }
}

export async function updateCatalogProduct(userId: string, productId: string, input: ProductUpdateInput) {
  const context = await getStaffContext(userId)
  if (input.categoryId) {
    const category = await prisma.category.findFirst({ where: { id: input.categoryId, restaurantId: context.restaurantId } })
    if (!category) throw new StaffError('Category was not found for this restaurant.', 404)
  }
  const existing = await prisma.product.findFirst({ where: { id: productId, restaurantId: context.restaurantId } })
  if (!existing) throw new StaffError('Product was not found.', 404)
  const product = await prisma.product.update({ where: { id: productId }, data: productData(input) as Prisma.ProductUncheckedUpdateInput, include: { category: true } })
  return { ...product, price: decimal(product.price), discountedPrice: product.discountedPrice?.toString() ?? null }
}
