import { getGenieConfigStatus } from '@/lib/genie/provider'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET() {
  const status = getGenieConfigStatus()
  const body = status.configured
    ? { configured: true, provider: status.provider, modelId: status.modelId }
    : {
        configured: false,
        provider: status.provider,
        modelId: status.modelId,
        missingKeys: status.missingKeys,
        message: status.message,
      }
  return Response.json(body, { headers: { 'Cache-Control': 'no-store' } })
}
