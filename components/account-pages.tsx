'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import useSWR from 'swr'
import { ArrowRight, LogOut } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { EmptyState } from '@/components/food-ui'
import { formatRupees, type ProfileRecord } from '@/lib/db-types'

async function accountInfo() {
  const supabase = createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return null
  const [{ data: profile }, { data: orders }] = await Promise.all([
    supabase.from('profiles').select('id, display_name, address, city, dietary_preference, allergens, budget_inr').eq('id', user.id).maybeSingle(),
    supabase.from('orders').select('id, status, total_inr, created_at').eq('user_id', user.id).order('created_at', { ascending: false }).limit(20),
  ])
  return { user, profile: profile as ProfileRecord | null, orders: orders ?? [] }
}

export function ProfilePage() {
  const router = useRouter()
  const { data, isLoading, mutate } = useSWR('twiggy-account-info', accountInfo)
  async function signOut() {
    await createClient().auth.signOut()
    await mutate(null, { revalidate: false })
    router.push('/')
  }
  if (isLoading) return <p role="status" className="p-8 text-sm text-muted-foreground">Loading your account…</p>
  if (!data) return <EmptyState title="Your table is yours" detail="Sign in to see your saved food preferences and order history." action={<Link href="/login" className="rounded-full bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground">Sign in</Link>} />
  const profile = data.profile
  return <section className="mx-auto max-w-4xl px-5 py-8 sm:px-8 sm:py-12"><p className="font-mono text-[10px] uppercase tracking-[0.15em] text-primary">A little about you</p><h1 className="mt-2 font-serif text-3xl font-semibold tracking-[-0.05em]">Your profile</h1><div className="mt-7 grid gap-4 sm:grid-cols-2"><article className="rounded-2xl border border-border bg-card p-5"><p className="text-xs text-muted-foreground">Account</p><p className="mt-2 font-semibold">{profile?.display_name || data.user.email}</p><p className="mt-1 text-sm text-muted-foreground">{data.user.email}</p></article><article className="rounded-2xl border border-border bg-card p-5"><p className="text-xs text-muted-foreground">Usual city</p><p className="mt-2 font-semibold">{profile?.city || 'Not set'}</p><p className="mt-1 text-sm text-muted-foreground">{profile?.address || 'Add a delivery address when you are ready.'}</p></article><article className="rounded-2xl border border-border bg-card p-5"><p className="text-xs text-muted-foreground">Food preference</p><p className="mt-2 font-semibold">{profile?.dietary_preference || 'Not set'}</p><p className="mt-1 text-sm text-muted-foreground">Allergens: {profile?.allergens?.length ? profile.allergens.join(', ') : 'None listed'}</p></article><article className="rounded-2xl border border-border bg-card p-5"><p className="text-xs text-muted-foreground">Meal budget</p><p className="mt-2 font-semibold">{profile?.budget_inr ? formatRupees(profile.budget_inr) : 'No limit set'}</p><p className="mt-1 text-sm text-muted-foreground">A guide for suggestions, never a purchase authorization.</p></article></div><div className="mt-6 flex flex-wrap gap-3"><Link href="/onboarding" className="inline-flex items-center gap-2 rounded-full bg-foreground px-4 py-2.5 text-sm font-semibold text-background">Edit preferences <ArrowRight aria-hidden="true" className="size-4" /></Link><button onClick={signOut} className="inline-flex items-center gap-2 rounded-full border border-border px-4 py-2.5 text-sm font-semibold hover:bg-secondary"><LogOut aria-hidden="true" className="size-4" /> Sign out</button></div></section>
}
