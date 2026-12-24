'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState, type FormEvent } from 'react'
import { ArrowLeft, ArrowRight } from 'lucide-react'
import { TwiggyLogo } from '@/components/twiggy-logo'
import { createClient } from '@/lib/supabase/client'

export function PasswordRecoveryForm({ mode }: { mode: 'request' | 'reset' }) {
  const router = useRouter()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [pending, setPending] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setPending(true)
    setMessage('')
    setError('')
    const supabase = createClient()
    try {
      if (mode === 'request') {
        const { error: requestError } = await supabase.auth.resetPasswordForEmail(email.trim(), {
          redirectTo: `${window.location.origin}/auth/callback?next=/reset-password`,
        })
        if (requestError) throw requestError
        setMessage('If an account exists for that address, a password reset link is on its way.')
      } else {
        const { error: updateError } = await supabase.auth.updateUser({ password })
        if (updateError) throw updateError
        router.replace('/login?passwordUpdated=1')
      }
    } catch (cause) {
      const message = cause instanceof Error ? cause.message.toLowerCase() : ''
      const status = (cause as { status?: unknown } | null)?.status
      if (mode === 'reset') {
        setError('That reset link is invalid or expired. Request a new one and try again.')
      } else if (status === 429 || message.includes('rate limit') || message.includes('too many')) {
        setError('Too many emails were requested from this server recently. Please wait a few minutes and try again.')
      } else {
        setError('We could not process that request. Please try again.')
      }
    } finally {
      setPending(false)
    }
  }

  return (
    <main className="flex min-h-screen flex-col bg-background px-5 py-6 sm:px-8">
      <header className="flex items-center justify-between"><TwiggyLogo /><Link href="/login" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft aria-hidden="true" className="size-4" /> Back to sign in</Link></header>
      <section className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center py-12">
        <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-primary">Account recovery</p>
        <h1 className="mt-3 font-serif text-4xl font-semibold tracking-[-0.05em]">{mode === 'request' ? 'A fresh start.' : 'Choose a new password.'}</h1>
        <p className="mt-3 text-sm leading-relaxed text-muted-foreground">{mode === 'request' ? 'We will send a secure reset link if that email is registered.' : 'Use at least 8 characters for your new password.'}</p>
        <form onSubmit={submit} className="mt-8 flex flex-col gap-5">
          {mode === 'request' ? <label className="flex flex-col gap-2 text-sm font-medium">Email address<input type="email" autoComplete="email" required maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} className="h-12 rounded-xl border border-border bg-card px-4 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20" /></label> : <label className="flex flex-col gap-2 text-sm font-medium">New password<input type="password" autoComplete="new-password" required minLength={8} maxLength={128} value={password} onChange={(event) => setPassword(event.target.value)} className="h-12 rounded-xl border border-border bg-card px-4 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20" /></label>}
          {error && <p role="alert" className="rounded-xl border border-primary/30 bg-primary/5 px-4 py-3 text-sm">{error}</p>}
          {message && <p role="status" className="rounded-xl border border-border bg-secondary/65 px-4 py-3 text-sm leading-relaxed">{message}</p>}
          {!message && <button type="submit" disabled={pending} className="inline-flex h-12 items-center justify-center gap-2 rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground disabled:opacity-60">{pending ? 'One moment…' : mode === 'request' ? 'Send reset link' : 'Update password'} {!pending && <ArrowRight aria-hidden="true" className="size-4" />}</button>}
        </form>
      </section>
    </main>
  )
}
