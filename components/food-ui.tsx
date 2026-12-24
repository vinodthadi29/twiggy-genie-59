import Link from 'next/link'
import { AlertTriangle, Clock3, Leaf, ShieldCheck } from 'lucide-react'

export function DietaryBadge({ type, jainFriendly = false }: { type: string; jainFriendly?: boolean }) {
  const label = type === 'nonveg' ? 'Non-veg' : type === 'egg' ? 'Contains egg' : jainFriendly ? 'Jain-friendly' : 'Vegetarian'
  return <span className="inline-flex items-center gap-1.5 rounded-full border border-border px-2.5 py-1 text-xs font-medium"><Leaf aria-hidden="true" className="size-3.5 text-[var(--success)]" />{label}</span>
}

export function AllergenWarning({ allergens, complete = false }: { allergens: string[]; complete?: boolean }) {
  if (!complete) return <span className="inline-flex items-start gap-1.5 text-xs leading-relaxed text-primary"><AlertTriangle aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" /><span>Allergen details are incomplete; this item cannot be safely recommended.</span></span>
  if (!allergens.length) return <span className="text-xs text-muted-foreground">No menu allergens listed; cross-contact is not verified.</span>
  return <span className="inline-flex items-start gap-1.5 text-xs leading-relaxed text-primary"><AlertTriangle aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" /><span>Contains: {allergens.join(', ')}. Confirm with the restaurant.</span></span>
}

export function EtaIndicator({ minutes }: { minutes: number }) {
  return <span className="inline-flex items-center gap-1.5 text-sm text-muted-foreground"><Clock3 aria-hidden="true" className="size-4" />{minutes} min prep</span>
}

export function SafetyShield({ compact = false, profileReady = false, blockedItems = 0 }: { compact?: boolean; profileReady?: boolean; blockedItems?: number }) {
  const detail = profileReady
    ? `${blockedItems ? `${blockedItems} item${blockedItems === 1 ? '' : 's'} blocked by the current menu/profile checks. ` : ''}Basket changes are rechecked server-side against your saved diet, normalized allergens, restaurant status and current prices. Unknown allergen data fails closed.`
    : 'Save your food profile before adding dishes. The server rechecks dietary rules, normalized allergens, restaurant status and prices for every basket change.'
  return <div className="flex items-start gap-3 rounded-xl border border-border bg-secondary/60 p-4"><ShieldCheck aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-[var(--success)]" /><div><p className="text-sm font-semibold">Safety Shield · {profileReady ? 'Profile active' : 'Profile required'}</p><p className="mt-1 text-xs leading-relaxed text-muted-foreground">{detail} Allergen tags cannot verify kitchen cross-contact; confirm severe allergies directly with the restaurant.</p>{!profileReady && <Link href="/onboarding" className="mt-3 inline-flex items-center rounded-full bg-foreground px-3.5 py-1.5 text-xs font-semibold text-background transition-colors hover:bg-foreground/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2">Set up your food profile</Link>}{!compact && <p className="mt-2 font-mono text-[10px] uppercase tracking-[0.1em] text-muted-foreground">Menu data is not a medical guarantee</p>}</div></div>
}

export function EmptyState({ title, detail, action }: { title: string; detail: string; action?: React.ReactNode }) {
  return <div className="flex min-h-64 flex-col items-center justify-center px-6 py-12 text-center"><span className="mb-4 grid size-12 place-items-center rounded-full bg-secondary text-foreground"><Leaf aria-hidden="true" className="size-5" /></span><h2 className="font-serif text-xl font-semibold tracking-tight">{title}</h2><p className="mt-2 max-w-md text-sm leading-relaxed text-muted-foreground">{detail}</p>{action && <div className="mt-5">{action}</div>}</div>
}
