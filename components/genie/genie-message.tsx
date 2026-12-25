'use client'

import { Fragment, type ReactNode } from 'react'
import { LoaderCircle, RefreshCw, Sparkles } from 'lucide-react'
import { extractTrailingQuestion } from '@/lib/genie/state-machine'
import type {
  AddToCartOutput,
  ErrorPayload,
  GenieState,
  GenieUIMessage,
  GetMenuOutput,
  OrderPreviewOutput,
  SearchRestaurantsOutput,
  ToolTraceData,
  TrackedOrderOutput,
} from '@/lib/genie/types'
import { AgentLens } from './agent-lens'
import { TrackingUpdateCard } from './tracking-update-card'
import {
  BackendBlockCard,
  BudgetWarningCard,
  CartUpdateCard,
  ClarifyingQuestionCard,
  OrderPreviewCard,
  RecommendationCards,
  RestaurantResultsCard,
  TrackingCard,
} from './genie-cards'

type AnyPart = Record<string, unknown> & { type: string }

/** Chat bubbles are plain text; the model occasionally slips into markdown emphasis. */
function cleanGenieText(value: string): string {
  return value
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/__(.+?)__/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
}

const BLOCK_CODES = new Set([
  'ALLERGEN_VIOLATION',
  'ALLERGEN_DATA_UNKNOWN',
  'DIET_VIOLATION',
  'RESTAURANT_CLOSED',
  'DISH_UNAVAILABLE',
  'OUTSIDE_PROFILE_CITY',
  'MIXED_RESTAURANTS',
  'CART_RESTAURANT_MISMATCH',
  'INVALID_QUANTITY',
  'EMPTY_CART',
  'ADDRESS_REQUIRED',
])

function toolNameOf(part: AnyPart): string | null {
  if (typeof part.type === 'string' && part.type.startsWith('tool-')) return part.type.slice('tool-'.length)
  if (part.type === 'dynamic-tool' && typeof part.toolName === 'string') return part.toolName
  return null
}

function traceFromPart(part: AnyPart): ToolTraceData | null {
  if (part.type !== 'data-tool-trace') return null
  const data = part.data as ToolTraceData | undefined
  if (!data || typeof data !== 'object' || typeof data.toolCallId !== 'string') return null
  return data
}

function ToolCard({
  part,
  onSettled,
}: {
  part: AnyPart
  onSettled?: (info: { conversationState?: GenieState }) => void
}): ReactNode {
  const toolName = toolNameOf(part)
  if (!toolName) return null
  if (part.state !== 'output-available') return null
  const output = part.output
  if (!output || typeof output !== 'object') return null
  const data = output as Record<string, unknown>

  if (data.ok === false) {
    const payload = data as unknown as ErrorPayload
    if (payload.code === 'BUDGET_EXCEEDED' || payload.code === 'BUDGET_LIMIT_EXCEEDED') return <BudgetWarningCard payload={payload} />
    if (BLOCK_CODES.has(payload.code)) return <BackendBlockCard payload={payload} />
    return null
  }

  switch (toolName) {
    case 'search_restaurants':
      return <RestaurantResultsCard output={data as unknown as SearchRestaurantsOutput} />
    case 'get_menu':
      return <RecommendationCards output={data as unknown as GetMenuOutput} />
    case 'add_to_cart':
      return <CartUpdateCard output={data as unknown as AddToCartOutput} />
    case 'preview_order': {
      const preview = data as unknown as OrderPreviewOutput
      if (typeof preview.preview_id !== 'string') return null
      return <OrderPreviewCard actionId={preview.preview_id} initial={preview} onSettled={onSettled} />
    }
    case 'track_order':
      return <TrackingCard output={data as unknown as TrackedOrderOutput} kind="track" />
    case 'cancel_order':
      return <TrackingCard output={data as unknown as TrackedOrderOutput} kind="cancel" />
    default:
      return null
  }
}

export function GenieMessageBubble({
  message,
  isStreaming,
  retryPending,
  onRetry,
  onSettled,
}: {
  message: GenieUIMessage
  isStreaming: boolean
  retryPending?: boolean
  onRetry?: () => void
  onSettled?: (info: { conversationState?: GenieState }) => void
}) {
  const parts = message.parts as unknown as AnyPart[]
  const createdAt = message.metadata?.createdAt ? new Date(message.metadata.createdAt) : null
  const timeLabel = createdAt && !Number.isNaN(createdAt.getTime()) ? createdAt.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' }) : null

  if (message.role === 'user') {
    const text = parts
      .filter((part) => part.type === 'text' && typeof part.text === 'string')
      .map((part) => part.text as string)
      .join('')
      .trim()
    return (
      <article className="ml-auto max-w-[88%] rounded-2xl rounded-br-sm bg-foreground px-4 py-3 text-sm leading-relaxed text-background sm:max-w-[78%]">
        <p className="mb-1 font-mono text-[9px] uppercase tracking-[0.12em] opacity-65">You</p>
        <p className="whitespace-pre-wrap break-words">{text}</p>
      </article>
    )
  }

  const tracesById = new Map<string, ToolTraceData>()
  for (const part of parts) {
    const trace = traceFromPart(part)
    if (trace) tracesById.set(trace.toolCallId, trace)
  }
  const traces = [...tracesById.values()]

  let lastTextIndex = -1
  parts.forEach((part, index) => {
    if (part.type === 'text' && typeof part.text === 'string' && part.text.trim()) lastTextIndex = index
  })
  const lastText = lastTextIndex >= 0 ? cleanGenieText(String(parts[lastTextIndex].text ?? '')).trim() : ''
  const status = message.metadata?.status
  const finishedFailed = status === 'failed'
  const finishedAborted = status === 'aborted'
  const trailingQuestion = !isStreaming && !finishedFailed && !finishedAborted ? extractTrailingQuestion(lastText) : null

  const content: ReactNode[] = []
  parts.forEach((part, index) => {
    if (part.type === 'text' && typeof part.text === 'string' && part.text.trim()) {
      const text = cleanGenieText(part.text).trim()
      if (index === lastTextIndex && trailingQuestion) {
        const questionIndex = text.lastIndexOf(trailingQuestion)
        const before = questionIndex > 0 ? text.slice(0, questionIndex).trim() : ''
        if (before) content.push(<p key={`text-${index}`} className="whitespace-pre-wrap break-words">{before}</p>)
        content.push(
          <Fragment key={`question-${index}`}>
            <ClarifyingQuestionCard question={trailingQuestion} />
          </Fragment>,
        )
      } else {
        content.push(<p key={`text-${index}`} className="whitespace-pre-wrap break-words">{text}</p>)
      }
    } else if (part.type === 'data-tracking-update') {
      const data = part.data as { orderId?: unknown; status?: unknown } | undefined
      if (data && typeof data.orderId === 'string' && typeof data.status === 'string') {
        content.push(
          <Fragment key={String(part.id ?? `tracking-${index}`)}>
            <TrackingUpdateCard update={part.data as unknown as import('@/lib/genie/types').TrackingUpdateData} />
          </Fragment>,
        )
      }
    } else if (toolNameOf(part)) {
      const card = <ToolCard part={part} onSettled={onSettled} />
      if (card) {
        content.push(<Fragment key={String(part.toolCallId ?? `tool-${index}`)}>{card}</Fragment>)
      }
    }
  })

  const hasVisibleContent = content.length > 0
  const showThinking = isStreaming && !hasVisibleContent
  const hasText = parts.some((part) => part.type === 'text' && typeof part.text === 'string' && part.text.trim().length > 0)

  return (
    <article className="flex gap-3">
      <span aria-hidden="true" className="mt-0.5 hidden size-8 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground sm:grid">
        <Sparkles className="size-3.5" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-2">
          <p className="font-mono text-[9px] uppercase tracking-[0.12em] text-muted-foreground">Twiggy Genie</p>
          {timeLabel && <span className="font-mono text-[9px] text-muted-foreground">{timeLabel}</span>}
        </div>

        <div className="mt-1.5 flex flex-col gap-2.5 text-sm leading-relaxed">
          {content}
          {showThinking && (
            <p role="status" className="inline-flex items-center gap-2 self-start rounded-full border border-border bg-card px-3 py-1.5 text-xs text-muted-foreground">
              <LoaderCircle aria-hidden="true" className="size-3.5 animate-spin text-primary" />
              <span className="inline-flex items-center gap-1.5">
                Checking the live menu with your saved profile
                <span className="inline-flex gap-0.5" aria-hidden="true">
                  <span className="size-1 animate-bounce rounded-full bg-primary [animation-delay:-0.2s]" />
                  <span className="size-1 animate-bounce rounded-full bg-primary [animation-delay:-0.1s]" />
                  <span className="size-1 animate-bounce rounded-full bg-primary" />
                </span>
              </span>
            </p>
          )}
        </div>

        <AgentLens traces={traces} isLive={isStreaming} />

        {(finishedFailed || finishedAborted) && !isStreaming && (
          <div className="mt-2 flex flex-wrap items-center gap-2.5 rounded-xl border border-border bg-secondary/60 px-3.5 py-2.5 text-xs text-muted-foreground">
            <span>
              {finishedAborted
                ? 'This reply was stopped before it finished. Nothing was ordered without your approval.'
                : hasText
                  ? 'This reply was interrupted before the Genie finished.'
                  : 'The Genie could not finish this reply.'}
            </span>
            {onRetry && (
              <button
                type="button"
                onClick={onRetry}
                disabled={retryPending}
                className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1.5 text-xs font-semibold text-foreground transition-colors hover:bg-secondary disabled:opacity-45"
              >
                {retryPending ? <LoaderCircle aria-hidden="true" className="size-3.5 animate-spin" /> : <RefreshCw aria-hidden="true" className="size-3.5" />}
                Retry reply
              </button>
            )}
          </div>
        )}
      </div>
    </article>
  )
}
