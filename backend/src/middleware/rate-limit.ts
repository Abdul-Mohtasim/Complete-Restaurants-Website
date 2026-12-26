import { rateLimit } from 'express-rate-limit'
import type { Request } from 'express'
import { RedisStore, type RedisReply } from 'rate-limit-redis'

const tooManyRequests = {
  error: 'Too many requests. Please try again later.',
}

type SendCommand = (...args: string[]) => Promise<RedisReply>

export type RateLimiters = {
  apiRateLimiter: ReturnType<typeof rateLimit>
  authRateLimiter: ReturnType<typeof rateLimit>
  staffInviteRateLimiter: ReturnType<typeof rateLimit>
  paymentRateLimiter: ReturnType<typeof rateLimit>
  webhookRateLimiter: ReturnType<typeof rateLimit>
}

function createLimiter(windowMs: number, limit: number, sendCommand?: SendCommand, skip?: (request: Request) => boolean) {
  const store = sendCommand ? new RedisStore({ sendCommand }) : undefined
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: tooManyRequests,
    ...(store ? { store } : {}),
    skip,
  })
}

export function createRateLimiters(sendCommand?: SendCommand): RateLimiters {
  return {
    apiRateLimiter: createLimiter(15 * 60 * 1000, 300, sendCommand, (request) => request.path.startsWith('/health')),
    authRateLimiter: createLimiter(15 * 60 * 1000, 20, sendCommand),
    staffInviteRateLimiter: createLimiter(60 * 60 * 1000, 30, sendCommand),
    paymentRateLimiter: createLimiter(60 * 1000, 60, sendCommand),
    webhookRateLimiter: createLimiter(60 * 1000, 120, sendCommand),
  }
}
