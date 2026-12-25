import { z } from 'zod'
import { AppError } from '@/lib/errors'

const serverEnvSchema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z.string().url().optional(),
  SUPABASE_URL: z.string().url().optional(),
  NEXT_PUBLIC_DEV_SUPABASE_REDIRECT_URL: z.string().url().optional(),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().min(1).optional(),
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: z.string().min(1).optional(),
  SUPABASE_ANON_KEY: z.string().min(1).optional(),
  SUPABASE_PUBLISHABLE_KEY: z.string().min(1).optional(),
  SUPABASE_SECRET_KEY: z.string().min(1).optional(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1).optional(),
  SUPABASE_JWT_SECRET: z.string().min(1).optional(),
  SUPABASE_PROJECT_REF: z.string().min(1).optional(),
  MCP_TOKEN_PEPPER: z.string().min(32).optional(),
})

export type ServerEnv = z.infer<typeof serverEnvSchema>

export function getServerEnv(): ServerEnv {
  const parsed = serverEnvSchema.safeParse(process.env)
  if (!parsed.success) {
    throw new AppError('CONFIGURATION_ERROR', 'Server environment configuration is invalid.', {
      cause: parsed.error,
    })
  }
  return parsed.data
}

export function requireServerEnv<K extends keyof ServerEnv>(...keys: K[]): Pick<ServerEnv, K> {
  const env = getServerEnv()
  const missing = keys.filter((key) => !env[key])
  if (missing.length > 0) {
    throw new AppError(
      'CONFIGURATION_ERROR',
      `Missing required server configuration: ${missing.join(', ')}`,
    )
  }
  return Object.fromEntries(keys.map((key) => [key, env[key]])) as Pick<ServerEnv, K>
}
