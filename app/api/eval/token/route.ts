import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { createClient as createSupabaseClient } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'
import { evaluationProfileSchema } from '@/lib/auth/evaluation-schema'
import { readLimitedJson, RequestBodyTooLargeError } from '@/lib/auth/read-limited-json'
import { createAdminClient } from '@/lib/supabase/admin'

export const runtime = 'nodejs'

function requestAddress(request: Request) {
  const trusted = request.headers.get('x-vercel-forwarded-for') ?? request.headers.get('x-real-ip')
  const forwarded = request.headers.get('x-forwarded-for')?.split(',').map((value) => value.trim()).filter(Boolean).at(-1)
  return trusted?.split(',')[0]?.trim() || forwarded || 'unknown'
}

export async function POST(request: Request) {
  let input: ReturnType<typeof evaluationProfileSchema.parse>
  try {
    input = evaluationProfileSchema.parse(await readLimitedJson(request, 4096))
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) return NextResponse.json({ error: 'Request is too large.' }, { status: 413 })
    return NextResponse.json({ error: 'Provide a valid diet, allergen list, dataset city, and budget.' }, { status: 400 })
  }

  let admin: ReturnType<typeof createAdminClient>
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? process.env.SUPABASE_URL
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
  if (!url || !anonKey) return NextResponse.json({ error: 'Authentication service is unavailable.' }, { status: 503 })
  try {
    admin = createAdminClient()
  } catch {
    return NextResponse.json({ error: 'Authentication service is unavailable.' }, { status: 503 })
  }

  const addressHash = createHash('sha256').update(requestAddress(request)).digest('hex')
  const now = new Date()
  const windowStart = new Date(Math.floor(now.getTime() / 60_000) * 60_000).toISOString()
  const { data: allowed, error: limitError } = await admin.rpc('consume_evaluation_token_rate_limit', {
    p_ip_hash: addressHash,
    p_window_start: windowStart,
  })
  if (limitError) return NextResponse.json({ error: 'Authentication service is unavailable.' }, { status: 503 })
  if (!allowed) return NextResponse.json({ error: 'Too many evaluation requests. Please retry shortly.' }, { status: 429 })

  const id = randomUUID()
  const email = `eval-${id}@evaluation.invalid`
  const password = randomBytes(48).toString('base64url')
  const { data: created, error: createError } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    app_metadata: { role: 'evaluation_user', permissions: [] },
    user_metadata: { evaluation: true },
  })
  if (createError || !created.user) return NextResponse.json({ error: 'Could not create an evaluation user.' }, { status: 503 })

  const userId = created.user.id
  const { error: profileError } = await admin.from('profiles').upsert({
    id: userId,
    dietary_preference: input.diet,
    allergens: input.allergens,
    city: input.city,
    budget_inr: input.budget ?? null,
    preferred_spice_level: null,
  }, { onConflict: 'id' })
  if (profileError) {
    await admin.auth.admin.deleteUser(userId)
    return NextResponse.json({ error: 'Could not create an evaluation profile.' }, { status: 503 })
  }

  const authClient = createSupabaseClient(url, anonKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
  const { data: sessionData, error: sessionError } = await authClient.auth.signInWithPassword({ email, password })
  if (sessionError || !sessionData.session?.access_token) {
    await admin.auth.admin.deleteUser(userId)
    return NextResponse.json({ error: 'Could not issue an evaluation token.' }, { status: 503 })
  }

  return NextResponse.json({ token: sessionData.session.access_token }, {
    headers: { 'Cache-Control': 'no-store, private', Pragma: 'no-cache' },
  })
}
