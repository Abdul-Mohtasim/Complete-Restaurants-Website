import { io } from 'socket.io-client'

const configuredBase = process.env.STAGING_BASE_URL ?? 'http://127.0.0.1:4000'
const baseOrigin = configuredBase.replace(/\/$/, '')
const apiBase = `${baseOrigin}/api/v1`
const expectedCurrency = process.env.STAGING_EXPECTED_CURRENCY ?? 'PKR'
const expectedCatalogCount = Number(process.env.STAGING_EXPECTED_CATALOG_COUNT ?? 6)
const requireFull = process.env.STAGING_REQUIRE_FULL === 'true'
const runMutations = process.env.STAGING_RUN_MUTATIONS === 'true'
const results = []
let accessToken = process.env.STAGING_ACCESS_TOKEN

function record(name, ok, detail, skipped = false) {
  results.push({ name, status: skipped ? 'skipped' : ok ? 'passed' : 'failed', detail })
  if (!skipped) console.log(JSON.stringify(results.at(-1)))
  else console.log(JSON.stringify(results.at(-1)))
}

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

async function request(path, options = {}) {
  const headers = { ...(options.headers ?? {}) }
  if (accessToken) headers.authorization = `Bearer ${accessToken}`
  if (options.body !== undefined) headers['content-type'] = 'application/json'
  const response = await fetch(`${apiBase}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  })
  const text = await response.text()
  let body = null
  try { body = text ? JSON.parse(text) : null } catch { body = text }
  return {
    status: response.status,
    body,
    requestId: response.headers.get('x-request-id'),
    rateLimit: response.headers.get('ratelimit'),
  }
}

async function runCheck(name, callback) {
  try {
    const detail = await callback()
    record(name, true, detail ?? 'ok')
  } catch (error) {
    record(name, false, error instanceof Error ? error.message : String(error))
  }
}

async function connectSocket() {
  return new Promise((resolve, reject) => {
    const socket = io(baseOrigin, { auth: { token: accessToken }, transports: ['websocket'], timeout: 7000 })
    const timer = setTimeout(() => {
      socket.close()
      reject(new Error('Socket.IO connection timed out'))
    }, 8000)
    socket.once('connect', () => {
      clearTimeout(timer)
      resolve(socket)
    })
    socket.once('connect_error', (error) => {
      clearTimeout(timer)
      socket.close()
      reject(error)
    })
  })
}

await runCheck('liveness', async () => {
  const response = await request('/health/live')
  assert(response.status === 200, `expected 200, received ${response.status}`)
  return response.body?.status ?? 'ok'
})

await runCheck('database readiness', async () => {
  const response = await request('/health/ready')
  assert(response.status === 200 && response.body?.database === 'connected', `expected connected readiness, received ${response.status}`)
  return response.body.database
})

let catalog
await runCheck('catalog and security headers', async () => {
  const response = await request('/catalog')
  catalog = response.body
  assert(response.status === 200, `expected 200, received ${response.status}`)
  assert(Array.isArray(catalog?.products) && catalog.products.length === expectedCatalogCount, `expected ${expectedCatalogCount} catalog products`)
  assert(catalog?.meta?.currency === expectedCurrency, `expected currency ${expectedCurrency}`)
  assert(response.requestId, 'missing x-request-id')
  assert(response.rateLimit, 'missing RateLimit header')
  return `${catalog.products.length} products, ${catalog.meta.currency}`
})

await runCheck('unauthenticated staff boundary', async () => {
  const previous = accessToken
  accessToken = undefined
  const response = await request('/staff/invites')
  accessToken = previous
  assert(response.status === 401, `expected 401, received ${response.status}`)
  return '401 returned'
})

const email = process.env.STAGING_TEST_EMAIL
const password = process.env.STAGING_TEST_PASSWORD
if (!accessToken && email && password) {
  await runCheck('test customer login', async () => {
    const response = await request('/auth/login', { method: 'POST', body: { email, password } })
    assert(response.status === 200 && response.body?.data?.accessToken, `expected login 200, received ${response.status}`)
    accessToken = response.body.data.accessToken
    return 'authenticated'
  })
} else if (!accessToken) {
  record('authenticated checks', false, 'set STAGING_ACCESS_TOKEN or STAGING_TEST_EMAIL and STAGING_TEST_PASSWORD', true)
}

if (accessToken) {
  await runCheck('authenticated order history', async () => {
    const response = await request('/orders')
    assert(response.status === 200 && Array.isArray(response.body?.data), `expected orders 200, received ${response.status}`)
    return `${response.body.data.length} orders visible`
  })

  await runCheck('authenticated notifications', async () => {
    const response = await request('/notifications')
    assert(response.status === 200 && Array.isArray(response.body?.data), `expected notifications 200, received ${response.status}`)
    return `${response.body.data.length} notifications visible`
  })

  await runCheck('authenticated Socket.IO connection', async () => {
    const socket = await connectSocket()
    socket.close()
    return 'websocket authenticated'
  })

  if (runMutations) {
    const product = catalog?.products?.[0]
    const productSlug = product?.slug ?? product?.id
    assert(productSlug, 'catalog did not provide a product slug')
    await runCheck('checkout mutation path', async () => {
      const cart = await request('/cart/items', { method: 'POST', body: { productId: productSlug, quantity: 1 } })
      assert(cart.status === 201, `cart add returned ${cart.status}`)
      const preview = await request('/checkout/preview', { method: 'POST', body: { orderType: 'pickup', paymentMethod: 'restaurant' } })
      assert(preview.status === 200 && preview.body?.data?.currency === expectedCurrency, `checkout preview returned ${preview.status}`)
      const order = await request('/orders', { method: 'POST', body: { orderType: 'pickup', paymentMethod: 'restaurant', customerNote: 'staging acceptance' } })
      assert(order.status === 201 && order.body?.data?.orderNumber, `order creation returned ${order.status}`)
      return order.body.data.orderNumber
    })

    if ((process.env.PAYMENT_PROVIDER ?? 'sandbox') === 'sandbox') {
      await runCheck('sandbox payment idempotency and completion', async () => {
        const cart = await request('/cart/items', { method: 'POST', body: { productId: productSlug, quantity: 1 } })
        assert(cart.status === 201, `cart add returned ${cart.status}`)
        const idempotencyKey = `staging-${Date.now()}-${Math.random().toString(36).slice(2)}`
        const input = { orderType: 'pickup', paymentMethod: 'card', idempotencyKey }
        const intent = await request('/payments/intents', { method: 'POST', body: input })
        assert(intent.status === 201 && intent.body?.data?.paymentId, `payment intent returned ${intent.status}`)
        const retry = await request('/payments/intents', { method: 'POST', body: input })
        assert(retry.status === 201 && retry.body?.data?.paymentId === intent.body.data.paymentId, 'idempotency retry returned a different payment')
        const completed = await request(`/payments/${intent.body.data.paymentId}/sandbox/complete`, { method: 'POST', body: {} })
        assert(completed.status === 200 && completed.body?.data?.paymentStatus === 'PAID', `sandbox completion returned ${completed.status}`)
        const duplicate = await request(`/payments/${intent.body.data.paymentId}/sandbox/complete`, { method: 'POST', body: {} })
        assert(duplicate.status === 200 && duplicate.body?.data?.duplicate === true, 'duplicate completion was not identified')
        return 'intent, idempotency, completion, and duplicate handling passed'
      })
    } else {
      record('Safepay mutation completion', false, 'run signed provider webhook cases from docs/SAFEPAY_STAGING_CHECKLIST.md', true)
    }
  } else {
    record('mutation checks', false, 'set STAGING_RUN_MUTATIONS=true only on a disposable staging customer account', true)
  }
} else if (requireFull) {
  record('authenticated checks', false, 'full acceptance requires authenticated staging credentials')
}

const failed = results.filter((result) => result.status === 'failed')
const skipped = results.filter((result) => result.status === 'skipped')
console.log(JSON.stringify({ summary: { passed: results.length - failed.length - skipped.length, failed: failed.length, skipped: skipped.length }, results }, null, 2))
if (failed.length || (requireFull && skipped.length)) process.exitCode = 1
