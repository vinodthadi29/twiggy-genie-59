'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import useSWR, { useSWRConfig } from 'swr'
import { Check, Clock3, Copy, Crown, Link2, Loader2, Minus, Plus, ShieldCheck, Trash2, UsersRound, X } from 'lucide-react'
import { EmptyState } from '@/components/food-ui'
import { createClient } from '@/lib/supabase/client'
import { formatRupees } from '@/lib/db-types'
import type { GroupMenu, GroupSummary, GroupView } from '@/lib/group/service'

class ApiError extends Error {
  code: string
  status: number
  constructor(message: string, code: string, status: number) {
    super(message)
    this.name = 'ApiError'
    this.code = code
    this.status = status
  }
}

async function parseResponse<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => ({})) as { ok?: boolean; code?: string; message?: string; error?: string }
  if (!response.ok || body.ok === false) {
    throw new ApiError(body.message || body.error || 'Something went wrong. Please try again.', body.code || 'UNKNOWN', response.status)
  }
  return body as T
}

async function getJson<T>(url: string): Promise<T> {
  return parseResponse<T>(await fetch(url, { cache: 'no-store' }))
}

async function postJson<T>(url: string, payload: Record<string, unknown>): Promise<T> {
  return parseResponse<T>(await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  }))
}

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return 'G'
  return (parts[0][0] + (parts[1]?.[0] ?? '')).toUpperCase()
}

function minutesLabel(minutes: number) {
  if (minutes < 60) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest === 0 ? `${hours} hr` : `${hours} hr ${rest} min`
}

/** Subscribes to Supabase Realtime for this group; reports whether the channel is live. */
function useGroupRealtime(groupId: string, onChange: () => void) {
  const [live, setLive] = useState(false)
  const onChangeRef = useRef(onChange)
  useEffect(() => { onChangeRef.current = onChange }, [onChange])

  useEffect(() => {
    const supabase = createClient()
    let active = true
    const notify = () => { if (active) onChangeRef.current() }
    const channel = supabase
      .channel(`feast-together:${groupId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'group_items', filter: `group_id=eq.${groupId}` }, notify)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'group_members', filter: `group_id=eq.${groupId}` }, notify)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'group_orders', filter: `id=eq.${groupId}` }, notify)
      .subscribe((status) => { if (active) setLive(status === 'SUBSCRIBED') })
    return () => {
      active = false
      void supabase.removeChannel(channel)
    }
  }, [groupId])

  return live
}

type RestaurantOption = { id: string; name: string; city: string; cuisine: string }

async function restaurantOptions(): Promise<RestaurantOption[]> {
  const supabase = createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return []
  const { data: profile } = await supabase.from('profiles').select('city').eq('id', user.id).maybeSingle()
  let query = supabase
    .from('restaurants')
    .select('id, name, city, cuisine')
    .eq('is_published', true)
    .eq('is_open', true)
    .order('rating', { ascending: false, nullsFirst: false })
    .limit(40)
  if (profile?.city) query = query.eq('city', profile.city)
  const { data } = await query
  return (data ?? []) as RestaurantOption[]
}

export function GroupOrdersPage({ groupId }: { groupId?: string }) {
  if (groupId) return <FeastGroup groupId={groupId} />
  return <FeastGroupsHome />
}

function FeastGroupsHome() {
  const router = useRouter()
  const { mutate: globalMutate } = useSWRConfig()
  const [name, setName] = useState('')
  const [restaurantId, setRestaurantId] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')

  const { data: me } = useSWR('twiggy-group-user', async () => {
    const { data: { user } } = await createClient().auth.getUser()
    return user
  })
  const { data: list, isLoading, mutate } = useSWR(me ? 'twiggy-groups' : null, () => getJson<{ ok: true; groups: GroupSummary[] }>('/api/group'))
  const { data: options } = useSWR(me ? 'twiggy-group-restaurants' : null, restaurantOptions)

  async function createGroup(event: FormEvent) {
    event.preventDefault()
    if (!me) { router.push('/login?next=/group'); return }
    setPending(true)
    setError('')
    try {
      const result = await postJson<{ ok: true; group_id: string }>('/api/group', {
        name: name.trim(),
        ...(restaurantId ? { restaurant_id: restaurantId } : {}),
      })
      await mutate()
      router.push(`/group/${result.group_id}`)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'We could not create that group.')
      setPending(false)
    }
  }

  async function signOutAndRefresh() {
    await createClient().auth.signOut()
    await globalMutate(() => true, undefined, { revalidate: true })
  }

  return (
    <section className="mx-auto max-w-5xl px-5 py-8 sm:px-8 sm:py-12">
      <p className="font-mono text-[10px] uppercase tracking-[0.15em] text-primary">Feast Together</p>
      <h1 className="mt-2 text-balance font-serif text-3xl font-semibold tracking-[-0.04em]">One table, everyone&apos;s taste</h1>
      <p className="mt-2 max-w-2xl text-pretty text-sm leading-relaxed text-muted-foreground">
        Start a shared group order, invite friends with a secure link, and let each person add dishes that match their own saved diet, allergies and budget. Only you, the host, can finalise and place the combined order.
      </p>

      {!me && !isLoading ? (
        <div className="mt-8 rounded-2xl border border-border bg-card p-6">
          <h2 className="font-semibold">Sign in to host or join a group order</h2>
          <p className="mt-1 text-sm text-muted-foreground">Group membership is tied to your Twiggy account so each person&apos;s safety rules apply to their own items.</p>
          <Link href="/login?next=/group" className="mt-4 inline-flex rounded-full bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground">Sign in</Link>
        </div>
      ) : me ? (
        <>
          <form onSubmit={createGroup} className="mt-8 grid gap-3 rounded-2xl border border-border bg-card p-5 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
            <label className="flex flex-col gap-2 text-sm font-medium">
              Group order name
              <input required minLength={1} maxLength={120} value={name} onChange={(event) => setName(event.target.value)} placeholder="Sunday dinner at home" className="h-11 rounded-xl border border-border bg-background px-3 text-sm font-normal outline-none focus:border-primary" />
            </label>
            <label className="flex flex-col gap-2 text-sm font-medium">
              Restaurant (optional)
              <select value={restaurantId} onChange={(event) => setRestaurantId(event.target.value)} className="h-11 rounded-xl border border-border bg-background px-3 text-sm font-normal outline-none focus:border-primary">
                <option value="">Choose later</option>
                {(options ?? []).map((option) => <option key={option.id} value={option.id}>{option.name} · {option.cuisine}</option>)}
              </select>
            </label>
            <button type="submit" disabled={pending} className="inline-flex h-11 items-center justify-center gap-2 rounded-full bg-foreground px-5 text-sm font-semibold text-background disabled:opacity-60">
              {pending ? <Loader2 aria-hidden="true" className="size-4 animate-spin" /> : <UsersRound aria-hidden="true" className="size-4" />}
              {pending ? 'Creating…' : 'Start group order'}
            </button>
          </form>
          {error && <p role="alert" className="mt-3 text-sm text-primary">{error}</p>}

          <div className="mt-9 flex items-center justify-between">
            <h2 className="font-semibold">Your group orders</h2>
            <button type="button" onClick={() => void mutate()} className="text-xs font-medium text-muted-foreground hover:text-foreground">Refresh</button>
          </div>
          {isLoading ? (
            <p role="status" className="mt-3 text-sm text-muted-foreground">Loading your groups…</p>
          ) : list?.groups.length ? (
            <ul className="mt-3 grid gap-2">
              {list.groups.map((group) => (
                <li key={group.id}>
                  <Link href={`/group/${group.id}`} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-card p-4 transition-colors hover:bg-secondary">
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold">{group.name}</span>
                      <span className="mt-0.5 block text-xs text-muted-foreground">{group.restaurant_name || 'Restaurant not chosen yet'} · {group.member_count} {group.member_count === 1 ? 'person' : 'people'}</span>
                    </span>
                    <span className="flex items-center gap-2 text-[11px] font-medium uppercase tracking-wide">
                      {group.role === 'owner' && <span className="inline-flex items-center gap-1 rounded-full bg-secondary px-2.5 py-1"><Crown aria-hidden="true" className="size-3" /> Host</span>}
                      <span className={group.status === 'OPEN' ? 'rounded-full bg-primary px-2.5 py-1 text-primary-foreground' : 'rounded-full bg-secondary px-2.5 py-1 text-muted-foreground'}>{group.status}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-3 text-sm text-muted-foreground">No group orders yet. Start one above and share the invite link.</p>
          )}
          <button type="button" onClick={() => void signOutAndRefresh()} className="mt-8 text-xs text-muted-foreground underline-offset-2 hover:underline">Not you? Sign out</button>
        </>
      ) : (
        <p role="status" className="mt-8 text-sm text-muted-foreground">Checking your session…</p>
      )}
    </section>
  )
}

export function GroupJoinPage({ token }: { token: string }) {
  const router = useRouter()
  const [state, setState] = useState<'idle' | 'joining' | 'done'>('idle')
  const [error, setError] = useState('')
  const { data: me, isLoading } = useSWR('twiggy-group-user', async () => {
    const { data: { user } } = await createClient().auth.getUser()
    return user
  })

  async function join() {
    setState('joining')
    setError('')
    try {
      const result = await postJson<{ ok: true; group_id: string; joined: boolean; already_member: boolean }>('/api/group/join', { token })
      setState('done')
      router.push(`/group/${result.group_id}`)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'This invite could not be used.')
      setState('idle')
    }
  }

  const validToken = /^[a-f0-9]{64}$/.test(token)

  return (
    <section className="mx-auto flex max-w-lg flex-col px-5 py-16 sm:px-8">
      <p className="font-mono text-[10px] uppercase tracking-[0.15em] text-primary">Feast Together invite</p>
      <h1 className="mt-2 text-balance font-serif text-3xl font-semibold tracking-[-0.04em]">You&apos;re invited to a shared table</h1>
      <p className="mt-2 text-pretty text-sm leading-relaxed text-muted-foreground">Join this group order to add dishes that fit your own saved diet, allergies and budget. The host places the final order.</p>

      <div className="mt-7 rounded-2xl border border-border bg-card p-5">
        {!validToken ? (
          <p role="alert" className="text-sm text-primary">This invite link is not valid. Ask the host for a fresh link.</p>
        ) : isLoading ? (
          <p role="status" className="text-sm text-muted-foreground">Checking your session…</p>
        ) : !me ? (
          <>
            <p className="text-sm">Sign in or create an account to accept the invite.</p>
            <Link href={`/login?next=/group/join/${token}`} className="mt-4 inline-flex rounded-full bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground">Sign in to join</Link>
          </>
        ) : (
          <>
            <p className="text-sm">Signed in as <span className="font-semibold">{me.email}</span>.</p>
            <button type="button" onClick={() => void join()} disabled={state !== 'idle'} className="mt-4 inline-flex items-center gap-2 rounded-full bg-foreground px-4 py-2.5 text-sm font-semibold text-background disabled:opacity-60">
              {state !== 'idle' && <Loader2 aria-hidden="true" className="size-4 animate-spin" />}
              {state === 'done' ? 'Joined — opening group…' : state === 'joining' ? 'Joining…' : 'Join group order'}
            </button>
            {error && <p role="alert" className="mt-3 text-sm text-primary">{error}</p>}
          </>
        )}
      </div>
    </section>
  )
}

type PreviewResult = {
  ok: true
  confirmation_id: string
  expires_at: string
  expires_in_seconds: number
  requires_large_order_approval: boolean
  large_order_threshold_inr: number
  total_paise: number
  total_inr: number
  eta_minutes: number
  delivery_address: string
  restaurant_name: string
  lines: Array<{ dish_name: string; quantity: number; line_total_inr: number; added_by_name: string }>
}

type PlacedResult = { ok: true; order_id: string; order_number: string; total_inr: number; eta_minutes: number }

function FeastGroup({ groupId }: { groupId: string }) {
  const router = useRouter()
  const [pending, setPending] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [inviteOpen, setInviteOpen] = useState(false)
  const [inviteLink, setInviteLink] = useState('')
  const [inviteId, setInviteId] = useState('')
  const [inviteExpiresAt, setInviteExpiresAt] = useState('')
  const [copied, setCopied] = useState(false)
  const [preview, setPreview] = useState<(PreviewResult & { cartVersion: number; membershipVersion: number }) | null>(null)
  const [addressInput, setAddressInput] = useState<string | null>(null)
  const [approvalId, setApprovalId] = useState('')
  const [placed, setPlaced] = useState<PlacedResult | null>(null)

  const { data: view, error: viewError, mutate: mutateView } = useSWR(
    ['twiggy-group', groupId],
    () => getJson<GroupView>(`/api/group/${groupId}`),
    { refreshInterval: 6000 },
  )
  const live = useGroupRealtime(groupId, () => { void mutateView() })
  const { data: menu, mutate: mutateMenu } = useSWR(
    view?.group.status === 'OPEN' && view.restaurant ? ['twiggy-group-menu', groupId, view.group.cart_version] : null,
    () => getJson<GroupMenu>(`/api/group/${groupId}/menu`),
  )
  const { data: restaurantChoices } = useSWR(
    view?.me.is_owner && view.group.status === 'OPEN' && !view.restaurant ? ['twiggy-group-restaurants', groupId] : null,
    restaurantOptions,
  )

  const address = addressInput ?? view?.group.delivery_address ?? ''
  // A cart or membership change invalidates an open preview on the client too.
  const activePreview = preview && view
    && preview.cartVersion === view.group.cart_version
    && preview.membershipVersion === view.group.membership_version
    ? preview
    : null

  async function act(action: string, payload: Record<string, unknown> = {}) {
    setPending(action)
    setError('')
    try {
      const result = await postJson<Record<string, unknown>>(`/api/group/${groupId}`, { action, ...payload })
      await Promise.all([mutateView(), mutateMenu()])
      return result
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'That action could not be completed.')
      return null
    } finally {
      setPending(null)
    }
  }

  async function createInvite() {
    const result = await act('create_invite') as { ok: true; token: string; invite_id: string; expires_at: string } | null
    if (!result) return
    setInviteId(result.invite_id)
    setInviteExpiresAt(result.expires_at)
    setInviteLink(`${window.location.origin}/group/join/${result.token}`)
    setInviteOpen(true)
  }

  async function revokeInvite() {
    if (!inviteId) { setInviteOpen(false); return }
    const result = await act('revoke_invite', { invite_id: inviteId })
    if (result) { setInviteLink(''); setInviteId(''); setInviteOpen(false) }
  }

  async function copyInvite() {
    if (!inviteLink) return
    try {
      await navigator.clipboard.writeText(inviteLink)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      setError('Could not copy automatically. Select the link and copy it manually.')
    }
  }

  async function requestPreview() {
    const result = await act('preview', address.trim() ? { delivery_address: address.trim() } : {}) as PreviewResult | null
    if (result && view) {
      setPreview({ ...result, cartVersion: view.group.cart_version, membershipVersion: view.group.membership_version })
      setApprovalId('')
    }
  }

  async function approveLargeOrder() {
    if (!activePreview) return
    setPending('approve')
    setError('')
    try {
      const result = await postJson<{ ok: true; large_order_approval_id: string }>(`/api/group/${groupId}`, {
        action: 'approve', confirmation_id: activePreview.confirmation_id,
      })
      setApprovalId(result.large_order_approval_id)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Approval could not be recorded.')
      setPreview(null)
    } finally {
      setPending(null)
    }
  }

  async function placeOrder() {
    if (!activePreview) return
    setPending('place')
    setError('')
    try {
      const result = await postJson<PlacedResult>(`/api/group/${groupId}`, {
        action: 'place',
        confirmation_id: activePreview.confirmation_id,
        ...(activePreview.requires_large_order_approval ? { large_order_approval_id: approvalId } : {}),
      })
      setPlaced(result)
      setPreview(null)
      await Promise.all([mutateView(), mutateMenu()])
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The order could not be placed.')
      setPreview(null)
    } finally {
      setPending(null)
    }
  }

  async function cancelGroup() {
    if (typeof window !== 'undefined' && !window.confirm('Cancel this group order for everyone?')) return
    const result = await act('cancel')
    if (result) router.refresh()
  }

  if (viewError) {
    const unauthorized = viewError instanceof ApiError && viewError.status === 401
    return (
      <EmptyState
        title={unauthorized ? 'Sign in to open this group' : 'Group order not available'}
        detail={unauthorized ? 'Group carts are private to their members.' : 'This group may not exist, or you may not be a member of it.'}
        action={<Link href={unauthorized ? `/login?next=/group/${groupId}` : '/group'} className="inline-flex rounded-full bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground">{unauthorized ? 'Sign in' : 'Back to group orders'}</Link>}
      />
    )
  }
  if (!view) return <p role="status" className="p-8 text-sm text-muted-foreground">Loading the shared table…</p>

  const isOwner = view.me.is_owner
  const isOpen = view.group.status === 'OPEN'
  const myMembership = view.members.find((member) => member.user_id === view.me.user_id)
  const total = view.totals.subtotal_inr
  const myItemCount = myMembership?.items.reduce((sum, item) => sum + item.quantity, 0) ?? 0

  return (
    <section className="mx-auto max-w-6xl px-5 py-8 sm:px-8 sm:py-10">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="font-mono text-[10px] uppercase tracking-[0.15em] text-primary">Feast Together</p>
          <h1 className="mt-1 truncate text-balance font-serif text-3xl font-semibold tracking-[-0.04em]">{view.group.name}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {view.restaurant ? <>{view.restaurant.name} · {view.restaurant.cuisine} · {view.restaurant.city}</> : 'Restaurant not chosen yet'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-secondary px-3 py-1.5 text-[11px] font-medium text-muted-foreground">
            <span className={`size-1.5 rounded-full ${live ? 'bg-primary' : 'bg-muted-foreground'}`} aria-hidden="true" />
            {live ? 'Live updates connected' : 'Polling every 6 seconds'}
          </span>
          <span className={`rounded-full px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wide ${isOpen ? 'bg-primary text-primary-foreground' : 'bg-secondary text-muted-foreground'}`}>{view.group.status}</span>
          {isOwner && isOpen && <button type="button" onClick={() => void createInvite()} disabled={pending === 'create_invite'} className="inline-flex items-center gap-2 rounded-full border border-border px-3.5 py-1.5 text-xs font-semibold hover:bg-secondary"><Link2 aria-hidden="true" className="size-3.5" /> Invite</button>}
        </div>
      </div>

      {/* Participant avatar strip */}
      <div className="mt-6 flex flex-wrap items-center gap-3 rounded-2xl border border-border bg-card p-4">
        <div className="flex -space-x-2">
          {view.members.map((member) => (
            <span
              key={member.user_id}
              title={`${member.display_name}${member.is_owner ? ' (host)' : ''}`}
              className={`grid size-10 place-items-center rounded-full border-2 border-card text-xs font-semibold ${member.user_id === view.me.user_id ? 'bg-primary text-primary-foreground' : 'bg-secondary text-foreground'}`}
            >
              {initials(member.display_name)}
            </span>
          ))}
        </div>
        <div className="min-w-0 text-sm">
          <p className="font-medium">{view.members.length} at the table{myMembership ? ' · you' : ''}</p>
          <p className="text-xs text-muted-foreground">{view.members.map((member) => `${member.display_name}${member.is_owner ? ' (host)' : ''}`).join(', ')}</p>
        </div>
        <div className="ml-auto text-right">
          <p className="text-xs text-muted-foreground">Combined cart</p>
          <p className="text-lg font-semibold tabular-nums">{formatRupees(total)}</p>
        </div>
      </div>

      <p className="mt-3 flex items-start gap-2 rounded-xl border border-border bg-secondary/60 p-3 text-xs leading-relaxed text-muted-foreground">
        <ShieldCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-primary" />
        {view.disclaimer}
      </p>

      {error && <p role="alert" className="mt-3 rounded-xl border border-primary/40 bg-card p-3 text-sm text-primary">{error}</p>}

      {view.warnings.length > 0 && (
        <div role="alert" className="mt-3 rounded-xl border border-primary bg-card p-3 text-sm">
          <p className="font-semibold text-primary">Some items need attention before this order can be placed</p>
          <ul className="mt-1 list-disc pl-5 text-xs text-muted-foreground">
            {view.warnings.map((warning) => <li key={`${warning.member_id}-${warning.dish_id}-${warning.code}`}>{warning.dish_name}: {warning.code.replace(/_/g, ' ').toLowerCase()} for the person who added it</li>)}
          </ul>
        </div>
      )}

      {placed && (
        <div className="mt-4 rounded-2xl border border-border bg-card p-5">
          <p className="text-sm font-semibold">Group order placed</p>
          <p className="mt-1 text-sm text-muted-foreground">Order #{placed.order_number} is on its way. Estimated arrival in {minutesLabel(placed.eta_minutes)}.</p>
          <Link href={`/orders/${placed.order_id}`} className="mt-3 inline-flex rounded-full bg-foreground px-4 py-2 text-xs font-semibold text-background">Track this order</Link>
        </div>
      )}

      <div className="mt-8 grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,420px)]">
        {/* Shared cart */}
        <div>
          <div className="flex items-center justify-between">
            <h2 className="font-semibold">Shared cart</h2>
            <span className="text-xs text-muted-foreground">{view.totals.item_count} items · {view.totals.line_count} lines</span>
          </div>
          <div className="mt-3 flex flex-col gap-3">
            {view.members.map((member) => (
              <article key={member.user_id} className={`rounded-2xl border bg-card p-4 ${member.user_id === view.me.user_id ? 'border-primary/50' : 'border-border'}`}>
                <header className="flex items-center gap-3">
                  <span className={`grid size-9 place-items-center rounded-full text-xs font-semibold ${member.user_id === view.me.user_id ? 'bg-primary text-primary-foreground' : 'bg-secondary'}`}>{initials(member.display_name)}</span>
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-1.5 truncate text-sm font-semibold">
                      {member.display_name}
                      {member.is_owner && <Crown aria-label="Host" className="size-3.5 text-primary" />}
                      {member.user_id === view.me.user_id && <span className="text-xs font-normal text-muted-foreground">(you)</span>}
                    </p>
                    <p className="text-xs text-muted-foreground">{member.items.reduce((sum, item) => sum + item.quantity, 0)} items</p>
                  </div>
                  <p className="text-sm font-semibold tabular-nums">{formatRupees(member.subtotal_inr)}</p>
                </header>
                {member.items.length === 0 ? (
                  <p className="mt-3 text-xs text-muted-foreground">{member.user_id === view.me.user_id ? 'Nothing added yet — pick something from the menu.' : 'No items yet.'}</p>
                ) : (
                  <ul className="mt-3 divide-y divide-border">
                    {member.items.map((item) => (
                      <li key={item.group_item_id} className="flex items-center gap-3 py-2.5">
                        <span className={`size-2.5 shrink-0 rounded-sm ${item.veg_type === 'veg' ? 'bg-primary' : item.veg_type === 'egg' ? 'bg-foreground/60' : 'bg-destructive'}`} aria-hidden="true" />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium">{item.dish_name}</p>
                          <p className="text-xs text-muted-foreground">{formatRupees(item.unit_price_inr)} each{item.safety_error ? ` · blocked: ${item.safety_error.replace(/_/g, ' ').toLowerCase()}` : ''}</p>
                        </div>
                        {member.user_id === view.me.user_id && isOpen ? (
                          <div className="flex items-center gap-1">
                            <button type="button" aria-label={`Remove one ${item.dish_name}`} disabled={pending !== null} onClick={() => void act('item', { dish_id: item.dish_id, mode: 'remove', quantity: 1 })} className="grid size-8 place-items-center rounded-full border border-border hover:bg-secondary disabled:opacity-50"><Minus aria-hidden="true" className="size-3.5" /></button>
                            <span className="w-6 text-center text-sm tabular-nums">{item.quantity}</span>
                            <button type="button" aria-label={`Add one more ${item.dish_name}`} disabled={pending !== null || item.quantity >= 10} onClick={() => void act('item', { dish_id: item.dish_id, mode: 'add', quantity: 1 })} className="grid size-8 place-items-center rounded-full border border-border hover:bg-secondary disabled:opacity-50"><Plus aria-hidden="true" className="size-3.5" /></button>
                            <button type="button" aria-label={`Remove ${item.dish_name} from the cart`} disabled={pending !== null} onClick={() => void act('item', { dish_id: item.dish_id, mode: 'set', quantity: 0 })} className="grid size-8 place-items-center rounded-full text-muted-foreground hover:bg-secondary hover:text-foreground disabled:opacity-50"><Trash2 aria-hidden="true" className="size-3.5" /></button>
                          </div>
                        ) : (
                          <span className="text-sm tabular-nums">× {item.quantity}</span>
                        )}
                        <p className="w-16 text-right text-sm font-medium tabular-nums">{formatRupees(item.line_total_inr)}</p>
                      </li>
                    ))}
                  </ul>
                )}
              </article>
            ))}
          </div>
        </div>

        {/* Right rail: menu + finalise */}
        <aside className="flex flex-col gap-5">
          {!view.restaurant && isOwner && isOpen && (
            <div className="rounded-2xl border border-border bg-card p-4">
              <h2 className="text-sm font-semibold">Choose the restaurant</h2>
              <p className="mt-1 text-xs text-muted-foreground">Everyone will browse this restaurant&apos;s menu and add their own dishes.</p>
              <div className="mt-3 flex flex-col gap-2">
                {(restaurantChoices ?? []).map((option) => (
                  <button key={option.id} type="button" disabled={pending !== null} onClick={() => void act('set_restaurant', { restaurant_id: option.id })} className="flex items-center justify-between gap-2 rounded-xl border border-border px-3 py-2.5 text-left text-sm hover:bg-secondary disabled:opacity-60">
                    <span className="min-w-0"><span className="block truncate font-medium">{option.name}</span><span className="block truncate text-xs text-muted-foreground">{option.cuisine} · {option.city}</span></span>
                    <Plus aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                  </button>
                ))}
                {restaurantChoices && restaurantChoices.length === 0 && <p className="text-xs text-muted-foreground">No open restaurants in your saved city right now.</p>}
              </div>
            </div>
          )}

          {view.restaurant && isOpen && (
            <div className="rounded-2xl border border-border bg-card p-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold">Add to your share</h2>
                {menu && <span className="text-[11px] text-muted-foreground">{menu.filters.dietary_preference || 'no diet set'}{menu.filters.allergens.length ? ` · no ${menu.filters.allergens.join(', ')}` : ''}</span>}
              </div>
              {menu?.participant_budget.budget_inr != null && (
                <p className="mt-1 text-xs text-muted-foreground">Your budget: {formatRupees(menu.participant_budget.budget_inr)} · {formatRupees(Math.round((menu.participant_budget.remaining_paise ?? 0) / 100))} left for your items</p>
              )}
              {!menu ? (
                <p role="status" className="mt-3 text-xs text-muted-foreground">Loading your eligible menu…</p>
              ) : menu.dishes.length === 0 ? (
                <p className="mt-3 text-xs text-muted-foreground">No dishes at this restaurant pass your saved diet, allergen and budget rules right now.</p>
              ) : (
                <ul className="mt-3 max-h-[420px] divide-y divide-border overflow-y-auto pr-1">
                  {menu.dishes.map((dish) => (
                    <li key={dish.id} className="flex items-center gap-3 py-2.5">
                      <span className={`size-2.5 shrink-0 rounded-sm ${dish.veg_type === 'veg' ? 'bg-primary' : dish.veg_type === 'egg' ? 'bg-foreground/60' : 'bg-destructive'}`} aria-hidden="true" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{dish.name}</p>
                        <p className="text-xs text-muted-foreground">{formatRupees(dish.price_inr)} · {minutesLabel(Math.max(25, dish.prep_minutes + 15))} ETA</p>
                      </div>
                      <button type="button" disabled={pending !== null} onClick={() => void act('item', { dish_id: dish.id, mode: 'add', quantity: 1 })} className="inline-flex items-center gap-1 rounded-full bg-foreground px-3 py-1.5 text-xs font-semibold text-background disabled:opacity-60">
                        <Plus aria-hidden="true" className="size-3" /> Add
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {menu && menu.filtered_out > 0 && <p className="mt-3 text-[11px] text-muted-foreground">{menu.filtered_out} dishes are hidden by your diet, allergen, budget or availability rules.</p>}
            </div>
          )}

          {isOwner && isOpen && (
            <div className="rounded-2xl border border-border bg-card p-4">
              <h2 className="text-sm font-semibold">Finalise as host</h2>
              <p className="mt-1 text-xs text-muted-foreground">Every participant&apos;s safety rules are re-checked, then a confirmation is bound to this exact cart and membership.</p>
              <label className="mt-3 flex flex-col gap-1.5 text-xs font-medium">
                Delivery address
                <textarea rows={2} maxLength={240} value={address} onChange={(event) => setAddressInput(event.target.value)} placeholder="Apartment, street, and area" className="resize-y rounded-xl border border-border bg-background px-3 py-2 text-sm font-normal outline-none focus:border-primary" />
              </label>
              <button type="button" onClick={() => void requestPreview()} disabled={pending !== null || view.totals.line_count === 0} className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-full bg-foreground px-4 py-2.5 text-sm font-semibold text-background disabled:opacity-50">
                {pending === 'preview' && <Loader2 aria-hidden="true" className="size-4 animate-spin" />}
                Review combined order · {formatRupees(total)}
              </button>
              {view.totals.requires_large_order_approval && <p className="mt-2 text-[11px] text-muted-foreground">Orders above {formatRupees(2000)} need a second explicit approval step.</p>}
              <button type="button" onClick={() => void cancelGroup()} disabled={pending !== null} className="mt-3 text-xs text-muted-foreground underline-offset-2 hover:underline">Cancel this group order</button>
            </div>
          )}

          {!isOwner && isOpen && (
            <div className="rounded-2xl border border-border bg-card p-4">
              <h2 className="text-sm font-semibold">Your part of the table</h2>
              <p className="mt-1 text-xs text-muted-foreground">You&apos;ve added {myItemCount} items ({formatRupees(myMembership?.subtotal_inr ?? 0)}). The host will review and place the combined order.</p>
              <button type="button" onClick={() => void act('leave')} disabled={pending !== null} className="mt-3 inline-flex items-center gap-2 rounded-full border border-border px-3.5 py-2 text-xs font-semibold hover:bg-secondary disabled:opacity-60">Leave group order</button>
            </div>
          )}

          {view.group.status === 'PLACED' && view.group.order_id && (
            <div className="rounded-2xl border border-border bg-card p-4">
              <h2 className="text-sm font-semibold">This group order is placed</h2>
              <Link href={`/orders/${view.group.order_id}`} className="mt-3 inline-flex rounded-full bg-foreground px-4 py-2 text-xs font-semibold text-background">Track the order</Link>
            </div>
          )}
          {view.group.status === 'CANCELLED' && (
            <div className="rounded-2xl border border-border bg-card p-4"><p className="text-sm text-muted-foreground">The host cancelled this group order.</p></div>
          )}
        </aside>
      </div>

      {/* Invite dialog */}
      {inviteOpen && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-foreground/40 p-4" role="dialog" aria-modal="true" aria-labelledby="invite-title">
          <div className="w-full max-w-md rounded-2xl border border-border bg-card p-5 shadow-[var(--shadow-soft)]">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="invite-title" className="font-semibold">Invite friends</h2>
                <p className="mt-1 text-xs text-muted-foreground">Anyone with this link can join after signing in. Creating a new link revokes the old one.</p>
              </div>
              <button type="button" aria-label="Close invite dialog" onClick={() => setInviteOpen(false)} className="rounded-full p-1.5 hover:bg-secondary"><X aria-hidden="true" className="size-4" /></button>
            </div>
            {inviteLink ? (
              <>
                <label className="mt-4 flex flex-col gap-1.5 text-xs font-medium">
                  Shareable link
                  <span className="flex items-center gap-2">
                    <input readOnly value={inviteLink} onFocus={(event) => event.currentTarget.select()} className="h-10 min-w-0 flex-1 rounded-xl border border-border bg-background px-3 font-mono text-[11px]" />
                    <button type="button" onClick={() => void copyInvite()} className="inline-flex h-10 items-center gap-1.5 rounded-full bg-foreground px-3.5 text-xs font-semibold text-background">
                      {copied ? <Check aria-hidden="true" className="size-3.5" /> : <Copy aria-hidden="true" className="size-3.5" />}{copied ? 'Copied' : 'Copy'}
                    </button>
                  </span>
                </label>
                {inviteExpiresAt && <p className="mt-2 flex items-center gap-1.5 text-[11px] text-muted-foreground"><Clock3 aria-hidden="true" className="size-3.5" /> Expires {new Date(inviteExpiresAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</p>}
                <button type="button" onClick={() => void revokeInvite()} disabled={pending !== null} className="mt-4 text-xs text-muted-foreground underline-offset-2 hover:underline">Revoke this link</button>
              </>
            ) : (
              <p role="status" className="mt-4 text-sm text-muted-foreground">Creating a secure invite link…</p>
            )}
          </div>
        </div>
      )}

      {/* Finalise / approval modal */}
      {activePreview && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-foreground/40 p-4" role="dialog" aria-modal="true" aria-labelledby="finalise-title">
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-border bg-card p-5 shadow-[var(--shadow-soft)]">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="font-mono text-[10px] uppercase tracking-[0.15em] text-primary">Host confirmation</p>
                <h2 id="finalise-title" className="mt-1 font-semibold">{activePreview.restaurant_name} · {formatRupees(activePreview.total_inr)}</h2>
                <p className="mt-1 text-xs text-muted-foreground">Deliver to {activePreview.delivery_address} · about {minutesLabel(activePreview.eta_minutes)}</p>
              </div>
              <button type="button" aria-label="Close confirmation" onClick={() => setPreview(null)} className="rounded-full p-1.5 hover:bg-secondary"><X aria-hidden="true" className="size-4" /></button>
            </div>
            <ul className="mt-4 divide-y divide-border rounded-xl border border-border">
              {activePreview.lines.map((line, index) => (
                <li key={`${line.dish_name}-${index}`} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                  <span className="min-w-0 truncate">{line.dish_name} × {line.quantity} <span className="text-xs text-muted-foreground">· {line.added_by_name}</span></span>
                  <span className="tabular-nums">{formatRupees(line.line_total_inr)}</span>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-xs text-muted-foreground">This confirmation expires at {new Date(activePreview.expires_at).toLocaleTimeString('en-IN', { timeStyle: 'medium' })} and is invalidated by any cart, membership or profile change.</p>
            {activePreview.requires_large_order_approval && !approvalId ? (
              <button type="button" onClick={() => void approveLargeOrder()} disabled={pending !== null} className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-full bg-foreground px-4 py-2.5 text-sm font-semibold text-background disabled:opacity-60">
                {pending === 'approve' && <Loader2 aria-hidden="true" className="size-4 animate-spin" />}
                Explicitly approve {formatRupees(activePreview.total_inr)} (step 1 of 2)
              </button>
            ) : (
              <button type="button" onClick={() => void placeOrder()} disabled={pending !== null || (activePreview.requires_large_order_approval && !approvalId)} className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-full bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground disabled:opacity-60">
                {pending === 'place' && <Loader2 aria-hidden="true" className="size-4 animate-spin" />}
                {activePreview.requires_large_order_approval ? `Place approved group order · ${formatRupees(activePreview.total_inr)} (step 2 of 2)` : `Place group order · ${formatRupees(activePreview.total_inr)}`}
              </button>
            )}
            <button type="button" onClick={() => setPreview(null)} className="mt-2 w-full rounded-full px-4 py-2 text-xs text-muted-foreground hover:bg-secondary">Not yet</button>
          </div>
        </div>
      )}
    </section>
  )
}
