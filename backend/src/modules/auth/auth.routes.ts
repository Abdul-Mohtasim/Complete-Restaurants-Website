import { Router, type Response } from 'express'
import { asyncHandler } from '../../utils/async-handler.js'
import { requireAuth } from '../../middleware/auth.js'
import { acceptStaffInvite, AuthError, getCurrentUser, login, logout, refreshSession, register } from './auth.service.js'
import { loginSchema, refreshSchema, registerSchema, staffInviteAcceptSchema } from './auth.schemas.js'

const router = Router()
const refreshCookieName = 'ember_refresh_token'
const refreshCookieOptions = {
  httpOnly: true,
  sameSite: 'lax' as const,
  secure: process.env.NODE_ENV === 'production' || process.env.NODE_ENV === 'staging',
  path: '/api/v1/auth',
  maxAge: 30 * 24 * 60 * 60 * 1000,
}

function setRefreshCookie(response: Response, refreshToken: string) {
  response.cookie(refreshCookieName, refreshToken, refreshCookieOptions)
}

router.post('/register', asyncHandler(async (request, response) => {
  const input = registerSchema.parse(request.body)
  const result = await register(input, request.get('user-agent'), request.ip)
  setRefreshCookie(response, result.refreshToken)
  response.status(201).json({ data: { user: result.user, accessToken: result.accessToken } })
}))

router.post('/login', asyncHandler(async (request, response) => {
  const input = loginSchema.parse(request.body)
  const result = await login(input, request.get('user-agent'), request.ip)
  setRefreshCookie(response, result.refreshToken)
  response.json({ data: { user: result.user, accessToken: result.accessToken } })
}))

router.post('/refresh', asyncHandler(async (request, response) => {
  const input = refreshSchema.parse(request.body ?? {})
  const refreshToken = request.cookies?.[refreshCookieName] ?? input.refreshToken
  if (!refreshToken) {
    response.status(401).json({ error: 'Refresh session is required.' })
    return
  }
  try {
    const result = await refreshSession(refreshToken, request.get('user-agent'), request.ip)
    setRefreshCookie(response, result.refreshToken)
    response.json({ data: { user: result.user, accessToken: result.accessToken } })
  } catch (error) {
    if (!(error instanceof AuthError)) throw error
    response.clearCookie(refreshCookieName, { ...refreshCookieOptions, maxAge: undefined })
    response.status(error.statusCode).json({ error: error.message })
  }
}))

router.post('/logout', asyncHandler(async (request, response) => {
  const refreshToken = request.cookies?.[refreshCookieName]
  await logout(refreshToken)
  response.clearCookie(refreshCookieName, { ...refreshCookieOptions, maxAge: undefined })
  response.status(204).send()
}))

router.post('/staff-invites/accept', asyncHandler(async (request, response) => {
  const input = staffInviteAcceptSchema.parse(request.body)
  const result = await acceptStaffInvite(input, request.get('user-agent'), request.ip)
  setRefreshCookie(response, result.refreshToken)
  response.status(201).json({ data: { user: result.user, accessToken: result.accessToken } })
}))

router.get('/me', requireAuth, asyncHandler(async (request, response) => {
  const user = await getCurrentUser(request.auth!.userId)
  response.json({ data: { user } })
}))

export default router
