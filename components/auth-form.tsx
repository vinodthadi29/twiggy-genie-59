'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState, type FormEvent } from 'react'
import { ArrowLeft, ArrowRight, Eye, EyeOff } from 'lucide-react'
import { TwiggyLogo } from '@/components/twiggy-logo'
import { createClient } from '@/lib/supabase/client'

export function AuthForm({ mode }: { mode: 'login' | 'signup' }) {
  const router = useRouter()
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [needsEmailConfirmation, setNeedsEmailConfirmation] = useState(false)
  const isSignup = mode === 'signup'

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setPending(true)
    setError('')
    const supabase = createClient()
    try {
      if (isSignup) {
        const { data, error: authError } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: {
            data: { display_name: name.trim() },
            emailRedirectTo: `${window.location.origin}/auth/callback?next=/onboarding`,
          },
        })
        if (authError) throw authError
        if (data.session) router.push('/onboarding')
        else setNeedsEmailConfirmation(true)
      } else {
        const { error: authError } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
        if (authError) throw authError
        const next = new URLSearchParams(window.location.search).get('next')
        const target = next ? new URL(next, window.location.origin) : null
        router.push(target?.origin === window.location.origin ? `${target.pathname}${target.search}${target.hash}` : '/genie')
      }
    } catch (cause) {
      const message = cause instanceof Error ? cause.message.toLowerCase() : ''
      const status = (cause as { status?: unknown } | null)?.status
      if (message.includes('email not confirmed')) {
        setError('Check your inbox and confirm your email before signing in.')
      } else if (status === 429 || message.includes('rate limit') || message.includes('too many')) {
        setError('Too many emails were requested from this server recently. Please wait a few minutes and try again.')
      } else {
        setError('We could not complete that request. Check your details and try again.')
      }
    } finally {
      setPending(false)
    }
  }

  return (
    <main className="grid min-h-screen bg-background lg:grid-cols-[0.92fr_1.08fr]">
      <section className="relative hidden overflow-hidden bg-foreground p-10 text-background lg:flex lg:flex-col lg:justify-between xl:p-14">
        <TwiggyLogo inverse />
        <div className="relative z-10 max-w-lg"><p className="font-mono text-[10px] uppercase tracking-[0.18em] text-background/60">A table that knows you</p><h1 className="mt-4 text-balance font-serif text-5xl font-semibold leading-tight tracking-[-0.05em]">Make room for the meal you actually want.</h1><p className="mt-5 max-w-md text-sm leading-relaxed text-background/70">Your preferences, budget and food boundaries stay in the conversation — so dinner feels a little more like yours.</p></div>
        <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-background/50">Twiggy Genie · Food, with feeling</p>
        <span aria-hidden="true" className="pointer-events-none absolute -bottom-28 -right-24 size-[28rem] rounded-full border border-background/10" />
      </section>
      <section className="flex min-h-screen flex-col px-5 py-6 sm:px-8 lg:px-14 xl:px-24">
        <div className="flex items-center justify-between"><TwiggyLogo /><Link href="/" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft aria-hidden="true" className="size-4" /> Back home</Link></div>
        <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center py-12">
          <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-primary">{isSignup ? 'Your place at the table' : 'Welcome back'}</p>
          <h2 className="mt-3 font-serif text-4xl font-semibold tracking-[-0.05em]">{isSignup ? 'Let’s get to know you.' : 'Good to see you again.'}</h2>
          <p className="mt-3 text-sm leading-relaxed text-muted-foreground">{isSignup ? 'Create an account to save your preferences and keep your conversations together.' : 'Sign in to pick up where your appetite left off.'}</p>

          {needsEmailConfirmation ? (
            <div role="status" className="mt-8 rounded-2xl border border-border bg-secondary/65 p-5"><p className="font-semibold">Check your inbox</p><p className="mt-2 text-sm leading-relaxed text-muted-foreground">We sent a confirmation link to <span className="font-medium text-foreground">{email}</span>. Once confirmed, come back here to sign in.</p><Link href="/login" className="mt-4 inline-flex items-center gap-2 text-sm font-semibold text-primary">Go to sign in <ArrowRight aria-hidden="true" className="size-4" /></Link></div>
          ) : (
            <form onSubmit={submit} className="mt-8 flex flex-col gap-5">
              {isSignup && <label className="flex flex-col gap-2 text-sm font-medium">Name <input autoComplete="name" required value={name} onChange={(event) => setName(event.target.value)} maxLength={80} className="h-12 rounded-xl border border-border bg-card px-4 outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/20" /></label>}
              <label className="flex flex-col gap-2 text-sm font-medium">Email address <input type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} maxLength={254} className="h-12 rounded-xl border border-border bg-card px-4 outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/20" /></label>
              <label className="flex flex-col gap-2 text-sm font-medium">Password <span className="flex h-12 items-center rounded-xl border border-border bg-card pr-3 focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/20"><input type={showPassword ? 'text' : 'password'} autoComplete={isSignup ? 'new-password' : 'current-password'} required minLength={isSignup ? 8 : undefined} value={password} onChange={(event) => setPassword(event.target.value)} className="h-full min-w-0 flex-1 bg-transparent px-4 outline-none" /><button type="button" onClick={() => setShowPassword((value) => !value)} aria-label={showPassword ? 'Hide password' : 'Show password'} className="rounded-md p-2 text-muted-foreground hover:text-foreground">{showPassword ? <EyeOff aria-hidden="true" className="size-4" /> : <Eye aria-hidden="true" className="size-4" />}</button></span>{isSignup && <span className="text-xs font-normal text-muted-foreground">Use at least 8 characters.</span>}</label>
              {!isSignup && <Link href="/forgot-password" className="-mt-2 self-end text-xs font-semibold text-primary hover:underline">Forgot password?</Link>}
              {error && <p role="alert" className="rounded-xl border border-primary/30 bg-primary/5 px-4 py-3 text-sm leading-relaxed">{error}</p>}
              <button type="submit" disabled={pending} className="mt-1 inline-flex h-12 items-center justify-center gap-2 rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground transition-transform hover:-translate-y-0.5 disabled:cursor-wait disabled:opacity-60">{pending ? 'One moment…' : isSignup ? 'Create my account' : 'Sign in'} {!pending && <ArrowRight aria-hidden="true" className="size-4" />}</button>
              <p className="text-center text-xs leading-relaxed text-muted-foreground">By continuing, you agree to keep your food preferences up to date. Your profile is private to your account.</p>
            </form>
          )}
          {!needsEmailConfirmation && <p className="mt-7 text-center text-sm text-muted-foreground">{isSignup ? 'Already have a seat?' : 'New to Twiggy?'} <Link href={isSignup ? '/login' : '/signup'} className="font-semibold text-primary hover:underline">{isSignup ? 'Sign in' : 'Create an account'}</Link></p>}
        </div>
      </section>
    </main>
  )
}
