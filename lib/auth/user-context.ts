import { createClient as createSupabaseClient, type SupabaseClient, type User } from '@supabase/supabase-js'
import { createClient as createCookieClient } from '@/lib/supabase/server'

export type AuthenticatedUserContext = {
  user: User
  supabase: SupabaseClient
  source: 'cookie' | 'bearer'
}

export async function getAuthenticatedUserContext(request?: Request): Promise<AuthenticatedUserContext | null> {
  const authorization = request?.headers.get('authorization')
  if (authorization) {
    const match = /^Bearer\s+([A-Za-z0-9._~-]+)$/i.exec(authorization)
    if (!match) return null
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL
    const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
    if (!url || !key) return null
    const supabase = createSupabaseClient(url, key, {
      auth: { autoRefreshToken: false, persistSession: false },
      global: { headers: { Authorization: `Bearer ${match[1]}` } },
    })
    const { data, error } = await supabase.auth.getUser(match[1])
    return error || !data.user ? null : { user: data.user, supabase, source: 'bearer' }
  }
  const supabase = await createCookieClient()
  const { data, error } = await supabase.auth.getUser()
  return error || !data.user ? null : { user: data.user, supabase, source: 'cookie' }
}
