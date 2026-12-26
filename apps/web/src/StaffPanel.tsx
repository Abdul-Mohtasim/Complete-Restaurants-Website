import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { connectRealtime } from './realtime'
import {
  createDeliveryAssignment,
  createStaffInvite,
  createStaffProduct,
  getDeliveryAssignments,
  getStaffCatalog,
  getStaffOrders,
  getStaffTeam,
  updateDeliveryAssignment,
  updateStaffMember,
  updateStaffOrderStatus,
  updateStaffProduct,
  type DeliveryAssignment,
  type StaffCatalog,
  type StaffOrder,
  type StaffTeamMember,
} from './api'

type StaffPanelProps = {
  roles: string[]
  onClose: () => void
}

type StaffTab = 'orders' | 'delivery' | 'catalog' | 'team'

const orderLabels: Record<string, string> = {
  PENDING: 'Pending',
  CONFIRMED: 'Confirmed',
  PREPARING: 'Preparing',
  READY_FOR_PICKUP: 'Ready for pickup',
  OUT_FOR_DELIVERY: 'Out for delivery',
  DELIVERED: 'Delivered',
  CANCELLED: 'Cancelled',
  REFUND_REQUESTED: 'Refund requested',
  REFUNDED: 'Refunded',
}

const deliveryLabels: Record<string, string> = {
  ASSIGNED: 'Assigned',
  ACCEPTED: 'Accepted',
  PICKED_UP: 'Picked up',
  OUT_FOR_DELIVERY: 'Out for delivery',
  DELIVERED: 'Delivered',
  FAILED: 'Failed',
}

function label(value: string, labels: Record<string, string>) {
  return labels[value] ?? value.replaceAll('_', ' ').toLowerCase()
}

function nextOrderStatus(order: StaffOrder, roles: string[]) {
  if (roles.includes('KITCHEN') && !roles.includes('ADMIN')) {
    if (order.status === 'CONFIRMED') return 'PREPARING'
    if (order.status === 'PREPARING') return 'READY_FOR_PICKUP'
  }
  if (roles.includes('DELIVERY') && !roles.includes('ADMIN')) {
    if (order.status === 'READY_FOR_PICKUP') return 'OUT_FOR_DELIVERY'
    if (order.status === 'OUT_FOR_DELIVERY') return 'DELIVERED'
  }
  if (roles.includes('ADMIN')) {
    if (order.status === 'PENDING') return 'CONFIRMED'
    if (order.status === 'CONFIRMED') return 'PREPARING'
    if (order.status === 'PREPARING') return 'READY_FOR_PICKUP'
    if (order.status === 'READY_FOR_PICKUP') return order.type === 'delivery' ? 'OUT_FOR_DELIVERY' : 'DELIVERED'
    if (order.status === 'OUT_FOR_DELIVERY') return 'DELIVERED'
  }
  return null
}

function nextDeliveryStatus(status: string) {
  if (status === 'ASSIGNED') return 'ACCEPTED'
  if (status === 'ACCEPTED') return 'PICKED_UP'
  if (status === 'PICKED_UP') return 'OUT_FOR_DELIVERY'
  if (status === 'OUT_FOR_DELIVERY') return 'DELIVERED'
  return null
}

function formatMoney(value: string, currency: string) {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency, maximumFractionDigits: 0 }).format(Number(value))
}

export default function StaffPanel({ roles, onClose }: StaffPanelProps) {
  const [tab, setTab] = useState<StaffTab>('orders')
  const [orders, setOrders] = useState<StaffOrder[]>([])
  const [assignments, setAssignments] = useState<DeliveryAssignment[]>([])
  const [team, setTeam] = useState<StaffTeamMember[]>([])
  const [catalog, setCatalog] = useState<StaffCatalog | null>(null)
  const [filter, setFilter] = useState('')
  const [busyId, setBusyId] = useState('')
  const [editingProductId, setEditingProductId] = useState('')
  const [productDraft, setProductDraft] = useState({ name: '', price: '', discountedPrice: '', prepMinutes: '', isFeatured: false, isPopular: false })
  const [creatingProduct, setCreatingProduct] = useState(false)
  const [createDraft, setCreateDraft] = useState({ categoryId: '', name: '', slug: '', description: '', price: '', prepMinutes: '' })
  const [error, setError] = useState('')
  const [inviteDraft, setInviteDraft] = useState({ email: '', firstName: '', lastName: '', role: 'KITCHEN' as 'KITCHEN' | 'DELIVERY' | 'SUPPORT' })
  const [inviteResult, setInviteResult] = useState<{ inviteUrl: string; expiresAt: string; role: string } | null>(null)

  const isAdmin = roles.includes('ADMIN')
  const canDelivery = isAdmin || roles.includes('DELIVERY') || roles.includes('SUPPORT')
  const canCatalog = isAdmin

  const reload = useCallback(async () => {
    try {
      setError('')
      const [nextOrders, nextAssignments] = await Promise.all([
        getStaffOrders(),
        canDelivery ? getDeliveryAssignments() : Promise.resolve([]),
      ])
      setOrders(nextOrders)
      setAssignments(nextAssignments)
      if (isAdmin) {
        const [nextTeam, nextCatalog] = await Promise.all([getStaffTeam(), getStaffCatalog()])
        setTeam(nextTeam)
        setCatalog(nextCatalog)
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The staff workspace could not load.')
    }
  }, [canDelivery, isAdmin])

  useEffect(() => {
    void reload()
    const disconnect = connectRealtime({
      onOrderUpdated: () => void reload(),
      onDeliveryUpdated: () => void reload(),
      onNotification: () => void reload(),
    })
    const timer = window.setInterval(() => void reload(), 15000)
    return () => {
      disconnect()
      window.clearInterval(timer)
    }
  }, [reload])

  const visibleOrders = useMemo(() => orders.filter((order) => !filter || order.status === filter), [filter, orders])
  const deliveryStaff = team.filter((member) => member.deliveryStaff?.isActive)

  async function changeOrderStatus(order: StaffOrder, status: string) {
    setBusyId(order.id)
    try {
      const updated = await updateStaffOrderStatus(order.id, status)
      setOrders((current) => current.map((item) => item.id === updated.id ? updated : item))
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The order status could not be updated.')
    } finally {
      setBusyId('')
    }
  }

  async function changeDeliveryStatus(assignment: DeliveryAssignment, status: string) {
    setBusyId(assignment.id)
    try {
      const updated = await updateDeliveryAssignment(assignment.id, status)
      setAssignments((current) => current.map((item) => item.id === updated.id ? updated : item))
      await reload()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The delivery status could not be updated.')
    } finally {
      setBusyId('')
    }
  }

  async function assignOrder(order: StaffOrder, staffUserId: string) {
    if (!staffUserId) return
    setBusyId(order.id)
    try {
      await createDeliveryAssignment(order.id, staffUserId)
      await reload()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The delivery assignment could not be created.')
    } finally {
      setBusyId('')
    }
  }

  async function inviteStaff(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusyId('invite')
    setError('')
    try {
      const result = await createStaffInvite(inviteDraft)
      setInviteResult({ inviteUrl: result.inviteUrl, expiresAt: result.expiresAt, role: result.role })
      setInviteDraft({ email: '', firstName: '', lastName: '', role: 'KITCHEN' })
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The staff invite could not be created.')
    } finally {
      setBusyId('')
    }
  }

  async function changeMemberStatus(member: StaffTeamMember, status: 'ACTIVE' | 'SUSPENDED') {
    setBusyId(member.id)
    try {
      const updated = await updateStaffMember(member.id, { roles: member.roles.filter((role) => ['KITCHEN', 'DELIVERY', 'SUPPORT'].includes(role)), status })
      setTeam((current) => current.map((item) => item.id === updated.id ? updated : item))
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The staff account status could not be updated.')
    } finally {
      setBusyId('')
    }
  }

  async function toggleMemberRole(member: StaffTeamMember, role: 'KITCHEN' | 'DELIVERY' | 'SUPPORT') {
    const currentRoles = member.roles.filter((item): item is 'KITCHEN' | 'DELIVERY' | 'SUPPORT' => ['KITCHEN', 'DELIVERY', 'SUPPORT'].includes(item))
    const roles = currentRoles.includes(role) ? currentRoles.filter((item) => item !== role) : [...currentRoles, role]
    if (roles.length === 0) {
      setError('Keep at least one operational role on every staff account.')
      return
    }
    setBusyId(member.id)
    try {
      const updated = await updateStaffMember(member.id, { roles, status: member.status === 'ACTIVE' ? 'ACTIVE' : 'SUSPENDED' })
      setTeam((current) => current.map((item) => item.id === updated.id ? updated : item))
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The staff roles could not be updated.')
    } finally {
      setBusyId('')
    }
  }

  async function toggleAvailability(productId: string, isAvailable: boolean) {
    setBusyId(productId)
    try {
      const updated = await updateStaffProduct(productId, { isAvailable: !isAvailable })
      setCatalog((current) => current ? { ...current, products: current.products.map((item) => item.id === updated.id ? { ...item, ...updated } : item) } : current)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Product availability could not be updated.')
    } finally {
      setBusyId('')
    }
  }

  function startEditProduct(product: StaffCatalog['products'][number]) {
    setEditingProductId(product.id)
    setProductDraft({ name: product.name, price: product.price, discountedPrice: product.discountedPrice ?? '', prepMinutes: String(product.prepMinutes), isFeatured: product.isFeatured, isPopular: product.isPopular })
  }

  async function saveProduct() {
    if (!editingProductId) return
    const price = Number(productDraft.price)
    const prepMinutes = Number(productDraft.prepMinutes)
    const discountedPrice = productDraft.discountedPrice.trim() ? Number(productDraft.discountedPrice) : null
    if (!productDraft.name.trim() || !Number.isFinite(price) || price < 0 || (discountedPrice !== null && (!Number.isFinite(discountedPrice) || discountedPrice < 0)) || !Number.isInteger(prepMinutes) || prepMinutes < 1) {
      setError('Enter a valid name, price, discount, and preparation time.')
      return
    }
    setBusyId(editingProductId)
    try {
      const updated = await updateStaffProduct(editingProductId, { name: productDraft.name.trim(), price, discountedPrice, prepMinutes, isFeatured: productDraft.isFeatured, isPopular: productDraft.isPopular })
      setCatalog((current) => current ? { ...current, products: current.products.map((item) => item.id === updated.id ? { ...item, ...updated } : item) } : current)
      setEditingProductId('')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Product changes could not be saved.')
    } finally {
      setBusyId('')
    }
  }

  async function saveNewProduct() {
    const price = Number(createDraft.price)
    const prepMinutes = Number(createDraft.prepMinutes)
    if (!createDraft.categoryId || !createDraft.name.trim() || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(createDraft.slug) || !createDraft.description.trim() || !Number.isFinite(price) || price < 0 || !Number.isInteger(prepMinutes) || prepMinutes < 1) {
      setError('Enter a valid category, name, slug, description, price, and preparation time.')
      return
    }
    setBusyId('new-product')
    try {
      const created = await createStaffProduct({ categoryId: createDraft.categoryId, name: createDraft.name.trim(), slug: createDraft.slug, description: createDraft.description.trim(), price, prepMinutes })
      setCatalog((current) => current ? { ...current, products: [created, ...current.products] } : current)
      setCreatingProduct(false)
      setCreateDraft({ categoryId: '', name: '', slug: '', description: '', price: '', prepMinutes: '' })
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The new product could not be created.')
    } finally {
      setBusyId('')
    }
  }

  return <div className="checkout-overlay" onClick={onClose}>
    <section className="checkout-modal staff-workspace" role="dialog" aria-modal="true" aria-labelledby="staff-title" onClick={(event) => event.stopPropagation()}>
      <div className="checkout-modal__head">
        <div><p className="kicker"><span className="kicker-line" /> Operations</p><h2 id="staff-title">The pass, live.</h2></div>
        <button type="button" className="close-button" onClick={onClose} aria-label="Close staff workspace">×</button>
      </div>
      <div className="staff-tabs" role="tablist" aria-label="Staff workspace sections">
        <button type="button" className={tab === 'orders' ? 'is-active' : ''} onClick={() => setTab('orders')}>Order queue</button>
        {canDelivery && <button type="button" className={tab === 'delivery' ? 'is-active' : ''} onClick={() => setTab('delivery')}>Delivery</button>}
        {canCatalog && <button type="button" className={tab === 'catalog' ? 'is-active' : ''} onClick={() => setTab('catalog')}>Catalog</button>}
        {isAdmin && <button type="button" className={tab === 'team' ? 'is-active' : ''} onClick={() => setTab('team')}>Team</button>}
      </div>
      {error && <p className="checkout-error" role="alert">{error}</p>}
      {tab === 'orders' && <>
        <div className="staff-toolbar"><select value={filter} onChange={(event) => setFilter(event.target.value)} aria-label="Filter orders"><option value="">All statuses</option>{Object.entries(orderLabels).map(([value, text]) => <option key={value} value={value}>{text}</option>)}</select><button type="button" className="text-link" onClick={() => void reload()}>Refresh</button></div>
        <div className="staff-list">{visibleOrders.length === 0 ? <p className="menu-state">No orders match this queue.</p> : visibleOrders.map((order) => {
          const next = nextOrderStatus(order, roles)
          return <article className="staff-order-card" key={order.id}>
            <div className="staff-order-card__head"><div><strong>{order.orderNumber}</strong><span>{order.customer.firstName} {order.customer.lastName} · {order.type}</span></div><b className={`staff-status staff-status--${order.status.toLowerCase()}`}>{label(order.status, orderLabels)}</b></div>
            <div className="staff-order-card__items">{order.items.map((item) => <span key={item.id}>{item.quantity} × {item.productName}</span>)}</div>
            {order.customerNote && <p className="staff-note">{order.customerNote}</p>}
            <div className="staff-order-card__foot"><span>{formatMoney(order.total, order.currency)} · {new Date(order.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>{next && <button type="button" className="button button--dark" onClick={() => void changeOrderStatus(order, next)} disabled={busyId === order.id}>{busyId === order.id ? 'Saving…' : `Move to ${label(next, orderLabels)}`}</button>}</div>
          </article>
        })}</div>
      </>}
      {tab === 'delivery' && <div className="staff-list">{isAdmin && orders.filter((order) => order.type === 'delivery' && !order.deliveryAssignment && !['DELIVERED', 'CANCELLED'].includes(order.status)).map((order) => <article className="staff-order-card" key={order.id}><div className="staff-order-card__head"><div><strong>{order.orderNumber}</strong><span>{order.customer.firstName} {order.customer.lastName}</span></div><b>{label(order.status, orderLabels)}</b></div><select defaultValue="" onChange={(event) => void assignOrder(order, event.target.value)} disabled={busyId === order.id}><option value="">Assign delivery staff…</option>{deliveryStaff.map((member) => <option key={member.id} value={member.id}>{member.firstName} {member.lastName}</option>)}</select></article>)}{assignments.length === 0 ? <p className="menu-state">No delivery assignments yet.</p> : assignments.map((assignment) => { const next = nextDeliveryStatus(assignment.status); return <article className="staff-order-card" key={assignment.id}><div className="staff-order-card__head"><div><strong>{assignment.order.orderNumber}</strong><span>{assignment.order.user.firstName} {assignment.order.user.lastName} · {assignment.staff.firstName} {assignment.staff.lastName}</span></div><b className={`staff-status staff-status--${assignment.status.toLowerCase()}`}>{label(assignment.status, deliveryLabels)}</b></div><p>{assignment.order.address ? `${assignment.order.address.street}, ${assignment.order.address.area}, ${assignment.order.address.city}` : 'Pickup order'}</p>{next && <button type="button" className="button button--dark" onClick={() => void changeDeliveryStatus(assignment, next)} disabled={busyId === assignment.id}>{busyId === assignment.id ? 'Saving…' : `Move to ${label(next, deliveryLabels)}`}</button>}</article> })}</div>}
      {tab === 'team' && <div className="staff-list"><form className="staff-product-editor staff-product-create-form" onSubmit={(event) => void inviteStaff(event)}><h3>Invite a staff member</h3><div className="staff-product-editor__row"><label>First name<input required value={inviteDraft.firstName} onChange={(event) => setInviteDraft((current) => ({ ...current, firstName: event.target.value }))} /></label><label>Last name<input required value={inviteDraft.lastName} onChange={(event) => setInviteDraft((current) => ({ ...current, lastName: event.target.value }))} /></label></div><div className="staff-product-editor__row"><label>Email<input required type="email" value={inviteDraft.email} onChange={(event) => setInviteDraft((current) => ({ ...current, email: event.target.value }))} /></label><label>Role<select value={inviteDraft.role} onChange={(event) => setInviteDraft((current) => ({ ...current, role: event.target.value as 'KITCHEN' | 'DELIVERY' | 'SUPPORT' }))}><option value="KITCHEN">Kitchen</option><option value="DELIVERY">Delivery</option><option value="SUPPORT">Support</option></select></label></div><button type="submit" className="button button--dark" disabled={busyId === 'invite'}>{busyId === 'invite' ? 'Creating invite…' : 'Create secure invite'}</button></form>{inviteResult && <div className="staff-invite-result"><strong>Share this one-time invite securely</strong><input readOnly value={inviteResult.inviteUrl} onFocus={(event) => event.currentTarget.select()} /><small>{inviteResult.role} access expires {new Date(inviteResult.expiresAt).toLocaleString()}.</small></div>}{team.map((member) => <article className="staff-order-card staff-team-card" key={member.id}><div className="staff-team-card__identity"><div><strong>{member.firstName} {member.lastName}</strong><span>{member.email}</span></div><b className={member.status === 'ACTIVE' ? 'staff-status staff-status--delivered' : 'staff-status staff-status--cancelled'}>{member.status}</b></div>{member.roles.includes('ADMIN') ? <p className="staff-note">Administrator account</p> : <><div className="staff-team-card__roles">{(['KITCHEN', 'DELIVERY', 'SUPPORT'] as const).map((role) => <label key={role}><input type="checkbox" checked={member.roles.includes(role)} disabled={busyId === member.id} onChange={() => void toggleMemberRole(member, role)} /> {role}</label>)}</div><button type="button" className="button button--dark" onClick={() => void changeMemberStatus(member, member.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE')} disabled={busyId === member.id}>{busyId === member.id ? 'Saving…' : member.status === 'ACTIVE' ? 'Suspend account' : 'Reactivate account'}</button></>}</article>)}</div>}
      {tab === 'catalog' && catalog && <div className="staff-list"><div className="staff-product-create"><button type="button" className="button button--dark" onClick={() => setCreatingProduct((current) => !current)}>{creatingProduct ? 'Close new product' : 'Add product'}</button></div>{creatingProduct && <form className="staff-product-editor staff-product-create-form" onSubmit={(event) => { event.preventDefault(); void saveNewProduct() }}><div className="staff-product-editor__row"><label>Category<select required value={createDraft.categoryId} onChange={(event) => setCreateDraft((current) => ({ ...current, categoryId: event.target.value }))}><option value="">Choose category</option>{catalog.categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label><label>Name<input required value={createDraft.name} onChange={(event) => setCreateDraft((current) => ({ ...current, name: event.target.value }))} /></label><label>Slug<input required placeholder="coal-side-rigatoni" value={createDraft.slug} onChange={(event) => setCreateDraft((current) => ({ ...current, slug: event.target.value }))} /></label></div><label>Description<textarea required value={createDraft.description} onChange={(event) => setCreateDraft((current) => ({ ...current, description: event.target.value }))} /></label><div className="staff-product-editor__row"><label>Price<input required type="number" min="0" step="0.01" value={createDraft.price} onChange={(event) => setCreateDraft((current) => ({ ...current, price: event.target.value }))} /></label><label>Prep minutes<input required type="number" min="1" max="240" value={createDraft.prepMinutes} onChange={(event) => setCreateDraft((current) => ({ ...current, prepMinutes: event.target.value }))} /></label></div><div className="staff-product-actions"><button type="submit" className="button button--dark" disabled={busyId === 'new-product'}>{busyId === 'new-product' ? 'Creating…' : 'Create product'}</button><button type="button" className="text-link" onClick={() => setCreatingProduct(false)}>Cancel</button></div></form>}{catalog.products.map((product) => <article className="staff-order-card" key={product.id}><div className="staff-order-card__head"><div><strong>{product.name}</strong><span>{product.category.name} · {formatMoney(product.price, 'PKR')}</span></div><b className={product.isAvailable ? 'staff-status staff-status--delivered' : 'staff-status staff-status--cancelled'}>{product.isAvailable ? 'Available' : 'Hidden'}</b></div><div className="staff-product-actions"><button type="button" className="button button--dark" onClick={() => void toggleAvailability(product.id, product.isAvailable)} disabled={busyId === product.id}>{busyId === product.id ? 'Saving…' : product.isAvailable ? 'Hide from menu' : 'Publish to menu'}</button><button type="button" className="text-link" onClick={() => startEditProduct(product)}>{editingProductId === product.id ? 'Editing' : 'Edit product'}</button></div>{editingProductId === product.id && <form className="staff-product-editor" onSubmit={(event) => { event.preventDefault(); void saveProduct() }}><label>Name<input value={productDraft.name} onChange={(event) => setProductDraft((current) => ({ ...current, name: event.target.value }))} /></label><div className="staff-product-editor__row"><label>Price<input type="number" min="0" step="0.01" value={productDraft.price} onChange={(event) => setProductDraft((current) => ({ ...current, price: event.target.value }))} /></label><label>Discounted price<input type="number" min="0" step="0.01" placeholder="None" value={productDraft.discountedPrice} onChange={(event) => setProductDraft((current) => ({ ...current, discountedPrice: event.target.value }))} /></label><label>Prep minutes<input type="number" min="1" max="240" value={productDraft.prepMinutes} onChange={(event) => setProductDraft((current) => ({ ...current, prepMinutes: event.target.value }))} /></label></div><div className="staff-product-editor__checks"><label><input type="checkbox" checked={productDraft.isFeatured} onChange={(event) => setProductDraft((current) => ({ ...current, isFeatured: event.target.checked }))} /> Featured</label><label><input type="checkbox" checked={productDraft.isPopular} onChange={(event) => setProductDraft((current) => ({ ...current, isPopular: event.target.checked }))} /> Popular</label></div><div className="staff-product-actions"><button type="submit" className="button button--dark" disabled={busyId === product.id}>{busyId === product.id ? 'Saving…' : 'Save changes'}</button><button type="button" className="text-link" onClick={() => setEditingProductId('')}>Cancel</button></div></form>}</article>)}</div>}
    </section>
  </div>
}
