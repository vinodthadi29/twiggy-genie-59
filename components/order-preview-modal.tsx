'use client'

import Link from 'next/link'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import {
  ArrowRight,
  Check,
  Clock3,
  LoaderCircle,
  MapPin,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  ShoppingBasket,
  X,
} from 'lucide-react'

type PreviewLine = {
  dish_id: string
  dish_name: string
  quantity: number
  unit_price_inr: number
  line_total_inr: number
}

type PreviewPayload = {
  ok: true
  confirmation_id: string
  expires_at: string
  expires_in_seconds: number
  requires_additional_approval: boolean
  large_order_threshold_inr: number
  order: {
    restaurant: { id: string; name: string; city: string | null }
    delivery_address: string
    item_count: number
    eta_minutes: number
    estimated_delivery_at: string
    lines: PreviewLine[]
    subtotal_inr: number
    delivery_fee_inr: number
    total_inr: number
  }
}

type ApprovalPayload = {
  ok: true
  approval_id: string
  expires_at: string
  expires_in_seconds: number
  total_inr: number
}

type PlacedPayload = {
  ok: true
  order_id: string
  status: string
  restaurant: { id: string; name: string }
  total_inr: number
  eta_minutes: number
  estimated_delivery_at: string
  delivery_address: string
}

type Step = 'review' | 'approval' | 'final' | 'success'

function formatInr(amount: number) {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(amount)
}

function formatClock(totalSeconds: number) {
  const safe = Math.max(0, totalSeconds)
  const minutes = Math.floor(safe / 60)
  const seconds = safe % 60
  return `${minutes}:${seconds.toString().padStart(2, '0')}`
}

type OrderPreviewModalProps = {
  open: boolean
  profileAddress?: string | null
  onClose: () => void
  onOrderPlaced: () => void
}

/** Mounts a fresh dialog on each open so per-open state resets without effect-driven setState. */
export function OrderPreviewModal({ open, profileAddress, onClose, onOrderPlaced }: OrderPreviewModalProps) {
  if (!open) return null
  return <OrderPreviewDialog profileAddress={profileAddress} onClose={onClose} onOrderPlaced={onOrderPlaced} />
}

function OrderPreviewDialog({
  profileAddress,
  onClose,
  onOrderPlaced,
}: {
  profileAddress?: string | null
  onClose: () => void
  onOrderPlaced: () => void
}) {
  const initialAddress = profileAddress?.trim() ?? ''
  const titleId = useId()
  const dialogRef = useRef<HTMLDivElement>(null)
  const [step, setStep] = useState<Step>('review')
  const [preview, setPreview] = useState<PreviewPayload | null>(null)
  const [approval, setApproval] = useState<ApprovalPayload | null>(null)
  const [placed, setPlaced] = useState<PlacedPayload | null>(null)
  const [address, setAddress] = useState(initialAddress)
  const [loading, setLoading] = useState(false)
  const [approving, setApproving] = useState(false)
  const [placing, setPlacing] = useState(false)
  const [error, setError] = useState('')
  const [needsAddress, setNeedsAddress] = useState(initialAddress === '')
  const [expiresAt, setExpiresAt] = useState(0)
  const [remaining, setRemaining] = useState(0)
  const [approvalExpiresAt, setApprovalExpiresAt] = useState(0)
  const [approvalRemaining, setApprovalRemaining] = useState(0)
  const [invalidated, setInvalidated] = useState(false)

  const requestPreview = useCallback(async (addressOverride?: string) => {
    setLoading(true)
    setError('')
    setInvalidated(false)
    setApproval(null)
    setApprovalExpiresAt(0)
    setStep('review')
    try {
      const trimmed = addressOverride?.trim()
      const response = await fetch('/api/orders/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(trimmed ? { delivery_address: trimmed } : {}),
      })
      const payload = await response.json().catch(() => ({})) as Partial<PreviewPayload> & { code?: string; error?: string; detail?: string }
      if (!response.ok || payload.ok !== true) {
        setPreview(null)
        setNeedsAddress(payload.code === 'ADDRESS_REQUIRED' && payload.detail !== 'ADDRESS_TOO_LONG')
        setError(payload.error ?? 'We could not review your basket right now. Please try again.')
        return
      }
      setPreview(payload as PreviewPayload)
      setAddress(payload.order?.delivery_address ?? trimmed ?? '')
      setExpiresAt(Date.now() + (payload.expires_in_seconds ?? 300) * 1000)
      setNeedsAddress(false)
    } catch {
      setPreview(null)
      setError('The connection was interrupted while reviewing your basket. Please try again.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!initialAddress) return
    const timer = window.setTimeout(() => { void requestPreview(initialAddress) }, 0)
    return () => window.clearTimeout(timer)
  }, [initialAddress, requestPreview])

  useEffect(() => {
    if (!preview || !expiresAt || step === 'success') return
    const tick = () => setRemaining(Math.max(0, Math.floor((expiresAt - Date.now()) / 1000)))
    tick()
    const timer = window.setInterval(tick, 1000)
    return () => window.clearInterval(timer)
  }, [preview, expiresAt, step])

  useEffect(() => {
    if (!approvalExpiresAt || step !== 'final') return
    const tick = () => setApprovalRemaining(Math.max(0, Math.floor((approvalExpiresAt - Date.now()) / 1000)))
    tick()
    const timer = window.setInterval(tick, 1000)
    return () => window.clearInterval(timer)
  }, [approvalExpiresAt, step])

  useEffect(() => {
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    dialogRef.current?.focus()
    return () => {
      document.body.style.overflow = previousOverflow
    }
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !placing && !approving) onClose()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [placing, approving, onClose])

  const expired = Boolean(preview) && remaining <= 0 && step !== 'success'
  const approvalExpired = step === 'final' && approvalRemaining <= 0

  async function approveOrder() {
    if (!preview || approving || expired) return
    setApproving(true)
    setError('')
    try {
      const response = await fetch('/api/orders/approve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmation_id: preview.confirmation_id }),
      })
      const payload = await response.json().catch(() => ({})) as Partial<ApprovalPayload> & { code?: string; error?: string }
      if (!response.ok || payload.ok !== true) {
        setError(payload.error ?? 'We could not record that approval. Please review your order again.')
        if (payload.code === 'CONFIRMATION_EXPIRED' || payload.code === 'CONFIRMATION_INVALIDATED' || payload.code === 'APPROVAL_NOT_REQUIRED') setInvalidated(true)
        return
      }
      setApproval(payload as ApprovalPayload)
      setApprovalExpiresAt(Date.now() + (payload.expires_in_seconds ?? 180) * 1000)
      setApprovalRemaining(payload.expires_in_seconds ?? 180)
      setStep('final')
    } catch {
      setError('The connection was interrupted while recording approval. Please try again.')
    } finally {
      setApproving(false)
    }
  }

  async function placeOrderNow() {
    if (!preview || placing || expired) return
    const requiresApproval = preview.requires_additional_approval
    if (requiresApproval && (!approval || approvalExpired)) return
    setPlacing(true)
    setError('')
    try {
      const response = await fetch('/api/orders/place', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          confirmation_id: preview.confirmation_id,
          ...(requiresApproval && approval ? { large_order_approval_id: approval.approval_id } : {}),
        }),
      })
      const payload = await response.json().catch(() => ({})) as Partial<PlacedPayload> & { code?: string; error?: string; detail?: string }
      if (!response.ok || payload.ok !== true) {
        if (payload.code === 'ADDITIONAL_APPROVAL_REQUIRED') {
          setApproval(null)
          setApprovalExpiresAt(0)
          setStep('approval')
          setError(payload.detail === 'APPROVAL_EXPIRED' || payload.detail === 'APPROVAL_MISMATCH'
            ? 'That approval is no longer valid for this order. Please approve the total again.'
            : (payload.error ?? 'This order needs a separate explicit approval before it can be placed.'))
          return
        }
        if (payload.code === 'CONFIRMATION_EXPIRED' || payload.code === 'CONFIRMATION_INVALIDATED' || payload.code === 'EMPTY_CART') {
          setInvalidated(true)
        }
        setError(payload.error ?? 'We could not place this order. Please review your basket again.')
        return
      }
      const success = payload as PlacedPayload
      setPlaced(success)
      setStep('success')
      onOrderPlaced()
    } catch {
      setError('The connection was interrupted while placing your order. Check your orders before trying again.')
    } finally {
      setPlacing(false)
    }
  }

  const busy = loading || approving || placing

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-foreground/45 p-0 backdrop-blur-[2px] sm:items-center sm:p-6"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !placing && !approving) onClose()
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="flex max-h-[92vh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl border border-border bg-background shadow-[var(--shadow-soft)] outline-none sm:rounded-3xl"
      >
        <div className="flex items-start justify-between gap-4 border-b border-border px-5 py-4 sm:px-6">
          <div>
            <p className="font-mono text-[10px] uppercase tracking-[0.15em] text-primary">
              {step === 'success' ? 'Order placed' : 'Review & confirm'}
            </p>
            <h2 id={titleId} className="mt-1 font-serif text-2xl font-semibold tracking-[-0.03em]">
              {step === 'success' ? 'Your order is on its way soon' : step === 'approval' ? 'Approve this high-value order' : step === 'final' ? 'One last tap to place it' : 'Review your order'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={placing}
            aria-label="Close order review"
            className="rounded-full border border-border p-2 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground disabled:opacity-40"
          >
            <X aria-hidden="true" className="size-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-5 sm:px-6">
          {step === 'success' && placed ? (
            <div aria-live="polite">
              <span className="grid size-11 place-items-center rounded-full bg-primary text-primary-foreground">
                <Check aria-hidden="true" className="size-5" />
              </span>
              <p className="mt-4 text-sm leading-relaxed text-muted-foreground">
                {placed.restaurant.name} received order <span className="font-mono text-foreground">{placed.order_id.slice(0, 8)}</span> for {formatInr(placed.total_inr)}. Estimated delivery {new Date(placed.estimated_delivery_at).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' })} IST. Payment is not collected by Twiggy.
              </p>
              <dl className="mt-5 grid gap-3 rounded-2xl border border-border bg-card p-4 text-sm">
                <div className="flex justify-between gap-4"><dt className="text-muted-foreground">Status</dt><dd className="font-semibold">{placed.status.replaceAll('_', ' ')}</dd></div>
                <div className="flex justify-between gap-4"><dt className="text-muted-foreground">Total</dt><dd className="font-semibold">{formatInr(placed.total_inr)}</dd></div>
                <div className="flex justify-between gap-4"><dt className="text-muted-foreground">Deliver to</dt><dd className="max-w-[60%] text-right">{placed.delivery_address}</dd></div>
              </dl>
              <div className="mt-5 flex flex-wrap gap-3">
                <Link href={`/orders/${placed.order_id}`} className="inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-full bg-foreground px-5 text-sm font-semibold text-background">
                  Track order <ArrowRight aria-hidden="true" className="size-4" />
                </Link>
                <button type="button" onClick={onClose} className="inline-flex h-11 items-center justify-center rounded-full border border-border px-5 text-sm font-semibold hover:bg-secondary">
                  Done
                </button>
              </div>
            </div>
          ) : needsAddress && !preview ? (
            <div>
              <p className="text-sm leading-relaxed text-muted-foreground">Add where this order should be delivered. The address is bound to the confirmation and can be changed before placing.</p>
              <form
                className="mt-4"
                onSubmit={(event) => {
                  event.preventDefault()
                  if (address.trim() && !loading) void requestPreview(address)
                }}
              >
                <label htmlFor="order-address" className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">Delivery address</label>
                <textarea
                  id="order-address"
                  rows={3}
                  maxLength={240}
                  value={address}
                  onChange={(event) => setAddress(event.target.value)}
                  placeholder="Flat, street, area, city, PIN"
                  className="mt-2 w-full resize-none rounded-2xl border border-border bg-card px-4 py-3 text-sm leading-relaxed outline-none focus:border-primary"
                />
                <button type="submit" disabled={loading || address.trim().length === 0} className="mt-4 inline-flex h-11 w-full items-center justify-center gap-2 rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground disabled:opacity-45">
                  {loading ? <LoaderCircle aria-hidden="true" className="size-4 animate-spin" /> : <MapPin aria-hidden="true" className="size-4" />}
                  Review order
                </button>
              </form>
            </div>
          ) : loading && !preview ? (
            <p role="status" className="flex items-center gap-2 py-8 text-sm text-muted-foreground">
              <LoaderCircle aria-hidden="true" className="size-4 animate-spin" /> Checking prices, availability and your food profile…
            </p>
          ) : preview ? (
            <div>
              {step === 'review' && (
                <>
                  <div className="flex items-baseline justify-between gap-4">
                    <div>
                      <p className="font-semibold">{preview.order.restaurant.name}</p>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {preview.order.restaurant.city ?? 'Your city'} · {preview.order.item_count} {preview.order.item_count === 1 ? 'item' : 'items'}
                      </p>
                    </div>
                    <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-secondary px-3 py-1 text-xs font-medium">
                      <Clock3 aria-hidden="true" className="size-3.5" /> {preview.order.eta_minutes} min
                    </span>
                  </div>

                  <ul className="mt-4 flex flex-col gap-2.5 rounded-2xl border border-border bg-card p-4 text-sm">
                    {preview.order.lines.map((line) => (
                      <li key={line.dish_id} className="flex justify-between gap-4">
                        <span><span className="font-mono text-xs text-muted-foreground">{line.quantity}×</span> {line.dish_name}</span>
                        <span className="shrink-0 font-medium">{formatInr(line.line_total_inr)}</span>
                      </li>
                    ))}
                    <li className="mt-1 flex justify-between gap-4 border-t border-border pt-3 text-muted-foreground">
                      <span>Subtotal</span><span>{formatInr(preview.order.subtotal_inr)}</span>
                    </li>
                    <li className="flex justify-between gap-4 text-muted-foreground">
                      <span>Delivery</span><span>{preview.order.delivery_fee_inr === 0 ? 'Free' : formatInr(preview.order.delivery_fee_inr)}</span>
                    </li>
                    <li className="flex justify-between gap-4 text-base font-semibold">
                      <span>Total</span><span>{formatInr(preview.order.total_inr)}</span>
                    </li>
                  </ul>

                  <div className="mt-4">
                    <label htmlFor="review-address" className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">Deliver to</label>
                    <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                      <input
                        id="review-address"
                        value={address}
                        maxLength={240}
                        onChange={(event) => setAddress(event.target.value)}
                        className="h-11 min-w-0 flex-1 rounded-full border border-border bg-card px-4 text-sm outline-none focus:border-primary"
                      />
                      <button
                        type="button"
                        onClick={() => void requestPreview(address)}
                        disabled={busy || expired || address.trim().length === 0 || address.trim() === preview.order.delivery_address}
                        className="inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-full border border-border px-4 text-xs font-semibold hover:bg-secondary disabled:opacity-40"
                      >
                        <RefreshCw aria-hidden="true" className="size-3.5" /> Recalculate
                      </button>
                    </div>
                    <p className="mt-1.5 text-[11px] text-muted-foreground">Changing the address creates a fresh confirmation.</p>
                  </div>

                  <p className="mt-4 flex items-start gap-2 text-[11px] leading-relaxed text-muted-foreground">
                    <ShieldCheck aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-primary" />
                    Prices, availability, dietary and allergen rules were re-checked on the server. Allergen declarations cannot confirm kitchen cross-contact. Payment is not collected by Twiggy.
                  </p>
                </>
              )}

              {step === 'approval' && (
                <div className="rounded-2xl border border-primary/40 bg-primary/5 p-4">
                  <span className="inline-flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.14em] text-primary">
                    <ShieldAlert aria-hidden="true" className="size-4" /> Above {formatInr(preview.large_order_threshold_inr)}
                  </span>
                  <p className="mt-3 text-sm leading-relaxed">
                    This order totals <strong>{formatInr(preview.order.total_inr)}</strong> for {preview.order.restaurant.name}. Orders above {formatInr(preview.large_order_threshold_inr)} need a separate, explicit approval from you. Approving records your consent for this exact cart and total; it does not place the order yet.
                  </p>
                  <ul className="mt-3 flex flex-col gap-1 text-xs text-muted-foreground">
                    {preview.order.lines.map((line) => (
                      <li key={line.dish_id}>{line.quantity}× {line.dish_name} — {formatInr(line.line_total_inr)}</li>
                    ))}
                  </ul>
                </div>
              )}

              {step === 'final' && approval && (
                <div className="rounded-2xl border border-border bg-card p-4">
                  <span className="inline-flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.14em] text-primary">
                    <Check aria-hidden="true" className="size-4" /> Approval recorded
                  </span>
                  <p className="mt-3 text-sm leading-relaxed">
                    You approved <strong>{formatInr(preview.order.total_inr)}</strong> for {preview.order.restaurant.name}. The approval is bound to this cart, address and total, and expires in <span className="font-mono">{formatClock(approvalRemaining)}</span>.
                  </p>
                  <p className="mt-2 text-xs leading-relaxed text-muted-foreground">Placing the order now is the second and final confirmation step.</p>
                </div>
              )}

              {step !== 'review' && (
                <div className="mt-4 flex justify-between gap-4 rounded-2xl border border-border p-4 text-sm">
                  <span className="text-muted-foreground">Order total · {preview.order.restaurant.name}</span>
                  <span className="font-semibold">{formatInr(preview.order.total_inr)}</span>
                </div>
              )}
            </div>
          ) : null}

          {error && (
            <p role="alert" className="mt-4 rounded-xl border border-primary/30 bg-primary/5 px-4 py-3 text-sm leading-relaxed">
              {error}
            </p>
          )}

          {preview && step !== 'success' && (
            <p className={`mt-4 text-xs ${expired || invalidated ? 'text-primary' : 'text-muted-foreground'}`} aria-live="polite">
              {expired ? 'This confirmation has expired. Refresh it to continue.' : invalidated ? 'This confirmation was invalidated. Refresh it to continue.' : (
                <>Confirmation reserved for <span className="font-mono">{formatClock(remaining)}</span>. Any basket or profile change requires a fresh review.</>
              )}
            </p>
          )}
        </div>

        {step !== 'success' && (
          <div className="border-t border-border bg-card px-5 py-4 sm:px-6">
            {preview && (invalidated || expired) ? (
              <button
                type="button"
                onClick={() => void requestPreview(address || undefined)}
                disabled={loading}
                className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground disabled:opacity-45"
              >
                {loading ? <LoaderCircle aria-hidden="true" className="size-4 animate-spin" /> : <RefreshCw aria-hidden="true" className="size-4" />}
                Get a fresh confirmation
              </button>
            ) : step === 'review' && preview ? (
              <div className="flex flex-col-reverse gap-2 sm:flex-row">
                <button type="button" onClick={onClose} disabled={busy} className="inline-flex h-11 flex-1 items-center justify-center rounded-full border border-border px-4 text-sm font-semibold hover:bg-secondary disabled:opacity-40">
                  Keep browsing
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (preview.requires_additional_approval) {
                      setError('')
                      setStep('approval')
                    } else {
                      void placeOrderNow()
                    }
                  }}
                  disabled={busy || expired || invalidated}
                  className="inline-flex h-11 flex-[1.4] items-center justify-center gap-2 rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {placing ? <LoaderCircle aria-hidden="true" className="size-4 animate-spin" /> : <ShoppingBasket aria-hidden="true" className="size-4" />}
                  {preview.requires_additional_approval ? `Continue to approve ${formatInr(preview.order.total_inr)}` : `Place order · ${formatInr(preview.order.total_inr)}`}
                </button>
              </div>
            ) : step === 'approval' && preview ? (
              <div className="flex flex-col-reverse gap-2 sm:flex-row">
                <button
                  type="button"
                  onClick={() => { setError(''); setStep('review') }}
                  disabled={approving || expired || invalidated}
                  className="inline-flex h-11 flex-1 items-center justify-center rounded-full border border-border px-4 text-sm font-semibold hover:bg-secondary disabled:opacity-40"
                >
                  Back to summary
                </button>
                <button
                  type="button"
                  onClick={() => void approveOrder()}
                  disabled={approving || expired || invalidated}
                  className="inline-flex h-11 flex-[1.4] items-center justify-center gap-2 rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {approving ? <LoaderCircle aria-hidden="true" className="size-4 animate-spin" /> : <ShieldCheck aria-hidden="true" className="size-4" />}
                  Approve {formatInr(preview.order.total_inr)}
                </button>
              </div>
            ) : step === 'final' && preview ? (
              <div className="flex flex-col-reverse gap-2 sm:flex-row">
                <button
                  type="button"
                  onClick={() => { setApproval(null); setApprovalExpiresAt(0); setError(''); setStep('approval') }}
                  disabled={placing}
                  className="inline-flex h-11 flex-1 items-center justify-center rounded-full border border-border px-4 text-sm font-semibold hover:bg-secondary disabled:opacity-40"
                >
                  Back
                </button>
                <button
                  type="button"
                  onClick={() => void placeOrderNow()}
                  disabled={placing || expired || invalidated || approvalExpired || !approval}
                  className="inline-flex h-11 flex-[1.4] items-center justify-center gap-2 rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {placing ? <LoaderCircle aria-hidden="true" className="size-4 animate-spin" /> : <ShoppingBasket aria-hidden="true" className="size-4" />}
                  {approvalExpired ? 'Approval expired — go back' : `Place approved order · ${formatInr(preview.order.total_inr)}`}
                </button>
              </div>
            ) : (
              <button type="button" onClick={onClose} className="inline-flex h-11 w-full items-center justify-center rounded-full border border-border px-4 text-sm font-semibold hover:bg-secondary">
                Close
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
