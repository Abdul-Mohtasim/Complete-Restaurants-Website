import { z } from 'zod'

export const addressSchema = z.object({
  label: z.string().trim().min(1).max(40).default('Home'),
  recipientName: z.string().trim().min(1).max(120),
  phone: z.string().trim().min(5).max(40),
  city: z.string().trim().min(1).max(80),
  area: z.string().trim().min(1).max(80),
  street: z.string().trim().min(1).max(160),
  building: z.string().trim().max(120).optional(),
  instructions: z.string().trim().max(500).optional(),
})

const checkoutFields = {
  orderType: z.enum(['delivery', 'pickup']),
  paymentMethod: z.enum(['cash', 'restaurant', 'card']),
  addressId: z.string().cuid().optional(),
  address: addressSchema.optional(),
  customerNote: z.string().trim().max(500).optional(),
}

type CheckoutFields = z.infer<z.ZodObject<typeof checkoutFields>>

function validateCheckout(value: CheckoutFields, context: z.RefinementCtx) {
  if (value.orderType === 'delivery' && !value.addressId && !value.address) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['address'], message: 'A delivery address is required.' })
  }
  if (value.orderType === 'pickup' && value.paymentMethod === 'cash') {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['paymentMethod'], message: 'Pickup orders use pay at restaurant or card.' })
  }
}

export const checkoutSchema = z.object(checkoutFields).superRefine(validateCheckout)

export const paymentIntentSchema = z.object({
  ...checkoutFields,
  paymentMethod: z.literal('card'),
  idempotencyKey: z.string().trim().min(16).max(128),
}).superRefine(validateCheckout)

export const addressSchemaForCreate = addressSchema
export type CheckoutInput = z.infer<typeof checkoutSchema>
export type PaymentIntentInput = z.infer<typeof paymentIntentSchema>
export type AddressInput = z.infer<typeof addressSchema>
