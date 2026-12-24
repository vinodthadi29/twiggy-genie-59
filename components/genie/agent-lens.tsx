'use client'

import { useState } from 'react'
import { Check, ChevronDown, Clock3, LoaderCircle, ShieldAlert, ShieldCheck, Sparkles, X } from 'lucide-react'
import type { SafetyCheck, ToolTraceData } from '@/lib/genie/types'

const TOOL_LABELS: Record<string, string> = {
  search_restaurants: 'Searching open restaurants',
  get_menu: 'Reading eligible dishes',
  view_cart: 'Reading the authoritative basket',
  add_to_cart: 'Updating the basket',
  preview_order: 'Building the order preview',
  place_order: 'Placing the approved order',
  track_order: 'Checking live order status',
  cancel_order: 'Requesting cancellation',
}

function formatDuration(ms: number | null) {
  if (ms == null) return null
  if (ms < 1000) return `${ms} ms`
  return `${(ms / 1000).toFixed(ms < 10_000 ? 2 : 1)} s`
}

function CheckChip({ check }: { check: SafetyCheck }) {
  const passed = check.outcome === 'passed'
  const blocked = check.outcome === 'blocked'
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.06em] ${
        blocked
          ? 'border-primary/35 bg-primary/10 text-primary'
          : passed
            ? 'border-border bg-secondary/70 text-[var(--success)]'
            : 'border-border bg-secondary/70 text-muted-foreground'
      }`}
      title={check.detail}
    >
      {blocked ? <ShieldAlert aria-hidden="true" className="size-3" /> : <ShieldCheck aria-hidden="true" className="size-3" />}
      {check.rule.replaceAll('_', ' ')}
    </span>
  )
}

function StatusMark({ status, interrupted = false }: { status: ToolTraceData['status']; interrupted?: boolean }) {
  if (interrupted) {
    return (
      <span className="grid size-6 shrink-0 place-items-center rounded-full bg-secondary text-muted-foreground" aria-label="interrupted">
        <X aria-hidden="true" className="size-3.5" />
      </span>
    )
  }
  if (status === 'running') {
    return (
      <span className="relative grid size-6 shrink-0 place-items-center rounded-full bg-primary/10 text-primary" aria-label="running">
        <span aria-hidden="true" className="absolute inset-0 animate-ping rounded-full bg-primary/20" />
        <LoaderCircle aria-hidden="true" className="relative size-3.5 animate-spin" />
      </span>
    )
  }
  if (status === 'failed') {
    return (
      <span className="grid size-6 shrink-0 place-items-center rounded-full bg-primary/10 text-primary" aria-label="failed">
        <X aria-hidden="true" className="size-3.5" />
      </span>
    )
  }
  return (
    <span className="grid size-6 shrink-0 place-items-center rounded-full bg-secondary text-[var(--success)]" aria-label="succeeded">
      <Check aria-hidden="true" className="size-3.5" />
    </span>
  )
}

export function AgentLens({ traces, isLive }: { traces: ToolTraceData[]; isLive: boolean }) {
  const [open, setOpen] = useState(true)
  if (traces.length === 0) return null

  const unfinished = traces.some((trace) => trace.status === 'running')
  const running = unfinished && isLive
  const interrupted = unfinished && !isLive
  const totalMs = traces.reduce((sum, trace) => sum + (trace.durationMs ?? 0), 0)
  const failed = traces.filter((trace) => trace.status === 'failed').length
  const stepLabel = `${traces.length} ${traces.length === 1 ? 'call' : 'calls'}`

  return (
    <section
      aria-label="Agent Lens: real tool activity for this reply"
      className="mt-2 overflow-hidden rounded-2xl border border-border bg-card"
    >
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-3 px-3.5 py-3 text-left transition-colors hover:bg-secondary/60"
      >
        <span className="flex min-w-0 items-center gap-2.5">
          <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-foreground text-background">
            <Sparkles aria-hidden="true" className="size-3.5" />
          </span>
          <span className="min-w-0">
            <span className="flex items-center gap-2">
              <span className="text-xs font-semibold tracking-tight">Agent Lens</span>
              {running ? (
                <span className="inline-flex items-center gap-1 font-mono text-[10px] uppercase tracking-[0.1em] text-primary">
                  <span className="size-1.5 animate-pulse rounded-full bg-primary" /> live
                </span>
              ) : interrupted ? (
                <span className="font-mono text-[10px] uppercase tracking-[0.1em] text-muted-foreground">interrupted</span>
              ) : (
                <span className="font-mono text-[10px] uppercase tracking-[0.1em] text-muted-foreground">verified trace</span>
              )}
            </span>
            <span className="mt-0.5 block font-mono text-[10px] uppercase tracking-[0.08em] text-muted-foreground">
              {stepLabel}
              {totalMs > 0 ? ` · ${formatDuration(totalMs)} tool time` : ''}
              {failed > 0 ? ` · ${failed} blocked` : ''}
            </span>
          </span>
        </span>
        <ChevronDown aria-hidden="true" className={`size-4 shrink-0 text-muted-foreground transition-transform duration-200 ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <ol className="border-t border-border px-3.5 py-2">
          {traces.map((trace, index) => {
            const label = TOOL_LABELS[trace.toolName] ?? 'Tool call'
            const incomplete = trace.status === 'running'
            const stillLive = incomplete && isLive
            const interruptedCall = incomplete && !isLive
            const duration = formatDuration(trace.durationMs)
            const time = trace.startedAt ? new Date(trace.startedAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : null
            return (
              <li key={trace.toolCallId || `${trace.toolName}-${index}`} className="relative flex gap-3 py-2.5 animate-in fade-in-0 slide-in-from-bottom-1 duration-300">
                {index < traces.length - 1 && <span aria-hidden="true" className="absolute left-3 top-9 h-[calc(100%-1.25rem)] w-px bg-border" />}
                <StatusMark status={trace.status} interrupted={interruptedCall} />
                <details className="group min-w-0 flex-1">
                  <summary className="cursor-pointer list-none rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
                    <span className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                      <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className="font-mono text-[11px] font-semibold tracking-tight text-foreground">{trace.toolName}</span>
                        <span className="text-[11px] text-muted-foreground">{label}</span>
                      </span>
                      <span className="flex shrink-0 items-center gap-1.5 font-mono text-[10px] tabular-nums text-muted-foreground">
                        {duration ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-secondary px-1.5 py-0.5">
                            <Clock3 aria-hidden="true" className="size-2.5" /> {duration}
                          </span>
                        ) : stillLive ? (
                          <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-1.5 py-0.5 text-primary">
                            <span className="size-1.5 animate-pulse rounded-full bg-primary" /> running
                          </span>
                        ) : interruptedCall ? (
                          <span className="inline-flex items-center gap-1.5 rounded-full bg-secondary px-1.5 py-0.5">interrupted</span>
                        ) : null}
                        <ChevronDown aria-hidden="true" className="size-3.5 transition-transform duration-200 group-open:rotate-180" />
                      </span>
                    </span>
                    <span className="mt-1 block truncate text-[11px] leading-relaxed text-muted-foreground">{trace.inputSummary || 'Preparing call'}</span>
                    {trace.resultSummary && (
                      <span className={`mt-0.5 block truncate text-[11px] leading-relaxed ${trace.status === 'failed' ? 'text-primary' : 'text-foreground/80'}`}>
                        {trace.resultSummary}
                      </span>
                    )}
                  </summary>

                  <div className="mt-2 flex flex-col gap-2 rounded-xl bg-secondary/50 p-2.5 text-[11px] leading-relaxed">
                    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
                      <dt className="font-mono text-[10px] uppercase tracking-[0.08em] text-muted-foreground">Input</dt>
                      <dd className="break-words">{trace.inputSummary || '—'}</dd>
                      <dt className="font-mono text-[10px] uppercase tracking-[0.08em] text-muted-foreground">Result</dt>
                      <dd className={trace.status === 'failed' ? 'break-words text-primary' : 'break-words'}>{trace.resultSummary ?? (stillLive ? 'Waiting for the MCP server…' : interruptedCall ? 'The reply ended before this call answered.' : '—')}</dd>
                      {trace.error && trace.status === 'failed' && (
                        <>
                          <dt className="font-mono text-[10px] uppercase tracking-[0.08em] text-muted-foreground">Error</dt>
                          <dd className="break-words text-primary">{trace.error}</dd>
                        </>
                      )}
                      <dt className="font-mono text-[10px] uppercase tracking-[0.08em] text-muted-foreground">Timing</dt>
                      <dd className="font-mono tabular-nums">
                        {duration ?? (stillLive ? 'measuring…' : '—')}
                        {time ? ` · started ${time}` : ''}
                        {trace.transport === 'mcp' ? ' · Twiggy MCP' : ' · app action'}
                      </dd>
                    </dl>
                    {trace.safetyChecks.length > 0 && (
                      <div>
                        <p className="font-mono text-[10px] uppercase tracking-[0.08em] text-muted-foreground">Backend safety checks</p>
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          {trace.safetyChecks.map((check, checkIndex) => (
                            <CheckChip key={`${check.rule}-${checkIndex}`} check={check} />
                          ))}
                        </div>
                        <ul className="mt-1.5 flex flex-col gap-1 text-muted-foreground">
                          {trace.safetyChecks.map((check, checkIndex) => (
                            <li key={`${check.rule}-detail-${checkIndex}`}>
                              <span className="font-medium text-foreground/80">{check.rule.replaceAll('_', ' ')}</span> — {check.detail}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                </details>
              </li>
            )
          })}
          {isLive && running && (
            <li className="flex items-center gap-2 pb-2 pl-9 text-[10px] text-muted-foreground">
              <span className="inline-flex gap-1" aria-hidden="true">
                <span className="size-1 animate-bounce rounded-full bg-primary [animation-delay:-0.2s]" />
                <span className="size-1 animate-bounce rounded-full bg-primary [animation-delay:-0.1s]" />
                <span className="size-1 animate-bounce rounded-full bg-primary" />
              </span>
              Measured live from the real tool call
            </li>
          )}
        </ol>
      )}
    </section>
  )
}
