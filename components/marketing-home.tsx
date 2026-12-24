import Image from 'next/image'
import Link from 'next/link'
import { ArrowDown, ArrowRight, ShieldCheck, Sparkles } from 'lucide-react'
import { TwiggyLogo } from '@/components/twiggy-logo'

const notes = [
  { title: 'Tell us what sounds good', body: 'A craving, a budget, a dietary need — start anywhere.' },
  { title: 'See what is actually available', body: 'Recommendations should come from a live menu, not a guess.' },
  { title: 'Choose with confidence', body: 'Every ingredient note stays visible before you decide.' },
]

export function MarketingHome() {
  return (
    <main className="min-h-screen overflow-hidden bg-background text-foreground">
      <header className="mx-auto flex max-w-7xl items-center justify-between px-5 py-5 sm:px-8">
        <TwiggyLogo />
        <nav aria-label="Main navigation" className="hidden items-center gap-8 text-sm text-muted-foreground lg:flex">
          <a href="#how-it-works" className="transition-colors hover:text-foreground">How it works</a>
          <a href="#safety" className="transition-colors hover:text-foreground">Food safety</a>
          <a href="#connect" className="transition-colors hover:text-foreground">Open tools</a>
        </nav>
        <div className="flex items-center gap-1 sm:gap-2">
          <Link href="/login" className="whitespace-nowrap rounded-full px-3 py-2 text-sm font-medium transition-colors hover:bg-secondary sm:px-4">Log in</Link>
          <Link href="/signup" className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-primary px-3.5 py-2.5 text-sm font-semibold text-primary-foreground transition-transform hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 sm:gap-2 sm:px-4"><span className="sm:hidden">Get started</span><span className="hidden sm:inline">Start with a craving</span><ArrowRight aria-hidden="true" className="size-4" /></Link>
        </div>
      </header>

      <section className="mx-auto grid max-w-7xl gap-10 px-5 pb-16 pt-8 sm:px-8 lg:grid-cols-[0.88fr_1.12fr] lg:items-center lg:gap-12 lg:pb-24 lg:pt-14">
        <div className="relative z-10">
          <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-border bg-secondary/65 px-3 py-1.5 text-xs font-medium"><Sparkles aria-hidden="true" className="size-3.5 text-primary" /> A more human way to find dinner</div>
          <h1 className="max-w-[680px] text-balance font-serif text-5xl font-semibold leading-[1.05] tracking-[-0.06em] sm:text-6xl lg:text-7xl">Good food starts with a <span className="text-primary">conversation.</span></h1>
          <p className="mt-6 max-w-lg text-pretty text-base leading-relaxed text-muted-foreground sm:text-lg">Tell Twiggy what you are craving. Keep your budget, preferences and allergies in the conversation — before a dish ever reaches your table.</p>
          <div className="mt-8 flex flex-wrap items-center gap-3">
            <Link href="/signup" className="inline-flex items-center gap-2 rounded-full bg-foreground px-5 py-3 text-sm font-semibold text-background transition-transform hover:-translate-y-0.5">Meet your Genie <ArrowRight aria-hidden="true" className="size-4" /></Link>
            <Link href="/discover" className="rounded-full border border-border px-5 py-3 text-sm font-semibold transition-colors hover:bg-secondary">Browse the experience</Link>
          </div>
          <p className="mt-5 font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">Thoughtful picks. Your call, always.</p>
        </div>

        <div className="relative min-h-[390px] sm:min-h-[490px]">
          <div className="absolute inset-0 overflow-hidden rounded-[2rem] bg-secondary shadow-[var(--shadow-soft)]">
            <Image src="/images/twiggy-hero.png" alt="A fresh South Indian meal with crisp dosa, chutneys and sambar on a sunlit table" fill priority sizes="(max-width: 768px) 100vw, 55vw" className="object-cover" />
            <div className="absolute inset-0 bg-gradient-to-b from-foreground/70 via-foreground/10 to-transparent" />
            <div className="absolute left-5 right-5 top-5 flex items-start justify-between gap-4 text-background sm:left-7 sm:right-7 sm:top-7">
              <div><p className="font-mono text-[10px] uppercase tracking-[0.18em] text-background/75">A table set for you</p><p className="mt-1 font-serif text-2xl font-semibold tracking-tight">No guesswork. Just good food.</p></div>
              <span className="hidden whitespace-nowrap rounded-full border border-background/35 bg-foreground/20 px-3 py-1.5 text-xs backdrop-blur-sm sm:inline-flex">Food, with feeling</span>
            </div>
          </div>
          <div className="absolute -bottom-7 left-4 w-[min(340px,88%)] rounded-2xl border border-border bg-background p-4 shadow-[var(--shadow-soft)] sm:-left-8 sm:p-5">
            <div className="mb-3 flex items-center justify-between"><span className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">Example conversation</span><span className="rounded-full bg-secondary px-2 py-1 text-[10px]">A product preview</span></div>
            <div className="flex flex-col gap-2.5 text-sm">
              <p className="ml-auto max-w-[86%] rounded-2xl rounded-br-sm bg-primary px-3.5 py-2.5 text-primary-foreground">Something comforting, but keep it peanut-free.</p>
              <p className="max-w-[92%] rounded-2xl rounded-bl-sm bg-secondary px-3.5 py-2.5 leading-relaxed">I’ll keep that in mind. I can only suggest dishes after I can check a live menu — and it’s always worth confirming allergy handling with the kitchen.</p>
            </div>
          </div>
        </div>
      </section>

      <section id="how-it-works" className="border-y border-border bg-secondary/40">
        <div className="mx-auto max-w-7xl px-5 py-16 sm:px-8 md:py-20">
          <div className="mb-10 flex flex-wrap items-end justify-between gap-5"><div><p className="font-mono text-[10px] uppercase tracking-[0.15em] text-primary">A little more listening</p><h2 className="mt-3 max-w-xl text-balance font-serif text-3xl font-semibold tracking-[-0.04em] sm:text-4xl">A food companion that learns your kind of good.</h2></div><a href="#safety" className="inline-flex items-center gap-2 text-sm font-semibold">Why safety comes first <ArrowDown aria-hidden="true" className="size-4" /></a></div>
          <div className="grid gap-8 md:grid-cols-3">
            {notes.map((note, index) => <article key={note.title} className="border-t border-foreground/20 pt-4"><span className="font-mono text-xs text-primary">{String(index + 1).padStart(2, '0')}</span><h3 className="mt-5 font-serif text-xl font-semibold tracking-tight">{note.title}</h3><p className="mt-2 max-w-sm text-sm leading-relaxed text-muted-foreground">{note.body}</p></article>)}
          </div>
        </div>
      </section>

      <section id="safety" className="mx-auto grid max-w-7xl gap-8 px-5 py-16 sm:px-8 md:grid-cols-[0.75fr_1.25fr] md:items-center md:py-24">
        <div><span className="grid size-12 place-items-center rounded-2xl bg-secondary text-[var(--success)]"><ShieldCheck aria-hidden="true" className="size-6" /></span><p className="mt-6 font-mono text-[10px] uppercase tracking-[0.15em] text-primary">Food safety, first</p><h2 className="mt-3 max-w-sm text-balance font-serif text-3xl font-semibold tracking-[-0.04em]">Your boundaries are part of the recipe.</h2></div>
        <div className="grid gap-4 sm:grid-cols-2"><div className="rounded-2xl bg-foreground p-6 text-background"><h3 className="font-semibold">No made-up menus</h3><p className="mt-2 text-sm leading-relaxed text-background/70">Recommendations should be grounded in restaurant and dish data. If it is not connected, Twiggy will say so.</p></div><div className="rounded-2xl border border-border p-6"><h3 className="font-semibold">Allergens stay visible</h3><p className="mt-2 text-sm leading-relaxed text-muted-foreground">Menu tags are a helpful signal, not a medical guarantee. Always verify severe allergies and cross-contact with the restaurant.</p></div></div>
      </section>

      <section id="connect" className="mx-auto max-w-7xl px-5 pb-16 sm:px-8 md:pb-24"><div className="flex flex-col gap-6 rounded-[2rem] bg-primary px-6 py-8 text-primary-foreground sm:px-10 sm:py-10 md:flex-row md:items-center md:justify-between"><div><p className="font-mono text-[10px] uppercase tracking-[0.16em] text-primary-foreground/70">Open by design</p><h2 className="mt-2 max-w-2xl font-serif text-3xl font-semibold tracking-[-0.04em]">Good tools belong at every table.</h2><p className="mt-2 max-w-xl text-sm leading-relaxed text-primary-foreground/80">Twiggy orders through a live MCP endpoint with eight verified tools. Connect your own client, or read how every evaluation run is scored.</p></div><Link href="/connect" className="inline-flex shrink-0 items-center justify-center gap-2 rounded-full bg-primary-foreground px-5 py-3 text-sm font-semibold text-primary transition-transform hover:-translate-y-0.5">Explore connections <ArrowRight aria-hidden="true" className="size-4" /></Link></div></section>

      <footer className="border-t border-border px-5 py-6 sm:px-8"><div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4"><TwiggyLogo compact /><p className="text-xs text-muted-foreground">A thoughtful food-ordering companion. Your choices stay yours.</p><div className="flex gap-4 text-xs text-muted-foreground"><Link href="/profile" className="hover:text-foreground">Preferences</Link><Link href="/evaluations" className="hover:text-foreground">Methodology</Link></div></div></footer>
    </main>
  )
}
