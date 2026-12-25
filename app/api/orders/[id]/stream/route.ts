import { getAuthenticatedUserContext } from '@/lib/auth/user-context'
import { trackOrder, type TrackedOrder } from '@/lib/commerce/orders'
import { CommerceError, commerceErrorResponse, isUuid } from '@/lib/commerce/shared'
import { isTerminalOrderStatus } from '@/lib/commerce/order-status'
import { syncTrackingUpdatesForOrder } from '@/lib/genie/tracking-updates'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

const POLL_MS = 4_000
const HEARTBEAT_MS = 15_000
const MAX_STREAM_MS = 50_000

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve()
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      resolve()
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

function fingerprint(tracked: TrackedOrder): string {
  return `${tracked.order.status}:${tracked.events.length}:${tracked.order.updated_at}`
}

/**
 * Authenticated Server-Sent Events stream for one order the signed-in person
 * owns. Each tick advances the deterministic lifecycle through tg_track_order
 * (which persists real transitions), pushes new statuses into linked Genie
 * conversations, and sends an `order` event when anything changed. The
 * browser reconnects automatically (EventSource `retry`) and can supply
 * `Last-Event-ID` or `?after=` to resume. Cookie sessions only: EventSource
 * cannot attach bearer headers.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!isUuid(id)) return Response.json({ ok: false, code: 'ORDER_NOT_FOUND', error: 'Order not found.' }, { status: 404 })

  const context = await getAuthenticatedUserContext(request)
  if (!context) return Response.json({ ok: false, code: 'UNAUTHORIZED', error: 'Sign in to follow your order.' }, { status: 401 })

  let initial: TrackedOrder
  try {
    initial = await trackOrder(context, id)
  } catch (error) {
    return commerceErrorResponse(error)
  }
  void syncTrackingUpdatesForOrder({ context, orderId: id, tracked: initial }).catch(() => {})

  const encoder = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false
      const send = (chunk: string) => {
        if (closed) return
        try {
          controller.enqueue(encoder.encode(chunk))
        } catch {
          closed = true
        }
      }
      const sendEvent = (event: string, data: unknown, eventId?: string) => {
        send(`${eventId ? `id: ${eventId}\n` : ''}event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
      }
      const close = () => {
        if (closed) return
        closed = true
        try {
          controller.close()
        } catch {
          // stream already closed by the client
        }
      }

      const signal = request.signal
      signal.addEventListener('abort', close, { once: true })

      send('retry: 4000\n\n')
      sendEvent('order', initial, fingerprint(initial))
      if (isTerminalOrderStatus(initial.order.status)) {
        sendEvent('done', { status: initial.order.status })
        close()
        return
      }

      const startedAt = Date.now()
      let lastFingerprint = fingerprint(initial)
      let lastSentAt = Date.now()
      let latest = initial

      try {
        while (!closed && !signal.aborted && Date.now() - startedAt < MAX_STREAM_MS) {
          await sleep(POLL_MS, signal)
          if (closed || signal.aborted) break
          try {
            latest = await trackOrder(context, id)
          } catch (error) {
            if (error instanceof CommerceError && (error.code === 'ORDER_NOT_FOUND' || error.code === 'UNAUTHORIZED')) {
              sendEvent('error', { code: error.code, message: error.message })
              break
            }
            continue
          }
          const next = fingerprint(latest)
          if (next !== lastFingerprint) {
            lastFingerprint = next
            lastSentAt = Date.now()
            sendEvent('order', latest, next)
            void syncTrackingUpdatesForOrder({ context, orderId: id, tracked: latest }).catch(() => {})
            if (isTerminalOrderStatus(latest.order.status)) {
              sendEvent('done', { status: latest.order.status })
              break
            }
          } else if (Date.now() - lastSentAt >= HEARTBEAT_MS) {
            lastSentAt = Date.now()
            send(': keep-alive\n\n')
          }
        }
      } finally {
        close()
      }
    },
  })

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store, no-cache, no-transform, private',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  })
}
