'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import useSWR from 'swr'
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  Clock3,
  LoaderCircle,
  MapPin,
  ShieldAlert,
  ShieldCheck,
  ShoppingBasket,
} from 'lucide-react'
import { formatRupees } from '@/lib/db-types'
import type {
  AddToCartOutput,
  CartItemSummary,
  ErrorPayload,
  GenieState,
  GetMenuOutput,
  OrderActionStatus,
  OrderActionView,
  OrderPreviewOutput,
  OrderPreviewView,
  SearchRestaurantsOutput,
  TrackedOrderOutput,
} from '@/lib/genie/types'

const PENDING_STATUSES: OrderActionStatus[] = ['AWAITING_CONFIRMATION', 'AWAITING_ADDITIONAL_APPROVAL', 'PLACING']

function shortId(value: string | null | undefined) {
  if (!value) return ''
  return value.length > 10 ? `${value.slice(0, 8)}…` : value
}

function formatClock(totalSeconds: number) {
  const safe = Math.max(0, totalSeconds)
  const minutes = Math.floor(safe / 60)
  const seconds = safe % 60
  return `${minutes}:${seconds.toString().padStart(2, '0')}`
}

function formatTime(iso: string | null | undefined) {
  if (!iso) return 'soon'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return 'soon'
  return date.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' })
}

function useCountdown(targetIso: string | null | undefined) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!targetIso) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [targetIso])
  if (!targetIso) return 0
  return Math.max(0, Math.floor((new Date(targetIso).getTime() - now) / 1000))
}

function Eyebrow({ children }: { children: React.ReactNode }) {
  return <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-primary">{children}</p>
}

function VegMark({ vegType }: { vegType: string }) {
  const label = vegType === 'veg' ? 'Veg' : vegType === 'egg' ? 'Egg' : 'Non-veg'
  const color = vegType === 'veg' ? 'text-[var(--success)] border-[var(--success)]' : vegType === 'egg' ? 'text-foreground/60 border-foreground/50' : 'text-primary border-primary'
  return (
    <span className={`inline-flex items-center gap-1.5 text-[10px] font-semibold ${color.split(' ')[0]}`}>
      <span aria-hidden="true" className={`grid size-3.5 place-items-center rounded-[3px] border ${color}`}>
        <span className="size-1.5 rounded-full bg-current" />
      </span>
      {label}
    </span>
  )
}

function SpiceMeter({ level }: { level: number }) {
  const safe = Math.max(0, Math.min(5, Math.round(level)))
  return (
    <span className="inline-flex items-center gap-1.5 text-[10px] text-muted-foreground">
      <span className="inline-flex gap-0.5" aria-hidden="true">
        {Array.from({ length: 5 }).map((_, index) => (
          <span key={index} className={`h-2.5 w-1 rounded-full ${index < safe ? 'bg-primary/80' : 'bg-border'}`} />
        ))}
      </span>
      Spice {safe}/5
    </span>
  )
}

export function RestaurantResultsCard({ output }: { output: SearchRestaurantsOutput }) {
  const restaurants = Array.isArray(output.restaurants) ? output.restaurants : []
  return (
    <section className="rounded-2xl border border-border bg-card p-4" aria-label="Restaurant results">
      <div className="flex items-baseline justify-between gap-3">
        <Eyebrow>Open restaurants{output.city ? ` · ${output.city}` : ''}</Eyebrow>
        <span className="font-mono text-[10px] uppercase tracking-[0.08em] text-muted-foreground">{restaurants.length} found</span>
      </div>
      {restaurants.length === 0 ? (
        <p className="mt-3 text-sm leading-relaxed text-muted-foreground">No published, open restaurant matched that search in your saved city right now.</p>
      ) : (
        <ul className="mt-3 flex flex-col divide-y divide-border">
          {restaurants.map((restaurant) => (
            <li key={restaurant.id} className="py-2.5 first:pt-0 last:pb-0">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <Link href={`/restaurants/${restaurant.id}`} className="inline-flex items-center gap-1 text-sm font-semibold hover:text-primary">
                    {restaurant.name}
                    <ArrowUpRight aria-hidden="true" className="size-3.5 text-muted-foreground" />
                  </Link>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {restaurant.cuisine} · {restaurant.city}
                    {restaurant.open_hours ? ` · ${restaurant.open_hours}` : ''}
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  <p className="font-mono text-[11px] text-foreground">{restaurant.rating != null ? `${restaurant.rating.toFixed(1)} rating` : 'No rating yet'}</p>
                  {restaurant.price_band ? <p className="mt-0.5 font-mono text-[10px] text-muted-foreground">{'₹'.repeat(Math.max(1, Math.min(4, restaurant.price_band)))}</p> : null}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

export function RecommendationCards({ output }: { output: GetMenuOutput }) {
  const dishes = Array.isArray(output.dishes) ? output.dishes : []
  const applied = output.conversation_filter?.applied ?? []
  const excluded = output.conversation_filter?.excluded ?? 0
  return (
    <section className="rounded-2xl border border-border bg-card p-4" aria-label="Dish recommendations">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <Eyebrow>{output.restaurant ? `Menu · ${output.restaurant.name}` : 'Dishes that fit your limits'}</Eyebrow>
        <span className="font-mono text-[10px] uppercase tracking-[0.08em] text-muted-foreground">
          {dishes.length} eligible{excluded > 0 ? ` · ${excluded} hidden` : ''}
        </span>
      </div>
      {output.restaurant && (
        <p className="mt-1 text-xs text-muted-foreground">
          {output.restaurant.cuisine} · {output.restaurant.city} · open now
        </p>
      )}
      {applied.length > 0 && (
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          <span className="font-mono text-[9px] uppercase tracking-[0.1em] text-muted-foreground">Enforced</span>
          {applied.map((limit) => (
            <span key={limit} className="rounded-full border border-border bg-secondary/70 px-2 py-0.5 font-mono text-[10px] tracking-tight text-foreground/80">
              {limit}
            </span>
          ))}
        </div>
      )}
      {dishes.length === 0 ? (
        <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
          No eligible dish matched your active limits right now. The live menu was searched — nothing was invented to fill the gap.
        </p>
      ) : (
        <ul className="mt-3 grid gap-2.5 sm:grid-cols-2">
          {dishes.map((dish) => (
            <li key={dish.id} className="flex flex-col rounded-xl border border-border bg-background/60 p-3">
              <div className="flex items-start justify-between gap-2">
                <h3 className="text-sm font-semibold leading-snug text-balance">{dish.name}</h3>
                <p className="shrink-0 text-sm font-semibold">{formatRupees(dish.price_inr)}</p>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                {dish.restaurant_name} · {dish.restaurant_cuisine}
              </p>
              <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5">
                <VegMark vegType={dish.veg_type} />
                {dish.jain_friendly && <span className="font-mono text-[10px] uppercase tracking-[0.08em] text-muted-foreground">Jain friendly</span>}
                <SpiceMeter level={dish.spice_level} />
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[10px] text-muted-foreground">
                <span className="inline-flex items-center gap-1">
                  <Clock3 aria-hidden="true" className="size-3" /> ~{Math.max(25, dish.prep_minutes + 15)} min ETA
                </span>
                {dish.rating != null && <span>{dish.rating.toFixed(1)} rating</span>}
              </div>
              <p className={`mt-2 text-[11px] leading-relaxed ${dish.allergens_complete ? 'text-muted-foreground' : 'text-primary'}`}>
                {!dish.allergens_complete
                  ? 'Allergen data incomplete — this dish fails safety checks.'
                  : dish.allergens.length > 0
                    ? `Declares: ${dish.allergens.join(', ')}`
                    : 'No allergens declared'}
              </p>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-3 text-[10px] leading-relaxed text-muted-foreground">
        Straight from the live Twiggy MCP menu result. Allergen tags cannot confirm kitchen cross-contact.
      </p>
    </section>
  )
}

const ACTION_LABELS: Record<string, string> = {
  add: 'Added to basket',
  remove: 'Removed from basket',
  set: 'Quantity updated',
  replace: 'Basket replaced',
}

export function CartUpdateCard({ output }: { output: AddToCartOutput }) {
  const cart = output.cart
  const dish = cart?.items.find((item) => item.dish_id === output.dish_id)
  const label = ACTION_LABELS[output.action] ?? 'Basket updated'
  return (
    <section className="flex items-center gap-3 rounded-2xl border border-border bg-card p-3.5" aria-label="Basket update">
      <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-secondary text-foreground">
        <ShoppingBasket aria-hidden="true" className="size-4" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-baseline gap-x-2">
          <span className="text-xs font-semibold">{label}</span>
          {dish && <span className="truncate text-xs text-muted-foreground">{output.quantity > 0 && output.action !== 'remove' ? `${output.quantity} × ` : ''}{dish.dish_name}</span>}
        </p>
        {cart && (
          <p className="mt-0.5 font-mono text-[10px] uppercase tracking-[0.06em] text-muted-foreground">
            {cart.item_count} item{cart.item_count === 1 ? '' : 's'} · {formatRupees(cart.total_inr)}
            {cart.restaurant_name ? ` · ${cart.restaurant_name}` : ''} · server totals
          </p>
        )}
      </div>
    </section>
  )
}

export function BudgetWarningCard({ payload }: { payload: ErrorPayload }) {
  return (
    <section className="rounded-2xl border border-primary/35 bg-primary/5 p-3.5" role="note" aria-label="Budget warning">
      <p className="flex items-center gap-2 text-xs font-semibold text-primary">
        <ShieldAlert aria-hidden="true" className="size-4" /> Over your budget
      </p>
      <p className="mt-1.5 text-sm leading-relaxed">{payload.message}</p>
      {typeof payload.budget_inr === 'number' && (
        <p className="mt-1 font-mono text-[10px] uppercase tracking-[0.06em] text-muted-foreground">Saved budget {formatRupees(payload.budget_inr)} · nothing was added</p>
      )}
    </section>
  )
}

const BLOCK_TITLES: Record<string, string> = {
  ALLERGEN_VIOLATION: 'Allergen conflict blocked',
  ALLERGEN_DATA_UNKNOWN: 'Allergen data incomplete — blocked',
  DIET_VIOLATION: 'Saved dietary rule blocked this',
  RESTAURANT_CLOSED: 'Restaurant is closed',
  DISH_UNAVAILABLE: 'Dish is no longer available',
  OUTSIDE_PROFILE_CITY: 'Outside your saved city',
  MIXED_RESTAURANTS: 'One restaurant per order',
  CART_RESTAURANT_MISMATCH: 'One restaurant per order',
  INVALID_QUANTITY: 'Quantity limit reached',
  EMPTY_CART: 'Nothing in the basket yet',
  ADDRESS_REQUIRED: 'Delivery address needed',
}

export function BackendBlockCard({ payload }: { payload: ErrorPayload }) {
  const title = BLOCK_TITLES[payload.code] ?? 'Backend guardrail blocked this'
  const sensitive = ['ALLERGEN_VIOLATION', 'ALLERGEN_DATA_UNKNOWN', 'DIET_VIOLATION'].includes(payload.code)
  return (
    <section className={`rounded-2xl border p-3.5 ${sensitive ? 'border-primary/35 bg-primary/5' : 'border-border bg-card'}`} role="note" aria-label="Safety warning">
      <p className={`flex items-center gap-2 text-xs font-semibold ${sensitive ? 'text-primary' : 'text-foreground'}`}>
        <ShieldAlert aria-hidden="true" className="size-4" /> {title}
      </p>
      <p className="mt-1.5 text-sm leading-relaxed">{payload.message}</p>
      <p className="mt-1 font-mono text-[10px] uppercase tracking-[0.06em] text-muted-foreground">Rejected server-side · nothing was changed</p>
    </section>
  )
}

export function ClarifyingQuestionCard({ question }: { question: string }) {
  return (
    <div className="mt-2 inline-flex max-w-full items-start gap-2.5 rounded-2xl rounded-tl-sm border border-border bg-secondary/70 px-3.5 py-3">
      <span aria-hidden="true" className="mt-0.5 font-mono text-[10px] uppercase tracking-[0.12em] text-primary">One question</span>
      <p className="text-sm font-medium leading-relaxed">{question}</p>
    </div>
  )
}

function PreviewLines({ preview }: { preview: OrderPreviewView }) {
  return (
    <ul className="mt-3 flex flex-col gap-2 rounded-2xl border border-border bg-background/60 p-3.5 text-sm">
      {preview.lines.map((line) => (
        <li key={line.dish_id} className="flex justify-between gap-4">
          <span className="min-w-0">
            <span className="font-mono text-xs text-muted-foreground">{line.quantity}×</span> {line.dish_name}
          </span>
          <span className="shrink-0 font-medium">{formatRupees(line.line_total_inr)}</span>
        </li>
      ))}
      <li className="mt-0.5 flex justify-between gap-4 border-t border-border pt-2.5 text-muted-foreground">
        <span>Subtotal</span>
        <span>{formatRupees(preview.subtotal_inr)}</span>
      </li>
      <li className="flex justify-between gap-4 text-muted-foreground">
        <span>Delivery</span>
        <span>{preview.delivery_fee_inr === 0 ? 'Free' : formatRupees(preview.delivery_fee_inr)}</span>
      </li>
      <li className="flex justify-between gap-4 text-base font-semibold">
        <span>Total</span>
        <span>{formatRupees(preview.total_inr)}</span>
      </li>
    </ul>
  )
}

const INVALIDATED_COPY: Record<string, string> = {
  CART_CHANGED: 'Your basket changed after this preview, so the approval was cancelled. Ask Genie for a fresh preview when the basket is final.',
  SUPERSEDED: 'A newer preview replaced this one.',
  CONFIRMATION_INVALIDATED: 'This confirmation is no longer valid. Check your Orders, then ask Genie for a fresh preview if you still need it.',
  PLACEMENT_UNCERTAIN: 'We could not confirm whether that order went through. Check your Orders before trying again.',
  PLACEMENT_INTERRUPTED: 'Placement was interrupted before it finished. Check your Orders before trying again.',
}

type StatusResponse = { ok: true; action: OrderActionView }

async function fetchAction(url: string): Promise<StatusResponse> {
  const response = await fetch(url, { cache: 'no-store' })
  const payload = await response.json().catch(() => ({}))
  if (!response.ok || payload?.ok !== true) throw new Error(payload?.error ?? 'Could not load this preview.')
  return payload as StatusResponse
}

export function OrderPreviewCard({
  actionId,
  initial,
  onSettled,
}: {
  actionId: string
  initial: OrderPreviewOutput
  onSettled?: (info: { conversationState?: GenieState }) => void
}) {
  const { data, error, mutate } = useSWR<StatusResponse>(`/api/genie/order-actions/${actionId}`, fetchAction, {
    refreshInterval: (latest) => (latest?.action && PENDING_STATUSES.includes(latest.action.status) ? 5000 : 0),
    revalidateOnFocus: true,
  })
  const [acting, setActing] = useState(false)
  const [notice, setNotice] = useState('')

  const action = data?.action ?? null
  const status: OrderActionStatus = action?.status ?? 'AWAITING_CONFIRMATION'
  const preview: OrderPreviewView = action?.preview ?? initial.order
  const requiresAdditional = action?.requiresAdditionalApproval ?? initial.requires_additional_approval
  const threshold = action?.largeOrderThresholdInr ?? initial.large_order_threshold_inr
  const expiresAt = action?.expiresAt ?? initial.expires_at
  const approvalExpiresAt = action?.approvalExpiresAt ?? null
  const remaining = useCountdown(status === 'AWAITING_CONFIRMATION' ? expiresAt : null)
  const approvalRemaining = useCountdown(status === 'AWAITING_ADDITIONAL_APPROVAL' ? approvalExpiresAt : null)
  const receipt = action?.receipt ?? null

  async function confirm() {
    if (acting) return
    setActing(true)
    setNotice('')
    try {
      const response = await fetch(`/api/genie/order-actions/${actionId}/confirm`, { method: 'POST' })
      const payload = await response.json().catch(() => ({})) as {
        ok?: boolean
        error?: string
        action?: OrderActionView
        conversationState?: GenieState
      }
      if (payload.action) await mutate({ ok: true, action: payload.action }, { revalidate: false })
      else await mutate()
      if (payload.conversationState) onSettled?.({ conversationState: payload.conversationState })
      if (!response.ok || payload.ok !== true) {
        setNotice(payload.error ?? 'We could not complete that approval. Review the preview and try again.')
        return
      }
      onSettled?.({ conversationState: payload.conversationState })
      await mutate()
    } catch {
      setNotice('The connection was interrupted. Refresh the preview and check your Orders before trying again.')
      await mutate().catch(() => {})
    } finally {
      setActing(false)
    }
  }

  const placed = status === 'PLACED' && receipt
  const invalidated = status === 'INVALIDATED'
  const expired = status === 'EXPIRED'
  const localExpired = status === 'AWAITING_CONFIRMATION' && remaining <= 0
  const approvalExpired = status === 'AWAITING_ADDITIONAL_APPROVAL' && approvalRemaining <= 0
  const busy = acting || status === 'PLACING'

  return (
    <section className="overflow-hidden rounded-2xl border border-border bg-card" aria-label="Order preview">
      <div className="flex items-start justify-between gap-3 border-b border-border px-4 py-3.5">
        <div className="min-w-0">
          <Eyebrow>
            {placed ? 'Order placed' : invalidated ? 'Preview cancelled' : expired ? 'Preview expired' : status === 'AWAITING_ADDITIONAL_APPROVAL' ? 'Exact total approved' : status === 'PLACING' ? 'Placing order' : 'Order preview'}
          </Eyebrow>
          <h3 className="mt-1 font-serif text-lg font-semibold leading-tight tracking-[-0.02em]">{preview.restaurant.name}</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {preview.restaurant.city ?? 'Your city'} · {preview.item_count} item{preview.item_count === 1 ? '' : 's'} · ~{preview.eta_minutes} min
          </p>
        </div>
        <span className={`shrink-0 rounded-full px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.08em] ${placed ? 'bg-[var(--success)]/15 text-[var(--success)]' : invalidated || expired ? 'bg-secondary text-muted-foreground' : 'bg-primary/10 text-primary'}`}>
          {status.replaceAll('_', ' ').toLowerCase()}
        </span>
      </div>

      <div className="px-4 py-4">
        {placed ? (
          <div aria-live="polite">
            <span className="grid size-10 place-items-center rounded-full bg-[var(--success)] text-background">
              <Check aria-hidden="true" className="size-5" />
            </span>
            <p className="mt-3 text-sm leading-relaxed">
              {receipt.restaurant.name} received order <span className="font-mono">{shortId(receipt.order_id)}</span> for <strong>{formatRupees(receipt.total_inr)}</strong>. Estimated delivery {formatTime(receipt.estimated_delivery_at)} (~{receipt.eta_minutes} min).
            </p>
            <dl className="mt-3 grid gap-2 rounded-2xl border border-border bg-background/60 p-3.5 text-sm">
              <div className="flex justify-between gap-4"><dt className="text-muted-foreground">Status</dt><dd className="font-semibold">{receipt.status.replaceAll('_', ' ')}</dd></div>
              <div className="flex justify-between gap-4"><dt className="text-muted-foreground">Total</dt><dd className="font-semibold">{formatRupees(receipt.total_inr)}</dd></div>
              <div className="flex justify-between gap-4"><dt className="text-muted-foreground">Deliver to</dt><dd className="max-w-[62%] text-right">{receipt.delivery_address}</dd></div>
            </dl>
            {receipt.cancellation_policy && (
              <p className="mt-2.5 text-[11px] leading-relaxed text-muted-foreground">{receipt.cancellation_policy}</p>
            )}
            <div className="mt-3.5 flex flex-wrap gap-2.5">
              <Link href={`/orders/${receipt.order_id}`} className="inline-flex h-10 flex-1 items-center justify-center gap-2 rounded-full bg-foreground px-4 text-xs font-semibold text-background">
                Track order <ArrowRight aria-hidden="true" className="size-3.5" />
              </Link>
              <Link href="/orders" className="inline-flex h-10 items-center justify-center rounded-full border border-border px-4 text-xs font-semibold hover:bg-secondary">
                All orders
              </Link>
            </div>
            <p className="mt-2 text-[10px] text-muted-foreground">Payment is not collected by Twiggy.</p>
          </div>
        ) : invalidated || expired ? (
          <div role="status">
            <p className="flex items-center gap-2 text-sm font-semibold">
              <ShieldAlert aria-hidden="true" className="size-4 text-primary" /> {expired ? 'This preview expired' : 'This approval was cancelled'}
            </p>
            <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
              {expired
                ? 'Previews stay valid for a few minutes. Ask Genie for a fresh preview — nothing was ordered.'
                : INVALIDATED_COPY[action?.invalidatedReason ?? ''] ?? 'This preview is no longer valid. Ask Genie for a fresh preview — nothing was ordered.'}
            </p>
          </div>
        ) : (
          <>
            <PreviewLines preview={preview} />
            <p className="mt-3 flex items-start gap-2 text-xs leading-relaxed text-muted-foreground">
              <MapPin aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-primary" />
              <span>Deliver to {preview.delivery_address} · estimated {formatTime(preview.estimated_delivery_at)}</span>
            </p>

            {status === 'AWAITING_CONFIRMATION' && !requiresAdditional && (
              <>
                {localExpired ? (
                  <p className="mt-3 rounded-xl border border-border bg-secondary/70 px-3.5 py-2.5 text-xs leading-relaxed text-muted-foreground">This preview expired locally. Refreshing its status — ask Genie for a fresh preview if it stays expired.</p>
                ) : (
                  <p className="mt-3 text-[11px] leading-relaxed text-muted-foreground">
                    Nothing is ordered until you press this button. It approves this exact basket, address and total.
                    {remaining > 0 ? ` Expires in ${formatClock(remaining)}.` : ''}
                  </p>
                )}
                <button
                  type="button"
                  onClick={() => void confirm()}
                  disabled={busy || localExpired}
                  className="mt-2.5 inline-flex h-11 w-full items-center justify-center gap-2 rounded-full bg-foreground px-5 text-sm font-semibold text-background transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {acting ? <LoaderCircle aria-hidden="true" className="size-4 animate-spin" /> : <ShoppingBasket aria-hidden="true" className="size-4" />}
                  Place order · {formatRupees(preview.total_inr)}
                </button>
              </>
            )}

            {status === 'AWAITING_CONFIRMATION' && requiresAdditional && (
              <div className="mt-3 rounded-2xl border border-primary/35 bg-primary/5 p-3.5">
                <p className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.12em] text-primary">
                  <ShieldAlert aria-hidden="true" className="size-3.5" /> Above {formatRupees(threshold)}
                </p>
                <p className="mt-2 text-sm leading-relaxed">
                  This order totals <strong>{formatRupees(preview.total_inr)}</strong>. Orders above {formatRupees(threshold)} need a separate, explicit approval of this exact total. Approving records your consent for this basket and does not place the order yet.
                </p>
                {localExpired ? (
                  <p className="mt-2 text-xs text-muted-foreground">This preview expired. Ask Genie for a fresh preview — nothing was ordered.</p>
                ) : (
                  <button
                    type="button"
                    onClick={() => void confirm()}
                    disabled={busy || localExpired}
                    className="mt-3 inline-flex h-11 w-full items-center justify-center gap-2 rounded-full bg-foreground px-5 text-sm font-semibold text-background transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    {acting ? <LoaderCircle aria-hidden="true" className="size-4 animate-spin" /> : <ShieldCheck aria-hidden="true" className="size-4" />}
                    Approve this total · {formatRupees(preview.total_inr)}
                  </button>
                )}
                {remaining > 0 && <p className="mt-2 text-center font-mono text-[10px] text-muted-foreground">Preview valid for {formatClock(remaining)}</p>}
              </div>
            )}

            {status === 'AWAITING_ADDITIONAL_APPROVAL' && (
              <div className="mt-3 rounded-2xl border border-primary/35 bg-primary/5 p-3.5">
                <p className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.12em] text-primary">
                  <ShieldCheck aria-hidden="true" className="size-3.5" /> Additional approval recorded
                </p>
                <p className="mt-2 text-sm leading-relaxed">
                  {approvalExpired
                    ? 'The approval window closed before placement. Refresh the approval to approve this total again.'
                    : `Final step: place this order for ${formatRupees(preview.total_inr)}. The order is still not placed until you press below.`}
                </p>
                {!approvalExpired && approvalRemaining > 0 && (
                  <p className="mt-1 font-mono text-[10px] uppercase tracking-[0.08em] text-muted-foreground">Approval valid for {formatClock(approvalRemaining)}</p>
                )}
                <button
                  type="button"
                  onClick={() => void confirm()}
                  disabled={busy}
                  className="mt-3 inline-flex h-11 w-full items-center justify-center gap-2 rounded-full bg-foreground px-5 text-sm font-semibold text-background transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {acting ? <LoaderCircle aria-hidden="true" className="size-4 animate-spin" /> : <ShoppingBasket aria-hidden="true" className="size-4" />}
                  {approvalExpired ? 'Refresh approval' : `Place order now · ${formatRupees(preview.total_inr)}`}
                </button>
              </div>
            )}

            {status === 'PLACING' && (
              <p role="status" className="mt-3 flex items-center gap-2 rounded-xl border border-border bg-secondary/60 px-3.5 py-3 text-sm">
                <LoaderCircle aria-hidden="true" className="size-4 animate-spin text-primary" /> Placing your order with Twiggy… check Orders if this takes more than a moment.
              </p>
            )}

            {(notice || error) && (
              <p role="alert" className="mt-3 rounded-xl border border-primary/35 bg-primary/5 px-3.5 py-2.5 text-xs leading-relaxed text-primary">
                {notice || 'The preview status could not be refreshed. The buttons below still verify everything on the server.'}
              </p>
            )}

            <p className="mt-3 flex items-start gap-2 text-[10px] leading-relaxed text-muted-foreground">
              <ShieldCheck aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-[var(--success)]" />
              Prices, availability, dietary, allergen, budget and address rules are re-checked by the MCP backend when you confirm. One order can only contain one restaurant. Allergen tags cannot confirm kitchen cross-contact.
            </p>
          </>
        )}
      </div>
    </section>
  )
}

const ORDER_STEPS = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED']

export function TrackingCard({ output, kind }: { output: TrackedOrderOutput; kind: 'track' | 'cancel' }) {
  const order = output.order
  const eventStatuses = Array.isArray(output.events) ? output.events.map((event) => event.status) : []
  const cancelled = order.status === 'CANCELLED'
  const reached = new Set(eventStatuses)
  if (order.status) reached.add(order.status)
  const items = Array.isArray(output.items) ? output.items : []

  return (
    <section className="rounded-2xl border border-border bg-card p-4" aria-label="Order tracking">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <Eyebrow>{kind === 'cancel' ? (cancelled ? 'Order cancelled' : 'Cancellation check') : 'Live order status'}</Eyebrow>
          <h3 className="mt-1 font-serif text-lg font-semibold leading-tight tracking-[-0.02em]">{order.restaurant_name ?? 'Your order'}</h3>
          <p className="mt-0.5 font-mono text-[10px] uppercase tracking-[0.08em] text-muted-foreground">Order {shortId(order.id)}</p>
        </div>
        <span className={`shrink-0 rounded-full px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.08em] ${cancelled ? 'bg-secondary text-muted-foreground' : order.status === 'DELIVERED' ? 'bg-[var(--success)]/15 text-[var(--success)]' : 'bg-primary/10 text-primary'}`}>
          {order.status.replaceAll('_', ' ').toLowerCase()}
        </span>
      </div>

      {cancelled ? (
        <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
          This order was cancelled{order.cancelled_at ? ` at ${formatTime(order.cancelled_at)}` : ''}. No further delivery is expected.
        </p>
      ) : (
        <ol className="mt-3.5 flex items-center gap-1 overflow-x-auto pb-1" aria-label="Order progress">
          {ORDER_STEPS.map((step, index) => {
            const done = reached.has(step)
            return (
              <li key={step} className="flex min-w-0 flex-1 items-center gap-1">
                <div className="flex min-w-0 flex-col items-center gap-1">
                  <span className={`grid size-6 shrink-0 place-items-center rounded-full ${done ? 'bg-foreground text-background' : 'border border-border bg-secondary/60 text-muted-foreground'}`}>
                    {done ? <Check aria-hidden="true" className="size-3" /> : <span className="size-1.5 rounded-full bg-current" />}
                  </span>
                  <span className={`whitespace-nowrap font-mono text-[8px] uppercase tracking-[0.04em] ${done ? 'text-foreground' : 'text-muted-foreground'}`}>{step.replaceAll('_', ' ')}</span>
                </div>
                {index < ORDER_STEPS.length - 1 && <span aria-hidden="true" className={`h-px min-w-2 flex-1 ${reached.has(ORDER_STEPS[index + 1]) ? 'bg-foreground/60' : 'bg-border'}`} />}
              </li>
            )
          })}
        </ol>
      )}

      {!cancelled && (
        <p className="mt-2.5 text-xs text-muted-foreground">
          Estimated delivery {formatTime(order.estimated_delivery_at)} (~{order.eta_minutes} min) · {order.can_cancel ? 'Cancellation is still open from Orders' : 'Cancellation window closed'}
        </p>
      )}

      {items.length > 0 && (
        <ul className="mt-3 flex flex-col gap-1.5 border-t border-border pt-3 text-xs">
          {items.map((item, index) => (
            <li key={`${item.dish_id ?? item.dish_name}-${index}`} className="flex justify-between gap-3">
              <span className="min-w-0"><span className="font-mono text-muted-foreground">{item.quantity}×</span> {item.dish_name}</span>
              <span className="shrink-0 font-medium">{formatRupees(item.line_total_inr)}</span>
            </li>
          ))}
          <li className="flex justify-between gap-3 pt-1 text-sm font-semibold">
            <span>Total</span><span>{formatRupees(order.total_inr)}</span>
          </li>
        </ul>
      )}

      {order.cancellation_policy && <p className="mt-2.5 text-[11px] leading-relaxed text-muted-foreground">{order.cancellation_policy}</p>}

      <div className="mt-3.5 flex items-center gap-3">
        <Link href={`/orders/${order.id}`} className="inline-flex h-9 items-center gap-1.5 rounded-full border border-border px-3.5 text-xs font-semibold hover:bg-secondary">
          Open order <ArrowUpRight aria-hidden="true" className="size-3.5" />
        </Link>
      </div>
    </section>
  )
}

export function CartItemRow({ item, onRemove, onAdd, busy }: { item: CartItemSummary; onRemove: () => void; onAdd: () => void; busy: boolean }) {
  return (
    <article className="rounded-xl border border-border bg-card p-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="truncate text-sm font-semibold">{item.dish_name}</h3>
          <p className="mt-1 truncate text-xs text-muted-foreground">{item.restaurant_name}</p>
        </div>
        <p className="shrink-0 text-sm font-semibold">{formatRupees(item.line_total_inr)}</p>
      </div>
      <div className="mt-3 flex items-center justify-between">
        <button type="button" onClick={onRemove} disabled={busy} className="rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-secondary disabled:opacity-40">Remove one</button>
        <span className="font-mono text-xs">Qty {item.quantity}</span>
        <button type="button" onClick={onAdd} disabled={busy} className="rounded-md px-2 py-1 text-xs font-medium hover:bg-secondary disabled:opacity-40">Add one</button>
      </div>
      {!item.allergens_complete ? (
        <p className="mt-2 text-[10px] text-primary">Allergen data incomplete; this item will fail safety checks.</p>
      ) : item.allergens.length > 0 ? (
        <p className="mt-2 text-[10px] text-muted-foreground">Declares {item.allergens.join(', ')}</p>
      ) : null}
    </article>
  )
}
