'use client'

import Link from 'next/link'
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import useSWR, { mutate as globalMutate } from 'swr'
import { useChat } from '@ai-sdk/react'
import { DefaultChatTransport } from 'ai'
import { ArrowUpRight, LoaderCircle, Plus, Send, ShoppingBasket, Sparkles, X } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { EmptyState, SafetyShield } from '@/components/food-ui'
import { OrderPreviewModal } from '@/components/order-preview-modal'
import { GenieBasket } from '@/components/genie/genie-basket'
import { GenieMessageBubble } from '@/components/genie/genie-message'
import { GenieVoice } from '@/components/genie/genie-voice'
import { stateLabel } from '@/lib/genie/state-machine'
import type { CartSummary, GenieState, GenieUIMessage } from '@/lib/genie/types'
import type { ProfileRecord } from '@/lib/db-types'

type AccountPayload = { user: { id: string; email?: string }; profile: ProfileRecord | null } | null
type ConfigPayload = {
  configured: boolean
  provider?: string | null
  modelId?: string | null
  missingKeys?: string[]
  message?: string
}
type ConversationListItem = { id: string; title: string; state: GenieState; updated_at: string }
type ConversationDetail = {
  id: string
  title: string
  state: GenieState
  messages: GenieUIMessage[]
}

function createGenieTransport() {
  return new DefaultChatTransport<GenieUIMessage>({
    api: '/api/genie/chat',
    prepareSendMessagesRequest: ({ messages: list, trigger, body }) => {
      const lastUser = [...list].reverse().find((item) => item.role === 'user')
      const text = lastUser
        ? lastUser.parts
            .filter((part) => part.type === 'text')
            .map((part) => (part as { text: string }).text)
            .join('')
        : ''
      return {
        body: {
          conversationId: (body as { conversationId?: string | null } | undefined)?.conversationId ?? null,
          messageId: lastUser?.id ?? '',
          text,
          regenerate: trigger === 'regenerate-message',
        },
      }
    },
  })
}

const SUGGESTED_PROMPTS = [
  'Something warm and comforting under ₹400',
  '300 rupaye ke andar kuch spicy veg dikhao',
  'A mild Jain dinner that fits my budget',
  'Show me what fits my profile tonight',
]

async function getAccount(): Promise<AccountPayload> {
  const supabase = createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return null
  const { data: profile } = await supabase
    .from('profiles')
    .select('display_name, address, city, dietary_preference, allergens, budget_inr, preferred_spice_level')
    .eq('id', user.id)
    .maybeSingle()
  return { user: { id: user.id, email: user.email }, profile: (profile as ProfileRecord | null) ?? null }
}

async function fetchConfig(): Promise<ConfigPayload> {
  const response = await fetch('/api/genie/config', { cache: 'no-store' })
  const payload = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(payload?.error ?? 'Could not check the Genie configuration.')
  return payload as ConfigPayload
}

async function fetchCart(): Promise<CartSummary | null> {
  const response = await fetch('/api/cart', { cache: 'no-store' })
  if (response.status === 401) return null
  const payload = await response.json().catch(() => ({}))
  if (!response.ok || payload?.ok !== true) throw new Error(payload?.error ?? 'Could not load your basket.')
  return payload as CartSummary
}

async function fetchConversations(): Promise<ConversationListItem[]> {
  const response = await fetch('/api/genie/conversations', { cache: 'no-store' })
  if (!response.ok) return []
  return await response.json() as ConversationListItem[]
}

function applyOptimisticCart(cart: CartSummary | null, dishId: string, action: 'add' | 'remove'): CartSummary | null {
  if (!cart) return cart
  const items = cart.items
    .map((item) => {
      if (item.dish_id !== dishId) return item
      const quantity = action === 'add' ? Math.min(10, item.quantity + 1) : item.quantity - 1
      return {
        ...item,
        quantity,
        line_total_inr: item.unit_price_inr * quantity,
        ...(typeof item.line_total_paise === 'number' ? { line_total_paise: (item.unit_price_paise ?? item.unit_price_inr * 100) * quantity } : {}),
      }
    })
    .filter((item) => item.quantity > 0)
  const subtotal = items.reduce((sum, item) => sum + item.line_total_inr, 0)
  const itemCount = items.reduce((sum, item) => sum + item.quantity, 0)
  return {
    ...cart,
    items,
    item_count: itemCount,
    line_count: items.length,
    subtotal_inr: subtotal,
    total_inr: subtotal,
    subtotal_paise: subtotal * 100,
    total_paise: subtotal * 100,
    restaurant_id: items[0]?.restaurant_id ?? null,
    restaurant_name: items[0]?.restaurant_name ?? null,
  }
}

function ConfigNotice({
  message,
  missingKeys,
  onRecheck,
}: {
  message?: string
  missingKeys?: string[]
  onRecheck: () => void
}) {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col items-start gap-2 rounded-2xl border border-primary/35 bg-primary/5 p-5" role="status">
      <span className="grid size-9 place-items-center rounded-xl bg-primary text-primary-foreground">
        <Sparkles aria-hidden="true" className="size-4" />
      </span>
      <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-primary">Configuration needed</p>
      <h2 className="font-serif text-xl font-semibold tracking-[-0.02em]">Genie is not connected to a language model yet</h2>
      <p className="text-sm leading-relaxed text-foreground/90">
        {message ?? 'Add a model API key to the server environment to enable replies.'}
      </p>
      <p className="rounded-lg border border-border bg-background/70 px-3 py-2 font-mono text-[11px] leading-relaxed text-foreground/80">
        GEMINI_API_KEY (or GOOGLE_GENERATIVE_AI_API_KEY) · optional: OPENAI_API_KEY with GENIE_PROVIDER=openai · optional: GENIE_MODEL
      </p>
      {missingKeys && missingKeys.length > 0 && (
        <p className="font-mono text-[10px] uppercase tracking-[0.08em] text-muted-foreground">Missing: {missingKeys.join(', ')}</p>
      )}
      <p className="text-xs leading-relaxed text-muted-foreground">
        Nothing here is faked: until a server key is configured, Genie stays silent instead of generating placeholder answers. Tools still enforce your saved profile on every request.
      </p>
      <button type="button" onClick={onRecheck} className="mt-1 inline-flex h-10 items-center justify-center gap-2 rounded-full bg-foreground px-4 text-xs font-semibold text-background">
        Recheck configuration
      </button>
    </div>
  )
}

export function GenieWorkspace() {
  const { data: account, isLoading: accountLoading } = useSWR<AccountPayload>('twiggy-account', getAccount)
  const userId = account?.user?.id ?? null
  const {
    data: config,
    error: configError,
    mutate: mutateConfig,
  } = useSWR<ConfigPayload>('genie-config', fetchConfig, { revalidateOnFocus: true })
  const { data: conversations, mutate: mutateConversations } = useSWR<ConversationListItem[]>(
    userId ? 'genie-conversations' : null,
    fetchConversations,
  )
  const { data: cart, mutate: mutateCart } = useSWR<CartSummary | null>(
    userId ? 'genie-cart' : null,
    fetchCart,
    { revalidateOnFocus: true },
  )

  const conversationIdRef = useRef<string | null>(null)
  const [conversationId, setConversationId] = useState<string | null>(null)
  const [conversationState, setConversationState] = useState<GenieState>('DISCOVERY')
  const [draft, setDraft] = useState('')
  const [notice, setNotice] = useState('')
  const [loadingConversation, setLoadingConversation] = useState(false)
  const [lastRunStopped, setLastRunStopped] = useState(false)
  const [dishBusy, setDishBusy] = useState<string | null>(null)
  const [orderOpen, setOrderOpen] = useState(false)
  const [basketOpen, setBasketOpen] = useState(false)
  const scrollRef = useRef<HTMLDivElement>(null)
  const stickRef = useRef(true)

  const refreshActions = useCallback(() => {
    void globalMutate((key) => typeof key === 'string' && key.startsWith('/api/genie/order-actions/'), undefined, { revalidate: true })
  }, [])

  const refreshState = useCallback(async () => {
    const id = conversationIdRef.current
    if (!id) return
    try {
      const response = await fetch(`/api/genie/conversations/${id}/state`, { cache: 'no-store' })
      if (!response.ok) return
      const payload = await response.json() as { state?: GenieState }
      if (payload.state) setConversationState(payload.state)
    } catch {
      // state refreshes again after the next turn
    }
  }, [])

  const transport = useMemo(
    () => createGenieTransport(),
    [],
  )

  const {
    messages,
    setMessages,
    sendMessage,
    regenerate,
    stop,
    status,
    error,
    clearError,
  } = useChat<GenieUIMessage>({
    transport,
    throttle: 40,
    onData: (part) => {
      const type = (part as { type?: string }).type
      if (type === 'data-cart-live') {
        void mutateCart()
        refreshActions()
      } else if (type === 'data-action-state') {
        refreshActions()
      }
    },
    onFinish: ({ isAbort, isDisconnect }) => {
      setLastRunStopped(Boolean(isAbort || isDisconnect))
      void mutateConversations()
      void mutateCart()
      void refreshState()
      refreshActions()
    },
    onError: () => {
      void mutateConfig()
    },
  })

  const busy = status === 'streaming' || status === 'submitted'
  const speechTarget = useMemo(() => {
    if (busy) return { key: null as string | null, text: null as string | null }
    const last = [...messages].reverse().find((message) => message.role === 'assistant')
    if (!last) return { key: null as string | null, text: null as string | null }
    const text = last.parts
      .filter((part) => part.type === 'text')
      .map((part) => (part as { text?: string }).text ?? '')
      .join(' ')
      .trim()
    return text ? { key: last.id, text } : { key: null as string | null, text: null as string | null }
  }, [messages, busy])
  const configured = config?.configured === true
  const configLoading = !config && !configError
  const canSend = configured && Boolean(account?.user) && Boolean(account?.profile) && !loadingConversation

  const onOrderSettled = useCallback((info: { conversationState?: GenieState }) => {
    if (info.conversationState) setConversationState(info.conversationState)
    void mutateCart()
    void mutateConversations()
    refreshActions()
    void refreshState()
  }, [mutateCart, mutateConversations, refreshActions, refreshState])

  const lastMessage = messages.at(-1)
  const streamSize = useMemo(() => {
    return messages.reduce((total, message) => {
      return total + message.parts.reduce((sum, part) => {
        const text = (part as { text?: unknown }).text
        return sum + (typeof text === 'string' ? text.length : 24)
      }, 0)
    }, 0)
  }, [messages])

  useEffect(() => {
    if (!stickRef.current) return
    const element = scrollRef.current
    if (element) element.scrollTop = element.scrollHeight
  }, [messages.length, streamSize, status])

  useEffect(() => {
    if (!basketOpen) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setBasketOpen(false)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [basketOpen])

  async function ensureConversation(firstText: string): Promise<string | null> {
    if (conversationIdRef.current) return conversationIdRef.current
    try {
      const response = await fetch('/api/genie/conversations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: firstText.replace(/\s+/g, ' ').slice(0, 72) }),
      })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok || typeof payload.id !== 'string') {
        setNotice(payload.error ?? 'Could not start a conversation.')
        return null
      }
      conversationIdRef.current = payload.id
      setConversationId(payload.id)
      setConversationState(payload.state ?? 'DISCOVERY')
      void mutateConversations()
      return payload.id as string
    } catch {
      setNotice('Could not start a conversation. Check your connection and try again.')
      return null
    }
  }

  async function submitMessage(rawText?: string) {
    const text = (rawText ?? draft).trim()
    if (!text || busy || text.length > 2000) return
    if (!account?.user) { setNotice('Sign in to start a private conversation.'); return }
    if (!account.profile) { setNotice('Set your food preferences first so Genie can keep your dietary needs in view.'); return }
    if (!configured) { setNotice('Add a model API key on the server before chatting with Genie.'); return }
    setNotice('')
    clearError()
    setLastRunStopped(false)
    stickRef.current = true
    const id = await ensureConversation(text)
    if (!id) return
    setDraft('')
    sendMessage({ text }, { body: { conversationId: id } })
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void submitMessage()
  }

  function startNewConversation() {
    if (busy) stop()
    conversationIdRef.current = null
    setConversationId(null)
    setConversationState('DISCOVERY')
    setMessages([])
    setDraft('')
    setNotice('')
    setLastRunStopped(false)
    clearError()
  }

  async function openConversation(id: string) {
    if (busy || loadingConversation) return
    setLoadingConversation(true)
    setNotice('')
    try {
      const response = await fetch(`/api/genie/conversations/${id}`, { cache: 'no-store' })
      const payload = await response.json().catch(() => ({})) as Partial<ConversationDetail> & { error?: string }
      if (!response.ok || !Array.isArray(payload.messages)) {
        setNotice(payload.error ?? 'We could not open that conversation.')
        return
      }
      conversationIdRef.current = id
      setConversationId(id)
      setConversationState((payload.state as GenieState) ?? 'DISCOVERY')
      setMessages(payload.messages)
      clearError()
      setLastRunStopped(false)
      stickRef.current = true
    } catch {
      setNotice('We could not open that conversation. Check your connection and try again.')
    } finally {
      setLoadingConversation(false)
    }
  }

  async function changeQuantity(dishId: string, action: 'add' | 'remove') {
    if (dishBusy) return
    setDishBusy(dishId)
    setNotice('')
    try {
      await mutateCart(async () => {
        const response = await fetch('/api/cart/items', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ dishId, action, quantity: 1 }),
        })
        const payload = await response.json().catch(() => ({}))
        if (!response.ok || payload?.ok !== true) throw new Error(payload?.error ?? 'Could not update the basket.')
        return payload.cart as CartSummary
      }, {
        optimisticData: (current) => applyOptimisticCart(current ?? null, dishId, action),
        rollbackOnError: true,
        populateCache: true,
        revalidate: false,
      })
      refreshActions()
      void refreshState()
    } catch (caught) {
      setNotice(caught instanceof Error ? caught.message : 'Could not update the basket.')
      void mutateCart()
    } finally {
      setDishBusy(null)
    }
  }

  function retryLast() {
    if (busy) return
    setLastRunStopped(false)
    setNotice('')
    clearError()
    stickRef.current = true
    regenerate({ body: { conversationId } })
  }

  const firstName = account?.profile?.display_name?.split(' ')[0] || 'today'
  const pendingState = conversationState === 'AWAITING_CONFIRMATION' || conversationState === 'AWAITING_ADDITIONAL_APPROVAL' || conversationState === 'CART_EDITING' || conversationState === 'CLARIFICATION'
  const stateDot = conversationState === 'ORDER_PLACED' ? 'bg-[var(--success)]' : pendingState ? 'bg-primary' : 'bg-muted-foreground'
  const basketCount = cart?.item_count ?? 0

  if (accountLoading) return <p role="status" className="p-8 text-sm text-muted-foreground">Opening your food workspace…</p>
  if (!account?.user) {
    return (
      <div className="mx-auto max-w-2xl px-5 py-12">
        <EmptyState
          title="A thoughtful meal starts with you"
          detail="Sign in to keep your food profile private and start a conversation with Twiggy Genie."
          action={<Link href="/login?next=/genie" className="rounded-full bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground">Sign in</Link>}
        />
      </div>
    )
  }
  if (!account.profile) {
    return (
      <div className="mx-auto max-w-2xl px-5 py-12">
        <EmptyState
          title="First, a few things about your table"
          detail="Save your city and food preferences so Twiggy can filter menus safely before making suggestions."
          action={<Link href="/onboarding" className="rounded-full bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground">Set food preferences</Link>}
        />
      </div>
    )
  }

  const basket = (
    <GenieBasket
      cart={cart ?? null}
      dishBusy={dishBusy}
      budgetInr={account.profile.budget_inr}
      onChangeQuantity={(dishId, action) => void changeQuantity(dishId, action)}
      onReviewOrder={() => setOrderOpen(true)}
    />
  )

  return (
    <div className="grid min-h-[calc(100vh-68px)] xl:min-h-[calc(100vh-76px)] xl:grid-cols-[minmax(0,1fr)_340px]">
      <section className="flex min-h-[calc(100vh-68px)] min-w-0 flex-col border-r border-border xl:min-h-[calc(100vh-76px)]">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-5 py-5 sm:px-8">
          <div className="min-w-0">
            <div className="flex items-center gap-2.5">
              <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground">
                <Sparkles aria-hidden="true" className="size-4" />
              </span>
              <div>
                <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-primary">Your food companion</p>
                <h1 className="font-serif text-xl font-semibold tracking-[-0.02em]">What sounds good, {firstName}?</h1>
              </div>
            </div>
            <p className="mt-2.5 text-xs leading-relaxed text-muted-foreground">
              {account.profile.city || 'City not set'} · {account.profile.dietary_preference || 'Food preference not set'}
              {account.profile.allergens?.length ? ` · Avoiding ${account.profile.allergens.join(', ')}` : ' · No saved allergens'}
              {account.profile.budget_inr != null ? ` · Budget ${new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(account.profile.budget_inr)}` : ''}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1.5 text-[11px] font-medium" title="Structured ordering stage for this conversation">
              <span className={`size-1.5 rounded-full ${stateDot} ${pendingState ? 'animate-pulse' : ''}`} />
              {stateLabel(conversationState)}
            </span>
            <button
              type="button"
              onClick={() => setBasketOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-1.5 text-xs font-medium hover:bg-secondary xl:hidden"
            >
              <ShoppingBasket aria-hidden="true" className="size-3.5" /> Basket ({basketCount})
            </button>
            <details className="relative">
              <summary className="cursor-pointer list-none rounded-full border border-border px-3 py-1.5 text-xs font-medium hover:bg-secondary">
                History ({conversations?.length ?? 0})
              </summary>
              <div className="absolute right-0 top-full z-40 mt-2 flex max-h-80 w-72 flex-col overflow-hidden rounded-xl border border-border bg-card shadow-[var(--shadow-soft)]">
                <div className="border-b border-border p-2">
                  <button
                    type="button"
                    onClick={(event) => {
                      startNewConversation()
                      event.currentTarget.closest('details')?.removeAttribute('open')
                    }}
                    className="flex w-full items-center gap-1.5 rounded-lg px-3 py-2 text-left text-xs font-semibold hover:bg-secondary"
                  >
                    <Plus aria-hidden="true" className="size-3.5" /> Start a new conversation
                  </button>
                </div>
                <div className="flex flex-col overflow-y-auto p-2">
                  {conversations?.length ? conversations.map((conversation) => (
                    <button
                      key={conversation.id}
                      type="button"
                      onClick={(event) => {
                        void openConversation(conversation.id)
                        event.currentTarget.closest('details')?.removeAttribute('open')
                      }}
                      disabled={busy || loadingConversation}
                      className={`flex flex-col gap-0.5 rounded-lg px-3 py-2 text-left transition-colors hover:bg-secondary disabled:opacity-50 ${conversation.id === conversationId ? 'bg-secondary/70' : ''}`}
                    >
                      <span className="truncate text-xs font-medium">{conversation.title}</span>
                      <span className="font-mono text-[9px] uppercase tracking-[0.08em] text-muted-foreground">
                        {stateLabel(conversation.state ?? 'DISCOVERY')} · {new Date(conversation.updated_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}
                      </span>
                    </button>
                  )) : (
                    <p className="px-3 py-4 text-xs text-muted-foreground">Your private conversations will appear here.</p>
                  )}
                </div>
              </div>
            </details>
            <button
              type="button"
              onClick={startNewConversation}
              className="inline-flex items-center gap-1.5 rounded-full bg-foreground px-3.5 py-2 text-xs font-semibold text-background hover:opacity-90"
            >
              <Plus aria-hidden="true" className="size-3.5" /> New chat
            </button>
          </div>
        </div>

        <div
          ref={scrollRef}
          onScroll={() => {
            const element = scrollRef.current
            if (!element) return
            stickRef.current = element.scrollHeight - element.scrollTop - element.clientHeight < 140
          }}
          className="flex flex-1 flex-col gap-5 overflow-y-auto px-5 py-6 sm:px-8"
          aria-live="polite"
        >
          {loadingConversation ? (
            <p role="status" className="mx-auto flex w-full max-w-3xl items-center gap-2 text-sm text-muted-foreground">
              <LoaderCircle aria-hidden="true" className="size-4 animate-spin" /> Opening conversation…
            </p>
          ) : messages.length === 0 ? (
            <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center py-4">
              <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-primary">How Genie works</p>
              <h2 className="mt-2 text-balance font-serif text-3xl font-semibold tracking-[-0.04em]">Tell me what you&apos;re in the mood for.</h2>
              <p className="mt-3 max-w-xl text-sm leading-relaxed text-muted-foreground">
                Genie searches the live Twiggy menu through the real MCP tools, keeps your saved dietary and allergen rules strict, and shows its work in Agent Lens — every actual tool call, its measured duration and the backend safety checks. Ordering always waits for your approval button on an exact preview.
              </p>
              {configLoading ? (
                <p role="status" className="mt-5 inline-flex items-center gap-2 text-xs text-muted-foreground">
                  <LoaderCircle aria-hidden="true" className="size-3.5 animate-spin" /> Checking the model connection…
                </p>
              ) : !configured ? (
                <div className="mt-5">
                  {configError ? (
                    <div className="rounded-2xl border border-border bg-card p-4 text-sm">
                      <p>Could not check the Genie configuration right now.</p>
                      <button type="button" onClick={() => void mutateConfig()} className="mt-2 inline-flex h-9 items-center rounded-full bg-foreground px-3.5 text-xs font-semibold text-background">Retry check</button>
                    </div>
                  ) : (
                    <ConfigNotice message={config?.message} missingKeys={config?.missingKeys} onRecheck={() => void mutateConfig()} />
                  )}
                </div>
              ) : (
                <div className="mt-6 grid gap-2 sm:grid-cols-2">
                  {SUGGESTED_PROMPTS.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => void submitMessage(prompt)}
                      disabled={!canSend || busy}
                      className="flex items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3 text-left text-xs font-medium transition-colors hover:bg-secondary disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      <span>{prompt}</span>
                      <ArrowUpRight aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
              {messages.map((message, index) => {
                const isLast = index === messages.length - 1
                return (
                  <GenieMessageBubble
                    key={message.id}
                    message={message}
                    isStreaming={busy && isLast && message.role === 'assistant'}
                    retryPending={busy}
                    onRetry={isLast && message.role === 'assistant' ? retryLast : undefined}
                    onSettled={onOrderSettled}
                  />
                )
              })}
              {busy && lastMessage?.role === 'user' && (
                <div className="flex items-center gap-3 text-xs text-muted-foreground">
                  <span aria-hidden="true" className="hidden size-8 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground sm:grid">
                    <Sparkles className="size-3.5" />
                  </span>
                  <p role="status" className="inline-flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1.5">
                    <LoaderCircle aria-hidden="true" className="size-3.5 animate-spin text-primary" />
                    Connecting to the live Twiggy tools…
                  </p>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="border-t border-border bg-background px-4 py-4 sm:px-8">
          <div className="mx-auto w-full max-w-3xl">
            {!configured && config && messages.length > 0 && (
              <div className="mb-3">
                <ConfigNotice message={config.message} missingKeys={config.missingKeys} onRecheck={() => void mutateConfig()} />
              </div>
            )}
            {(error || lastRunStopped) && (
              <div role="alert" className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-secondary/70 px-3.5 py-2.5 text-xs">
                <span>
                  {error
                    ? 'The Genie could not send or finish that reply. Your message is saved — retry when ready.'
                    : 'Generation stopped. Nothing was ordered without your approval.'}
                </span>
                <button
                  type="button"
                  onClick={retryLast}
                  disabled={busy || !configured}
                  className="rounded-full border border-border bg-card px-3 py-1.5 text-xs font-semibold hover:bg-secondary disabled:opacity-45"
                >
                  Retry reply
                </button>
              </div>
            )}
            {notice && (
              <p role="status" className="mb-3 rounded-xl border border-border bg-secondary/70 px-3.5 py-2.5 text-xs leading-relaxed">{notice}</p>
            )}

            <SafetyShield compact profileReady={Boolean(account.profile.dietary_preference && Array.isArray(account.profile.allergens))} blockedItems={cart ? cart.items.filter((item) => !item.allergens_complete).length : 0} />

            <GenieVoice
              disabled={!configured || !account?.user || loadingConversation}
              busy={busy}
              onTranscript={(text) => setDraft((current) => (current.trim() ? `${current.trim()} ${text}` : text))}
              speechText={speechTarget.text}
              speechKey={speechTarget.key}
            />

            <form onSubmit={handleSubmit} className="mt-3 flex items-end gap-2 rounded-2xl border border-border bg-card p-2 focus-within:border-primary">
              <label htmlFor="genie-message" className="sr-only">Message Twiggy Genie</label>
              <textarea
                id="genie-message"
                rows={2}
                maxLength={2000}
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) {
                    event.preventDefault()
                    event.currentTarget.form?.requestSubmit()
                  }
                }}
                disabled={!canSend}
                placeholder={configured ? 'Tell me what you’re craving…' : 'Add a model key to start chatting'}
                className="max-h-36 min-h-11 flex-1 resize-y bg-transparent px-3 py-2 text-sm leading-relaxed outline-none disabled:cursor-not-allowed disabled:opacity-60"
              />
              {busy ? (
                <button
                  type="button"
                  onClick={() => stop()}
                  aria-label="Stop generating"
                  title="Stop generating"
                  className="grid size-10 shrink-0 place-items-center rounded-xl border border-border bg-background text-foreground transition-colors hover:bg-secondary"
                >
                  <X aria-hidden="true" className="size-4" />
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={!canSend || !draft.trim()}
                  aria-label="Send message"
                  className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Send aria-hidden="true" className="size-4" />
                </button>
              )}
            </form>
            <p className="mt-2 text-[10px] leading-relaxed text-muted-foreground">
              Orders are only placed after you press the approval button on an exact preview; the app verifies the owner, basket, address, total and expiry. Allergen tags cannot confirm kitchen cross-contact. Payment is not collected by Twiggy.
              {config?.configured ? ` Model: ${config.provider} · ${config.modelId}.` : ''}
            </p>
          </div>
        </div>
      </section>

      <aside className="hidden flex-col border-t border-border bg-secondary/35 xl:flex xl:border-t-0">{basket}</aside>

      {basketOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-foreground/45 backdrop-blur-[2px] xl:hidden"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setBasketOpen(false)
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Your basket"
            className="flex max-h-[86vh] w-full flex-col overflow-hidden rounded-t-3xl border border-border bg-background shadow-[var(--shadow-soft)] animate-in slide-in-from-bottom-4 duration-300"
          >
            <GenieBasket
              cart={cart ?? null}
              dishBusy={dishBusy}
              budgetInr={account.profile.budget_inr}
              onChangeQuantity={(dishId, action) => void changeQuantity(dishId, action)}
              onReviewOrder={() => {
                setBasketOpen(false)
                setOrderOpen(true)
              }}
              onClose={() => setBasketOpen(false)}
            />
          </div>
        </div>
      )}

      <OrderPreviewModal
        open={orderOpen}
        profileAddress={account.profile.address ?? null}
        onClose={() => setOrderOpen(false)}
        onOrderPlaced={() => {
          void mutateCart()
          refreshActions()
          void refreshState()
          void mutateConversations()
        }}
      />
    </div>
  )
}
