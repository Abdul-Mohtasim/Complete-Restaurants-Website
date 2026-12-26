import dotenv from 'dotenv'
import { PrismaClient } from '@prisma/client'

dotenv.config({ path: '../.env' })

const prisma = new PrismaClient()
const restaurantSlug = process.env.RESTAURANT_SLUG ?? 'ember-grain'

const categories = [
  { name: 'Small plates', slug: 'small-plates', sortOrder: 1 },
  { name: 'Mains', slug: 'mains', sortOrder: 2 },
  { name: 'Sweet finish', slug: 'sweet-finish', sortOrder: 3 },
  { name: 'Drinks', slug: 'drinks', sortOrder: 4 },
]

const products = [
  {
    slug: 'ember-cauliflower', name: 'Ember cauliflower', description: 'Charred florets, tahini, preserved lemon, toasted seeds.', price: 50, category: 'small-plates', prepMinutes: 12, isVegetarian: true, isFeatured: false, imageUrl: 'https://images.unsplash.com/photo-1568584711075-3d021a7c3ca3?auto=format&fit=crop&w=900&q=82',
  },
  {
    slug: 'firebird-chicken', name: 'Firebird chicken', description: 'Buttermilk brined thigh, hot honey, pickled cucumber, soft roll.', price: 1895, category: 'mains', prepMinutes: 18, isVegetarian: false, isFeatured: true, imageUrl: 'https://images.unsplash.com/photo-1532550907401-a500c9a57435?auto=format&fit=crop&w=900&q=82',
  },
  {
    slug: 'coal-rigatoni', name: 'Coal-side rigatoni', description: 'Smoked tomato, burnt butter, aged pecorino, crackled pepper.', price: 1695, category: 'mains', prepMinutes: 16, isVegetarian: true, isFeatured: false, imageUrl: 'https://images.unsplash.com/photo-1473093295043-cdd812d0e601?auto=format&fit=crop&w=900&q=82',
  },
  {
    slug: 'market-toast', name: 'Market toast', description: 'Grilled sourdough, whipped ricotta, seasonal fruit, chili salt.', price: 995, category: 'small-plates', prepMinutes: 9, isVegetarian: true, isFeatured: false, imageUrl: 'https://images.unsplash.com/photo-1484723091739-30a097e8f929?auto=format&fit=crop&w=900&q=82',
  },
  {
    slug: 'smokehouse-bowl', name: 'Smokehouse bowl', description: 'Crisp rice, slow pork, charred greens, ginger-lime dressing.', price: 1495, category: 'mains', prepMinutes: 20, isVegetarian: false, isFeatured: false, imageUrl: 'https://images.unsplash.com/photo-1512621776951-a57141f2eefd?auto=format&fit=crop&w=900&q=82',
  },
  {
    slug: 'salted-chocolate', name: 'Salted chocolate', description: 'Warm ganache cake, olive oil gelato, smoked sea salt.', price: 795, category: 'sweet-finish', prepMinutes: 8, isVegetarian: true, isFeatured: false, imageUrl: 'https://images.unsplash.com/photo-1606313564200-e75d5e30476c?auto=format&fit=crop&w=900&q=82',
  },
]

async function main() {
  const restaurant = await prisma.restaurant.upsert({
    where: { slug: restaurantSlug },
    update: { name: 'Ember & Grain', currency: 'PKR', timezone: 'UTC' },
    create: { name: 'Ember & Grain', slug: restaurantSlug, currency: 'PKR', timezone: 'UTC' },
  })

  await prisma.restaurantSettings.upsert({
    where: { restaurantId: restaurant.id },
    update: { taxRate: 0, minimumOrderAmount: 0, pickupEnabled: true, deliveryEnabled: true, dineInEnabled: false },
    create: { restaurantId: restaurant.id, taxRate: 0, minimumOrderAmount: 0, pickupEnabled: true, deliveryEnabled: true, dineInEnabled: false },
  })

  const rolePermissions: Record<string, string[]> = {
    CUSTOMER: ['profile:read'],
    ADMIN: ['profile:read', 'catalog:write', 'orders:read', 'orders:write', 'reports:read'],
    KITCHEN: ['orders:read', 'kitchen:write'],
    DELIVERY: ['orders:read', 'delivery:write'],
    SUPPORT: ['profile:read', 'orders:read'],
  }
  const allPermissionKeys = Array.from(new Set(Object.values(rolePermissions).flat()))
  for (const key of allPermissionKeys) {
    await prisma.permission.upsert({ where: { key }, update: {}, create: { key } })
  }
  for (const [roleName, permissionKeys] of Object.entries(rolePermissions)) {
    const role = await prisma.role.upsert({ where: { name: roleName }, update: {}, create: { name: roleName } })
    for (const permissionKey of permissionKeys) {
      const permission = await prisma.permission.findUniqueOrThrow({ where: { key: permissionKey } })
      await prisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: role.id, permissionId: permission.id } },
        update: {},
        create: { roleId: role.id, permissionId: permission.id },
      })
    }
  }

  await prisma.businessHour.deleteMany({ where: { restaurantId: restaurant.id } })
  await prisma.businessHour.createMany({
    data: [1, 2, 3, 4, 5, 6, 0].map((dayOfWeek) => ({ restaurantId: restaurant.id, dayOfWeek, opensAt: '11:30', closesAt: '23:00', isClosed: false })),
  })

  await prisma.deliveryZone.deleteMany({ where: { restaurantId: restaurant.id } })
  await prisma.deliveryZone.create({ data: { restaurantId: restaurant.id, name: 'Old Town', fee: 5, minimumOrder: 0, isActive: true } })

  const categoryIds = new Map<string, string>()
  for (const category of categories) {
    const record = await prisma.category.upsert({
      where: { restaurantId_slug: { restaurantId: restaurant.id, slug: category.slug } },
      update: { name: category.name, sortOrder: category.sortOrder, isVisible: true },
      create: { restaurantId: restaurant.id, ...category, isVisible: true },
    })
    categoryIds.set(category.slug, record.id)
  }

  for (const product of products) {
    const categoryId = categoryIds.get(product.category)
    if (!categoryId) throw new Error(`Missing category ${product.category}`)
    const data = {
      restaurantId: restaurant.id,
      categoryId,
      name: product.name,
      description: product.description,
      price: product.price,
      discountedPrice: null,
      ingredients: [],
      allergens: [],
      prepMinutes: product.prepMinutes,
      isVegetarian: product.isVegetarian,
      isAvailable: true,
      isFeatured: product.isFeatured,
      isPopular: product.isFeatured,
    }
    await prisma.product.upsert({
      where: { restaurantId_slug: { restaurantId: restaurant.id, slug: product.slug } },
      update: { ...data, images: { deleteMany: {}, create: [{ url: product.imageUrl, altText: product.name, sortOrder: 0 }] } },
      create: { ...data, slug: product.slug, images: { create: [{ url: product.imageUrl, altText: product.name, sortOrder: 0 }] } },
    })
  }

  console.log(`Seeded ${products.length} products for ${restaurant.name}`)
}

main()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
