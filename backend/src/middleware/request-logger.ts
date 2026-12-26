import { randomUUID } from 'node:crypto'
import type { ErrorRequestHandler, RequestHandler } from 'express'

function requestIdFromHeader(value: string | undefined) {
  return value && /^[A-Za-z0-9._-]{1,64}$/.test(value) ? value : randomUUID()
}

export const requestLogger: RequestHandler = (request, response, next) => {
  const requestId = requestIdFromHeader(request.header('x-request-id'))
  request.requestId = requestId
  response.setHeader('x-request-id', requestId)
  const startedAt = process.hrtime.bigint()

  response.on('finish', () => {
    const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000
    console.log(JSON.stringify({
      event: 'http.request',
      requestId,
      method: request.method,
      path: request.path,
      statusCode: response.statusCode,
      durationMs: Number(durationMs.toFixed(2)),
      ip: request.ip,
    }))
  })
  next()
}

export const logApiError: ErrorRequestHandler = (error, request, _response, next) => {
  const detail = process.env.NODE_ENV === 'production' || process.env.NODE_ENV === 'staging' ? undefined : error instanceof Error ? error.message : String(error)
  console.error(JSON.stringify({
    event: 'api.error',
    requestId: request.requestId,
    errorType: error instanceof Error ? error.name : 'UnknownError',
    ...(detail ? { detail } : {}),
  }))
  next(error)
}
