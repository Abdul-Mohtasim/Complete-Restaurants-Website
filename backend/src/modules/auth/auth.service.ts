import { createHash, randomBytes } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import bcrypt from 'bcryptjs'
import { jwtVerify, SignJWT } from 'jose'
import { prisma } from '../../db/client.js'
import type { LoginInput, RegisterInput, StaffInviteAcceptInput } from './auth.schemas.js'

const ACCESS_TOKEN_MINUTES = 15
const REFRESH_TOKEN_DAYS = 30

type DatabaseClient = PrismaClient | Prisma.TransactionClient

type UserWithRoles = Prisma.UserGetPayload<{ include: { roles: { include: { role: true } } } }>

export type PublicUser = {
  id: string
  email: string
  firstName: string
  lastName: string
  roles: string[]
}

export type AccessClaims = {
  userId: string
  roles: string[]
}

export class AuthError extends Error {
  constructor(message: string, public readonly statusCode = 401) {
    super(message)
    this.name = 'AuthError'
  }
}

function jwtSecret(name: 'JWT_ACCESS_SECRET' | 'JWT_REFRESH_SECRET') {
  const value = process.env[name]
  if (!value || value.startsWith('replace-with-') || value.length < 32) {
    throw new Error(`${name} must be configured with at least 32 characters in the root .env file before authentication can run.`)
  }
  return new TextEncoder().encode(value)
}

function hashRefreshToken(token: string) {
  return createHash('sha256').update(token).digest('hex')
}

function publicUser(user: UserWithRoles): PublicUser {
  return {
    id: user.id,
    email: user.email,
    firstName: user.firstName,
    lastName: user.lastName,
    roles: user.roles.map(({ role }) => role.name),
  }
}

async function createAccessToken(user: UserWithRoles) {
  return new SignJWT({
    email: user.email,
    roles: user.roles.map(({ role }) => role.name),
    type: 'access',
  })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(user.id)
    .setIssuedAt()
    .setExpirationTime(`${ACCESS_TOKEN_MINUTES}m`)
    .sign(jwtSecret('JWT_ACCESS_SECRET'))
}

async function createRefreshSession(db: DatabaseClient, userId: string, userAgent?: string, ipAddress?: string) {
  const refreshToken = randomBytes(48).toString('hex')
  const expiresAt = new Date(Date.now() + REFRESH_TOKEN_DAYS * 24 * 60 * 60 * 1000)
  await db.refreshSession.create({
    data: {
      userId,
      tokenHash: hashRefreshToken(refreshToken),
      expiresAt,
      userAgent: userAgent?.slice(0, 512),
      ipAddress: ipAddress?.slice(0, 64),
    },
  })
  return refreshToken
}

async function issueSession(user: UserWithRoles, userAgent?: string, ipAddress?: string) {
  const [accessToken, refreshToken] = await Promise.all([
    createAccessToken(user),
    createRefreshSession(prisma, user.id, userAgent, ipAddress),
  ])
  return { accessToken, refreshToken, user: publicUser(user) }
}

async function findUserByEmail(email: string) {
  return prisma.user.findUnique({
    where: { email },
    include: { roles: { include: { role: true } } },
  })
}

export async function register(input: RegisterInput, userAgent?: string, ipAddress?: string) {
  const existing = await findUserByEmail(input.email)
  if (existing) throw new AuthError('Unable to create an account with those details.', 409)

  const passwordHash = await bcrypt.hash(input.password, 12)
  const user = await prisma.$transaction(async (tx) => {
    const customerRole = await tx.role.findUnique({ where: { name: 'CUSTOMER' } })
    if (!customerRole) throw new Error('CUSTOMER role is missing. Run npm run db:seed first.')

    return tx.user.create({
      data: {
        email: input.email,
        passwordHash,
        firstName: input.firstName,
        lastName: input.lastName,
        customerProfile: { create: {} },
        roles: { create: { roleId: customerRole.id } },
      },
      include: { roles: { include: { role: true } } },
    })
  })

  return issueSession(user, userAgent, ipAddress)
}

export async function login(input: LoginInput, userAgent?: string, ipAddress?: string) {
  const user = await findUserByEmail(input.email)
  if (!user || !(await bcrypt.compare(input.password, user.passwordHash))) {
    throw new AuthError('Invalid email or password.', 401)
  }
  if (user.status !== 'ACTIVE') throw new AuthError('This account is not available.', 403)
  return issueSession(user, userAgent, ipAddress)
}

export async function refreshSession(refreshToken: string, userAgent?: string, ipAddress?: string) {
  const session = await prisma.refreshSession.findUnique({
    where: { tokenHash: hashRefreshToken(refreshToken) },
    include: { user: { include: { roles: { include: { role: true } } } } },
  })
  if (!session || session.revokedAt || session.expiresAt <= new Date()) {
    throw new AuthError('Refresh session is invalid or expired.', 401)
  }
  if (session.user.status !== 'ACTIVE') throw new AuthError('This account is not available.', 403)

  const accessToken = await createAccessToken(session.user)
  const newRefreshToken = await prisma.$transaction(async (tx) => {
    await tx.refreshSession.update({ where: { id: session.id }, data: { revokedAt: new Date() } })
    return createRefreshSession(tx, session.userId, userAgent, ipAddress)
  })

  return { accessToken, refreshToken: newRefreshToken, user: publicUser(session.user) }
}

export async function logout(refreshToken?: string) {
  if (!refreshToken) return
  await prisma.refreshSession.updateMany({
    where: { tokenHash: hashRefreshToken(refreshToken), revokedAt: null },
    data: { revokedAt: new Date() },
  })
}

export async function getCurrentUser(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: { roles: { include: { role: true } } },
  })
  if (!user || user.status !== 'ACTIVE') throw new AuthError('Authentication required.', 401)
  return publicUser(user)
}

export async function verifyAccessToken(token: string): Promise<AccessClaims> {
  try {
    const { payload } = await jwtVerify(token, jwtSecret('JWT_ACCESS_SECRET'))
    if (payload.type !== 'access' || typeof payload.sub !== 'string') throw new Error('Invalid token claims')
    const roles = Array.isArray(payload.roles) ? payload.roles.filter((role): role is string => typeof role === 'string') : []
    return { userId: payload.sub, roles }
  } catch {
    throw new AuthError('Authentication required.', 401)
  }
}


export async function acceptStaffInvite(input: StaffInviteAcceptInput, userAgent?: string, ipAddress?: string) {
  const invite = await prisma.staffInvite.findUnique({ where: { tokenHash: hashRefreshToken(input.token) } })
  if (!invite || invite.acceptedAt || invite.revokedAt || invite.expiresAt <= new Date()) {
    throw new AuthError('This staff invite is invalid or expired.', 400)
  }
  const existing = await prisma.user.findUnique({ where: { email: invite.email } })
  if (existing) throw new AuthError('An account with this email already exists. Ask an administrator to manage that account instead.', 409)
  const passwordHash = await bcrypt.hash(input.password, 12)
  const user = await prisma.$transaction(async (tx) => {
    const role = await tx.role.findUnique({ where: { name: invite.role } })
    if (!role) throw new Error('The invited staff role is not configured. Run npm run db:seed first.')
    const created = await tx.user.create({
      data: {
        restaurantId: invite.restaurantId,
        email: invite.email,
        passwordHash,
        firstName: invite.firstName,
        lastName: invite.lastName,
        roles: { create: { roleId: role.id } },
      },
      include: { roles: { include: { role: true } } },
    })
    if (invite.role === 'DELIVERY') {
      await tx.deliveryStaff.create({ data: { userId: created.id, restaurantId: invite.restaurantId } })
    }
    await tx.staffInvite.update({ where: { id: invite.id }, data: { acceptedAt: new Date() } })
    await tx.auditLog.create({ data: { restaurantId: invite.restaurantId, actorId: created.id, action: 'staff.invite.accepted', entityType: 'StaffInvite', entityId: invite.id, metadata: { role: invite.role } } })
    return created
  })
  return issueSession(user, userAgent, ipAddress)
}
