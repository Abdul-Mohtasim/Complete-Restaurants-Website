import { useEffect, useMemo, useState, type FormEvent } from 'react'
import {
  ArrowUpRight,
  Bell,
  Check,
  ChefHat,
  ChevronRight,
  Clock3,
  Flame,
  MapPin,
  Minus,
  Plus,
  Search,
  ShoppingBag,
  Sparkles,
  UserRound,
  X,
} from 'lucide-react'
import {
  acceptStaffInvite,
  addCartItem,
  completeSandboxPayment,
  createOrder,
  createPaymentIntent,
  getAddresses,
  getCart,
  getCatalog,
  getNotifications,
  getOrder,
  getOrders,
  getPayment,
  loginCustomer,
  logoutCustomer,
  markAllNotificationsRead,
  markNotificationRead,
  mergeCart,
  refreshCustomerSession,
  registerCustomer,
  removeCartItem,
  updateCartItem,
  type AuthUser,
  type CustomerOrderDetail,
  type CustomerOrderSummary,
  type NotificationRecord,
  type CartLine as ApiCartLine,
  type CartSnapshot,
  type CheckoutAddress,
  type OrderConfirmation,
  type PaymentIntent,
  type Product,
  type RestaurantMeta,
  type SavedAddress,
} from './api'
import StaffPanel from './StaffPanel'
import { connectRealtime } from './realtime'

type CartLine = ApiCartLine
type AuthMode = 'login' | 'register'
type PaymentMethod = 'cash' | 'restaurant' | 'card'

const fallbackMeta: RestaurantMeta = {
  name: 'Ember & Grain',
  currency: 'PKR',
  city: 'Old Town',
  serviceNote: 'Pickup and delivery from 11:30 until late',
}

function money(value: number, currency: string) {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency, maximumFractionDigits: 0 }).format(value)
}

function App() {
  const [menu, setMenu] = useState<Product[]>([])
  const [meta, setMeta] = useState<RestaurantMeta>(fallbackMeta)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [activeCategory, setActiveCategory] = useState('All')
  const [search, setSearch] = useState('')
  const [cart, setCart] = useState<CartLine[]>([])
  const [cartSubtotal, setCartSubtotal] = useState(0)
  const [cartOpen, setCartOpen] = useState(false)
  const [notice, setNotice] = useState('')
  const [user, setUser] = useState<AuthUser | null>(null)
  const [authOpen, setAuthOpen] = useState(false)
  const [authMode, setAuthMode] = useState<AuthMode>('login')
  const [authBusy, setAuthBusy] = useState(false)
  const [authError, setAuthError] = useState('')
  const [authForm, setAuthForm] = useState({ email: '', password: '', firstName: '', lastName: '' })
  const [checkoutOpen, setCheckoutOpen] = useState(false)
  const [checkoutBusy, setCheckoutBusy] = useState(false)
  const [checkoutError, setCheckoutError] = useState('')
  const [orderType, setOrderType] = useState<'delivery' | 'pickup'>('delivery')
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash')
  const [savedAddresses, setSavedAddresses] = useState<SavedAddress[]>([])
  const [checkoutForm, setCheckoutForm] = useState<CheckoutAddress>({ label: 'Home', recipientName: '', phone: '', city: 'Old Town', area: 'Old Town', street: '', building: '', instructions: '' })
  const [customerNote, setCustomerNote] = useState('')
  const [pendingPayment, setPendingPayment] = useState<PaymentIntent | null>(null)
  const [confirmedOrder, setConfirmedOrder] = useState<OrderConfirmation | null>(null)
  const [orderHistory, setOrderHistory] = useState<CustomerOrderSummary[]>([])
  const [selectedOrder, setSelectedOrder] = useState<CustomerOrderDetail | null>(null)
  const [notifications, setNotifications] = useState<NotificationRecord[]>([])
  const [staffOpen, setStaffOpen] = useState(false)
  const [staffInviteToken, setStaffInviteToken] = useState(() => new URLSearchParams(window.location.search).get('staff_invite') ?? '')
  const [staffInvitePassword, setStaffInvitePassword] = useState('')
  const [staffInviteBusy, setStaffInviteBusy] = useState(false)
  const [staffInviteError, setStaffInviteError] = useState('')

  useEffect(() => {
    getCatalog()
      .then((result) => {
        setMenu(result.products)
        setMeta(result.meta)
      })
      .catch((error: Error) => setLoadError(error.message))
      .finally(() => setLoading(false))
  }, [])

  useEffect(() => {
    let active = true
    async function restoreCartAndSession() {
      try {
        const restoredUser = await refreshCustomerSession()
        if (active) setUser(restoredUser)
        try {
          const merged = await mergeCart()
          if (active) applyCartSnapshot(merged)
        } catch {
          // A missing guest cart should not prevent the customer session from restoring.
        }
      } catch {
        // A visitor without a refresh cookie is an expected guest session.
      }
      try {
        const snapshot = await getCart()
        if (active) applyCartSnapshot(snapshot)
      } catch {
        if (active) setNotice('Your bag is temporarily unavailable.')
      }
    }
    void restoreCartAndSession()
    return () => { active = false }
  }, [])

  useEffect(() => {
    if (!user) return
    const paymentId = new URLSearchParams(window.location.search).get('payment_id')
    if (!paymentId) return
    let active = true
    const cancelled = window.location.pathname.endsWith('/cancel')
    void getPayment(paymentId)
      .then((payment) => {
        if (!active) return
        if (payment.paymentStatus === 'PAID' || payment.order.status === 'CONFIRMED') {
          setConfirmedOrder(payment.order)
          setCart([])
          setCartSubtotal(0)
        } else {
          setNotice(cancelled ? 'Payment was cancelled. Your bag is still saved.' : 'Payment is still being confirmed. Refresh shortly if needed.')
        }
        window.history.replaceState({}, '', '/')
      })
      .catch(() => {
        if (active) setNotice('We could not retrieve the payment status yet.')
      })
    return () => { active = false }
  }, [user])

  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(''), 3200)
    return () => window.clearTimeout(timer)
  }, [notice])

  useEffect(() => {
    if (!user) return
    const refreshOrders = () => {
      void getOrders().then(setOrderHistory).catch(() => undefined)
    }
    const refreshNotifications = () => {
      void getNotifications().then(setNotifications).catch(() => undefined)
    }
    const refreshSelectedOrder = (orderNumber: string) => {
      if (selectedOrder?.orderNumber !== orderNumber) return
      void getOrder(orderNumber).then(setSelectedOrder).catch(() => undefined)
    }
    const disconnect = connectRealtime({
      onOrderUpdated: (event) => {
        refreshOrders()
        refreshSelectedOrder(event.orderNumber)
      },
      onDeliveryUpdated: (event) => refreshSelectedOrder(event.orderNumber),
      onNotification: refreshNotifications,
    })
    return disconnect
  }, [selectedOrder?.orderNumber, user])

  const categories = useMemo(() => ['All', ...Array.from(new Set(menu.map((item) => item.categoryLabel)))], [menu])
  const visibleMenu = useMemo(() => {
    const term = search.trim().toLowerCase()
    return menu.filter((item) => {
      const categoryMatch = activeCategory === 'All' || item.categoryLabel === activeCategory
      const searchMatch = !term || `${item.name} ${item.description}`.toLowerCase().includes(term)
      return categoryMatch && searchMatch
    })
  }, [activeCategory, menu, search])
  const cartCount = cart.reduce((sum, item) => sum + item.quantity, 0)
  const cartTotal = cartSubtotal
  const featured = menu.find((item) => item.featured) ?? menu[0]

  function scrollToMenu() {
    document.getElementById('menu')?.scrollIntoView({ behavior: 'smooth' })
  }

  function applyCartSnapshot(snapshot: CartSnapshot) {
    setCart(snapshot.items)
    setCartSubtotal(Number(snapshot.subtotal))
  }

  async function addToCart(product: Product) {
    try {
      applyCartSnapshot(await addCartItem(product.id))
      setNotice(`${product.name} added to your bag`)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Unable to add that dish right now.')
    }
  }

  async function updateQuantity(cartItemId: string, delta: number) {
    const item = cart.find((candidate) => candidate.cartItemId === cartItemId)
    if (!item) return
    try {
      const nextQuantity = item.quantity + delta
      const snapshot = nextQuantity <= 0
        ? await removeCartItem(cartItemId)
        : await updateCartItem(cartItemId, nextQuantity)
      applyCartSnapshot(snapshot)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Unable to update your bag right now.')
    }
  }

  async function openAccount() {
    setAuthError('')
    setAuthOpen(true)
    if (!user) return
    try {
      const [orders, nextNotifications] = await Promise.all([getOrders(), getNotifications()])
      setOrderHistory(orders)
      setNotifications(nextNotifications)
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : 'Your account details are temporarily unavailable.')
    }
  }

  function updateAuthField(field: keyof typeof authForm, value: string) {
    setAuthForm((current) => ({ ...current, [field]: value }))
  }

  async function handleAuthSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setAuthBusy(true)
    setAuthError('')
    try {
      const authenticatedUser = authMode === 'login'
        ? await loginCustomer({ email: authForm.email, password: authForm.password })
        : await registerCustomer(authForm)
      setUser(authenticatedUser)
      try {
        applyCartSnapshot(await mergeCart())
      } catch {
        // Authentication remains successful even if an empty guest cart has nothing to merge.
      }
      setAuthOpen(false)
      setAuthForm({ email: '', password: '', firstName: '', lastName: '' })
      setNotice(`Welcome, ${authenticatedUser.firstName}`)
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : 'Authentication failed. Please try again.')
    } finally {
      setAuthBusy(false)
    }
  }

  async function handleLogout() {
    setAuthBusy(true)
    try {
      await logoutCustomer()
      setUser(null)
      setOrderHistory([])
      setSelectedOrder(null)
      setNotifications([])
      setCart([])
      setCartSubtotal(0)
      setAuthOpen(false)
      setNotice('You have been signed out')
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : 'Unable to sign out right now.')
    } finally {
      setAuthBusy(false)
    }
  }

  async function handleStaffInviteAccept(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setStaffInviteBusy(true)
    setStaffInviteError('')
    try {
      const authenticatedUser = await acceptStaffInvite(staffInviteToken, staffInvitePassword)
      setUser(authenticatedUser)
      setStaffInviteToken('')
      setStaffInvitePassword('')
      window.history.replaceState({}, '', '/')
      setStaffOpen(true)
      setNotice(`Welcome to the team, ${authenticatedUser.firstName}`)
    } catch (error) {
      setStaffInviteError(error instanceof Error ? error.message : 'That staff invite could not be accepted.')
    } finally {
      setStaffInviteBusy(false)
    }
  }

  async function handleNotificationRead(notificationId: string) {
    try {
      const updated = await markNotificationRead(notificationId)
      setNotifications((current) => current.map((notification) => notification.id === updated.id ? updated : notification))
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'That notification could not be updated.')
    }
  }

  async function handleMarkAllNotificationsRead() {
    try {
      await markAllNotificationsRead()
      setNotifications((current) => current.map((notification) => ({ ...notification, readAt: notification.readAt ?? new Date().toISOString() })))
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Notifications could not be updated.')
    }
  }

  async function handleOpenOrder(orderNumber: string) {
    try {
      setAuthOpen(false)
      setSelectedOrder(await getOrder(orderNumber))
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'That order could not be loaded.')
    }
  }

  function updateCheckoutField(field: keyof CheckoutAddress, value: string) {
    setCheckoutForm((current) => ({ ...current, [field]: value }))
  }

  async function loadSavedAddresses() {
    try {
      const addresses = await getAddresses()
      setSavedAddresses(addresses)
      const preferred = addresses.find((address) => address.isDefault) ?? addresses[0]
      if (preferred) {
        setCheckoutForm({ label: preferred.label, recipientName: preferred.recipientName, phone: preferred.phone, city: preferred.city, area: preferred.area, street: preferred.street, building: preferred.building ?? '', instructions: preferred.instructions ?? '' })
      }
    } catch {
      setSavedAddresses([])
    }
  }

  function beginCheckout() {
    if (!user) {
      setCartOpen(false)
      setAuthMode('login')
      setAuthError('Sign in or create an account before checking out.')
      setAuthOpen(true)
      return
    }
    setCheckoutError('')
    setOrderType('delivery')
    setPaymentMethod('cash')
    setPendingPayment(null)
    setCustomerNote('')
    setCheckoutOpen(true)
    void loadSavedAddresses()
  }

  async function handleCheckoutSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (orderType === 'delivery' && (!checkoutForm.recipientName || !checkoutForm.phone || !checkoutForm.city || !checkoutForm.area || !checkoutForm.street)) {
      setCheckoutError('Add the recipient, phone, area, city, and street so we know where to go.')
      return
    }
    const effectivePaymentMethod = orderType === 'pickup' && paymentMethod === 'cash' ? 'restaurant' : paymentMethod
    setCheckoutBusy(true)
    setCheckoutError('')
    try {
      const input = { orderType, paymentMethod: effectivePaymentMethod, address: orderType === 'delivery' ? checkoutForm : undefined, customerNote: customerNote || undefined }
      if (effectivePaymentMethod === 'card') {
        const payment = await createPaymentIntent({ ...input, idempotencyKey: window.crypto.randomUUID() })
        if (payment.checkoutUrl) {
          window.location.assign(payment.checkoutUrl)
          return
        }
        setPendingPayment(payment)
        return
      }
      const order = await createOrder(input)
      setConfirmedOrder(order)
      setCheckoutOpen(false)
      setCartOpen(false)
      setCart([])
      setCartSubtotal(0)
    } catch (error) {
      setCheckoutError(error instanceof Error ? error.message : 'We could not start that payment. Please try again.')
    } finally {
      setCheckoutBusy(false)
    }
  }

  async function handleSandboxPayment() {
    if (!pendingPayment) return
    setCheckoutBusy(true)
    setCheckoutError('')
    try {
      const result = await completeSandboxPayment(pendingPayment.paymentId)
      setConfirmedOrder(result.order)
      setPendingPayment(null)
      setCheckoutOpen(false)
      setCartOpen(false)
      setCart([])
      setCartSubtotal(0)
    } catch (error) {
      setCheckoutError(error instanceof Error ? error.message : 'The sandbox payment could not be completed.')
    } finally {
      setCheckoutBusy(false)
    }
  }

  return (
    <div className="site-shell">
      <div className="service-bar">
        <span><Sparkles size={14} /> Wood fire, bright produce, zero fuss</span>
        <span className="service-bar__right"><Clock3 size={14} /> {meta.serviceNote}</span>
      </div>

      <header className="site-header">
        <a className="brand" href="#top" aria-label="Ember and Grain home">
          <span className="brand-mark"><Flame size={18} fill="currentColor" /></span>
          <span>Ember <i>&</i> Grain</span>
        </a>
        <nav className="main-nav" aria-label="Main navigation">
          <a href="#menu">The menu</a>
          <a href="#story">Our table</a>
          <a href="#visit">Find us</a>
        </nav>
        <div className="header-actions">
          <button className="icon-button" type="button" onClick={openAccount} aria-label={user ? `Open ${user.firstName}'s account` : 'Open account'}>
            <UserRound size={19} /> <span className="header-action-label">{user ? user.firstName : 'Account'}</span>
          </button>
          <button className="bag-button" type="button" onClick={() => setCartOpen(true)} aria-label={`Open bag with ${cartCount} items`}>
            <ShoppingBag size={18} /> <span>Bag</span><b>{cartCount}</b>
          </button>
        </div>
      </header>

      <main id="top">
        <section className="hero section-wrap" aria-labelledby="hero-title">
          <div className="hero-copy">
            <p className="kicker"><span className="kicker-line" /> A neighbourhood firehouse</p>
            <h1 id="hero-title">Big flavour.<br /><em>Short stories.</em></h1>
            <p className="hero-lede">We cook the kind of food you talk about on the walk home. Live-fire plates, soft bread, and the good stuff poured cold.</p>
            <div className="hero-actions">
              <button className="button button--dark" type="button" onClick={scrollToMenu}>Order from the menu <ArrowUpRight size={17} /></button>
              <a className="text-link" href="#story">What we stand for <ChevronRight size={16} /></a>
            </div>
            <div className="hero-proof">
              <div className="avatar-stack" aria-hidden="true"><span>JM</span><span>AK</span><span>LS</span></div>
              <p><strong>4.9 / 5</strong><br /><span>from the people at our table</span></p>
            </div>
          </div>
          <div className="hero-visual">
            <div className="hero-image-frame">
              <img src="https://images.unsplash.com/photo-1547592180-85f173990554?auto=format&fit=crop&w=1200&q=85" alt="Roasted vegetables and herbs on a ceramic plate" />
              <div className="image-note image-note--top"><Flame size={15} /> Fired to order</div>
              <div className="image-note image-note--bottom">Tonight's table <span>→</span></div>
            </div>
            <div className="hero-stamp">E<br /><small>&</small><br />G</div>
          </div>
        </section>

        <section className="marquee-band" aria-label="Restaurant values">
          <div className="marquee-track"><span>Seasonal produce</span><i>✳</i><span>Slow mornings</span><i>✳</i><span>Fast hands</span><i>✳</i><span>Good company</span><i>✳</i><span>Seasonal produce</span><i>✳</i><span>Slow mornings</span></div>
        </section>

        <section className="menu-section section-wrap" id="menu" aria-labelledby="menu-title">
          <div className="section-heading">
            <div><p className="kicker"><span className="kicker-line" /> From the pass</p><h2 id="menu-title">The menu, <em>right now.</em></h2></div>
            <p className="section-heading__note">Our menu changes with the market. Pick a favourite, or let the fire do the talking.</p>
          </div>
          <div className="menu-toolbar">
            <div className="category-tabs" role="tablist" aria-label="Menu categories">
              {categories.map((category) => <button key={category} type="button" className={activeCategory === category ? 'is-active' : ''} onClick={() => setActiveCategory(category)} role="tab" aria-selected={activeCategory === category}>{category}</button>)}
            </div>
            <label className="search-field"><Search size={17} /><span className="sr-only">Search the menu</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Find a dish" /></label>
          </div>

          {loading && <div className="menu-state"><div className="loader" /><p>Bringing the menu to the pass…</p></div>}
          {!loading && loadError && <div className="menu-state menu-state--error"><ChefHat size={26} /><p>{loadError}</p><small>Start the API with <code>npm run dev:api</code>, then refresh this page.</small></div>}
          {!loading && !loadError && visibleMenu.length === 0 && <div className="menu-state"><Search size={26} /><p>Nothing matches that search.</p><button className="text-link" type="button" onClick={() => { setSearch(''); setActiveCategory('All') }}>Clear filters <ChevronRight size={16} /></button></div>}
          {!loading && !loadError && visibleMenu.length > 0 && <div className="menu-grid">{visibleMenu.map((product) => <article className="menu-card" key={product.id}>
            <div className="menu-card__image" style={{ background: product.accent }}><img src={product.image} alt={product.name} loading="lazy" /><span className="menu-card__tag">{product.vegetarian ? 'Plant-led' : product.categoryLabel}</span><button type="button" className="add-button" onClick={() => addToCart(product)} aria-label={`Add ${product.name} to bag`}><Plus size={18} /></button></div>
            <div className="menu-card__body"><div><h3>{product.name}</h3><p>{product.description}</p></div><strong>{money(product.price, meta.currency)}</strong></div>
            <div className="menu-card__meta"><span><Clock3 size={14} /> {product.prepMinutes} min</span>{product.featured && <span className="featured-label"><Sparkles size={13} /> House favourite</span>}</div>
          </article>)}</div>}
        </section>

        {featured && <section className="feature-strip section-wrap" aria-label="Chef's pick">
          <div className="feature-strip__image"><img src={featured.image} alt="" /></div>
          <div className="feature-strip__copy"><p className="kicker"><span className="kicker-line" /> The chef's pick</p><h2>{featured.name}</h2><p>{featured.description} It is the plate we make when we want to show someone why this place exists.</p><button className="text-link" type="button" onClick={() => addToCart(featured)}>Add it to your bag <ArrowUpRight size={16} /></button></div>
          <div className="feature-strip__number">01</div>
        </section>}

        <section className="story-section section-wrap" id="story" aria-labelledby="story-title">
          <div className="story-copy"><p className="kicker"><span className="kicker-line" /> A little context</p><h2 id="story-title">Make room<br />for <em>the good bit.</em></h2><p>Ember & Grain started with a borrowed grill, a market stall, and a belief that a restaurant should feel like a generous friend. We still buy close, cook loudly, and leave room for one more at the table.</p><a className="text-link" href="#visit">Meet us in person <ChevronRight size={16} /></a></div>
          <div className="story-card"><div className="story-card__top"><MapPin size={18} /><span>12 Market Lane<br />Old Town</span></div><div className="story-card__quote">“Food with a pulse, served with a smile.”</div><div className="story-card__bottom"><span>Open today</span><strong>11:30 — 23:00</strong></div></div>
        </section>

        <section className="visit-section section-wrap" id="visit" aria-labelledby="visit-title"><div><p className="kicker"><span className="kicker-line" /> Come by</p><h2 id="visit-title">Your table<br />is <em>waiting.</em></h2></div><div className="visit-details"><p>Walk-ins are always welcome. For groups of six or more, give us a little notice and we will make space.</p><div className="visit-links"><a href="mailto:hello@emberandgrain.example">hello@emberandgrain.example <ArrowUpRight size={15} /></a><a href="tel:+10000000000">+1 000 000 0000 <ArrowUpRight size={15} /></a></div></div></section>
      </main>

      <footer className="site-footer"><div className="brand"><span className="brand-mark"><Flame size={18} fill="currentColor" /></span><span>Ember <i>&</i> Grain</span></div><p>Neighbourhood fire, city appetite.</p><div><a href="#top">Back to top <ArrowUpRight size={15} /></a></div></footer>

      {notice && <div className="toast" role="status"><Check size={17} /> {notice}</div>}
      {staffInviteToken && !user && <div className="auth-overlay"><section className="auth-modal" role="dialog" aria-modal="true" aria-labelledby="staff-invite-title"><div className="auth-modal__head"><div><p className="kicker"><span className="kicker-line" /> Ember & Grain team</p><h2 id="staff-invite-title">Join the pass.</h2></div></div><p className="account-panel__note"><Check size={17} /> Set a password to activate your staff account.</p><form className="auth-form" onSubmit={handleStaffInviteAccept}><label>Password<input required type="password" minLength={8} value={staffInvitePassword} onChange={(event) => setStaffInvitePassword(event.target.value)} autoComplete="new-password" placeholder="At least 8 characters" /></label>{staffInviteError && <p className="auth-error" role="alert">{staffInviteError}</p>}<button className="button button--dark button--full" type="submit" disabled={staffInviteBusy}>{staffInviteBusy ? 'Activating account…' : 'Activate staff account'} <ArrowUpRight size={17} /></button></form></section></div>}
      {checkoutOpen && <div className="checkout-overlay" onClick={() => setCheckoutOpen(false)}><section className="checkout-modal" role="dialog" aria-modal="true" aria-labelledby="checkout-title" onClick={(event) => event.stopPropagation()}>
        <div className="checkout-modal__head"><div><p className="kicker"><span className="kicker-line" /> Finish at the table</p><h2 id="checkout-title">Make it yours.</h2></div><button type="button" className="close-button" onClick={() => setCheckoutOpen(false)} aria-label="Close checkout"><X size={20} /></button></div>
        <div className="checkout-options" role="tablist" aria-label="Order type"><button className={orderType === 'delivery' ? 'checkout-option is-active' : 'checkout-option'} type="button" role="tab" aria-selected={orderType === 'delivery'} onClick={() => { setOrderType('delivery'); if (paymentMethod === 'restaurant') setPaymentMethod('cash') }}><strong>Deliver to me</strong><span>Hot, packed, and brought to your door.</span></button><button className={orderType === 'pickup' ? 'checkout-option is-active' : 'checkout-option'} type="button" role="tab" aria-selected={orderType === 'pickup'} onClick={() => { setOrderType('pickup'); if (paymentMethod === 'cash') setPaymentMethod('restaurant') }}><strong>I’ll pick it up</strong><span>We will have it ready at the restaurant.</span></button></div>
        <div className="checkout-options" role="tablist" aria-label="Payment method"><button className={paymentMethod !== 'card' ? 'checkout-option is-active' : 'checkout-option'} type="button" role="tab" aria-selected={paymentMethod !== 'card'} onClick={() => setPaymentMethod(orderType === 'delivery' ? 'cash' : 'restaurant')}><strong>{orderType === 'delivery' ? 'Cash on delivery' : 'Pay at restaurant'}</strong><span>Keep payment simple at handoff.</span></button><button className={paymentMethod === 'card' ? 'checkout-option is-active' : 'checkout-option'} type="button" role="tab" aria-selected={paymentMethod === 'card'} onClick={() => setPaymentMethod('card')}><strong>Card checkout</strong><span>Secure hosted payment through the configured provider.</span></button></div>
        {pendingPayment ? <div className="checkout-sandbox"><p className="checkout-sandbox__status"><Check size={17} /> Payment intent created and awaiting confirmation</p><h3>Sandbox payment ready.</h3><p>This local development flow does not collect card numbers. The server will verify a signed payment webhook before confirming the order and clearing your bag.</p><p>Order {pendingPayment.order.orderNumber} · {money(Number(pendingPayment.amount), pendingPayment.currency)}</p>{checkoutError && <p className="checkout-error" role="alert">{checkoutError}</p>}<button className="button button--dark button--full" type="button" onClick={handleSandboxPayment} disabled={checkoutBusy}>{checkoutBusy ? 'Verifying payment…' : 'Complete sandbox payment'} <ArrowUpRight size={17} /></button></div> : <form className="checkout-form" onSubmit={handleCheckoutSubmit}>
          {orderType === 'delivery' ? <div className="checkout-form__section"><h3>Where should we bring it?</h3>{savedAddresses.length > 0 && <label className="checkout-form__label"><span>Use a saved address</span><select defaultValue="" onChange={(event) => { const selected = savedAddresses.find((address) => address.id === event.target.value); if (selected) setCheckoutForm({ label: selected.label, recipientName: selected.recipientName, phone: selected.phone, city: selected.city, area: selected.area, street: selected.street, building: selected.building ?? '', instructions: selected.instructions ?? '' }) }}><option value="">Enter a new address</option>{savedAddresses.map((address) => <option key={address.id} value={address.id}>{address.label} · {address.area}</option>)}</select></label>}<div className="checkout-form__row"><label className="checkout-form__label"><span>Your name</span><input required value={checkoutForm.recipientName} onChange={(event) => updateCheckoutField('recipientName', event.target.value)} autoComplete="name" /></label><label className="checkout-form__label"><span>Phone number</span><input required value={checkoutForm.phone} onChange={(event) => updateCheckoutField('phone', event.target.value)} autoComplete="tel" /></label></div><div className="checkout-form__row"><label className="checkout-form__label"><span>Area</span><input required value={checkoutForm.area} onChange={(event) => updateCheckoutField('area', event.target.value)} placeholder="Old Town" /></label><label className="checkout-form__label"><span>City</span><input required value={checkoutForm.city} onChange={(event) => updateCheckoutField('city', event.target.value)} autoComplete="address-level2" /></label></div><div className="checkout-form__row"><label className="checkout-form__label"><span>Street</span><input required value={checkoutForm.street} onChange={(event) => updateCheckoutField('street', event.target.value)} autoComplete="street-address" /></label><label className="checkout-form__label"><span>Building or unit</span><input value={checkoutForm.building} onChange={(event) => updateCheckoutField('building', event.target.value)} /></label></div><label className="checkout-form__label"><span>Delivery instructions <small>(optional)</small></span><textarea value={checkoutForm.instructions} onChange={(event) => updateCheckoutField('instructions', event.target.value)} placeholder="A landmark, gate code, or helpful note" /></label></div> : <div className="checkout-payment"><MapPin size={18} /><span>Pickup from Ember & Grain, 12 Market Lane. We will have your order ready for you.</span></div>}
          <div className="checkout-payment"><Clock3 size={18} /><span>{paymentMethod === 'card' ? 'Card details are handled by the payment provider. This app confirms the order only after a verified webhook.' : orderType === 'delivery' ? 'Pay with cash when your order arrives.' : 'Pay at the restaurant when you collect your order.'}</span></div>
          <label className="checkout-form__label"><span>Note for the kitchen <small>(optional)</small></span><textarea maxLength={500} value={customerNote} onChange={(event) => setCustomerNote(event.target.value)} placeholder="Anything we should know about your order?" /></label>
          {checkoutError && <p className="checkout-error" role="alert">{checkoutError}</p>}
          <button className="button button--dark button--full" type="submit" disabled={checkoutBusy}>{checkoutBusy ? paymentMethod === 'card' ? 'Creating payment…' : 'Placing your order…' : paymentMethod === 'card' ? 'Open secure card checkout' : 'Place order securely'} <ArrowUpRight size={17} /></button>
        </form>}
      </section></div>}
      {confirmedOrder && <div className="checkout-overlay" onClick={() => setConfirmedOrder(null)}><section className="checkout-modal" role="dialog" aria-modal="true" aria-labelledby="success-title" onClick={(event) => event.stopPropagation()}><div className="order-success"><div className="order-success__mark"><Check size={28} /></div><p className="kicker"><span className="kicker-line" /> It is on the pass</p><h2 id="success-title">Order received.</h2><p>Thanks, {user?.firstName ?? 'friend'}. We have your order and the kitchen is getting started.</p><span className="order-success__number">{confirmedOrder.orderNumber}</span><p className="order-success__total">Total {money(Number(confirmedOrder.total), confirmedOrder.currency)}</p><button className="button button--dark button--full" type="button" onClick={() => setConfirmedOrder(null)}>Back to the menu <ArrowUpRight size={17} /></button></div></section></div>}
      {selectedOrder && <div className="checkout-overlay" onClick={() => setSelectedOrder(null)}><section className="checkout-modal order-detail" role="dialog" aria-modal="true" aria-labelledby="order-detail-title" onClick={(event) => event.stopPropagation()}><div className="order-detail__head"><div><p className="kicker"><span className="kicker-line" /> Order history</p><h2 id="order-detail-title">{selectedOrder.orderNumber}</h2><span className="order-detail__status">{selectedOrder.status.replaceAll('_', ' ')}</span></div><button type="button" className="close-button" onClick={() => setSelectedOrder(null)} aria-label="Close order details"><X size={20} /></button></div><section><h3>Items</h3><div className="order-detail__items">{selectedOrder.items.map((item) => <div className="order-detail__line" key={`${selectedOrder.orderNumber}-${item.productName}`}><span>{item.quantity} × {item.productName}</span><strong>{money(Number(item.lineTotal), selectedOrder.currency)}</strong></div>)}</div></section><div className="order-detail__line"><span>Total</span><strong>{money(Number(selectedOrder.total), selectedOrder.currency)}</strong></div>{selectedOrder.payment && <div className="order-detail__line"><span>Payment</span><strong>{selectedOrder.payment.status}</strong></div>}{selectedOrder.delivery && <div className="order-detail__line"><span>Delivery</span><strong>{selectedOrder.delivery.status.replaceAll('_', ' ')}</strong></div>}<section><h3>Status updates</h3><div className="order-detail__events">{selectedOrder.statusEvents.map((event) => <div className="order-detail__event" key={event.id}><strong>{event.to.replaceAll('_', ' ')}</strong><span>{event.note ?? 'Order status updated'} · {new Date(event.createdAt).toLocaleString()}</span></div>)}</div></section></section></div>}
      {staffOpen && user && <StaffPanel roles={user.roles} onClose={() => setStaffOpen(false)} />}
      {authOpen && <div className="auth-overlay" onClick={() => setAuthOpen(false)}><section className="auth-modal" role="dialog" aria-modal="true" aria-labelledby="auth-title" onClick={(event) => event.stopPropagation()}>
        <div className="auth-modal__head"><div><p className="kicker"><span className="kicker-line" /> Your table, your way</p><h2 id="auth-title">{user ? `Hello, ${user.firstName}.` : authMode === 'login' ? 'Welcome back.' : 'Pull up a chair.'}</h2></div><button type="button" className="close-button" onClick={() => setAuthOpen(false)} aria-label="Close account dialog"><X size={20} /></button></div>
        {user ? <div className="account-panel"><div className="account-identity"><div className="account-avatar">{user.firstName[0]}{user.lastName[0]}</div><div><strong>{user.firstName} {user.lastName}</strong><span>{user.email}</span></div></div><div className="account-panel__note"><Check size={17} /><p>Your account is secure and ready for your next order. Saved addresses are available when you check out.</p></div>{user.roles.some((role) => ['ADMIN', 'KITCHEN', 'DELIVERY', 'SUPPORT'].includes(role)) && <button className="button button--dark button--full" type="button" onClick={() => { setAuthOpen(false); setStaffOpen(true) }}>Open staff workspace <ArrowUpRight size={17} /></button>}<section className="account-section"><div className="account-section__head"><strong><Bell size={16} /> Notifications</strong><span>{notifications.filter((notification) => !notification.readAt).length} unread {notifications.some((notification) => !notification.readAt) && <button type="button" className="account-action" onClick={() => void handleMarkAllNotificationsRead()}>Mark all read</button>}</span></div>{notifications.length === 0 ? <p className="account-empty">No new notifications.</p> : notifications.slice(0, 5).map((notification) => <button type="button" className={`account-notification ${notification.readAt ? '' : 'is-unread'}`} key={notification.id} onClick={() => !notification.readAt && void handleNotificationRead(notification.id)}><strong>{notification.title}</strong><span>{notification.body}</span></button>)}</section><section className="account-section"><div className="account-section__head"><strong>Recent orders</strong><span>{orderHistory.length}</span></div>{orderHistory.length === 0 ? <p className="account-empty">Your completed orders will appear here.</p> : orderHistory.slice(0, 5).map((order) => <button type="button" className="account-order account-order-button" key={order.orderNumber} onClick={() => void handleOpenOrder(order.orderNumber)}><div><strong>{order.orderNumber}</strong><span>{order.items.map((item) => `${item.quantity} × ${item.productName}`).join(', ')}</span></div><b>{order.status.replaceAll('_', ' ')}</b></button>)}</section><button className="button button--dark button--full" type="button" onClick={handleLogout} disabled={authBusy}>{authBusy ? 'Signing out…' : 'Sign out'}</button></div> : <><div className="auth-tabs" role="tablist" aria-label="Account access"><button type="button" role="tab" aria-selected={authMode === 'login'} className={authMode === 'login' ? 'is-active' : ''} onClick={() => { setAuthMode('login'); setAuthError('') }}>Sign in</button><button type="button" role="tab" aria-selected={authMode === 'register'} className={authMode === 'register' ? 'is-active' : ''} onClick={() => { setAuthMode('register'); setAuthError('') }}>Create account</button></div><form className="auth-form" onSubmit={handleAuthSubmit}>{authMode === 'register' && <div className="auth-form__row"><label>First name<input required value={authForm.firstName} onChange={(event) => updateAuthField('firstName', event.target.value)} autoComplete="given-name" /></label><label>Last name<input required value={authForm.lastName} onChange={(event) => updateAuthField('lastName', event.target.value)} autoComplete="family-name" /></label></div>}<label>Email address<input required type="email" value={authForm.email} onChange={(event) => updateAuthField('email', event.target.value)} autoComplete="email" placeholder="you@example.com" /></label><label>Password<input required type="password" minLength={8} value={authForm.password} onChange={(event) => updateAuthField('password', event.target.value)} autoComplete={authMode === 'login' ? 'current-password' : 'new-password'} placeholder="At least 8 characters" /></label>{authError && <p className="auth-error" role="alert">{authError}</p>}<button className="button button--dark button--full" type="submit" disabled={authBusy}>{authBusy ? 'One moment…' : authMode === 'login' ? 'Sign in securely' : 'Create my account'} <ArrowUpRight size={17} /></button></form><p className="auth-switch">{authMode === 'login' ? 'New to the table?' : 'Already have an account?'} <button type="button" onClick={() => { setAuthMode(authMode === 'login' ? 'register' : 'login'); setAuthError('') }}>{authMode === 'login' ? 'Create an account' : 'Sign in instead'}</button></p></>}
      </section></div>}
      {cartOpen && <div className="cart-overlay" onClick={() => setCartOpen(false)}><aside className="cart-drawer" onClick={(event) => event.stopPropagation()} aria-label="Your bag"><div className="cart-drawer__head"><div><p className="kicker"><span className="kicker-line" /> Your order</p><h2>Good choices.</h2></div><button type="button" className="close-button" onClick={() => setCartOpen(false)} aria-label="Close bag"><X size={20} /></button></div>{cart.length === 0 ? <div className="cart-empty"><ShoppingBag size={30} /><p>Your bag is waiting for something warm.</p><button className="button button--dark" type="button" onClick={() => { setCartOpen(false); scrollToMenu() }}>Browse the menu</button></div> : <><div className="cart-lines">{cart.map((item) => <div className="cart-line" key={item.cartItemId}><img src={item.image} alt="" /><div className="cart-line__copy"><strong>{item.name}</strong><span>{money(item.price, meta.currency)}</span><div className="quantity-control"><button type="button" onClick={() => updateQuantity(item.cartItemId, -1)} aria-label={`Decrease ${item.name}`}><Minus size={13} /></button><span>{item.quantity}</span><button type="button" onClick={() => updateQuantity(item.cartItemId, 1)} aria-label={`Increase ${item.name}`}><Plus size={13} /></button></div></div></div>)}</div><div className="cart-summary"><div><span>Subtotal</span><strong>{money(cartTotal, meta.currency)}</strong></div><small>Delivery, tax, and payment are calculated securely at checkout.</small><button className="button button--dark button--full" type="button" onClick={beginCheckout}>Continue to checkout <ArrowUpRight size={17} /></button></div></>}</aside></div>}
    </div>
  )
}

export default App
