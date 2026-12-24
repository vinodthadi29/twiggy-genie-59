'use client'

import Link from 'next/link'
import { useEffect, useMemo, useRef, useState } from 'react'
import useSWR, { mutate as globalMutate } from 'swr'
import {
  ArrowLeft,
  ArrowRight,
  Ban,
  Check,
  CheckCircle2,
  Clock3,
  CookingPot,
  LoaderCircle,
  MapPin,
  PackageCheck,
  Radio,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShoppingBasket,
  Truck,
  UtensilsCrossed,
} from 'lucide-react'
import { EmptyState } from '@/components/food-ui'
import { formatRupees } from '@/lib/db-types'
import {
  ORDER_LIFECYCLE,
  isActiveOrderStatus,
  isTerminalOrderStatus,
  orderNumber,
  statusLabel,
  statusNarrative,
} from '@/lib/commerce/order-status'

type OrderSummary = {
  id: string
  status: string
  restaurant_name: string | null
  subtotal_inr: number
  delivery_fee_inr: number
  total_inr: number
  eta_minutes: number
  created_at: string
  estimated_delivery_at: string
  can_cancel: boolean
}

type OrderDetail = {
  id: string
  status: string
  restaurant_id: string
  restaurant_name: string | null
  subtotal_inr: number
  subtotal_paise?: number
  delivery_fee_inr: number
  total_inr: number
  total_paise?: number
  delivery_address: string | null
  eta_minutes: number
  created_at: string
  updated_at: string
  estimated_delivery_at: string
  can_cancel: boolean
  cancelled_at: string | null
  cancellation_policy: string
}

type OrderItem = {
  dish_id: string | null
  dish_name: string
  quantity: number
  unit_price_inr: number
  line_total_inr: number
}

type OrderEvent = {
  status: string
  note: string | null
  created_at: string
}

type TrackedOrder = {
  ok: true
  order: OrderDetail
  items: OrderItem[]
  events: OrderEvent[]
}

type ReorderPreview = {
  ok: true
  order_id: string
  restaurant: { id: string; name: string | null; is_open: boolean; is_published: boolean }
  lines: Array<{ dish_id: string; dish_name: string; quantity: number; unit_price_inr: number; previous_unit_price_inr: number; line_total_inr: number; previous_line_total_inr: number }>
  blockers: Array<{ dish_id: string | null; dish_name: string; code: string; message: string }>
  warnings: Array<{ dish_id: string | null; dish_name: string; code: string; message: string }>
  can_apply: boolean
  price_changed: boolean
  estimate: { item_count: number; subtotal_inr: number; previous_total_inr: number; budget_inr: number | null; eta_minutes: number }
}

const STEP_ICONS = [UtensilsCrossed, CheckCircle2, CookingPot, Truck, PackageCheck] as const

function formatTime(value: string) {
  return new Date(value).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' })
}

function formatDateTime(value: string) {
  return new Date(value).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' })
}

async function fetchOrders() {
  const response = await fetch('/api/orders', { cache: 'no-store' })
  if (response.status === 401) return null
  const payload = await response.json().catch(() => ({})) as { orders?: OrderSummary[]; error?: string }
  if (!response.ok) throw new Error(payload.error ?? 'Could not load orders right now.')
  return payload.orders ?? []
}

async function fetchOrder(id: string): Promise<TrackedOrder | null> {
  const response = await fetch(`/api/orders/${id}`, { cache: 'no-store' })
  if (response.status === 401 || response.status === 404) return null
  const payload = await response.json().catch(() => ({})) as Partial<TrackedOrder> & { error?: string }
  if (!response.ok || payload.ok !== true) throw new Error(payload.error ?? 'Could not load this order right now.')
  return payload as TrackedOrder
}

export function OrdersPage() {
  const { data, error, isLoading } = useSWR('twiggy-orders-api', fetchOrders, {
    refreshInterval: (latest) => latest?.some((order) => isActiveOrderStatus(order.status)) ? 12_000 : 0,
    revalidateOnFocus: true,
  })

  if (isLoading) return <p role="status" className="p-8 text-sm text-muted-foreground">Checking your order history…</p>
  if (data === null) {
    return (
      <EmptyState
        title="Sign in to see your orders"
        detail="Your order history is private to your account."
        action={<Link href="/login?next=/orders" className="rounded-full bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground">Sign in</Link>}
      />
    )
  }
  if (error) return <p role="alert" className="p-8 text-sm text-primary">Could not load orders right now.</p>

  return (
    <section className="mx-auto max-w-5xl px-5 py-8 sm:px-8 sm:py-12">
      <p className="font-mono text-[10px] uppercase tracking-[0.15em] text-primary">Past and present</p>
      <h1 className="mt-2 font-serif text-3xl font-semibold tracking-[-0.05em]">Your orders</h1>
      <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted-foreground">
        Active orders follow a simulated kitchen and delivery timeline. Open an order for Genie Live tracking, cancellation and reordering.
      </p>
      {!data?.length ? (
        <EmptyState
          title="No orders yet"
          detail="Add an eligible dish to your basket and review it to place your first order. No sample orders are shown."
          action={<Link href="/compass" className="rounded-full border border-border px-4 py-2.5 text-sm font-semibold hover:bg-secondary">Find something good</Link>}
        />
      ) : (
        <div className="mt-7 flex flex-col gap-3">
          {data.map((order) => {
            const active = isActiveOrderStatus(order.status)
            return (
              <Link
                key={order.id}
                href={`/orders/${order.id}`}
                className="group flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-border bg-card p-5 transition-colors hover:bg-secondary/40"
              >
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 font-semibold">
                    {order.restaurant_name ?? 'Restaurant'}
                    <span className="rounded-full bg-secondary px-2 py-0.5 font-mono text-[10px] font-normal tracking-[0.08em] text-muted-foreground">#{orderNumber(order.id)}</span>
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">{formatDateTime(order.created_at)}</p>
                </div>
                <div className="flex items-center gap-3">
                  {active && (
                    <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                      <span className="relative flex size-2" aria-hidden="true">
                        <span className="absolute inline-flex size-full animate-ping rounded-full bg-primary/60 motion-reduce:animate-none" />
                        <span className="relative inline-flex size-2 rounded-full bg-primary" />
                      </span>
                      ETA {formatTime(order.estimated_delivery_at)}
                    </span>
                  )}
                  <span className={`rounded-full px-3 py-1 text-xs font-medium ${order.status === 'CANCELLED' ? 'border border-primary/30 text-primary' : order.status === 'DELIVERED' ? 'bg-[var(--success)]/10 text-[var(--success)]' : 'bg-secondary'}`}>
                    {statusLabel(order.status)}
                  </span>
                  <p className="font-semibold">{formatRupees(order.total_inr)}</p>
                  <ArrowRight aria-hidden="true" className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
                </div>
              </Link>
            )
          })}
        </div>
      )}
    </section>
  )
}

type LiveState = 'connecting' | 'live' | 'reconnecting' | 'polling' | 'complete'

export function OrderDetailsPage({ orderId }: { orderId: string }) {
  const { data, error, isLoading, mutate } = useSWR(['twiggy-order-api', orderId], ([, id]) => fetchOrder(id as string), {
    refreshInterval: (latest) => (latest?.order && isActiveOrderStatus(latest.order.status) ? 12_000 : 0),
    revalidateOnFocus: true,
  })
  const [live, setLive] = useState<LiveState>('connecting')
  const [now, setNow] = useState<number>(() => Date.now())
  const [confirming, setConfirming] = useState(false)
  const [reason, setReason] = useState('')
  const [cancelling, setCancelling] = useState(false)
  const [cancelError, setCancelError] = useState('')
  const [reorderPreview, setReorderPreview] = useState<ReorderPreview | null>(null)
  const [reorderBusy, setReorderBusy] = useState<'preview' | 'apply' | null>(null)
  const [reorderError, setReorderError] = useState('')
  const [reorderNotice, setReorderNotice] = useState('')
  const eventSourceRef = useRef<EventSource | null>(null)

  const status = data?.order.status
  const active = Boolean(status && isActiveOrderStatus(status))

  // Authenticated SSE with EventSource's built-in reconnect (4s retry). Falls
  // back to SWR polling when EventSource is unavailable or the stream fails.
  useEffect(() => {
    if (!active) return
    if (typeof window === 'undefined' || typeof EventSource === 'undefined') return
    let closedByUs = false
    const source = new EventSource(`/api/orders/${orderId}/stream`)
    eventSourceRef.current = source
    source.onopen = () => setLive('live')
    source.addEventListener('order', (event) => {
      try {
        const payload = JSON.parse((event as MessageEvent).data) as TrackedOrder
        if (payload?.ok === true) {
          setLive('live')
          void mutate(payload, { revalidate: false })
        }
      } catch {
        // malformed frame; next event or poll will correct it
      }
    })
    source.addEventListener('done', () => {
      closedByUs = true
      source.close()
      setLive('complete')
      void mutate()
      void globalMutate('twiggy-orders-api')
    })
    source.addEventListener('error', (event) => {
      if ((event as MessageEvent).data) {
        closedByUs = true
        source.close()
        setLive('polling')
      }
    })
    source.onerror = () => {
      if (closedByUs) return
      setLive(source.readyState === EventSource.CLOSED ? 'polling' : 'reconnecting')
    }
    return () => {
      closedByUs = true
      source.close()
      eventSourceRef.current = null
    }
  }, [active, orderId, mutate, status])

  useEffect(() => {
    if (!active) return
    const timer = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [active])

  const timeline = useMemo(() => {
    if (!data) return []
    const eventByStatus = new Map<string, OrderEvent>()
    for (const event of data.events) {
      const existing = eventByStatus.get(event.status)
      if (!existing || event.created_at < existing.created_at) eventByStatus.set(event.status, event)
    }
    const currentIndex = ORDER_LIFECYCLE.indexOf(data.order.status as typeof ORDER_LIFECYCLE[number])
    const cancelledEvent = eventByStatus.get('CANCELLED')
    return ORDER_LIFECYCLE.map((step, index) => {
      const event = eventByStatus.get(step)
      const reached = Boolean(event) || (currentIndex >= 0 && index <= currentIndex)
      return {
        status: step,
        reached,
        current: step === data.order.status && !cancelledEvent,
        at: event?.created_at ?? null,
        note: event?.note ?? null,
      }
    })
  }, [data])

  if (isLoading) return <p role="status" className="p-8 text-sm text-muted-foreground">Connecting to Genie Live tracking…</p>
  if (error) return <p role="alert" className="p-8 text-sm text-primary">{error.message}</p>
  if (data === null) {
    return (
      <EmptyState
        title="Order not found"
        detail="This order may not exist, or it may not belong to your account."
        action={<Link href="/orders" className="text-sm font-semibold text-primary">Back to orders</Link>}
      />
    )
  }
  if (!data) return null

  const { order, items } = data
  const isCancelled = order.status === 'CANCELLED'
  const isDelivered = order.status === 'DELIVERED'
  const deliveryAt = new Date(order.estimated_delivery_at).getTime()
  const minutesLeft = Math.max(0, Math.ceil((deliveryAt - now) / 60_000))
  const number = orderNumber(order.id)
  const cancelledEvent = data.events.find((event) => event.status === 'CANCELLED')
  const cancelledReason = cancelledEvent?.note?.replace(/^Cancelled by customer:?\s*/i, '') ?? ''
  const cancelBlockedReason = order.status === 'OUT_FOR_DELIVERY'
    ? 'This order is already out for delivery, so cancellation is closed.'
    : order.status === 'DELIVERED'
      ? 'This order has been delivered, so cancellation is closed.'
      : order.cancellation_policy

  async function cancelOrder() {
    setCancelling(true)
    setCancelError('')
    try {
      const response = await fetch(`/api/orders/${orderId}/cancel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(reason.trim() ? { reason: reason.trim() } : {}),
      })
      const payload = await response.json().catch(() => ({})) as { ok?: boolean; error?: string; detail?: string; already_cancelled?: boolean }
      if (!response.ok || payload.ok !== true) {
        setCancelError(payload.error ?? 'This order could not be cancelled right now.')
        await mutate()
        return
      }
      setConfirming(false)
      setReason('')
      await mutate()
      void globalMutate('twiggy-orders-api')
    } catch {
      setCancelError('The connection was interrupted. Check the order status before trying again.')
      await mutate()
    } finally {
      setCancelling(false)
    }
  }

  async function requestReorderPreview() {
    setReorderBusy('preview')
    setReorderError('')
    setReorderNotice('')
    try {
      const response = await fetch(`/api/orders/${orderId}/reorder`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })
      const payload = await response.json().catch(() => ({})) as Partial<ReorderPreview> & { error?: string }
      if (!response.ok || payload.ok !== true) throw new Error(payload.error ?? 'Could not check this order for reordering.')
      setReorderPreview(payload as ReorderPreview)
    } catch (caught) {
      setReorderError(caught instanceof Error ? caught.message : 'Could not check this order for reordering.')
    } finally {
      setReorderBusy(null)
    }
  }

  async function applyReorder() {
    setReorderBusy('apply')
    setReorderError('')
    setReorderNotice('')
    try {
      const response = await fetch(`/api/orders/${orderId}/reorder`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apply: true }),
      })
      const payload = await response.json().catch(() => ({})) as { ok?: boolean; error?: string; cart?: { item_count?: number; total_inr?: number }; blockers?: ReorderPreview['blockers'] }
      if (!response.ok || payload.ok !== true) {
        if (Array.isArray(payload.blockers) && payload.blockers.length) {
          setReorderPreview((current) => current ? { ...current, blockers: payload.blockers!, can_apply: false } : current)
        }
        throw new Error(payload.error ?? 'Could not add these items to your basket.')
      }
      setReorderNotice(`Basket updated with ${payload.cart?.item_count ?? 0} item${payload.cart?.item_count === 1 ? '' : 's'} · ${formatRupees(payload.cart?.total_inr ?? 0)}. Review it in Genie before ordering.`)
      setReorderPreview(null)
    } catch (caught) {
      setReorderError(caught instanceof Error ? caught.message : 'Could not add these items to your basket.')
    } finally {
      setReorderBusy(null)
    }
  }

  // Once an order is no longer active (or SSE is unavailable) the transport
  // label is derived from the order state instead of being written to state.
  const displayLive: LiveState = !active
    ? (status && isTerminalOrderStatus(status) ? 'complete' : 'polling')
    : typeof window === 'undefined' || typeof EventSource === 'undefined' ? 'polling' : live

  const liveMeta: { label: string; tone: string } = displayLive === 'live'
    ? { label: 'Live updates connected', tone: 'text-[var(--success)]' }
    : displayLive === 'connecting'
      ? { label: 'Connecting live updates…', tone: 'text-muted-foreground' }
      : displayLive === 'reconnecting'
        ? { label: 'Reconnecting live updates…', tone: 'text-primary' }
        : displayLive === 'complete'
          ? { label: 'Timeline complete', tone: 'text-muted-foreground' }
          : { label: 'Polling every 12 seconds', tone: 'text-muted-foreground' }

  return (
    <section className="mx-auto max-w-5xl px-5 py-8 sm:px-8 sm:py-12">
      <Link href="/orders" className="inline-flex items-center gap-2 text-sm font-semibold text-primary">
        <ArrowLeft aria-hidden="true" className="size-3.5" /> Your orders
      </Link>

      <div className="mt-5 flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.15em] text-primary">
            <Radio aria-hidden="true" className="size-3" /> Genie Live
          </p>
          <h1 className="mt-2 font-serif text-3xl font-semibold tracking-[-0.04em]">{order.restaurant_name ?? 'Order'}</h1>
          <p className="mt-1 font-mono text-xs text-muted-foreground">
            Order <span className="text-foreground">#{number}</span> · placed {formatDateTime(order.created_at)}
          </p>
        </div>
        <div className="flex flex-col items-end gap-2">
          <span className={`rounded-full px-3 py-1.5 text-sm font-medium ${isCancelled ? 'border border-primary/30 text-primary' : isDelivered ? 'bg-[var(--success)]/10 text-[var(--success)]' : 'bg-secondary'}`}>
            {statusLabel(order.status)}
          </span>
          {!isCancelled && !isDelivered && (
            <span className={`inline-flex items-center gap-1.5 text-[11px] ${liveMeta.tone}`}>
              <span className={`size-1.5 rounded-full ${displayLive === 'live' ? 'bg-[var(--success)]' : displayLive === 'reconnecting' || displayLive === 'connecting' ? 'animate-pulse bg-primary' : 'bg-muted-foreground'}`} aria-hidden="true" />
              {liveMeta.label}
            </span>
          )}
        </div>
      </div>

      {isCancelled ? (
        <div className="mt-6 flex items-start gap-3 rounded-2xl border border-primary/30 bg-primary/5 p-5">
          <Ban aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-primary" />
          <div>
            <p className="text-sm font-semibold">This order was cancelled.</p>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              {order.cancelled_at ? `Cancelled ${formatDateTime(order.cancelled_at)}. ` : ''}
              {cancelledReason ? `Reason: ${cancelledReason}. ` : ''}No further status updates will be recorded.
            </p>
          </div>
        </div>
      ) : (
        <div className="relative mt-6 overflow-hidden rounded-3xl bg-foreground p-6 text-background sm:p-8">
          <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-background/60">Estimated arrival</p>
          <div className="mt-2 flex flex-wrap items-end gap-x-4 gap-y-1">
            <p className="font-serif text-4xl font-semibold tracking-[-0.04em] sm:text-5xl">{formatTime(order.estimated_delivery_at)}</p>
            <p className="pb-1.5 text-sm text-background/70">
              {isDelivered ? 'Delivered' : minutesLeft > 0 ? `about ${minutesLeft} min from now` : 'arriving any moment'} · {order.eta_minutes} min window
            </p>
          </div>
          <p className="mt-3 max-w-xl text-sm leading-relaxed text-background/75">{statusNarrative(order.status, order.restaurant_name)}</p>
          <div className="mt-5 flex flex-wrap items-center gap-2 text-[11px]">
            <span className="rounded-full border border-background/20 px-3 py-1 text-background/80">Simulated timeline · no live GPS</span>
            <span className="rounded-full border border-background/20 px-3 py-1 text-background/80">No driver identity or live movement is shown</span>
          </div>
        </div>
      )}

      <div className="mt-8 grid gap-5 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="flex flex-col gap-5">
          <div className="rounded-2xl border border-border bg-card p-5 sm:p-6">
            <div className="flex items-center justify-between gap-3">
              <h2 className="font-semibold">Delivery journey</h2>
              <p className="font-mono text-[10px] uppercase tracking-[0.1em] text-muted-foreground">Times in IST</p>
            </div>
            <ol aria-label="Order progress timeline" className="mt-5 flex flex-col">
              {timeline.map((step, index) => {
                const Icon = STEP_ICONS[index] ?? Clock3
                const last = index === timeline.length - 1
                return (
                  <li key={step.status} aria-current={step.current ? 'step' : undefined} className="relative flex gap-4 pb-6 last:pb-0">
                    {!last && (
                      <span aria-hidden="true" className={`absolute left-[17px] top-9 h-[calc(100%-2.25rem)] w-px ${step.reached && timeline[index + 1]?.reached ? 'bg-primary' : 'bg-border'}`} />
                    )}
                    <span className={`relative grid size-9 shrink-0 place-items-center rounded-full border transition-colors ${step.current ? 'border-primary bg-primary text-primary-foreground' : step.reached ? 'border-primary/40 bg-primary/10 text-primary' : 'border-border bg-background text-muted-foreground'}`}>
                      {step.current && !step.reached ? <Icon aria-hidden="true" className="size-4" /> : step.reached && !step.current ? <Check aria-hidden="true" className="size-4" /> : <Icon aria-hidden="true" className="size-4" />}
                      {step.current && <span aria-hidden="true" className="absolute -inset-1 rounded-full border border-primary/40 motion-safe:animate-pulse" />}
                    </span>
                    <div className="min-w-0 flex-1 pt-1">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                        <p className={`text-sm ${step.current ? 'font-semibold' : step.reached ? 'font-medium' : 'text-muted-foreground'}`}>{statusLabel(step.status)}</p>
                        <p className="font-mono text-[11px] text-muted-foreground">{step.at ? formatTime(step.at) : step.reached ? 'recorded' : 'pending'}</p>
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                        {step.reached ? statusNarrative(step.status, order.restaurant_name) : 'Waiting for this step.'}
                      </p>
                      {step.note && (step.status as string) !== 'CANCELLED' && step.status !== 'PLACED' && (
                        <p className="mt-0.5 text-[11px] text-muted-foreground/80">{step.note}</p>
                      )}
                    </div>
                  </li>
                )
              })}
            </ol>
          </div>

          <div className="rounded-2xl border border-border bg-card p-5 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-semibold">Order details</h2>
              <span className="font-mono text-[11px] text-muted-foreground">#{number}</span>
            </div>
            <div className="mt-4 flex flex-col gap-3">
              {items.length ? items.map((item, index) => (
                <div key={`${item.dish_id ?? item.dish_name}-${index}`} className="flex justify-between gap-4 text-sm">
                  <span><span className="font-mono text-xs text-muted-foreground">{item.quantity}×</span> {item.dish_name} <span className="text-xs text-muted-foreground">· {formatRupees(item.unit_price_inr)} each</span></span>
                  <span className="shrink-0">{formatRupees(item.line_total_inr)}</span>
                </div>
              )) : <p className="text-sm text-muted-foreground">No item details are available for this order.</p>}
            </div>
            <div className="mt-5 border-t border-border pt-4 text-sm">
              <p className="flex justify-between"><span className="text-muted-foreground">Subtotal</span><span>{formatRupees(order.subtotal_inr)}</span></p>
              <p className="mt-2 flex justify-between"><span className="text-muted-foreground">Delivery</span><span>{order.delivery_fee_inr === 0 ? 'Free' : formatRupees(order.delivery_fee_inr)}</span></p>
              <p className="mt-3 flex justify-between border-t border-border pt-3 font-semibold"><span>Total</span><span>{formatRupees(order.total_inr)}</span></p>
            </div>
            <p className="mt-5 flex items-start gap-2 text-xs leading-relaxed text-muted-foreground">
              <MapPin aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
              <span>Delivering to {order.delivery_address ?? 'the saved delivery address'}.</span>
            </p>
            <p className="mt-1.5 font-mono text-[10px] uppercase tracking-[0.08em] text-muted-foreground">Last status write {formatDateTime(order.updated_at)}</p>
          </div>
        </div>

        <div className="flex flex-col gap-5">
          {order.can_cancel ? (
            <div className="rounded-2xl border border-border bg-card p-5">
              <h2 className="flex items-center gap-2 font-semibold"><ShieldAlert aria-hidden="true" className="size-4" /> Cancellation open</h2>
              <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{order.cancellation_policy}</p>
              {!confirming ? (
                <button
                  type="button"
                  onClick={() => { setConfirming(true); setCancelError('') }}
                  className="mt-4 inline-flex h-10 w-full items-center justify-center gap-2 rounded-full border border-primary px-4 text-sm font-semibold text-primary transition-colors hover:bg-primary/5"
                >
                  Cancel this order
                </button>
              ) : (
                <div className="mt-4">
                  <p className="text-sm font-medium">Cancel this order? This cannot be undone.</p>
                  <label htmlFor="cancel-reason" className="mt-3 block font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">Reason (optional)</label>
                  <textarea
                    id="cancel-reason"
                    rows={2}
                    maxLength={200}
                    value={reason}
                    onChange={(event) => setReason(event.target.value)}
                    placeholder="Anything the restaurant should know?"
                    className="mt-1.5 w-full resize-none rounded-xl border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary"
                  />
                  <div className="mt-3 flex flex-col gap-2">
                    <button
                      type="button"
                      onClick={() => void cancelOrder()}
                      disabled={cancelling}
                      className="inline-flex h-10 items-center justify-center gap-2 rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-45"
                    >
                      {cancelling ? <LoaderCircle aria-hidden="true" className="size-4 animate-spin" /> : <Ban aria-hidden="true" className="size-4" />}
                      Confirm cancellation
                    </button>
                    <button
                      type="button"
                      onClick={() => { setConfirming(false); setReason('') }}
                      disabled={cancelling}
                      className="inline-flex h-10 items-center justify-center rounded-full border border-border px-4 text-sm font-semibold hover:bg-secondary disabled:opacity-45"
                    >
                      Keep my order
                    </button>
                  </div>
                </div>
              )}
              {cancelError && <p role="alert" className="mt-3 text-xs leading-relaxed text-primary">{cancelError}</p>}
            </div>
          ) : !isCancelled ? (
            <div className="rounded-2xl border border-border p-5">
              <h2 className="font-semibold">Cancellation closed</h2>
              <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{cancelBlockedReason}</p>
              {cancelError && <p role="alert" className="mt-3 text-xs leading-relaxed text-primary">{cancelError}</p>}
            </div>
          ) : null}

          <div className="rounded-2xl border border-border bg-card p-5">
            <h2 className="flex items-center gap-2 font-semibold"><RotateCcw aria-hidden="true" className="size-4" /> Reorder</h2>
            <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
              We re-check today&apos;s prices, availability, your saved diet, allergens and budget before anything is added to your basket.
            </p>
            {reorderNotice && (
              <p role="status" className="mt-3 rounded-xl border border-border bg-secondary/60 px-3 py-2 text-xs leading-relaxed">{reorderNotice}</p>
            )}
            {reorderNotice && (
              <Link href="/genie" className="mt-3 inline-flex items-center gap-1.5 text-xs font-semibold text-primary hover:underline">
                <ShoppingBasket aria-hidden="true" className="size-3.5" /> Review basket in Genie <ArrowRight aria-hidden="true" className="size-3.5" />
              </Link>
            )}
            {reorderError && <p role="alert" className="mt-3 text-xs leading-relaxed text-primary">{reorderError}</p>}

            {!reorderPreview ? (
              <button
                type="button"
                onClick={() => void requestReorderPreview()}
                disabled={reorderBusy !== null}
                className="mt-4 inline-flex h-10 w-full items-center justify-center gap-2 rounded-full border border-foreground px-4 text-sm font-semibold transition-colors hover:bg-foreground hover:text-background disabled:opacity-45"
              >
                {reorderBusy === 'preview' ? <LoaderCircle aria-hidden="true" className="size-4 animate-spin" /> : <RefreshCw aria-hidden="true" className="size-4" />}
                Check reorder
              </button>
            ) : (
              <div className="mt-4 rounded-xl border border-border bg-background/60 p-3.5">
                <p className="font-mono text-[10px] uppercase tracking-[0.1em] text-muted-foreground">Rechecked for today</p>
                <ul className="mt-2 flex flex-col gap-1.5 text-xs">
                  {reorderPreview.lines.map((line) => (
                    <li key={line.dish_id} className="flex justify-between gap-3">
                      <span>{line.quantity}× {line.dish_name}{line.unit_price_inr !== line.previous_unit_price_inr ? <span className="text-primary"> · now {formatRupees(line.unit_price_inr)}</span> : null}</span>
                      <span>{formatRupees(line.line_total_inr)}</span>
                    </li>
                  ))}
                </ul>
                {reorderPreview.warnings.length > 0 && (
                  <ul className="mt-3 flex flex-col gap-1 text-[11px] leading-relaxed text-primary">
                    {reorderPreview.warnings.map((warning, index) => <li key={`${warning.code}-${index}`}>{warning.message}</li>)}
                  </ul>
                )}
                {reorderPreview.blockers.length > 0 && (
                  <ul className="mt-3 flex flex-col gap-1.5 rounded-lg border border-primary/30 bg-primary/5 p-2.5 text-[11px] leading-relaxed text-primary">
                    {reorderPreview.blockers.map((blocker, index) => <li key={`${blocker.code}-${index}`}>{blocker.message}</li>)}
                  </ul>
                )}
                <div className="mt-3 flex items-center justify-between border-t border-border pt-2.5 text-xs">
                  <span className="text-muted-foreground">{reorderPreview.estimate.item_count} item{reorderPreview.estimate.item_count === 1 ? '' : 's'} · ETA {reorderPreview.estimate.eta_minutes} min</span>
                  <span className="font-semibold">{formatRupees(reorderPreview.estimate.subtotal_inr)}</span>
                </div>
                <div className="mt-3 flex flex-col gap-2">
                  {reorderPreview.can_apply && (
                    <button
                      type="button"
                      onClick={() => void applyReorder()}
                      disabled={reorderBusy !== null}
                      className="inline-flex h-10 items-center justify-center gap-2 rounded-full bg-foreground px-4 text-sm font-semibold text-background hover:opacity-90 disabled:opacity-45"
                    >
                      {reorderBusy === 'apply' ? <LoaderCircle aria-hidden="true" className="size-4 animate-spin" /> : <ShoppingBasket aria-hidden="true" className="size-4" />}
                      Add these items to basket
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => { setReorderPreview(null); setReorderError('') }}
                    disabled={reorderBusy !== null}
                    className="inline-flex h-10 items-center justify-center rounded-full border border-border px-4 text-sm font-semibold hover:bg-secondary disabled:opacity-45"
                  >
                    Close
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-border p-5">
            <h2 className="font-semibold">How live updates work</h2>
            <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
              Status changes follow a deterministic simulated timeline (placed → accepted → preparing → out for delivery → delivered) and are saved with real timestamps. This page streams changes over an authenticated connection and reconnects automatically; if live streaming is unavailable it falls back to polling. Real status changes are also pushed into your Genie conversation.
            </p>
          </div>
        </div>
      </div>
    </section>
  )
}
