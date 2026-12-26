import { Prisma, type PrismaClient } from '@prisma/client'
import { prisma } from '../../db/client.js'

const restaurantSlug = process.env.RESTAURANT_SLUG ?? 'ember-grain'
const categoryAccents: Record<string, string> = {
  'small-plates': '#d7b57c',
  mains: '#c97852',
  'sweet-finish': '#b78363',
  drinks: '#9eaf90',
}

type DatabaseClient = PrismaClient | Prisma.TransactionClient
export type CartIdentity = { userId?: string; sessionId?: string }

export type CartSnapshot = {
  items: Array<{
    id: string
    cartItemId: string
    name: string
    description: string
    price: number
    category: string
    categoryLabel: string
    image: string
    prepMinutes: number
    vegetarian: boolean
    featured: boolean
    accent: string
    quantity: number
    specialNotes?: string
  }>
  subtotal: string
  currency: string
}

export class CartError extends Error {
  constructor(message: string, public readonly statusCode = 400) {
    super(message)
    this.name = 'CartError'
  }
}

async function getRestaurant(db: DatabaseClient) {
  const restaurant = await db.restaurant.findUnique({ where: { slug: restaurantSlug } })
  if (!restaurant) throw new CartError(`Restaurant '${restaurantSlug}' is not seeded.`, 500)
  return restaurant
}

async function findCart(db: DatabaseClient, identity: CartIdentity) {
  if (identity.userId) return db.cart.findUnique({ where: { userId: identity.userId } })
  if (identity.sessionId) return db.cart.findUnique({ where: { sessionId: identity.sessionId } })
  return null
}

async function getOrCreateCart(db: DatabaseClient, identity: CartIdentity) {
  const existing = await findCart(db, identity)
  if (existing) return existing
  if (identity.userId) return db.cart.create({ data: { userId: identity.userId } })
  if (identity.sessionId) return db.cart.create({ data: { sessionId: identity.sessionId } })
  throw new CartError('A cart session is required.', 400)
}

async function snapshotForCart(db: DatabaseClient, cartId: string, currency: string): Promise<CartSnapshot> {
  const cart = await db.cart.findUnique({
    where: { id: cartId },
    include: {
      items: {
        include: {
          product: {
            include: {
              category: { select: { slug: true, name: true } },
              images: { orderBy: { sortOrder: 'asc' }, take: 1, select: { url: true } },
            },
          },
        },
      },
    },
  })
  if (!cart) throw new CartError('Cart not found.', 404)

  let subtotal = new Prisma.Decimal(0)
  const items = cart.items.map((item) => {
    const product = item.product
    const unitPrice = product.discountedPrice ?? product.price
    subtotal = subtotal.add(unitPrice.mul(item.quantity))
    return {
      id: product.slug,
      cartItemId: item.id,
      name: product.name,
      description: product.description,
      price: Number(unitPrice.toString()),
      category: product.category.slug,
      categoryLabel: product.category.name,
      image: product.images[0]?.url ?? '',
      prepMinutes: product.prepMinutes,
      vegetarian: product.isVegetarian,
      featured: product.isFeatured,
      accent: categoryAccents[product.category.slug] ?? '#d1a26a',
      quantity: item.quantity,
      ...(item.specialNotes ? { specialNotes: item.specialNotes } : {}),
    }
  })

  return { items, subtotal: subtotal.toString(), currency }
}

export async function getCartSnapshot(identity: CartIdentity) {
  const restaurant = await getRestaurant(prisma)
  const cart = await getOrCreateCart(prisma, identity)
  return snapshotForCart(prisma, cart.id, restaurant.currency)
}

export async function addCartItem(identity: CartIdentity, input: { productId: string; quantity: number; specialNotes?: string }) {
  const restaurant = await getRestaurant(prisma)
  const product = await prisma.product.findFirst({
    where: { restaurantId: restaurant.id, slug: input.productId, isAvailable: true },
    select: { id: true },
  })
  if (!product) throw new CartError(`Product '${input.productId}' is unavailable.`, 400)

  const cart = await getOrCreateCart(prisma, identity)
  const existing = await prisma.cartItem.findFirst({
    where: { cartId: cart.id, productId: product.id, variantId: null, specialNotes: input.specialNotes ?? null },
  })
  if (existing) {
    await prisma.cartItem.update({ where: { id: existing.id }, data: { quantity: existing.quantity + input.quantity } })
  } else {
    await prisma.cartItem.create({ data: { cartId: cart.id, productId: product.id, quantity: input.quantity, specialNotes: input.specialNotes } })
  }
  return snapshotForCart(prisma, cart.id, restaurant.currency)
}

async function findOwnedCartItem(identity: CartIdentity, itemId: string) {
  const restaurant = await getRestaurant(prisma)
  const cart = await findCart(prisma, identity)
  if (!cart) throw new CartError('Cart not found.', 404)
  const item = await prisma.cartItem.findFirst({ where: { id: itemId, cartId: cart.id } })
  if (!item) throw new CartError('Cart item not found.', 404)
  return { restaurant, cart, item }
}

export async function updateCartItem(identity: CartIdentity, itemId: string, quantity: number) {
  const { restaurant, cart, item } = await findOwnedCartItem(identity, itemId)
  if (quantity === 0) await prisma.cartItem.delete({ where: { id: item.id } })
  else await prisma.cartItem.update({ where: { id: item.id }, data: { quantity } })
  return snapshotForCart(prisma, cart.id, restaurant.currency)
}

export async function removeCartItem(identity: CartIdentity, itemId: string) {
  const { restaurant, cart, item } = await findOwnedCartItem(identity, itemId)
  await prisma.cartItem.delete({ where: { id: item.id } })
  return snapshotForCart(prisma, cart.id, restaurant.currency)
}

export async function mergeGuestCart(userId: string, guestSessionId?: string) {
  const result = await prisma.$transaction(async (tx) => {
    const restaurant = await getRestaurant(tx)
    const userCart = await tx.cart.findUnique({ where: { userId }, include: { items: true } })
    const guestCart = guestSessionId ? await tx.cart.findUnique({ where: { sessionId: guestSessionId }, include: { items: true } }) : null
    if (!guestCart) {
      const cart = userCart ?? await tx.cart.create({ data: { userId } })
      return { cartId: cart.id, currency: restaurant.currency }
    }
    if (!userCart) {
      const moved = await tx.cart.update({ where: { id: guestCart.id }, data: { userId, sessionId: null } })
      return { cartId: moved.id, currency: restaurant.currency }
    }

    for (const guestItem of guestCart.items) {
      const matchingItem = userCart.items.find((item) => item.productId === guestItem.productId && item.variantId === guestItem.variantId && item.specialNotes === guestItem.specialNotes)
      if (matchingItem) {
        await tx.cartItem.update({ where: { id: matchingItem.id }, data: { quantity: matchingItem.quantity + guestItem.quantity } })
      } else {
        await tx.cartItem.update({ where: { id: guestItem.id }, data: { cartId: userCart.id } })
      }
    }
    await tx.cart.delete({ where: { id: guestCart.id } })
    return { cartId: userCart.id, currency: restaurant.currency }
  })
  return snapshotForCart(prisma, result.cartId, result.currency)
}
