'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState, type FormEvent } from 'react'
import useSWR from 'swr'
import { ArrowRight, BadgeCheck, Clock3, LogOut, ShieldCheck, UsersRound } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { EmptyState } from '@/components/food-ui'
import { formatRupees, type ProfileRecord } from '@/lib/db-types'

async function accountInfo() {
  const supabase = createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return null
  const [{ data: profile }, { data: orders }] = await Promise.all([
    supabase.from('profiles').select('id, display_name, address, city, dietary_preference, allergens, budget_inr').eq('id', user.id).maybeSingle(),
    supabase.from('orders').select('id, status, total_inr, created_at').eq('user_id', user.id).order('created_at', { ascending: false }).limit(20),
  ])
  return { user, profile: profile as ProfileRecord | null, orders: orders ?? [] }
}

export function ProfilePage() {
  const router = useRouter()
  const { data, isLoading, mutate } = useSWR('twiggy-account-info', accountInfo)
  async function signOut() {
    await createClient().auth.signOut()
    await mutate(null, { revalidate: false })
    router.push('/')
  }
  if (isLoading) return <p role="status" className="p-8 text-sm text-muted-foreground">Loading your account…</p>
  if (!data) return <EmptyState title="Your table is yours" detail="Sign in to see your saved food preferences and order history." action={<Link href="/login" className="rounded-full bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground">Sign in</Link>} />
  const profile = data.profile
  return <section className="mx-auto max-w-4xl px-5 py-8 sm:px-8 sm:py-12"><p className="font-mono text-[10px] uppercase tracking-[0.15em] text-primary">A little about you</p><h1 className="mt-2 font-serif text-3xl font-semibold tracking-[-0.05em]">Your profile</h1><div className="mt-7 grid gap-4 sm:grid-cols-2"><article className="rounded-2xl border border-border bg-card p-5"><p className="text-xs text-muted-foreground">Account</p><p className="mt-2 font-semibold">{profile?.display_name || data.user.email}</p><p className="mt-1 text-sm text-muted-foreground">{data.user.email}</p></article><article className="rounded-2xl border border-border bg-card p-5"><p className="text-xs text-muted-foreground">Usual city</p><p className="mt-2 font-semibold">{profile?.city || 'Not set'}</p><p className="mt-1 text-sm text-muted-foreground">{profile?.address || 'Add a delivery address when you are ready.'}</p></article><article className="rounded-2xl border border-border bg-card p-5"><p className="text-xs text-muted-foreground">Food preference</p><p className="mt-2 font-semibold">{profile?.dietary_preference || 'Not set'}</p><p className="mt-1 text-sm text-muted-foreground">Allergens: {profile?.allergens?.length ? profile.allergens.join(', ') : 'None listed'}</p></article><article className="rounded-2xl border border-border bg-card p-5"><p className="text-xs text-muted-foreground">Meal budget</p><p className="mt-2 font-semibold">{profile?.budget_inr ? formatRupees(profile.budget_inr) : 'No limit set'}</p><p className="mt-1 text-sm text-muted-foreground">A guide for suggestions, never a purchase authorization.</p></article></div><div className="mt-6 flex flex-wrap gap-3"><Link href="/onboarding" className="inline-flex items-center gap-2 rounded-full bg-foreground px-4 py-2.5 text-sm font-semibold text-background">Edit preferences <ArrowRight aria-hidden="true" className="size-4" /></Link><button onClick={signOut} className="inline-flex items-center gap-2 rounded-full border border-border px-4 py-2.5 text-sm font-semibold hover:bg-secondary"><LogOut aria-hidden="true" className="size-4" /> Sign out</button></div></section>
}

export function OrdersPage() {
  const { data, isLoading, error } = useSWR('twiggy-account-info', accountInfo)
  if (isLoading) return <p role="status" className="p-8 text-sm text-muted-foreground">Checking your order history…</p>
  if (!data) return <EmptyState title="Sign in to see your orders" detail="Your order history is private to your account." action={<Link href="/login" className="rounded-full bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground">Sign in</Link>} />
  if (error) return <p role="alert" className="p-8 text-sm text-primary">Could not load orders right now.</p>
  return <section className="mx-auto max-w-5xl px-5 py-8 sm:px-8 sm:py-12"><p className="font-mono text-[10px] uppercase tracking-[0.15em] text-primary">Past and present</p><h1 className="mt-2 font-serif text-3xl font-semibold tracking-[-0.05em]">Your orders</h1>{data.orders.length === 0 ? <EmptyState title="No orders yet" detail="Orders will appear here after checkout is connected and you place one. No sample orders are shown." action={<Link href="/discover" className="rounded-full border border-border px-4 py-2.5 text-sm font-semibold hover:bg-secondary">Browse restaurants</Link>} /> : <div className="mt-7 flex flex-col gap-3">{data.orders.map((order) => <Link key={order.id} href={`/orders/${order.id}`} className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-border bg-card p-5 hover:bg-secondary/40"><div><p className="font-semibold">Order · {order.id.slice(0, 8)}</p><p className="mt-1 text-xs text-muted-foreground">{new Date(order.created_at).toLocaleString('en-IN')}</p></div><span className="rounded-full bg-secondary px-3 py-1 text-xs">{order.status.replaceAll('_', ' ')}</span><p className="font-semibold">{formatRupees(order.total_inr)}</p></Link>)}</div>}</section>
}

export function OrderDetailsPage({ orderId }: { orderId: string }) {
  const { data, isLoading } = useSWR(['twiggy-order', orderId], async ([, id]) => {
    const supabase = createClient()
    const { data: order, error } = await supabase.from('orders').select('id, status, subtotal_inr, delivery_fee_inr, total_inr, delivery_address, created_at, restaurant_id').eq('id', id).maybeSingle()
    if (error) throw error
    if (!order) return null
    const { data: items } = await supabase.from('order_items').select('id, dish_name, quantity, unit_price_inr, line_total_inr').eq('order_id', id)
    return { ...order, items: items ?? [] }
  })
  if (isLoading) return <p role="status" className="p-8 text-sm text-muted-foreground">Loading order details…</p>
  if (!data) return <EmptyState title="Order not found" detail="This order may not exist, or it may not belong to your account." action={<Link href="/orders" className="text-sm font-semibold text-primary">Back to orders</Link>} />
  const states = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED']
  const statusIndex = states.indexOf(data.status)
  return <section className="mx-auto max-w-4xl px-5 py-8 sm:px-8 sm:py-12"><Link href="/orders" className="text-sm font-semibold text-primary">← Your orders</Link><div className="mt-5 flex flex-wrap items-start justify-between gap-3"><div><p className="font-mono text-[10px] uppercase tracking-[0.15em] text-primary">Order tracking</p><h1 className="mt-2 font-serif text-3xl font-semibold">Order {data.id.slice(0, 8)}</h1></div><span className="rounded-full bg-secondary px-3 py-1.5 text-sm">{data.status.replaceAll('_', ' ')}</span></div>{data.status === 'CANCELLED' ? <p className="mt-5 rounded-xl border border-border p-4 text-sm">This order is cancelled.</p> : <ol aria-label="Order progress" className="mt-8 grid gap-3 sm:grid-cols-5">{states.map((status, index) => <li key={status} className={`rounded-xl border p-3 text-xs ${index <= statusIndex ? 'border-primary bg-primary/5' : 'border-border text-muted-foreground'}`}><span className="font-semibold">{status.replaceAll('_', ' ')}</span></li>)}</ol>}<div className="mt-8 rounded-2xl border border-border bg-card p-5"><h2 className="font-semibold">Items</h2>{data.items.length ? <div className="mt-4 flex flex-col gap-3">{data.items.map((item) => <div key={item.id} className="flex justify-between gap-4 text-sm"><span>{item.quantity} × {item.dish_name}</span><span>{formatRupees(item.line_total_inr)}</span></div>)}</div> : <p className="mt-3 text-sm text-muted-foreground">No item details are available for this order.</p>}<div className="mt-5 border-t border-border pt-4 text-sm"><p className="flex justify-between"><span>Subtotal</span><span>{formatRupees(data.subtotal_inr)}</span></p><p className="mt-2 flex justify-between"><span>Delivery</span><span>{formatRupees(data.delivery_fee_inr)}</span></p><p className="mt-3 flex justify-between font-semibold"><span>Total</span><span>{formatRupees(data.total_inr)}</span></p></div><p className="mt-5 text-xs text-muted-foreground">Delivery address: {data.delivery_address}</p></div></section>
}

export function GroupOrdersPage({ groupId }: { groupId?: string }) {
  const [name, setName] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const router = useRouter()
  const { data: user } = useSWR('twiggy-user', async () => {
    const { data: { user } } = await createClient().auth.getUser()
    return user
  })
  const { data: groups, mutate } = useSWR(user ? ['twiggy-groups', user.id] : null, async ([, userId]) => {
    const { data, error } = await createClient().from('group_orders').select('id, name, status, created_at').eq('owner_id', userId).order('created_at', { ascending: false }).limit(20)
    if (error) throw error
    return data ?? []
  })
  const { data: group } = useSWR(groupId && user ? ['twiggy-group', groupId, user.id] : null, async ([, id, ownerId]) => {
    const { data, error } = await createClient().from('group_orders').select('id, name, status, created_at').eq('id', id).eq('owner_id', ownerId).maybeSingle()
    if (error) throw error
    return data
  })

  async function createGroup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!user) { router.push('/login?next=/group'); return }
    setPending(true)
    setError('')
    const { data, error: createError } = await createClient().from('group_orders').insert({ owner_id: user.id, name: name.trim() }).select('id').single()
    setPending(false)
    if (createError || !data) { setError('We could not create that group. Please try again.'); return }
    await mutate()
    router.push(`/group/${data.id}`)
  }

  if (groupId) return <section className="mx-auto max-w-4xl px-5 py-8 sm:px-8 sm:py-12">{!group ? <EmptyState title="Group order not found" detail="This group may not exist, or you may not be its owner." action={<Link href="/group" className="text-sm font-semibold text-primary">Back to groups</Link>} /> : <><p className="font-mono text-[10px] uppercase tracking-[0.15em] text-primary">Shared table</p><h1 className="mt-2 font-serif text-3xl font-semibold">{group.name}</h1><p className="mt-2 text-sm text-muted-foreground">Status: {group.status}</p><div className="mt-7"><EmptyState title="Invitations are not enabled yet" detail="This group record is private to its owner. Secure member invites and per-person carts are not configured, so no one else can join or add items yet." /></div></>}</section>

  return <section className="mx-auto max-w-5xl px-5 py-8 sm:px-8 sm:py-12"><p className="font-mono text-[10px] uppercase tracking-[0.15em] text-primary">Bring your people</p><h1 className="mt-2 font-serif text-3xl font-semibold tracking-[-0.05em]">Group orders</h1><p className="mt-2 max-w-xl text-sm leading-relaxed text-muted-foreground">Group invitations and shared carts are not enabled yet. Existing group records remain private to their owners.</p>{user ? <><form onSubmit={createGroup} className="mt-7 flex max-w-xl flex-wrap gap-3"><label className="sr-only" htmlFor="group-name">Group order name</label><input id="group-name" required minLength={1} maxLength={120} value={name} onChange={(event) => setName(event.target.value)} className="h-11 min-w-0 flex-1 rounded-xl border border-border bg-card px-4 text-sm outline-none focus:border-primary" placeholder="Name this group order" /><button type="submit" disabled={pending} className="rounded-full bg-foreground px-4 py-2.5 text-sm font-semibold text-background disabled:opacity-60">{pending ? 'Creating…' : 'Create private group'}</button></form>{error && <p role="alert" className="mt-3 text-sm text-primary">{error}</p>}<h2 className="mt-9 font-semibold">Your groups</h2>{groups?.length ? <div className="mt-3 flex flex-col gap-2">{groups.map((item) => <Link key={item.id} href={`/group/${item.id}`} className="flex items-center justify-between rounded-xl border border-border bg-card p-4 text-sm hover:bg-secondary"><span>{item.name}</span><span className="text-xs text-muted-foreground">Private · {item.status}</span></Link>)}</div> : <p className="mt-3 text-sm text-muted-foreground">No groups yet.</p>}</> : <Link href="/login" className="mt-6 inline-flex rounded-full bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground">Sign in to continue</Link>}</section>
}

export function EvaluationsPage() {
  const { data: user } = useSWR('twiggy-user', async () => {
    const { data: { user } } = await createClient().auth.getUser()
    return user
  })
  const { data: runs, isLoading } = useSWR(user ? ['twiggy-evaluations', user.id] : null, async ([, userId]) => {
    const { data, error } = await createClient().from('evaluation_runs').select('id, dataset_version, case_count, passed_count, started_at, completed_at').eq('user_id', userId).order('started_at', { ascending: false }).limit(30)
    if (error) throw error
    return data ?? []
  })
  return <section className="mx-auto max-w-5xl px-5 py-8 sm:px-8 sm:py-12"><p className="font-mono text-[10px] uppercase tracking-[0.15em] text-primary">Trust, measured honestly</p><h1 className="mt-2 font-serif text-3xl font-semibold tracking-[-0.05em]">Evaluation runs</h1><p className="mt-3 max-w-2xl text-sm leading-relaxed text-muted-foreground">Evaluation records are shown only after a real run has been stored. There is no sample score, benchmark result, or fabricated accuracy metric.</p>{!user ? <EmptyState title="Sign in to view your runs" detail="Evaluation history is private to your account." action={<Link href="/login" className="rounded-full bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground">Sign in</Link>} /> : isLoading ? <p role="status" className="mt-8 text-sm text-muted-foreground">Loading evaluation history…</p> : !runs?.length ? <EmptyState title="No evaluation runs recorded" detail="The evaluation dataset and runner are not connected in this environment. No run can be started or reported until a verified dataset is available." /> : <div className="mt-7 overflow-x-auto rounded-2xl border border-border"><table className="w-full text-left text-sm"><thead className="bg-secondary text-xs"><tr><th className="p-4">Dataset</th><th className="p-4">Cases</th><th className="p-4">Passed</th><th className="p-4">Started</th><th className="p-4">Status</th></tr></thead><tbody>{runs.map((run) => <tr key={run.id} className="border-t border-border"><td className="p-4 font-medium">{run.dataset_version}</td><td className="p-4">{run.case_count}</td><td className="p-4">{run.passed_count}</td><td className="p-4">{new Date(run.started_at).toLocaleString('en-IN')}</td><td className="p-4">{run.completed_at ? 'Complete' : 'In progress'}</td></tr>)}</tbody></table></div>}</section>
}

export function ConnectionsPage() {
  return <section className="mx-auto max-w-5xl px-5 py-8 sm:px-8 sm:py-12"><p className="font-mono text-[10px] uppercase tracking-[0.15em] text-primary">Open by design</p><h1 className="mt-2 font-serif text-3xl font-semibold tracking-[-0.05em]">Tools & connections</h1><p className="mt-3 max-w-2xl text-sm leading-relaxed text-muted-foreground">This workspace is ready for service integrations, but no restaurant MCP endpoint or provider connector is attached. Nothing here pretends to call a tool that is not configured.</p><div className="mt-8 rounded-2xl border border-border bg-card p-6"><div className="flex items-start gap-4"><span className="grid size-10 place-items-center rounded-xl bg-secondary"><UsersRound aria-hidden="true" className="size-5" /></span><div><h2 className="font-semibold">No external tools connected</h2><p className="mt-2 text-sm leading-relaxed text-muted-foreground">When a trusted menu or ordering service is configured, its connection status and the actions it supports can be displayed here. Orders and payments remain unavailable until then.</p><p className="mt-4 inline-flex items-center gap-2 text-xs text-muted-foreground"><ShieldCheck aria-hidden="true" className="size-4 text-[var(--success)]" /> Credentials are never requested in this page.</p></div></div></div></section>
}
