import { createClient } from '@/lib/supabase/server'
import { NextRequest, NextResponse } from 'next/server'

export async function GET(request: NextRequest) {
  const { searchParams, origin } = request.nextUrl
  const code = searchParams.get('code')
  const requestedNext = searchParams.get('next') ?? '/onboarding'
  const candidateNext = new URL(requestedNext, origin)
  const next = requestedNext.startsWith('/') && !requestedNext.startsWith('//') && candidateNext.origin === origin
    ? `${candidateNext.pathname}${candidateNext.search}${candidateNext.hash}`
    : '/onboarding'

  if (code) {
    const supabase = await createClient()
    const { error } = await supabase.auth.exchangeCodeForSession(code)
    if (!error) return NextResponse.redirect(new URL(next, origin))
  }

  return NextResponse.redirect(new URL('/login?confirmation=failed', origin))
}
