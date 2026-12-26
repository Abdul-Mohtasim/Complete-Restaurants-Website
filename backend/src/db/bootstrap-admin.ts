import { PrismaClient } from '@prisma/client'
import bcrypt from 'bcryptjs'

const prisma = new PrismaClient()

function requiredEnvironment(name: string) {
  const value = process.env[name]?.trim()
  if (!value || value.startsWith('replace-with-') || value.startsWith('your-')) throw new Error(`${name} must be supplied privately for the one-time administrator bootstrap.`)
  return value
}

async function main() {
  if (requiredEnvironment('ADMIN_BOOTSTRAP_CONFIRMATION') !== 'CREATE_INITIAL_ADMIN') {
    throw new Error('ADMIN_BOOTSTRAP_CONFIRMATION must equal CREATE_INITIAL_ADMIN for this one-time operation.')
  }

  const email = requiredEnvironment('ADMIN_BOOTSTRAP_EMAIL').toLowerCase()
  const password = requiredEnvironment('ADMIN_BOOTSTRAP_PASSWORD')
  const firstName = requiredEnvironment('ADMIN_BOOTSTRAP_FIRST_NAME')
  const lastName = requiredEnvironment('ADMIN_BOOTSTRAP_LAST_NAME')
  const restaurantSlug = process.env.RESTAURANT_SLUG?.trim() || 'ember-grain'

  if (!/^\S+@\S+\.\S+$/.test(email)) throw new Error('ADMIN_BOOTSTRAP_EMAIL must be a valid email address.')
  if (password.length < 14) throw new Error('ADMIN_BOOTSTRAP_PASSWORD must contain at least 14 characters.')

  const restaurant = await prisma.restaurant.findUnique({ where: { slug: restaurantSlug } })
  if (!restaurant) throw new Error(`Restaurant '${restaurantSlug}' was not found. Run the approved staging catalog setup first.`)

  const adminRole = await prisma.role.findUnique({ where: { name: 'ADMIN' } })
  if (!adminRole) throw new Error('The ADMIN role was not found. Run the approved role setup before bootstrapping an administrator.')

  const existingEmail = await prisma.user.findUnique({ where: { email } })
  if (existingEmail) throw new Error('A user with ADMIN_BOOTSTRAP_EMAIL already exists. No account was changed.')

  const existingAdmin = await prisma.user.findFirst({
    where: {
      restaurantId: restaurant.id,
      roles: { some: { roleId: adminRole.id } },
    },
    select: { id: true },
  })
  if (existingAdmin) throw new Error('An administrator already exists for this restaurant. No account was changed.')

  const passwordHash = await bcrypt.hash(password, 12)
  await prisma.user.create({
    data: {
      restaurantId: restaurant.id,
      email,
      passwordHash,
      firstName,
      lastName,
      roles: { create: { roleId: adminRole.id } },
    },
  })

  console.log('Initial administrator created successfully. Remove the bootstrap environment variables immediately.')
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : 'Administrator bootstrap failed.')
    process.exitCode = 1
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
