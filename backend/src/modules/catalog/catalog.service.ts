import { prisma } from '../../db/client.js'

const restaurantSlug = process.env.RESTAURANT_SLUG ?? 'ember-grain'
const categoryAccents: Record<string, string> = {
  'small-plates': '#d7b57c',
  mains: '#c97852',
  'sweet-finish': '#b78363',
  drinks: '#9eaf90',
}

function toCatalogProduct(product: {
  slug: string
  name: string
  description: string
  price: { toString(): string }
  discountedPrice: { toString(): string } | null
  prepMinutes: number
  isVegetarian: boolean
  isFeatured: boolean
  category: { slug: string; name: string }
  images: Array<{ url: string }>
}) {
  return {
    id: product.slug,
    name: product.name,
    description: product.description,
    price: Number(product.discountedPrice?.toString() ?? product.price.toString()),
    category: product.category.slug,
    categoryLabel: product.category.name,
    image: product.images[0]?.url ?? '',
    prepMinutes: product.prepMinutes,
    vegetarian: product.isVegetarian,
    featured: product.isFeatured,
    accent: categoryAccents[product.category.slug] ?? '#d1a26a',
  }
}

async function getRestaurant() {
  const restaurant = await prisma.restaurant.findUnique({ where: { slug: restaurantSlug } })
  if (!restaurant) {
    throw new Error(`Restaurant '${restaurantSlug}' is not seeded. Run npm run db:seed first.`)
  }
  return restaurant
}

export async function getRestaurantMeta() {
  const restaurant = await getRestaurant()
  return {
    name: restaurant.name,
    currency: restaurant.currency,
    city: 'Old Town',
    serviceNote: 'Pickup and delivery from 11:30 until late',
  }
}

export async function getCatalog() {
  const restaurant = await getRestaurant()
  const products = await prisma.product.findMany({
    where: { restaurantId: restaurant.id, isAvailable: true },
    include: {
      category: { select: { slug: true, name: true } },
      images: { orderBy: { sortOrder: 'asc' }, take: 1, select: { url: true } },
    },
    orderBy: [{ isFeatured: 'desc' }, { name: 'asc' }],
  })

  return {
    products: products.map(toCatalogProduct),
    meta: {
      name: restaurant.name,
      currency: restaurant.currency,
      city: 'Old Town',
      serviceNote: 'Pickup and delivery from 11:30 until late',
    },
  }
}

export async function getAvailableProductsBySlug(slugs: string[]) {
  const restaurant = await getRestaurant()
  return prisma.product.findMany({
    where: { restaurantId: restaurant.id, slug: { in: slugs }, isAvailable: true },
    select: { slug: true, name: true, price: true, discountedPrice: true },
  })
}
