import type { NextFunction, Request, RequestHandler, Response } from 'express'
import { AuthError, getCurrentUser, verifyAccessToken } from '../modules/auth/auth.service.js'

export type AuthContext = {
  userId: string
  roles: string[]
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext
    }
  }
}

export const requireAuth: RequestHandler = (request, _response, next) => {
  const authorization = request.header('authorization')
  if (!authorization?.startsWith('Bearer ')) {
    next(new AuthError('Authentication required.', 401))
    return
  }

  verifyAccessToken(authorization.slice('Bearer '.length).trim())
    .then(async (auth) => {
      const user = await getCurrentUser(auth.userId)
      request.auth = { userId: user.id, roles: user.roles }
      next()
    })
    .catch(next)
}

export const optionalAuth: RequestHandler = (request, _response, next) => {
  const authorization = request.header('authorization')
  if (!authorization) {
    next()
    return
  }
  if (!authorization.startsWith('Bearer ')) {
    next(new AuthError('Authentication required.', 401))
    return
  }
  verifyAccessToken(authorization.slice('Bearer '.length).trim())
    .then(async (auth) => {
      const user = await getCurrentUser(auth.userId)
      request.auth = { userId: user.id, roles: user.roles }
      next()
    })
    .catch(next)
}

export function requireRoles(...allowedRoles: string[]): RequestHandler {
  return (request: Request, _response: Response, next: NextFunction) => {
    if (!request.auth) {
      next(new AuthError('Authentication required.', 401))
      return
    }
    if (!allowedRoles.some((role) => request.auth?.roles.includes(role))) {
      next(new AuthError('You do not have permission to perform this action.', 403))
      return
    }
    next()
  }
}
