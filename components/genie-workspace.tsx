'use client'

import Link from 'next/link'
import { FormEvent, useState } from 'react'
import useSWR from 'swr'
import { ArrowUpRight, LoaderCircle, Plus, Send, ShoppingBasket, Sparkles } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { EmptyState, SafetyShield } from '@/components/food-ui'
import { OrderPreviewModal } from '@/components/order-preview-modal'
import { formatRupees } from '@/lib/db-types'

type ChatMessage = { role: 'user' | 'assistant'; content: string }
type CartRow = { id: string; dish_id: string; quantity: number; dish: { name: string; price_inr: number; allergens: string[]; allergens_complete: boolean; restaurant: { name: string } } }

async function getAccount() {
  const supabase = createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return null
  const { data: profile } = await supabase.from('profiles').select('display_name, address, city, dietary_preference, allergens, budget_inr').eq('id', user.id).maybeSingle()
  return { user, profile }
}

async function getCart() {
  const supabase = createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return [] as CartRow[]
  const { data, error } = await supabase.from('cart_items').select('id, dish_id, quantity, dish:dishes!inner(name, price_inr, allergens, allergens_complete, restaurant:restaurants!inner(name))').eq('user_id', user.id).order('created_at')
  if (error) throw error
  return (data ?? []) as unknown as CartRow[]
}

export function GenieWorkspace() {
  const { data: account, isLoading: accountLoading } = useSWR('twiggy-account', getAccount)
  const { data: cart, mutate: mutateCart } = useSWR('twiggy-cart', getCart)
  const { data: conversations, mutate: mutateConversations } = useSWR('twiggy-conversations', async () => {
    const response = await fetch('/api/genie/conversations', { cache: 'no-store' })
    if (!response.ok) return [] as { id: string; title: string; updated_at: string }[]
    return await response.json() as { id: string; title: string; updated_at: string }[]
  })
  const [conversationId, setConversationId] = useState<string | null>(null)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [orderOpen, setOrderOpen] = useState(false)

  async function openConversation(id: string) {
    setNotice('')
    const response = await fetch(`/api/genie/conversations/${id}`, { cache: 'no-store' })
    if (!response.ok) { setNotice('We could not open that conversation.'); return }
    const payload = await response.json() as { messages: ChatMessage[] }
    setConversationId(id)
    setMessages(payload.messages)
  }

  async function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const content = draft.trim()
    if (!content || busy || content.length > 2000) return
    if (!account?.user) { setNotice('Sign in to start a private conversation.'); return }
    if (!account.profile) { setNotice('Set your food preferences first so the Genie can keep your dietary needs in view.'); return }
    const nextMessages = [...messages, { role: 'user' as const, content }]
    setMessages([...nextMessages, { role: 'assistant', content: '' }])
    setDraft('')
    setBusy(true)
    setNotice('')
    try {
      const response = await fetch('/api/genie/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ conversationId, messages: nextMessages }),
      })
      if (!response.ok) {
        const payload = await response.json().catch(() => ({})) as { error?: string; needsProfile?: boolean }
        setMessages(messages)
        setNotice(payload.error || (response.status === 401 ? 'Your session ended. Sign in to continue.' : 'The Genie could not reply. Please try again.'))
        if (response.status === 401) window.location.assign('/login?next=/genie')
        if (payload.needsProfile) window.location.assign('/onboarding')
        return
      }
      const newConversationId = response.headers.get('x-conversation-id')
      if (newConversationId) setConversationId(newConversationId)
      const reader = response.body?.getReader()
      if (!reader) throw new Error('The reply stream is unavailable.')
      const decoder = new TextDecoder()
      let answer = ''
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        answer += decoder.decode(value, { stream: true })
        setMessages([...nextMessages, { role: 'assistant', content: answer }])
      }
      answer += decoder.decode()
      setMessages([...nextMessages, { role: 'assistant', content: answer }])
      await mutateConversations()
    } catch {
      setMessages(messages)
      setNotice('The connection was interrupted. Your message may have been saved; check conversation history before retrying.')
    } finally {
      setBusy(false)
    }
  }

  async function changeQuantity(dishId: string, action: 'add' | 'remove') {
    const response = await fetch('/api/cart/items', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ dishId, action }) })
    const payload = await response.json().catch(() => ({})) as { error?: string }
    if (!response.ok) setNotice(payload.error ?? 'Could not update the cart.')
    await mutateCart()
  }

  const cartTotal = cart?.reduce((sum, item) => sum + item.quantity * item.dish.price_inr, 0) ?? 0

  if (accountLoading) return <p role="status" className="p-8 text-sm text-muted-foreground">Opening your food workspace…</p>
  if (!account?.user) return <div className="mx-auto max-w-2xl px-5 py-12"><EmptyState title="A thoughtful meal starts with you" detail="Sign in to keep your food profile private and start a conversation with Twiggy Genie." action={<Link href="/login?next=/genie" className="rounded-full bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground">Sign in</Link>} /></div>
  if (!account.profile) return <div className="mx-auto max-w-2xl px-5 py-12"><EmptyState title="First, a few things about your table" detail="Save your city and food preferences so Twiggy can filter menus safely before making suggestions." action={<Link href="/onboarding" className="rounded-full bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground">Set food preferences</Link>} /></div>

  return <div className="grid min-h-[calc(100vh-76px)] xl:grid-cols-[minmax(0,1fr)_330px]">
    <section className="flex min-h-[calc(100vh-76px)] min-w-0 flex-col border-r border-border">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border px-5 py-5 sm:px-8"><div><div className="flex items-center gap-2"><span className="grid size-9 place-items-center rounded-xl bg-primary text-primary-foreground"><Sparkles aria-hidden="true" className="size-4" /></span><div><p className="font-mono text-[10px] uppercase tracking-[0.14em] text-primary">Your food companion</p><h1 className="font-serif text-xl font-semibold">What sounds good, {account.profile.display_name?.split(' ')[0] || 'today'}?</h1></div></div><p className="mt-3 text-xs text-muted-foreground">{account.profile.city || 'City not set'} · {account.profile.dietary_preference || 'Food preference not set'}{account.profile.allergens?.length ? ` · Avoiding ${account.profile.allergens.join(', ')}` : ''}</p></div><div className="flex flex-wrap items-center gap-3"><details className="relative"><summary className="cursor-pointer list-none rounded-full border border-border px-3 py-2 text-xs font-medium hover:bg-secondary">Recent chats ({conversations?.length ?? 0})</summary><div className="absolute right-0 top-full z-40 mt-2 flex max-h-80 w-72 flex-col overflow-hidden rounded-xl border border-border bg-card shadow-[var(--shadow-soft)]"><div className="border-b border-border p-2"><button type="button" onClick={() => { setConversationId(null); setMessages([]); setNotice('') }} className="w-full rounded-lg px-3 py-2 text-left text-xs font-semibold hover:bg-secondary">Start a new conversation</button></div><div className="flex flex-col overflow-y-auto p-2">{conversations?.length ? conversations.map((conversation) => <button key={conversation.id} type="button" onClick={(event) => { void openConversation(conversation.id); event.currentTarget.closest('details')?.removeAttribute('open') }} disabled={busy} className="flex flex-col gap-1 rounded-lg px-3 py-2 text-left transition-colors hover:bg-secondary disabled:opacity-50"><span className="truncate text-xs font-medium">{conversation.title || 'Untitled conversation'}</span><time dateTime={conversation.updated_at} className="text-[10px] text-muted-foreground">{conversation.updated_at.slice(0, 10)}</time></button>) : <p className="px-3 py-4 text-xs leading-relaxed text-muted-foreground">Your saved conversations will appear here.</p>}</div></div></details><Link href="/onboarding" className="text-xs font-semibold text-primary hover:underline">Edit preferences</Link></div></div>
      <div className="flex flex-1 flex-col gap-4 overflow-y-auto px-5 py-6 sm:px-8" aria-live="polite">
        {messages.length === 0 ? <div className="mx-auto flex max-w-2xl flex-1 flex-col justify-center py-8"><p className="font-mono text-[10px] uppercase tracking-[0.16em] text-primary">A good place to start</p><h2 className="mt-2 text-balance font-serif text-3xl font-semibold tracking-[-0.04em]">Tell me what you’re in the mood for.</h2><p className="mt-3 max-w-lg text-sm leading-relaxed text-muted-foreground">I’ll check the connected menu, keep your saved preferences in mind and show you what I can verify. I won’t guess at restaurant availability.</p><div className="mt-6 grid gap-2 sm:grid-cols-2">{['Something warm and comforting', 'What fits my budget today?', 'Show only what matches my food profile', 'Help me compare the available dishes'].map((prompt) => <button key={prompt} type="button" onClick={() => setDraft(prompt)} className="flex items-center justify-between rounded-xl border border-border bg-card px-4 py-3 text-left text-xs font-medium transition-colors hover:bg-secondary">{prompt}<ArrowUpRight aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" /></button>)}</div></div> : <div className="mx-auto flex w-full max-w-2xl flex-col gap-4">{messages.map((message, index) => <article key={`${index}-${message.role}`} className={`max-w-[92%] rounded-2xl px-4 py-3.5 text-sm leading-relaxed ${message.role === 'user' ? 'ml-auto rounded-br-sm bg-foreground text-background' : 'rounded-bl-sm border border-border bg-card'}`}><p className="mb-1.5 font-mono text-[9px] uppercase tracking-[0.12em] opacity-65">{message.role === 'user' ? 'You' : 'Twiggy Genie'}</p>{message.content || (busy && index === messages.length - 1 ? <span className="inline-flex items-center gap-2 text-muted-foreground"><LoaderCircle aria-hidden="true" className="size-4 animate-spin" />Thinking with your preferences…</span> : null)}</article>)}</div>}
        {notice && <p role="status" className="mx-auto w-full max-w-2xl rounded-xl border border-border bg-secondary/70 px-4 py-3 text-sm">{notice}</p>}
      </div>
      <div className="border-t border-border bg-background px-4 py-4 sm:px-8"><SafetyShield compact profileReady={Boolean(account.profile.dietary_preference && Array.isArray(account.profile.allergens))} blockedItems={cart?.filter((item) => !item.dish.allergens_complete).length ?? 0} /><form onSubmit={sendMessage} className="mx-auto mt-3 flex max-w-3xl items-end gap-2 rounded-2xl border border-border bg-card p-2 focus-within:border-primary"><label htmlFor="genie-message" className="sr-only">Message Twiggy Genie</label><textarea id="genie-message" rows={2} maxLength={2000} value={draft} onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) { event.preventDefault(); event.currentTarget.form?.requestSubmit() } }} className="max-h-36 min-h-11 flex-1 resize-y bg-transparent px-3 py-2 text-sm leading-relaxed outline-none" placeholder="Tell me what you’re craving…" /><button type="submit" disabled={busy || !draft.trim()} aria-label="Send message" className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50">{busy ? <LoaderCircle aria-hidden="true" className="size-4 animate-spin" /> : <Send aria-hidden="true" className="size-4" />}</button></form><p className="mx-auto mt-2 max-w-3xl text-[10px] leading-relaxed text-muted-foreground">Twiggy uses restaurant menu data when available. Allergen tags cannot confirm kitchen cross-contact. No order or payment is placed from chat.</p></div>
    </section>

    <aside className="flex min-h-full flex-col border-t border-border bg-secondary/35 xl:border-t-0"><div className="border-b border-border px-5 py-5"><div className="flex items-center justify-between"><div className="flex items-center gap-2"><ShoppingBasket aria-hidden="true" className="size-4" /><h2 className="font-semibold">Your basket</h2></div><span className="rounded-full bg-secondary px-2.5 py-1 text-xs">{cart?.reduce((count, item) => count + item.quantity, 0) ?? 0}</span></div><p className="mt-1 text-xs text-muted-foreground">Only available dishes can be added.</p></div>
      <div className="flex-1 overflow-y-auto px-4 py-4">{!cart?.length ? <div className="py-10 text-center"><span className="mx-auto grid size-11 place-items-center rounded-full bg-secondary"><ShoppingBasket aria-hidden="true" className="size-5 text-muted-foreground" /></span><p className="mt-3 text-sm font-medium">Nothing in your basket yet</p><p className="mx-auto mt-1 max-w-[210px] text-xs leading-relaxed text-muted-foreground">Explore available menus and add a dish when one matches your preferences.</p><Link href="/discover" className="mt-4 inline-flex items-center gap-1 text-xs font-semibold text-primary">Explore menus <ArrowUpRight aria-hidden="true" className="size-3.5" /></Link></div> : <div className="flex flex-col gap-3">{cart.map((item) => <article key={item.id} className="rounded-xl border border-border bg-card p-3"><div className="flex items-start justify-between gap-3"><div className="min-w-0"><h3 className="truncate text-sm font-semibold">{item.dish.name}</h3><p className="mt-1 truncate text-xs text-muted-foreground">{item.dish.restaurant.name}</p></div><p className="shrink-0 text-sm font-semibold">{formatRupees(item.quantity * item.dish.price_inr)}</p></div><div className="mt-3 flex items-center justify-between"><button type="button" onClick={() => changeQuantity(item.dish_id, 'remove')} className="rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-secondary">Remove one</button><span className="text-xs">Qty {item.quantity}</span><button type="button" onClick={() => changeQuantity(item.dish_id, 'add')} className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium hover:bg-secondary"><Plus aria-hidden="true" className="size-3" /> Add one</button></div>{!item.dish.allergens_complete ? <p className="mt-2 text-[10px] text-primary">Allergen data incomplete; this item will fail safety checks.</p> : item.dish.allergens.length > 0 && <p className="mt-2 text-[10px] text-primary">Contains {item.dish.allergens.join(', ')}</p>}</article>)}</div>}</div>
      <div className="border-t border-border p-4"><div className="flex justify-between text-sm"><span className="text-muted-foreground">Estimated subtotal</span><span className="font-semibold">{formatRupees(cartTotal)}</span></div><p className="mt-1 text-[10px] leading-relaxed text-muted-foreground">Prices, availability, dietary and allergen rules are re-checked on the server before you confirm.</p><button type="button" onClick={() => setOrderOpen(true)} disabled={!cart?.length} className="mt-4 inline-flex h-11 w-full items-center justify-center gap-2 rounded-full bg-foreground px-4 text-sm font-semibold text-background transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"><ShoppingBasket aria-hidden="true" className="size-4" /> Review order</button><p className="mt-2 text-center text-[10px] text-muted-foreground">You approve the itemized total before anything is placed.</p></div>
    </aside>
    <OrderPreviewModal open={orderOpen} profileAddress={account.profile.address ?? null} onClose={() => setOrderOpen(false)} onOrderPlaced={() => { void mutateCart() }} />
  </div>
}
