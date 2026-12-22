import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!z.string().uuid().safeParse(id).success) return Response.json({ error: 'Conversation not found.' }, { status: 404 })
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return Response.json({ error: 'Sign in to open this conversation.' }, { status: 401 })
  const { data: conversation } = await supabase.from('conversations').select('id').eq('id', id).eq('user_id', user.id).maybeSingle()
  if (!conversation) return Response.json({ error: 'Conversation not found.' }, { status: 404 })
  const { data, error } = await supabase.from('chat_messages').select('role, content').eq('conversation_id', id).order('created_at', { ascending: true }).limit(100)
  if (error) return Response.json({ error: 'Could not load messages.' }, { status: 500 })
  return Response.json({ messages: data ?? [] }, { headers: { 'Cache-Control': 'private, no-store' } })
}
