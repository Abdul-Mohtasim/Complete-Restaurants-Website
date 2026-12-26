export type Product = {
  id: string
  name: string
  description: string
  price: number
  category: string
  categoryLabel: string
  image: string
  prepMinutes: number
  vegetarian: boolean
  featured: boolean
  accent: string
}

export type RestaurantMeta = {
  name: string
  currency: string
  city: string
  serviceNote: string
}

export type AuthUser = {
  id: string
  email: string
  firstName: string
  lastName: string
  roles: string[]
}

type AuthInput = {
  email: string
  password: string
}

type RegisterInput = AuthInput & {
  firstName: string
  lastName: string
}

type AuthResponse = {
  data: {
    user: AuthUser
    accessToken: string
  }
}

export type CartLine = Product & {
  cartItemId: string
  quantity: number
  specialNotes?: string
}

export type CartSnapshot = {
  items: CartLine[]
  subtotal: string
  currency: string
}

export type CheckoutAddress = {
  label: string
  recipientName: string
  phone: string
  city: string
  area: string
  street: string
  building?: string
  instructions?: string
}

export type SavedAddress = CheckoutAddress & {
  id: string
  isDefault: boolean
}

export type CheckoutInput = {
  orderType: 'delivery' | 'pickup'
  paymentMethod: 'cash' | 'restaurant' | 'card'
  address?: CheckoutAddress
  addressId?: string
  customerNote?: string
}

export type OrderConfirmation = {
  orderNumber: string
  status: string
  orderType: 'delivery' | 'pickup'
  paymentMethod: 'cash' | 'restaurant' | 'card'
  currency: string
  subtotal: string
  taxTotal: string
  deliveryFee: string
  total: string
  createdAt: string
}

export type PaymentIntent = {
  paymentId: string
  provider: string
  providerPaymentId: string | null
  checkoutUrl: string | null
  paymentStatus: string
  amount: string
  currency: string
  order: OrderConfirmation
}

export type CustomerOrderSummary = {
  orderNumber: string
  status: string
  type: 'DELIVERY' | 'PICKUP'
  total: string
  currency: string
  createdAt: string
  items: Array<{ productName: string; quantity: number }>
}

export type CustomerOrderDetail = OrderConfirmation & {
  items: Array<{ productName: string; quantity: number; unitPrice: string; lineTotal: string }>
  statusEvents: Array<{ id: string; from: string | null; to: string; note: string | null; createdAt: string }>
  payment: { provider: string; status: string; amount: string; currency: string } | null
  delivery: { status: string; assignedAt: string; pickedUpAt: string | null; deliveredAt: string | null } | null
}

export type NotificationRecord = {
  id: string
  type: string
  title: string
  body: string
  readAt: string | null
  createdAt: string
}

export type StaffOrder = {
  id: string
  orderNumber: string
  type: 'delivery' | 'pickup'
  status: string
  paymentMethod: string
  subtotal: string
  taxTotal: string
  deliveryFee: string
  total: string
  currency: string
  customerNote: string | null
  createdAt: string
  updatedAt: string
  customer: { id: string; firstName: string; lastName: string; email: string; phone: string | null }
  address: (CheckoutAddress & { id: string }) | null
  items: Array<{ id: string; productName: string; quantity: number; unitPrice: string; lineTotal: string; specialNotes: string | null }>
  payment: { provider: string; status: string; amount: string; currency: string } | null
  deliveryAssignment: { id: string; status: string; assignedAt: string; pickedUpAt: string | null; deliveredAt: string | null; staff: { id: string; firstName: string; lastName: string; phone: string | null } } | null
  statusEvents: Array<{ id: string; from: string | null; to: string; note: string | null; createdAt: string }>
}

export type DeliveryAssignment = {
  id: string
  status: string
  assignedAt: string
  pickedUpAt: string | null
  deliveredAt: string | null
  order: { id: string; orderNumber: string; status: string; type: string; address: CheckoutAddress | null; user: { id: string; firstName: string; lastName: string; phone: string | null } }
  staff: { id: string; firstName: string; lastName: string; email: string; phone: string | null }
}

export type StaffTeamMember = {
  id: string
  firstName: string
  lastName: string
  email: string
  phone: string | null
  status: string
  roles: string[]
  deliveryStaff: { id: string; isActive: boolean; vehicleNote: string | null } | null
}

export type StaffInvite = {
  id: string
  email: string
  firstName: string
  lastName: string
  role: string
  expiresAt: string
  inviteToken: string
  inviteUrl: string
}

export type StaffCatalogProduct = {
  id: string
  restaurantId: string
  categoryId: string
  name: string
  slug: string
  description: string
  price: string
  discountedPrice: string | null
  ingredients: string[]
  allergens: string[]
  imageUrl: string | null
  prepMinutes: number
  isVegetarian: boolean
  isAvailable: boolean
  isFeatured: boolean
  isPopular: boolean
  category: { id: string; name: string }
}

export type StaffCatalog = {
  categories: Array<{ id: string; name: string; slug: string; sortOrder: number; isVisible: boolean }>
  products: StaffCatalogProduct[]
}

type ApiError = {
  error?: string
}

const API_BASE = import.meta.env.VITE_API_URL ?? '/api/v1'
let accessToken: string | null = null

export function getAccessToken() {
  return accessToken
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers)
  headers.set('Accept', 'application/json')
  if (accessToken && !headers.has('Authorization')) headers.set('Authorization', `Bearer ${accessToken}`)
  if (options.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json')
  const response = await fetch(`${API_BASE}${path}`, { ...options, headers, credentials: 'include' })
  const text = await response.text()
  const body = text ? JSON.parse(text) as T & ApiError : undefined
  if (!response.ok) throw new Error(body?.error ?? 'Something went wrong. Please try again.')
  return body as T
}

export async function getCatalog(): Promise<{ products: Product[]; meta: RestaurantMeta }> {
  return request<{ products: Product[]; meta: RestaurantMeta }>('/catalog')
}

export async function getCart(): Promise<CartSnapshot> {
  const response = await request<{ data: CartSnapshot }>('/cart')
  return response.data
}

export async function addCartItem(productId: string, quantity = 1, specialNotes?: string): Promise<CartSnapshot> {
  const response = await request<{ data: CartSnapshot }>('/cart/items', {
    method: 'POST',
    body: JSON.stringify({ productId, quantity, specialNotes }),
  })
  return response.data
}

export async function updateCartItem(cartItemId: string, quantity: number): Promise<CartSnapshot> {
  const response = await request<{ data: CartSnapshot }>(`/cart/items/${cartItemId}`, {
    method: 'PATCH',
    body: JSON.stringify({ quantity }),
  })
  return response.data
}

export async function removeCartItem(cartItemId: string): Promise<CartSnapshot> {
  const response = await request<{ data: CartSnapshot }>(`/cart/items/${cartItemId}`, { method: 'DELETE' })
  return response.data
}

export async function mergeCart(): Promise<CartSnapshot> {
  const response = await request<{ data: CartSnapshot }>('/cart/merge', { method: 'POST', body: JSON.stringify({}) })
  return response.data
}

export async function getAddresses(): Promise<SavedAddress[]> {
  const response = await request<{ data: SavedAddress[] }>('/addresses')
  return response.data
}

export async function createOrder(input: CheckoutInput): Promise<OrderConfirmation> {
  const response = await request<{ data: OrderConfirmation }>('/orders', {
    method: 'POST',
    body: JSON.stringify(input),
  })
  return response.data
}

export async function createPaymentIntent(input: CheckoutInput & { idempotencyKey: string }): Promise<PaymentIntent> {
  const response = await request<{ data: PaymentIntent }>('/payments/intents', {
    method: 'POST',
    body: JSON.stringify(input),
  })
  return response.data
}

export async function completeSandboxPayment(paymentId: string): Promise<PaymentIntent & { duplicate: boolean }> {
  const response = await request<{ data: PaymentIntent & { duplicate: boolean } }>(`/payments/${paymentId}/sandbox/complete`, { method: 'POST' })
  return response.data
}

export async function getPayment(paymentId: string): Promise<PaymentIntent> {
  const response = await request<{ data: PaymentIntent }>(`/payments/${paymentId}`)
  return response.data
}

export async function getOrders(): Promise<CustomerOrderSummary[]> {
  const response = await request<{ data: CustomerOrderSummary[] }>('/orders')
  return response.data
}

export async function getOrder(orderNumber: string): Promise<CustomerOrderDetail> {
  const response = await request<{ data: CustomerOrderDetail }>(`/orders/${encodeURIComponent(orderNumber)}`)
  return response.data
}

export async function getNotifications(unreadOnly = false): Promise<NotificationRecord[]> {
  const response = await request<{ data: NotificationRecord[] }>(`/notifications${unreadOnly ? '?unreadOnly=true' : ''}`)
  return response.data
}

export async function markNotificationRead(notificationId: string): Promise<NotificationRecord> {
  const response = await request<{ data: NotificationRecord }>(`/notifications/${notificationId}/read`, { method: 'PATCH' })
  return response.data
}

export async function markAllNotificationsRead(): Promise<{ updated: number }> {
  const response = await request<{ data: { updated: number } }>('/notifications/read-all', { method: 'POST' })
  return response.data
}

export async function getStaffOrders(status?: string): Promise<StaffOrder[]> {
  const query = status ? `?status=${encodeURIComponent(status)}` : ''
  const response = await request<{ data: StaffOrder[] }>(`/staff/orders${query}`)
  return response.data
}

export async function getStaffOrder(orderId: string): Promise<StaffOrder> {
  const response = await request<{ data: StaffOrder }>(`/staff/orders/${orderId}`)
  return response.data
}

export async function updateStaffOrderStatus(orderId: string, status: string, note?: string): Promise<StaffOrder> {
  const response = await request<{ data: StaffOrder }>(`/staff/orders/${orderId}/status`, { method: 'PATCH', body: JSON.stringify({ status, note }) })
  return response.data
}

export async function getDeliveryAssignments(): Promise<DeliveryAssignment[]> {
  const response = await request<{ data: DeliveryAssignment[] }>('/staff/delivery/assignments')
  return response.data
}

export async function createDeliveryAssignment(orderId: string, staffUserId: string): Promise<DeliveryAssignment> {
  const response = await request<{ data: DeliveryAssignment }>('/staff/delivery/assignments', { method: 'POST', body: JSON.stringify({ orderId, staffUserId }) })
  return response.data
}

export async function updateDeliveryAssignment(assignmentId: string, status: string, note?: string): Promise<DeliveryAssignment> {
  const response = await request<{ data: DeliveryAssignment }>(`/staff/delivery/assignments/${assignmentId}`, { method: 'PATCH', body: JSON.stringify({ status, note }) })
  return response.data
}

export async function getStaffTeam(): Promise<StaffTeamMember[]> {
  const response = await request<{ data: StaffTeamMember[] }>('/staff/team')
  return response.data
}

export async function createStaffInvite(input: { email: string; firstName: string; lastName: string; role: 'KITCHEN' | 'DELIVERY' | 'SUPPORT'; expiresInHours?: number }): Promise<StaffInvite> {
  const response = await request<{ data: StaffInvite }>('/staff/invites', { method: 'POST', body: JSON.stringify(input) })
  return response.data
}

export async function updateStaffMember(userId: string, input: { roles: string[]; status: 'ACTIVE' | 'SUSPENDED' }): Promise<StaffTeamMember> {
  const response = await request<{ data: StaffTeamMember }>(`/staff/team/${userId}`, { method: 'PATCH', body: JSON.stringify(input) })
  return response.data
}

export async function getStaffCatalog(): Promise<StaffCatalog> {
  const response = await request<{ data: StaffCatalog }>('/staff/catalog')
  return response.data
}

export async function createStaffProduct(input: { categoryId: string; name: string; slug: string; description: string; price: number; prepMinutes: number }): Promise<StaffCatalogProduct> {
  const response = await request<{ data: StaffCatalogProduct }>('/staff/catalog/products', { method: 'POST', body: JSON.stringify(input) })
  return response.data
}

export async function updateStaffProduct(productId: string, input: { name?: string; description?: string; categoryId?: string; slug?: string; price?: number; discountedPrice?: number | null; prepMinutes?: number; isAvailable?: boolean; isFeatured?: boolean; isPopular?: boolean; isVegetarian?: boolean; ingredients?: string[]; allergens?: string[]; imageUrl?: string | null }): Promise<StaffCatalog['products'][number]> {
  const response = await request<{ data: StaffCatalog['products'][number] }>(`/staff/catalog/products/${productId}`, { method: 'PATCH', body: JSON.stringify(input) })
  return response.data
}

function saveAuth(response: AuthResponse) {
  accessToken = response.data.accessToken
  return response.data.user
}

export async function acceptStaffInvite(token: string, password: string): Promise<AuthUser> {
  const response = await request<AuthResponse>('/auth/staff-invites/accept', { method: 'POST', body: JSON.stringify({ token, password }) })
  return saveAuth(response)
}

export async function registerCustomer(input: RegisterInput): Promise<AuthUser> {
  const response = await request<AuthResponse>('/auth/register', { method: 'POST', body: JSON.stringify(input) })
  return saveAuth(response)
}

export async function loginCustomer(input: AuthInput): Promise<AuthUser> {
  const response = await request<AuthResponse>('/auth/login', { method: 'POST', body: JSON.stringify(input) })
  return saveAuth(response)
}

export async function refreshCustomerSession(): Promise<AuthUser> {
  const response = await request<AuthResponse>('/auth/refresh', { method: 'POST', body: JSON.stringify({}) })
  return saveAuth(response)
}

export async function getCurrentUser(): Promise<AuthUser> {
  if (!accessToken) throw new Error('No active customer session.')
  const response = await request<{ data: { user: AuthUser } }>('/auth/me', {
    headers: { Authorization: `Bearer ${accessToken}` },
  })
  return response.data.user
}

export async function logoutCustomer() {
  await request<void>('/auth/logout', { method: 'POST' })
  accessToken = null
}
