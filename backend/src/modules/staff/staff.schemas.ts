import { DeliveryStatus, OrderStatus } from '@prisma/client'
import { z } from 'zod'

export const staffOrderQuerySchema = z.object({
  status: z.nativeEnum(OrderStatus).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
})

export const orderStatusUpdateSchema = z.object({
  status: z.nativeEnum(OrderStatus),
  note: z.string().trim().max(500).optional(),
})

export const deliveryAssignmentCreateSchema = z.object({
  orderId: z.string().cuid(),
  staffUserId: z.string().cuid(),
})

export const deliveryStatusUpdateSchema = z.object({
  status: z.nativeEnum(DeliveryStatus),
  note: z.string().trim().max(500).optional(),
})

const productFields = {
  categoryId: z.string().cuid(),
  name: z.string().trim().min(1).max(120),
  slug: z.string().trim().min(1).max(140).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  description: z.string().trim().min(1).max(1000),
  price: z.coerce.number().finite().nonnegative(),
  discountedPrice: z.coerce.number().finite().nonnegative().nullable().optional(),
  ingredients: z.array(z.string().trim().min(1).max(120)).max(50).default([]),
  allergens: z.array(z.string().trim().min(1).max(120)).max(50).default([]),
  imageUrl: z.string().url().max(1000).nullable().optional(),
  prepMinutes: z.coerce.number().int().min(1).max(240),
  isVegetarian: z.boolean().default(false),
  isAvailable: z.boolean().default(true),
  isFeatured: z.boolean().default(false),
  isPopular: z.boolean().default(false),
}

export const productCreateSchema = z.object(productFields)
export const productUpdateSchema = productCreateSchema.partial()

export const staffRoleSchema = z.enum(['KITCHEN', 'DELIVERY', 'SUPPORT'])

export const staffInviteCreateSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(320),
  firstName: z.string().trim().min(1).max(80),
  lastName: z.string().trim().min(1).max(80),
  role: staffRoleSchema,
  expiresInHours: z.coerce.number().int().min(1).max(168).default(72),
})

export const staffMemberUpdateSchema = z.object({
  roles: z.array(staffRoleSchema).min(1).max(3),
  status: z.enum(['ACTIVE', 'SUSPENDED']),
})
