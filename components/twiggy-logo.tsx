import Link from 'next/link'

export function TwiggyLogo({ compact = false, inverse = false }: { compact?: boolean; inverse?: boolean }) {
  return (
    <Link href="/" aria-label="Twiggy Genie home" className={`inline-flex items-center gap-2.5 rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-primary ${inverse ? 'text-[#fff8f0]' : 'text-foreground'}`}>
      <span className="grid size-10 place-items-center rounded-xl bg-primary text-primary-foreground">
        <svg viewBox="0 0 28 28" aria-hidden="true" className="size-6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M8 4.5v5.2M12 4.5v5.2M16 4.5v5.2M8 9.7h8v2.1a4 4 0 0 1-4 4v7.7" />
          <path d="M21.5 4.5v6.3M21.5 4.5l1 2.2 2.1.4-1.6 1.4.4 2.1-1.9-1.1-1.9 1.1.4-2.1-1.6-1.4 2.1-.4 1-2.2Z" />
        </svg>
      </span>
      {!compact && <span className="flex flex-col leading-tight"><span className="font-serif text-[15px] font-bold tracking-[-0.04em]">Twiggy Genie</span><span className={`mt-0.5 text-[10px] tracking-[0.12em] ${inverse ? 'text-[#fff8f0]/70' : 'text-muted-foreground'}`}>FOOD, WITH FEELING</span></span>}
    </Link>
  )
}
