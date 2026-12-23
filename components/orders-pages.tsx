'use client'

import Link from 'next/link'
import { useState } from 'react'
import useSWR from 'swr'
import {
  ArrowLeft,
  ArrowRight,
  Ban,
  CheckCircle2,
  Clock3,
  LoaderCircle,
  MapPin,
  ShieldAlert,
} from 'lucide-react'
import { EmptyState } from '@/components/food-ui'
import { formatRupees } from '@/lib/db-types'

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
  delivery_fee_inr: number
  total_inr: number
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

const LIFECYCLE = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'] as const
const ACTIVE_STATUSES = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY']

function statusLabel(status: string) {
  return status.replaceAll('_', ' ').toLowerCase().replace(/^./, (character) => character.toUpperCase())
}

function formatTime(value: string) {
  return new Date(value).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })
}

function formatDateTime(value: string) {
  return new Date(value).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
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
    refreshInterval: (latest) => latest?.some((order) => ACTIVE_STATUSES.includes(order.status)) ? 15_000 : 0,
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
      {!data?.length ? (
        <EmptyState
          title="No orders yet"
          detail="Add an eligible dish to your basket and review it to place your first order. No sample orders are shown."
          action={<Link href="/discover" className="rounded-full border border-border px-4 py-2.5 text-sm font-semibold hover:bg-secondary">Browse restaurants</Link>}
        />
      ) : (
        <div className="mt-7 flex flex-col gap-3">
          {data.map((order) => (
            <Link
              key={order.id}
              href={`/orders/${order.id}`}
              className="group flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-border bg-card p-5 transition-colors hover:bg-secondary/40"
            >
              <div className="min-w-0">
                <p className="truncate font-semibold">{order.restaurant_name ?? 'Restaurant'} · <span className="font-mono text-xs font-normal text-muted-foreground">{order.id.slice(0, 8)}</span></p>
                <p className="mt-1 text-xs text-muted-foreground">{formatDateTime(order.created_at)}</p>
              </div>
              <div className="flex items-center gap-3">
                {ACTIVE_STATUSES.includes(order.status) && (
                  <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                    <Clock3 aria-hidden="true" className="size-3.5" /> ETA {formatTime(order.estimated_delivery_at)}
                  </span>
                )}
                <span className={`rounded-full px-3 py-1 text-xs font-medium ${order.status === 'CANCELLED' ? 'border border-primary/30 text-primary' : 'bg-secondary'}`}>
                  {statusLabel(order.status)}
                </span>
                <p className="font-semibold">{formatRupees(order.total_inr)}</p>
                <ArrowRight aria-hidden="true" className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
              </div>
            </Link>
          ))}
        </div>
      )}
    </section>
  )
}

export function OrderDetailsPage({ orderId }: { orderId: string }) {
  const { data, error, isLoading, mutate } = useSWR(['twiggy-order-api', orderId], ([, id]) => fetchOrder(id as string), {
    refreshInterval: (latest) => (latest?.order && ACTIVE_STATUSES.includes(latest.order.status) ? 10_000 : 0),
  })
  const [confirming, setConfirming] = useState(false)
  const [reason, setReason] = useState('')
  const [cancelling, setCancelling] = useState(false)
  const [cancelError, setCancelError] = useState('')

  if (isLoading) return <p role="status" className="p-8 text-sm text-muted-foreground">Loading order details…</p>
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

  const { order, items, events } = data
  const currentIndex = LIFECYCLE.indexOf(order.status as typeof LIFECYCLE[number])
  const isCancelled = order.status === 'CANCELLED'
  const reachedStatuses = new Set(events.map((event) => event.status))
  const activeUntil = ACTIVE_STATUSES.includes(order.status)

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
    } catch {
      setCancelError('The connection was interrupted. Check the order status before trying again.')
      await mutate()
    } finally {
      setCancelling(false)
    }
  }

  return (
    <section className="mx-auto max-w-4xl px-5 py-8 sm:px-8 sm:py-12">
      <Link href="/orders" className="inline-flex items-center gap-2 text-sm font-semibold text-primary">
        <ArrowLeft aria-hidden="true" className="size-3.5" /> Your orders
      </Link>

      <div className="mt-5 flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="font-mono text-[10px] uppercase tracking-[0.15em] text-primary">Order tracking</p>
          <h1 className="mt-2 font-serif text-3xl font-semibold tracking-[-0.04em]">{order.restaurant_name ?? 'Order'}</h1>
          <p className="mt-1 font-mono text-xs text-muted-foreground">Order {order.id.slice(0, 8)} · placed {formatDateTime(order.created_at)}</p>
        </div>
        <span className={`rounded-full px-3 py-1.5 text-sm font-medium ${isCancelled ? 'border border-primary/30 text-primary' : 'bg-secondary'}`}>
          {statusLabel(order.status)}
        </span>
      </div>

      {isCancelled ? (
        <div className="mt-6 flex items-start gap-3 rounded-2xl border border-primary/30 bg-primary/5 p-4">
          <Ban aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-primary" />
          <div>
            <p className="text-sm font-semibold">This order was cancelled.</p>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              {order.cancelled_at ? `Cancelled ${formatDateTime(order.cancelled_at)}. ` : ''}No further status updates will be recorded.
            </p>
          </div>
        </div>
      ) : (
        <>
          <div className="mt-6 flex flex-wrap items-center gap-4 rounded-2xl border border-border bg-card p-4">
            <span className="grid size-10 place-items-center rounded-full bg-secondary">
              {order.status === 'DELIVERED' ? <CheckCircle2 aria-hidden="true" className="size-5" /> : <Clock3 aria-hidden="true" className="size-5" />}
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold">
                {order.status === 'DELIVERED'
                  ? 'Delivered'
                  : order.status === 'OUT_FOR_DELIVERY'
                    ? 'On the way to you'
                    : order.status === 'PREPARING'
                      ? 'The kitchen is preparing your food'
                      : order.status === 'ACCEPTED'
                        ? 'The restaurant accepted your order'
                        : 'Waiting for the restaurant to accept'}
              </p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {order.status === 'DELIVERED'
                  ? `${order.restaurant_name ?? 'The restaurant'} completed this order.`
                  : `Estimated delivery ${formatTime(order.estimated_delivery_at)} · ${order.eta_minutes} min window from placement`}
              </p>
            </div>
            {activeUntil && <LoaderCircle aria-hidden="true" className="size-4 animate-spin text-muted-foreground" />}
          </div>

          <ol aria-label="Order progress" className="mt-5 grid gap-2 sm:grid-cols-5">
            {LIFECYCLE.map((status, index) => {
              const reached = reachedStatuses.has(status) || (currentIndex >= 0 && index <= currentIndex)
              const current = order.status === status
              return (
                <li
                  key={status}
                  aria-current={current ? 'step' : undefined}
                  className={`rounded-xl border p-3 text-xs ${current ? 'border-primary bg-primary/5 font-semibold' : reached ? 'border-border' : 'border-border text-muted-foreground'}`}
                >
                  <span className="font-mono text-[10px] text-muted-foreground">{String(index + 1).padStart(2, '0')}</span>
                  <p className="mt-1">{statusLabel(status)}</p>
                </li>
              )
            })}
          </ol>
        </>
      )}

      <div className="mt-8 grid gap-5 lg:grid-cols-[minmax(0,1fr)_260px]">
        <div className="rounded-2xl border border-border bg-card p-5">
          <h2 className="font-semibold">Items</h2>
          {items.length ? (
            <div className="mt-4 flex flex-col gap-3">
              {items.map((item, index) => (
                <div key={`${item.dish_id ?? item.dish_name}-${index}`} className="flex justify-between gap-4 text-sm">
                  <span><span className="font-mono text-xs text-muted-foreground">{item.quantity}×</span> {item.dish_name}</span>
                  <span>{formatRupees(item.line_total_inr)}</span>
                </div>
              ))}
            </div>
          ) : (
            <p className="mt-3 text-sm text-muted-foreground">No item details are available for this order.</p>
          )}
          <div className="mt-5 border-t border-border pt-4 text-sm">
            <p className="flex justify-between"><span className="text-muted-foreground">Subtotal</span><span>{formatRupees(order.subtotal_inr)}</span></p>
            <p className="mt-2 flex justify-between"><span className="text-muted-foreground">Delivery</span><span>{order.delivery_fee_inr === 0 ? 'Free' : formatRupees(order.delivery_fee_inr)}</span></p>
            <p className="mt-3 flex justify-between border-t border-border pt-3 font-semibold"><span>Total</span><span>{formatRupees(order.total_inr)}</span></p>
          </div>
          <p className="mt-5 flex items-start gap-2 text-xs leading-relaxed text-muted-foreground">
            <MapPin aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
            <span>Delivering to {order.delivery_address ?? 'the saved delivery address'}.</span>
          </p>
        </div>

        <div className="flex flex-col gap-5">
          <div className="rounded-2xl border border-border bg-card p-5">
            <h2 className="font-semibold">Status history</h2>
            <ol className="mt-4 flex flex-col gap-3">
              {events.map((event, index) => (
                <li key={`${event.status}-${index}`} className="relative border-l border-border pl-4 text-xs">
                  <span className="absolute -left-[3px] top-1 size-1.5 rounded-full bg-primary" />
                  <p className="font-semibold">{statusLabel(event.status)}</p>
                  <p className="mt-0.5 font-mono text-[10px] text-muted-foreground">{formatDateTime(event.created_at)}</p>
                  {event.note && <p className="mt-1 leading-relaxed text-muted-foreground">{event.note}</p>}
                </li>
              ))}
            </ol>
          </div>

          {order.can_cancel ? (
            <div className="rounded-2xl border border-border bg-card p-5">
              <h2 className="flex items-center gap-2 font-semibold"><ShieldAlert aria-hidden="true" className="size-4" /> Cancellation</h2>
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
          ) : !isCancelled && (
            <div className="rounded-2xl border border-border p-5">
              <h2 className="font-semibold">Cancellation closed</h2>
              <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{order.cancellation_policy}</p>
              {cancelError && <p role="alert" className="mt-3 text-xs leading-relaxed text-primary">{cancelError}</p>}
            </div>
          )}
        </div>
      </div>
    </section>
  )
}
