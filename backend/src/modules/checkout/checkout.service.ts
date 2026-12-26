import { Prisma, OrderStatus, OrderType, PaymentMethod, type PrismaClient } from '@prisma/client'
import { randomBytes } from 'node:crypto'
import { prisma } from '../../db/client.js'
import type { AddressInput, CheckoutInput } from './checkout.schemas.js'

const restaurantSlug = process.env.RESTAURANT_SLUG ?? 'ember-grain'
type DatabaseClient = PrismaClient | Prisma.TransactionClient

export class CheckoutError extends Error {
  constructor(message: string, public readonly statusCode = 400) {
    super(message)
    this.name = 'CheckoutError'
  }
}

type CheckoutLine = { productId: string; productName: string; quantity: number; unitPrice: Prisma.Decimal; lineTotal: Prisma.Decimal; specialNotes?: string }

export async function getRestaurantContext(db: DatabaseClient) {
  const restaurant = await db.restaurant.findUnique({ include: { settings: true }, where: { slug: restaurantSlug } })
  if (!restaurant) throw new CheckoutError(`Restaurant '${restaurantSlug}' is not seeded.`, 500)
  return restaurant
}

async function getUserCart(db: DatabaseClient, userId: string) {
  const cart = await db.cart.findUnique({
    where: { userId },
    include: { items: { include: { product: true } } },
  })
  if (!cart || cart.items.length === 0) throw new CheckoutError('Your bag is empty.', 400)
  return cart
}

async function resolveAddress(db: DatabaseClient, userId: string, input: CheckoutInput, persist: boolean) {
  if (input.orderType === 'pickup') return null
  if (input.addressId) {
    const address = await db.address.findFirst({ where: { id: input.addressId, userId } })
    if (!address) throw new CheckoutError('That delivery address is not available.', 400)
    return address
  }
  if (!input.address) throw new CheckoutError('A delivery address is required.', 400)
  if (!persist) return input.address
  return db.address.create({ data: { userId, ...input.address } })
}

export async function calculateCheckout(db: DatabaseClient, userId: string, input: CheckoutInput, persistAddress: boolean) {
  const restaurant = await getRestaurantContext(db)
  const cart = await getUserCart(db, userId)
  const address = await resolveAddress(db, userId, input, persistAddress)
  let subtotal = new Prisma.Decimal(0)
  const lines: CheckoutLine[] = []

  for (const item of cart.items) {
    if (!item.product.isAvailable || item.product.restaurantId !== restaurant.id) {
      throw new CheckoutError(`Product '${item.product.name}' is no longer available.`, 409)
    }
    const unitPrice = item.product.discountedPrice ?? item.product.price
    const lineTotal = unitPrice.mul(item.quantity)
    subtotal = subtotal.add(lineTotal)
    lines.push({ productId: item.product.id, productName: item.product.name, quantity: item.quantity, unitPrice, lineTotal, specialNotes: item.specialNotes ?? undefined })
  }

  let deliveryFee = new Prisma.Decimal(0)
  if (input.orderType === 'delivery') {
    const area = address && 'area' in address ? address.area : ''
    const zone = await db.deliveryZone.findFirst({ where: { restaurantId: restaurant.id, name: area, isActive: true } })
    if (!zone) throw new CheckoutError(`Delivery is not available in ${area || 'that area'}.`, 400)
    deliveryFee = zone.fee
    if (subtotal.lt(zone.minimumOrder)) throw new CheckoutError(`Delivery requires a minimum order of ${zone.minimumOrder.toString()} ${restaurant.currency}.`, 400)
  }

  const taxRate = restaurant.settings?.taxRate ?? new Prisma.Decimal(0)
  const taxTotal = subtotal.mul(taxRate).div(100)
  const total = subtotal.add(taxTotal).add(deliveryFee)
  return { restaurant, cart, address, lines, subtotal, taxTotal, deliveryFee, total }
}

function orderNumber() {
  return `EG-${Date.now().toString(36).toUpperCase()}-${randomBytes(2).toString('hex').toUpperCase()}`
}

function toOrderType(input: CheckoutInput) {
  return input.orderType === 'delivery' ? OrderType.DELIVERY : OrderType.PICKUP
}

function toPaymentMethod(input: CheckoutInput) {
  if (input.paymentMethod === 'cash') return PaymentMethod.CASH_ON_DELIVERY
  if (input.paymentMethod === 'restaurant') return PaymentMethod.PAY_AT_RESTAURANT
  return PaymentMethod.CARD
}

export async function createOrderRecord(db: DatabaseClient, userId: string, input: CheckoutInput, result: Awaited<ReturnType<typeof calculateCheckout>>) {
  return db.order.create({
    data: {
      restaurantId: result.restaurant.id,
      userId,
      addressId: result.address && 'id' in result.address ? result.address.id : undefined,
      orderNumber: orderNumber(),
      type: toOrderType(input),
      status: OrderStatus.PENDING,
      paymentMethod: toPaymentMethod(input),
      subtotal: result.subtotal,
      discountTotal: new Prisma.Decimal(0),
      taxTotal: result.taxTotal,
      deliveryFee: result.deliveryFee,
      total: result.total,
      currency: result.restaurant.currency,
      customerNote: input.customerNote,
      items: { create: result.lines.map((line) => ({ productId: line.productId, productName: line.productName, quantity: line.quantity, unitPrice: line.unitPrice, lineTotal: line.lineTotal, specialNotes: line.specialNotes })) },
      statusEvents: { create: { to: OrderStatus.PENDING, note: 'Order received' } },
    },
  })
}

export async function clearCartItems(db: DatabaseClient, cartId: string) {
  await db.cartItem.deleteMany({ where: { cartId } })
}

export function serializeOrder(order: Prisma.OrderGetPayload<{}>, status = order.status) {
  return {
    orderNumber: order.orderNumber,
    status,
    orderType: order.type === OrderType.DELIVERY ? 'delivery' as const : 'pickup' as const,
    paymentMethod: order.paymentMethod === PaymentMethod.CARD ? 'card' as const : order.paymentMethod === PaymentMethod.CASH_ON_DELIVERY ? 'cash' as const : 'restaurant' as const,
    currency: order.currency,
    subtotal: order.subtotal.toString(),
    taxTotal: order.taxTotal.toString(),
    deliveryFee: order.deliveryFee.toString(),
    total: order.total.toString(),
    createdAt: order.createdAt.toISOString(),
  }
}

function serializeTotals(result: Awaited<ReturnType<typeof calculateCheckout>>, status = 'preview') {
  return {
    status,
    currency: result.restaurant.currency,
    lines: result.lines.map((line) => ({ productId: line.productId, name: line.productName, quantity: line.quantity, unitPrice: line.unitPrice.toString(), lineTotal: line.lineTotal.toString(), specialNotes: line.specialNotes })),
    subtotal: result.subtotal.toString(),
    taxTotal: result.taxTotal.toString(),
    deliveryFee: result.deliveryFee.toString(),
    total: result.total.toString(),
  }
}

export async function previewCheckout(userId: string, input: CheckoutInput) {
  const result = await calculateCheckout(prisma, userId, input, false)
  return { ...serializeTotals(result), orderType: input.orderType, paymentMethod: input.paymentMethod }
}

export async function createOrder(userId: string, input: CheckoutInput) {
  if (input.paymentMethod === 'card') throw new CheckoutError('Card orders require a payment intent.', 400)
  const order = await prisma.$transaction(async (tx) => {
    const result = await calculateCheckout(tx, userId, input, true)
    const created = await createOrderRecord(tx, userId, input, result)
    await clearCartItems(tx, result.cart.id)
    return created
  })
  return serializeOrder(order)
}

export async function listAddresses(userId: string) {
  const addresses = await prisma.address.findMany({ where: { userId }, orderBy: [{ isDefault: 'desc' }, { updatedAt: 'desc' }] })
  return addresses.map((address) => ({ ...address, phone: address.phone ?? '', latitude: address.latitude?.toString() ?? null, longitude: address.longitude?.toString() ?? null }))
}

export async function createAddress(userId: string, input: AddressInput) {
  const existing = await prisma.address.count({ where: { userId } })
  return prisma.address.create({ data: { userId, ...input, isDefault: existing === 0 } })
}

export async function listOrders(userId: string) {
  const orders = await prisma.order.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: 20, select: { orderNumber: true, status: true, type: true, total: true, currency: true, createdAt: true, items: { select: { productName: true, quantity: true } } } })
  return orders.map((order) => ({ ...order, total: order.total.toString(), createdAt: order.createdAt.toISOString() }))
}

export async function getOrderDetail(userId: string, orderNumber: string) {
  const order = await prisma.order.findFirst({
    where: { userId, orderNumber },
    include: {
      items: { orderBy: { id: 'asc' } },
      statusEvents: { orderBy: { createdAt: 'asc' } },
      payment: { select: { provider: true, status: true, amount: true, currency: true } },
      deliveryAssignment: { select: { status: true, assignedAt: true, pickedUpAt: true, deliveredAt: true } },
    },
  })
  if (!order) throw new CheckoutError('Order was not found.', 404)
  return {
    ...serializeOrder(order),
    items: order.items.map((item) => ({ ...item, unitPrice: item.unitPrice.toString(), lineTotal: item.lineTotal.toString() })),
    statusEvents: order.statusEvents.map((event) => ({ ...event, createdAt: event.createdAt.toISOString() })),
    payment: order.payment ? { ...order.payment, amount: order.payment.amount.toString() } : null,
    delivery: order.deliveryAssignment ? { ...order.deliveryAssignment, assignedAt: order.deliveryAssignment.assignedAt.toISOString(), pickedUpAt: order.deliveryAssignment.pickedUpAt?.toISOString() ?? null, deliveredAt: order.deliveryAssignment.deliveredAt?.toISOString() ?? null } : null,
  }
}
