'use client'

import Link from 'next/link'
import { ArrowUpRight, ShoppingBasket, X } from 'lucide-react'
import { formatRupees } from '@/lib/db-types'
import type { CartSummary } from '@/lib/genie/types'
import { CartItemRow } from './genie-cards'

export function GenieBasket({
  cart,
  dishBusy,
  budgetInr,
  onChangeQuantity,
  onReviewOrder,
  onClose,
}: {
  cart: CartSummary | null
  dishBusy: string | null
  budgetInr?: number | null
  onChangeQuantity: (dishId: string, action: 'add' | 'remove') => void
  onReviewOrder: () => void
  onClose?: () => void
}) {
  const items = cart?.items ?? []
  const count = cart?.item_count ?? 0
  const total = cart?.total_inr ?? 0
  const budget = budgetInr ?? cart?.budget_inr ?? null

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-start justify-between gap-3 border-b border-border px-5 py-5">
        <div>
          <div className="flex items-center gap-2">
            <ShoppingBasket aria-hidden="true" className="size-4" />
            <h2 className="font-semibold">Your basket</h2>
            <span className="rounded-full bg-secondary px-2.5 py-0.5 font-mono text-[11px] tabular-nums">{count}</span>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">Live server totals · every change is re-checked.</p>
        </div>
        {onClose && (
          <button type="button" onClick={onClose} aria-label="Close basket" className="rounded-full border border-border p-2 text-muted-foreground hover:bg-secondary hover:text-foreground">
            <X aria-hidden="true" className="size-4" />
          </button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto px-4 py-4">
        {items.length === 0 ? (
          <div className="py-10 text-center">
            <span className="mx-auto grid size-11 place-items-center rounded-full bg-secondary">
              <ShoppingBasket aria-hidden="true" className="size-5 text-muted-foreground" />
            </span>
            <p className="mt-3 text-sm font-medium">Nothing in your basket yet</p>
            <p className="mx-auto mt-1 max-w-[220px] text-xs leading-relaxed text-muted-foreground">Ask Genie for a dish from the live menu, or explore menus yourself. Eligible dishes are added here.</p>
            <Link href="/discover" className="mt-4 inline-flex items-center gap-1 text-xs font-semibold text-primary">
              Explore menus <ArrowUpRight aria-hidden="true" className="size-3.5" />
            </Link>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {items.map((item) => (
              <CartItemRow
                key={item.dish_id}
                item={item}
                busy={dishBusy === item.dish_id}
                onAdd={() => onChangeQuantity(item.dish_id, 'add')}
                onRemove={() => onChangeQuantity(item.dish_id, 'remove')}
              />
            ))}
          </div>
        )}
      </div>

      <div className="border-t border-border p-4">
        <div className="flex justify-between text-sm">
          <span className="text-muted-foreground">Estimated subtotal</span>
          <span className="font-semibold">{formatRupees(total)}</span>
        </div>
        {budget != null && (
          <p className="mt-1 font-mono text-[10px] uppercase tracking-[0.06em] text-muted-foreground">
            Saved budget {formatRupees(budget)}{total > 0 ? ` · ${formatRupees(Math.max(0, budget - total))} left` : ''}
          </p>
        )}
        <p className="mt-1.5 text-[10px] leading-relaxed text-muted-foreground">Prices, availability, dietary and allergen rules are re-checked on the server before you confirm.</p>
        <button
          type="button"
          onClick={onReviewOrder}
          disabled={items.length === 0}
          className="mt-3.5 inline-flex h-11 w-full items-center justify-center gap-2 rounded-full bg-foreground px-4 text-sm font-semibold text-background transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
        >
          <ShoppingBasket aria-hidden="true" className="size-4" /> Review order
        </button>
        <p className="mt-2 text-center text-[10px] text-muted-foreground">You approve the itemized total before anything is placed.</p>
      </div>
    </div>
  )
}
