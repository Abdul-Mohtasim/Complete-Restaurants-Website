import { z } from 'zod'

const email = z.string().trim().toLowerCase().email().max(320)
const password = z.string().min(8, 'Password must contain at least 8 characters').max(128)
const name = z.string().trim().min(1).max(80)

export const registerSchema = z.object({
  email,
  password,
  firstName: name,
  lastName: name,
})

export const loginSchema = z.object({
  email,
  password,
})

export const refreshSchema = z.object({
  refreshToken: z.string().min(32).max(256).optional(),
})

export type RegisterInput = z.infer<typeof registerSchema>
export type LoginInput = z.infer<typeof loginSchema>

export const staffInviteAcceptSchema = z.object({
  token: z.string().trim().min(32).max(256),
  password,
})

export type StaffInviteAcceptInput = z.infer<typeof staffInviteAcceptSchema>
