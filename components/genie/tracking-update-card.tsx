'use client'

import Link from 'next/link'
import { BellRing, Clock3, MapPin, ReceiptText } from 'lucide-react'
import type { TrackingUpdateData } from '@/lib/genie/types'

const STATUS_TONE: Record<string, string> = {
  ACCEPTED: 'border-border bg-secondary/70',
  PREPARING: 'border-primary/30 bg-primary/5',
  OUT_FOR_DELIVERY: 'border-primary/45 bg-primary/10',
  DELIVERED: 'border-[var(--success)]/40 bg-[var(--success)]/10',
  CANCELLED: 'border-primary/40 bg-primary/5',
}

function formatTime(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' })
}

/** Structured tracking update pushed into the conversation when a real status change is persisted. */
export function TrackingUpdateCard({ update }: { update: TrackingUpdateData }) {
  const tone = STATUS_TONE[update.status] ?? 'border-border bg-card'
  return (
    <div className={`rounded-2xl border p-4 ${tone}`} aria-label={`Tracking update for order ${update.orderNumber}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.14em] text-primary">
            <BellRing aria-hidden="true" className="size-3" /> Live order update
          </p>
          <p className="mt-1.5 font-serif text-lg font-semibold tracking-tight">
            {update.statusLabel}
            {update.restaurantName ? <span className="font-sans text-sm font-normal text-muted-foreground"> · {update.restaurantName}</span> : null}
          </p>
          <p className="mt-1 font-mono text-[10px] uppercase tracking-[0.1em] text-muted-foreground">
            Order #{update.orderNumber} · {formatTime(update.occurredAt)}
          </p>
        </div>
        {update.status !== 'CANCELLED' && update.status !== 'DELIVERED' && (
          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-border bg-background/70 px-2.5 py-1 text-[11px] font-medium">
            <Clock3 aria-hidden="true" className="size-3" /> ETA {formatTime(update.estimatedDeliveryAt)}
          </span>
        )}
      </div>

      {update.note && update.status !== 'DELIVERED' && (
        <p className="mt-2.5 text-xs leading-relaxed text-muted-foreground">{update.note}</p>
      )}

      {update.items.length > 0 && (
        <ul className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-xs text-foreground/90">
          {update.items.map((item, index) => (
            <li key={`${item.dish_name}-${index}`}>
              <span className="font-mono text-[11px] text-muted-foreground">{item.quantity}×</span> {item.dish_name}
            </li>
          ))}
        </ul>
      )}

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-3 text-xs">
        <span className="inline-flex items-start gap-1.5 text-muted-foreground">
          {update.status === 'CANCELLED' ? <ReceiptText aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" /> : <MapPin aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />}
          <span>
            {update.status === 'CANCELLED'
              ? 'Cancellation recorded in your order history.'
              : update.deliveryAddress
                ? `Delivering to ${update.deliveryAddress}`
                : 'Delivery address on file'}
          </span>
        </span>
        <span className="text-muted-foreground">
          {update.status === 'DELIVERED' || update.status === 'CANCELLED'
            ? 'No further updates'
            : update.canCancel ? 'Cancellation still open' : 'Cancellation closed'}
        </span>
      </div>

      <Link href={`/orders/${update.orderId}`} className="mt-3 inline-flex text-xs font-semibold text-primary hover:underline">
        Open live tracking for order #{update.orderNumber}
      </Link>
    </div>
  )
}
