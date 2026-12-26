import { z } from 'zod'

const placeholder = (name: string) => `${name} must be replaced before deployment.`

const environmentSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'staging', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  CORS_ORIGIN: z.string().url().default('http://localhost:5173'),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required.'),
  RESTAURANT_SLUG: z.string().trim().min(1).default('ember-grain'),
  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must contain at least 32 characters.'),
  JWT_REFRESH_SECRET: z.string().min(32, 'JWT_REFRESH_SECRET must contain at least 32 characters.'),
  PAYMENT_PROVIDER: z.enum(['sandbox', 'safepay']).default('sandbox'),
  PAYMENT_WEBHOOK_SECRET: z.string().optional(),
  TRUST_PROXY: z.enum(['true', 'false']).default('false').transform((value) => value === 'true'),
  REDIS_URL: z.string().url().optional(),
  SAFEPAY_ENVIRONMENT: z.enum(['sandbox', 'production']).default('sandbox'),
  SAFEPAY_API_BASE_URL: z.string().url().optional(),
  SAFEPAY_MERCHANT_API_KEY: z.string().optional(),
  SAFEPAY_MERCHANT_SECRET: z.string().optional(),
  SAFEPAY_WEBHOOK_SECRET: z.string().optional(),
  SAFEPAY_SUCCESS_URL: z.string().url().optional(),
  SAFEPAY_CANCEL_URL: z.string().url().optional(),
})

export type AppConfig = z.infer<typeof environmentSchema>

function isPlaceholder(value: string | undefined) {
  return !value || value.startsWith('replace-with-') || value.startsWith('your-')
}

function isLocalOrigin(origin: string) {
  try {
    const hostname = new URL(origin).hostname
    return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1'
  } catch {
    return false
  }
}

function isDeploymentEnvironment(nodeEnv: AppConfig['NODE_ENV']) {
  return nodeEnv === 'staging' || nodeEnv === 'production'
}

export function validateEnvironment(environment: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = environmentSchema.safeParse(environment)
  if (!parsed.success) {
    const details = parsed.error.issues.map((issue) => `${issue.path.join('.') || 'environment'}: ${issue.message}`).join('; ')
    throw new Error(`Invalid environment configuration. ${details}`)
  }

  const config = parsed.data
  if (!isDeploymentEnvironment(config.NODE_ENV)) return config

  const productionErrors: string[] = []
  if (isPlaceholder(config.JWT_ACCESS_SECRET) || config.JWT_ACCESS_SECRET.length < 32) productionErrors.push(placeholder('JWT_ACCESS_SECRET'))
  if (isPlaceholder(config.JWT_REFRESH_SECRET) || config.JWT_REFRESH_SECRET.length < 32) productionErrors.push(placeholder('JWT_REFRESH_SECRET'))
  if (isLocalOrigin(config.CORS_ORIGIN)) productionErrors.push('CORS_ORIGIN must use the public HTTPS web origin in staging and production.')
  if (!config.CORS_ORIGIN.startsWith('https://')) productionErrors.push('CORS_ORIGIN must use HTTPS in staging and production.')
  if (!config.TRUST_PROXY) productionErrors.push('TRUST_PROXY=true is required behind a staging or production reverse proxy.')
  if (!config.REDIS_URL) productionErrors.push('REDIS_URL is required for the shared staging and production rate-limit store.')
  if (config.NODE_ENV === 'production' && config.PAYMENT_PROVIDER === 'sandbox') productionErrors.push('PAYMENT_PROVIDER=sandbox is not permitted in production.')

  if (config.PAYMENT_PROVIDER === 'sandbox') {
    if (isPlaceholder(config.PAYMENT_WEBHOOK_SECRET)) productionErrors.push(placeholder('PAYMENT_WEBHOOK_SECRET'))
  }

  if (config.PAYMENT_PROVIDER === 'safepay') {
    if (config.NODE_ENV === 'production' && config.SAFEPAY_ENVIRONMENT !== 'production') productionErrors.push('SAFEPAY_ENVIRONMENT=production is required for live Safepay payments.')
    if (isPlaceholder(config.SAFEPAY_MERCHANT_API_KEY)) productionErrors.push(placeholder('SAFEPAY_MERCHANT_API_KEY'))
    if (isPlaceholder(config.SAFEPAY_MERCHANT_SECRET)) productionErrors.push(placeholder('SAFEPAY_MERCHANT_SECRET'))
    if (isPlaceholder(config.SAFEPAY_WEBHOOK_SECRET)) productionErrors.push(placeholder('SAFEPAY_WEBHOOK_SECRET'))
    if (!config.SAFEPAY_SUCCESS_URL?.startsWith('https://')) productionErrors.push('SAFEPAY_SUCCESS_URL must use HTTPS in staging and production.')
    if (!config.SAFEPAY_CANCEL_URL?.startsWith('https://')) productionErrors.push('SAFEPAY_CANCEL_URL must use HTTPS in staging and production.')
  }

  if (productionErrors.length > 0) throw new Error(`Deployment environment validation failed. ${productionErrors.join(' ')}`)
  return config
}
