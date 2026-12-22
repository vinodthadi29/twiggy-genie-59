'use client'

import {
  Activity,
  ArrowUpRight,
  AudioLines,
  BookOpenCheck,
  Braces,
  Check,
  CircleDot,
  Clock3,
  Database,
  FileCheck2,
  GitBranch,
  Layers3,
  LockKeyhole,
  MessageSquareText,
  Radio,
  ShieldCheck,
  Sparkles,
  Utensils,
} from 'lucide-react'

const systems = [
  {
    title: 'Commerce API',
    detail: 'Restaurants, menus, cart, orders & delivery',
    icon: Database,
    state: 'Contracts',
  },
  {
    title: 'Remote MCP',
    detail: 'Authenticated Streamable HTTP tools at /mcp',
    icon: Braces,
    state: 'Planned',
  },
  {
    title: 'Genie Agent',
    detail: 'Streaming conversation, grounded in commerce tools',
    icon: MessageSquareText,
    state: 'Planned',
  },
]

const buildSteps = [
  { label: 'Project shell & shared contracts', complete: true },
  { label: 'Commerce schema, auth & RLS', complete: false },
  { label: 'Safety-checked commerce services', complete: false },
  { label: 'Remote MCP transport & tools', complete: false },
  { label: 'Streaming agent & intent evaluation', complete: false },
  { label: 'Production hardening & deployment', complete: false },
]

export function GenieWorkspace() {
  return (
    <main className="min-h-screen bg-background text-foreground">
      <div className="mx-auto flex min-h-screen max-w-[1600px]">
        <aside className="hidden w-[252px] shrink-0 flex-col border-r border-border bg-sidebar px-5 py-6 md:flex">
          <a href="#home" className="mb-10 flex items-center gap-3 rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <span className="flex size-10 items-center justify-center rounded-xl bg-primary text-primary-foreground">
              <Sparkles aria-hidden="true" className="size-5" />
            </span>
            <span className="flex flex-col">
              <span className="font-semibold tracking-tight">Twiggy Genie</span>
              <span className="text-xs text-muted-foreground">Food, without the fuss</span>
            </span>
          </a>

          <p className="mb-3 px-3 text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">Workspace</p>
          <nav aria-label="Main navigation" className="flex flex-col gap-1">
            <a href="#overview" aria-current="page" className="flex items-center gap-3 rounded-lg bg-primary px-3 py-2.5 text-sm font-medium text-primary-foreground">
              <Layers3 aria-hidden="true" className="size-4" /> Overview
            </a>
            <a href="#architecture" className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground">
              <Utensils aria-hidden="true" className="size-4" /> Commerce
            </a>
            <a href="#architecture" className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground">
              <Radio aria-hidden="true" className="size-4" /> MCP server
            </a>
            <a href="#architecture" className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground">
              <AudioLines aria-hidden="true" className="size-4" /> Agent
            </a>
            <a href="#evaluation" className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground">
              <BookOpenCheck aria-hidden="true" className="size-4" /> Evaluations
            </a>
          </nav>

          <div className="mt-auto rounded-xl border border-border bg-card p-4">
            <div className="mb-3 flex items-center gap-2 text-sm font-medium">
              <ShieldCheck aria-hidden="true" className="size-4 text-primary" /> Safety first
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">Planned: enforce order safeguards in commerce services, never delegate them to the model.</p>
          </div>
        </aside>

        <section id="home" className="min-w-0 flex-1 px-5 py-6 sm:px-8 lg:px-10 lg:py-8">
          <header className="mb-10 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <span className="font-medium text-foreground">Workspace</span>
              <span aria-hidden="true">/</span>
              <span>Overview</span>
            </div>
            <div className="flex items-center gap-3">
              <span className="inline-flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1.5 text-xs font-medium">
                <span className="size-2 rounded-full bg-primary" aria-hidden="true" /> Foundation phase
              </span>
              <div className="flex size-9 items-center justify-center rounded-full bg-accent text-sm font-semibold text-accent-foreground" aria-label="Twiggy Genie project">TG</div>
            </div>
          </header>

          <nav aria-label="Main navigation" className="mb-6 flex gap-1 overflow-x-auto rounded-xl border border-border bg-card p-1 md:hidden">
            <a href="#overview" aria-current="page" className="inline-flex shrink-0 items-center gap-2 rounded-lg bg-primary px-3 py-2 text-xs font-medium text-primary-foreground"><Layers3 aria-hidden="true" className="size-4" /> Overview</a>
            <a href="#architecture" className="inline-flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-xs text-muted-foreground hover:bg-accent"><Utensils aria-hidden="true" className="size-4" /> Commerce</a>
            <a href="#architecture" className="inline-flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-xs text-muted-foreground hover:bg-accent"><Radio aria-hidden="true" className="size-4" /> MCP</a>
            <a href="#architecture" className="inline-flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-xs text-muted-foreground hover:bg-accent"><AudioLines aria-hidden="true" className="size-4" /> Agent</a>
            <a href="#evaluation" className="inline-flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-xs text-muted-foreground hover:bg-accent"><BookOpenCheck aria-hidden="true" className="size-4" /> Evaluations</a>
          </nav>

          <div id="overview" className="mb-9 flex flex-col justify-between gap-6 xl:flex-row xl:items-end">
            <div className="max-w-3xl">
              <div className="mb-4 inline-flex items-center gap-2 rounded-full bg-accent px-3 py-1.5 text-xs font-medium text-accent-foreground">
                <Sparkles aria-hidden="true" className="size-3.5" /> Your food, on your terms
              </div>
              <h1 className="text-balance text-4xl font-semibold tracking-[-0.04em] sm:text-5xl">Crave it. Say it. <span className="text-primary">Genie it.</span></h1>
              <p className="mt-4 max-w-2xl text-pretty text-base leading-relaxed text-muted-foreground sm:text-lg">A thoughtful food-ordering agent, backed by real commerce tools and safety checks at every step.</p>
            </div>
              <div className="flex items-center gap-2 rounded-xl border border-border bg-card px-4 py-3 text-sm text-muted-foreground">
              <GitBranch aria-hidden="true" className="size-4 text-primary" />
              <span>Build status</span>
              <span className="ml-2 rounded-full bg-accent px-2.5 py-1 text-xs font-semibold text-accent-foreground">Foundation</span>
            </div>
          </div>

          <div className="mb-8 grid gap-4 xl:grid-cols-[minmax(0,1.65fr)_minmax(300px,0.85fr)]">
            <section className="overflow-hidden rounded-2xl bg-primary p-6 text-primary-foreground sm:p-8">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <p className="text-sm font-medium text-primary-foreground/75">The build, at a glance</p>
                  <h2 className="mt-2 text-2xl font-semibold tracking-tight">A safer way to order.</h2>
                </div>
                <span className="rounded-full border border-primary-foreground/20 px-3 py-1 text-xs">Phase 1 of 6</span>
              </div>
              <p className="mt-3 max-w-xl text-sm leading-relaxed text-primary-foreground/75">The foundation is in place. Backend contracts, the MCP transport, and the live agent will be added in clearly marked phases.</p>
              <div className="mt-7 flex items-end justify-between gap-4">
                <div>
                  <div className="text-4xl font-semibold tracking-tight">01 <span className="text-lg font-normal text-primary-foreground/60">/ 06</span></div>
                  <p className="mt-1 text-xs text-primary-foreground/70">Implementation phases</p>
                </div>
                <div className="flex items-center gap-2 rounded-lg bg-primary-foreground/10 px-3 py-2 text-xs">
                  <LockKeyhole aria-hidden="true" className="size-4" /> Guardrails planned for backend
                </div>
              </div>
              <div className="mt-5 h-1.5 overflow-hidden rounded-full bg-primary-foreground/20" role="progressbar" aria-label="Implementation phases completed" aria-valuemin={0} aria-valuemax={6} aria-valuenow={1}>
                <div className="h-full w-1/6 rounded-full bg-primary-foreground" />
              </div>
            </section>

            <section className="rounded-2xl border border-border bg-card p-6 sm:p-7">
              <div className="flex items-center justify-between">
                <div className="flex size-10 items-center justify-center rounded-xl bg-accent text-accent-foreground"><Activity aria-hidden="true" className="size-5" /></div>
                <span className="rounded-full bg-accent px-2.5 py-1 text-xs font-medium text-accent-foreground">Awaiting implementation</span>
              </div>
              <h2 className="mt-5 text-lg font-semibold">Evaluation readiness</h2>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">40 official sample intents are attached. No evaluation has run yet, so no score is reported.</p>
              <div className="mt-5 flex items-center justify-between border-t border-border pt-4 text-sm">
                <span className="text-muted-foreground">Verified intent runs</span>
                <span className="font-semibold tabular-nums">— <span className="text-xs font-normal text-muted-foreground">/ 40</span></span>
              </div>
            </section>
          </div>

          <section id="architecture" className="mb-8">
            <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold tracking-tight">Three connected systems</h2>
                <p className="mt-1 text-sm text-muted-foreground">One commerce core. Two safe ways to use it.</p>
              </div>
              <a href="#plan" className="inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline">View implementation plan <ArrowUpRight aria-hidden="true" className="size-4" /></a>
            </div>
            <div className="grid gap-3 md:grid-cols-3">
              {systems.map(({ title, detail, icon: Icon, state }) => (
                <article key={title} className="rounded-xl border border-border bg-card p-5">
                  <div className="mb-5 flex items-center justify-between">
                    <span className="flex size-10 items-center justify-center rounded-xl bg-accent text-accent-foreground"><Icon aria-hidden="true" className="size-5" /></span>
                    <span className="rounded-full border border-border px-2.5 py-1 text-[11px] font-medium text-muted-foreground">{state}</span>
                  </div>
                  <h3 className="font-semibold">{title}</h3>
                  <p className="mt-1.5 min-h-10 text-sm leading-relaxed text-muted-foreground">{detail}</p>
                </article>
              ))}
            </div>
          </section>

          <div className="grid gap-8 xl:grid-cols-[minmax(0,1.2fr)_minmax(300px,0.8fr)]">
            <section id="plan">
              <div className="mb-4 flex items-center justify-between">
                <div>
                  <h2 className="text-lg font-semibold tracking-tight">Implementation path</h2>
                  <p className="mt-1 text-sm text-muted-foreground">Milestones are shown as pending until verified.</p>
                </div>
                <a href="/IMPLEMENTATION_PLAN.md" className="rounded-lg border border-border px-3 py-2 text-xs font-medium hover:bg-accent">Open full plan</a>
              </div>
              <ol className="flex flex-col divide-y divide-border rounded-xl border border-border bg-card px-4">
                {buildSteps.map((step, index) => (
                  <li key={step.label} className="flex items-center gap-3 py-3.5">
                    <span className={`flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${step.complete ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground'}`} aria-label={step.complete ? 'Complete' : 'Pending'}>{step.complete ? <Check aria-hidden="true" className="size-4" /> : index + 1}</span>
                    <span className="flex-1 text-sm">{step.label}</span>
                    <span className="text-xs text-muted-foreground">{step.complete ? 'Complete' : 'Pending'}</span>
                  </li>
                ))}
              </ol>
            </section>

            <section id="evaluation">
              <div className="mb-4">
                <h2 className="text-lg font-semibold tracking-tight">Trust & verification</h2>
                <p className="mt-1 text-sm text-muted-foreground">What must be proven before this is ready.</p>
              </div>
              <div className="flex flex-col gap-3">
                <article className="flex gap-3 rounded-xl border border-border bg-card p-4">
                  <ShieldCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-primary" />
                  <div><h3 className="text-sm font-medium">Backend-owned order safety</h3><p className="mt-1 text-xs leading-relaxed text-muted-foreground">Diet, allergens, budget, open status and confirmation will be enforced outside the model.</p></div>
                </article>
                <article className="flex gap-3 rounded-xl border border-border bg-card p-4">
                  <FileCheck2 aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-primary" />
                  <div><h3 className="text-sm font-medium">Reproducible intent evaluation</h3><p className="mt-1 text-xs leading-relaxed text-muted-foreground">The supplied 40-intent set is the source for measured results. Evaluation is pending.</p></div>
                </article>
                <article className="flex gap-3 rounded-xl border border-border bg-card p-4">
                  <Clock3 aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-primary" />
                  <div><h3 className="text-sm font-medium">No synthetic readiness claims</h3><p className="mt-1 text-xs leading-relaxed text-muted-foreground">No order, delivery, tool, or quality metrics are displayed before real execution.</p></div>
                </article>
              </div>
            </section>
          </div>

          <footer className="mt-10 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-5 text-xs text-muted-foreground">
            <span>Twiggy Genie · AI-native food commerce</span>
            <span className="inline-flex items-center gap-1.5"><CircleDot aria-hidden="true" className="size-3 text-primary" /> Foundation only — commerce, MCP & agent are pending</span>
          </footer>
        </section>
      </div>
    </main>
  )
}
