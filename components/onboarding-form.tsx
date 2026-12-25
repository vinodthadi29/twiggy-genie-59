'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState, type FormEvent } from 'react'
import useSWR from 'swr'
import { ArrowLeft, ArrowRight, Check } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import type { ProfileRecord } from '@/lib/db-types'

const cities = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune']
const dietaryOptions = [
  { value: 'veg', label: 'Vegetarian', note: 'No meat or fish' },
  { value: 'jain', label: 'Jain', note: 'No root vegetables' },
  { value: 'eggetarian', label: 'Eggetarian', note: 'Vegetarian, with egg' },
  { value: 'nonveg', label: 'No restrictions', note: 'Show the full menu' },
] as const
const allergenOptions = [
  { value: 'peanut', label: 'Peanuts' },
  { value: 'tree_nut', label: 'Tree nuts' },
  { value: 'dairy', label: 'Dairy' },
  { value: 'gluten', label: 'Gluten' },
  { value: 'soy', label: 'Soy' },
  { value: 'shellfish', label: 'Shellfish' },
  { value: 'egg', label: 'Egg' },
]

async function loadProfile() {
  const supabase = createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return null
  const { data } = await supabase.from('profiles').select('id, display_name, address, city, dietary_preference, allergens, budget_inr').eq('id', user.id).maybeSingle()
  return { user, profile: data as ProfileRecord | null }
}

export function OnboardingForm() {
  const router = useRouter()
  const { data: account, isLoading } = useSWR('twiggy-profile', loadProfile)
  const [name, setName] = useState('')
  const [nameTouched, setNameTouched] = useState(false)
  const [address, setAddress] = useState('')
  const [addressTouched, setAddressTouched] = useState(false)
  const [city, setCity] = useState('')
  const [diet, setDiet] = useState<ProfileRecord['dietary_preference']>(null)
  const [allergens, setAllergens] = useState<string[]>([])
  const [allergensTouched, setAllergensTouched] = useState(false)
  const [budget, setBudget] = useState('')
  const [budgetTouched, setBudgetTouched] = useState(false)
  const [spiceLevel, setSpiceLevel] = useState('')
  const [spiceTouched, setSpiceTouched] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')

  const profile = account?.profile
  const displayName = nameTouched ? name : profile?.display_name || String(account?.user.user_metadata?.display_name ?? '')
  const selectedDiet = diet || profile?.dietary_preference || null
  const selectedCity = city || profile?.city || ''
  const selectedAllergens = allergensTouched ? allergens : profile?.allergens || []
  const selectedBudget = budgetTouched ? budget : profile?.budget_inr ? String(profile.budget_inr) : ''
  const selectedSpice = spiceTouched ? spiceLevel : profile?.preferred_spice_level == null ? '' : String(profile.preferred_spice_level)
  const selectedAddress = addressTouched ? address : profile?.address || ''

  function toggleAllergen(value: string) {
    setAllergensTouched(true)
    setAllergens((current) => {
      const selected = allergensTouched ? current : profile?.allergens || []
      return selected.includes(value) ? selected.filter((item) => item !== value) : [...selected, value]
    })
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!account?.user) {
      router.push('/login?next=/onboarding')
      return
    }
    const budgetValue = selectedBudget ? Number(selectedBudget) : null
    const spiceValue = selectedSpice === '' ? null : Number(selectedSpice)
    if (!displayName.trim()) {
      setError('Add your name so we know who we are setting the table for.')
      return
    }
    if (!selectedDiet) {
      setError('Choose a dietary preference so we can apply the right food safety filters.')
      return
    }
    if (!selectedAddress.trim()) {
      setError('Add a delivery address to complete your profile.')
      return
    }
    if (budgetValue !== null && (!Number.isSafeInteger(budgetValue) || budgetValue < 1 || budgetValue > 1000000)) {
      setError('Enter a budget between ₹1 and ₹10,00,000, or leave it blank.')
      return
    }
    if (selectedAddress.length > 240) {
      setError('Keep your delivery address under 240 characters.')
      return
    }
    setPending(true)
    setError('')
    const response = await fetch('/api/profile', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        display_name: displayName.trim(),
        address: selectedAddress.trim(),
        city: selectedCity,
        dietary_preference: selectedDiet,
        allergens: selectedAllergens,
        budget_inr: budgetValue,
        preferred_spice_level: spiceValue,
      }),
    })
    setPending(false)
    if (!response.ok) {
      setError('We could not save your preferences. Please try again.')
      return
    }
    router.push('/genie')
  }

  return (
    <main className="min-h-screen bg-background px-5 py-6 sm:px-8">
      <header className="mx-auto flex max-w-5xl items-center justify-between"><Link href="/genie" className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft aria-hidden="true" className="size-4" /> Skip for now</Link><span className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">Your table, your terms</span></header>
      <div className="mx-auto max-w-3xl pb-16 pt-10 sm:pt-16">
        <div className="mb-8 flex items-center gap-3"><span className="grid size-10 place-items-center rounded-xl bg-primary text-primary-foreground"><Check aria-hidden="true" className="size-5" /></span><div><p className="font-mono text-[10px] uppercase tracking-[0.15em] text-primary">A few thoughtful details</p><h1 className="mt-1 font-serif text-3xl font-semibold tracking-[-0.04em] sm:text-4xl">What should Twiggy keep in mind?</h1></div></div>
        <p className="mb-8 max-w-2xl text-sm leading-relaxed text-muted-foreground">Safety filters are treated as hard constraints when Twiggy filters tagged dishes. Budget and spice are optional taste defaults. Always confirm allergens and cross-contact with the restaurant.</p>
        {isLoading ? <p role="status" className="text-sm text-muted-foreground">Loading your saved details…</p> : (
          <form onSubmit={save} className="flex flex-col gap-8">
            <section className="grid gap-5 rounded-2xl border border-border bg-card p-5 sm:grid-cols-2 sm:p-7"><div className="sm:col-span-2"><p className="font-semibold">Your delivery details</p><p className="mt-1 text-xs text-muted-foreground">Kept private to your account.</p></div>
              <label className="flex flex-col gap-2 text-sm font-medium">Name<input required value={displayName} onChange={(event) => { setNameTouched(true); setName(event.target.value) }} maxLength={80} autoComplete="name" className="h-11 rounded-xl border border-border bg-background px-3 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20" /></label>
              <label className="flex flex-col gap-2 text-sm font-medium">City<select required value={selectedCity} onChange={(event) => setCity(event.target.value)} className="h-11 rounded-xl border border-border bg-background px-3 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"><option value="">Choose your city</option>{cities.map((item) => <option key={item} value={item}>{item}</option>)}</select></label>
              <label className="flex flex-col gap-2 text-sm font-medium sm:col-span-2">Delivery address<textarea required value={selectedAddress} onChange={(event) => { setAddressTouched(true); setAddress(event.target.value) }} maxLength={240} rows={2} autoComplete="street-address" className="resize-y rounded-xl border border-border bg-background px-3 py-2.5 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20" placeholder="Apartment, street, and area" /></label>
            </section>
            <fieldset className="rounded-2xl border border-border bg-card p-5 sm:p-7"><legend className="px-2 font-semibold">Safety filters · dietary preference</legend><p className="mt-1 text-xs text-muted-foreground">Required. These rules exclude incompatible dishes.</p><div className="mt-3 grid gap-3 sm:grid-cols-2">{dietaryOptions.map((option) => <button key={option.value} type="button" aria-pressed={selectedDiet === option.value} onClick={() => setDiet(option.value)} className={`rounded-xl border p-4 text-left transition-colors ${selectedDiet === option.value ? 'border-primary bg-primary/5 ring-2 ring-primary/15' : 'border-border hover:bg-secondary/60'}`}><span className="font-semibold">{option.label}</span><span className="mt-1 block text-xs text-muted-foreground">{option.note}</span></button>)}</div></fieldset>
            <fieldset className="rounded-2xl border border-border bg-card p-5 sm:p-7"><legend className="px-2 font-semibold">Safety filters · allergens</legend><p className="mb-4 text-xs text-muted-foreground">Select all that apply. Tagged dishes will be filtered; kitchen cross-contact still needs direct confirmation.</p><div className="flex flex-wrap gap-2">{allergenOptions.map(({ value, label }) => <button key={value} type="button" aria-pressed={selectedAllergens.includes(value)} onClick={() => toggleAllergen(value)} className={`rounded-full border px-3 py-2 text-xs font-medium transition-colors ${selectedAllergens.includes(value) ? 'border-primary bg-primary text-primary-foreground' : 'border-border hover:bg-secondary'}`}>{label}</button>)}</div></fieldset>
            <section className="flex flex-col gap-5 rounded-2xl border border-border bg-card p-5 sm:p-7"><div><h2 className="font-semibold">Taste defaults</h2><p className="mt-1 text-xs text-muted-foreground">Optional guidance only; these never override safety filters or authorize a purchase.</p></div><label className="flex max-w-sm flex-col gap-2 text-sm font-semibold">Comfortable meal budget <span className="flex h-11 items-center rounded-xl border border-border bg-background"><span className="px-3 text-muted-foreground">₹</span><input type="number" min="1" max="1000000" step="1" inputMode="numeric" value={selectedBudget} onChange={(event) => { setBudgetTouched(true); setBudget(event.target.value) }} className="h-full min-w-0 flex-1 bg-transparent pr-3 outline-none" placeholder="No limit set" /></span></label><p className="mt-2 text-xs text-muted-foreground">Optional. This guides suggestions; it never authorizes a purchase.</p><label className="flex max-w-sm flex-col gap-2 text-sm font-semibold">Preferred spice level <select value={selectedSpice} onChange={(event) => { setSpiceTouched(true); setSpiceLevel(event.target.value) }} className="h-11 rounded-xl border border-border bg-background px-3 font-normal outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"><option value="">No preference</option>{[0, 1, 2, 3, 4, 5].map((level) => <option key={level} value={level}>{level} of 5</option>)}</select></label></section>
            {error && <p role="alert" className="rounded-xl border border-primary/30 bg-primary/5 px-4 py-3 text-sm">{error}</p>}
            <div className="flex flex-wrap items-center justify-between gap-3"><p className="max-w-sm text-xs leading-relaxed text-muted-foreground">Prices and availability are checked against the connected restaurant catalog when one is available.</p><button type="submit" disabled={pending} className="inline-flex h-12 items-center gap-2 rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground transition-transform hover:-translate-y-0.5 disabled:opacity-60">{pending ? 'Saving…' : 'Save my preferences'} <ArrowRight aria-hidden="true" className="size-4" /></button></div>
          </form>
        )}
      </div>
    </main>
  )
}
