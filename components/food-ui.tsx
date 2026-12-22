import { AlertTriangle, Clock3, Leaf, ShieldCheck } from 'lucide-react'

export function DietaryBadge({ type, jainFriendly = false }: { type: string; jainFriendly?: boolean }) {
  const label = type === 'nonveg' ? 'Non-veg' : type === 'egg' ? 'Contains egg' : jainFriendly ? 'Jain-friendly' : 'Vegetarian'
  return <span className="inline-flex items-center gap-1.5 rounded-full border border-border px-2.5 py-1 text-xs font-medium"><Leaf aria-hidden="true" className="size-3.5 text-[var(--success)]" />{label}</span>
}

export function AllergenWarning({ allergens }: { allergens: string[] }) {
  if (!allergens.length) return <span className="text-xs text-muted-foreground">No listed allergens</span>
  return <span className="inline-flex items-start gap-1.5 text-xs leading-relaxed text-primary"><AlertTriangle aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" /><span>Contains: {allergens.join(', ')}. Confirm with the restaurant.</span></span>
}

export function EtaIndicator({ minutes }: { minutes: number }) {
  return <span className="inline-flex items-center gap-1.5 text-sm text-muted-foreground"><Clock3 aria-hidden="true" className="size-4" />{minutes} min prep</span>
}

export function SafetyShield({ compact = false }: { compact?: boolean }) {
  return <div className="flex items-start gap-3 rounded-xl border border-border bg-secondary/60 p-4"><ShieldCheck aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-[var(--success)]" /><div><p className="text-sm font-semibold">Safety Shield</p><p className="mt-1 text-xs leading-relaxed text-muted-foreground">Allergens and dietary tags come from the menu. For severe allergies, confirm cross-contact directly with the restaurant before ordering.</p>{!compact && <p className="mt-2 font-mono text-[10px] uppercase tracking-[0.1em] text-muted-foreground">Menu data is not a medical guarantee</p>}</div></div>
}

export function EmptyState({ title, detail, action }: { title: string; detail: string; action?: React.ReactNode }) {
  return <div className="flex min-h-64 flex-col items-center justify-center px-6 py-12 text-center"><span className="mb-4 grid size-12 place-items-center rounded-full bg-secondary text-foreground"><Leaf aria-hidden="true" className="size-5" /></span><h2 className="font-serif text-xl font-semibold tracking-tight">{title}</h2><p className="mt-2 max-w-md text-sm leading-relaxed text-muted-foreground">{detail}</p>{action && <div className="mt-5">{action}</div>}</div>
}
