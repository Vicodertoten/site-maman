// src/lib/server/supabase.ts
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

let supabaseAdmin: SupabaseClient | null = null

function getEnv(name: string): string {
  const metaEnv = (import.meta as { env?: Record<string, string | undefined> }).env
  return (
    metaEnv?.[name] ||
    (typeof process !== 'undefined' ? process.env[name] : undefined) ||
    ''
  )
}

export function getSupabaseAdmin(): SupabaseClient {
  if (supabaseAdmin) return supabaseAdmin
  const url = getEnv('SUPABASE_URL')
  const key = getEnv('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !key) {
    throw new Error('SUPABASE_URL ou SUPABASE_SERVICE_ROLE_KEY manquant')
  }
  supabaseAdmin = createClient(url, key, {
    auth: { persistSession: false }
  })
  return supabaseAdmin
}
