#!/usr/bin/env node
// Creates (or refreshes) the isolated demo account documented in README.md.
// Idempotent: safe to rerun. Requires SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.
import process from 'node:process'
import { createClient } from '@supabase/supabase-js'

const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!url || !anonKey || !serviceKey) {
  console.error('Set SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY first.')
  process.exit(1)
}

const EMAIL = process.env.DEMO_USER_EMAIL ?? 'demo@twiggy-genie.app'
const PASSWORD = process.env.DEMO_USER_PASSWORD ?? 'TwiggyDemo!2026'
const PROFILE = {
  display_name: 'Twiggy Demo',
  address: '42 Demo Residency, Indiranagar, Bengaluru 560038',
  city: 'Bengaluru',
  dietary_preference: 'veg',
  allergens: [],
  budget_inr: 600,
  preferred_spice_level: null,
}

const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })

async function findUser() {
  let page = 1
  for (;;) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 })
    if (error) throw error
    const match = data.users.find((user) => user.email?.toLowerCase() === EMAIL.toLowerCase())
    if (match) return match
    if (data.users.length < 200) return null
    page += 1
  }
}

const existing = await findUser()
let userId
if (existing) {
  const { data, error } = await admin.auth.admin.updateUserById(existing.id, {
    password: PASSWORD,
    email_confirm: true,
    user_metadata: { display_name: PROFILE.display_name, demo: true },
  })
  if (error) throw error
  userId = data.user.id
  console.log(`Updated existing demo user ${EMAIL}`)
} else {
  const { data, error } = await admin.auth.admin.createUser({
    email: EMAIL,
    password: PASSWORD,
    email_confirm: true,
    app_metadata: { role: 'demo_user', permissions: [] },
    user_metadata: { display_name: PROFILE.display_name, demo: true },
  })
  if (error) throw error
  userId = data.user.id
  console.log(`Created demo user ${EMAIL}`)
}

const { error: profileError } = await admin.from('profiles').upsert({ id: userId, ...PROFILE }, { onConflict: 'id' })
if (profileError) throw profileError

const userClient = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } })
const { data: sessionData, error: signInError } = await userClient.auth.signInWithPassword({ email: EMAIL, password: PASSWORD })
if (signInError || !sessionData.session) throw signInError ?? new Error('Demo user could not sign in.')

console.log(JSON.stringify({ email: EMAIL, password: PASSWORD, signedIn: true, profile: PROFILE.city }, null, 2))
