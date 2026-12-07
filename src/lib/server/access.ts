// src/lib/server/access.ts
import crypto from 'node:crypto'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

export const ACCESS_SESSION_COOKIE = 'mv_session'
export const SESSION_TTL_DAYS = 90
export const SESSION_TTL_SECONDS = SESSION_TTL_DAYS * 24 * 60 * 60

const ACCESS_TOKEN_TTL_MINUTES = 30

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

export function normalizeEmail(email?: string | null): string {
  return (email || '').trim().toLowerCase()
}

function hashToken(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex')
}

export function parseCookies(cookieHeader: string): Record<string, string> {
  if (!cookieHeader) return {}
  return cookieHeader
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean)
    .reduce<Record<string, string>>((acc, part) => {
      const index = part.indexOf('=')
      if (index === -1) return acc
      const key = part.slice(0, index).trim()
      if (!key) return acc
      const rawValue = part.slice(index + 1)
      try {
        acc[key] = decodeURIComponent(rawValue)
      } catch {
        acc[key] = rawValue
      }
      return acc
    }, {})
}

export function getSessionTokenFromRequest(request: Request): string | null {
  const cookies = parseCookies(request.headers.get('cookie') || '')
  return cookies[ACCESS_SESSION_COOKIE] || null
}

export async function getSessionEmail(sessionToken: string): Promise<string | null> {
  if (!sessionToken) return null
  const supabase = getSupabaseAdmin()
  const sessionHash = hashToken(sessionToken)
  const nowIso = new Date().toISOString()

  const { data, error } = await supabase
    .from('sessions')
    .select('email, expires_at')
    .eq('session_hash', sessionHash)
    .is('revoked_at', null)
    .gt('expires_at', nowIso)
    .maybeSingle()

  if (error || !data?.email) {
    if (error) {
      console.error('Supabase getSessionEmail error:', error)
    }
    return null
  }

  const { error: updateError } = await supabase
    .from('sessions')
    .update({ last_seen: nowIso })
    .eq('session_hash', sessionHash)

  if (updateError) {
    console.warn('Supabase session last_seen update failed:', updateError)
  }

  return data.email
}

export async function getEntitledPackIds(email: string): Promise<string[]> {
  const normalizedEmail = normalizeEmail(email)
  if (!normalizedEmail) return []
  const supabase = getSupabaseAdmin()
  const { data, error } = await supabase
    .from('entitlements')
    .select('pack_id')
    .eq('email', normalizedEmail)
    .is('revoked_at', null)

  if (error || !data) {
    if (error) {
      console.error('Supabase getEntitledPackIds error:', error)
    }
    return []
  }
  return data.map((row: { pack_id: string }) => row.pack_id)
}

export async function createAccessToken(email: string): Promise<{ token: string; expiresAt: string }> {
  const normalizedEmail = normalizeEmail(email)
  if (!normalizedEmail) {
    throw new Error('Email manquant pour createAccessToken')
  }

  const supabase = getSupabaseAdmin()
  const token = crypto.randomBytes(32).toString('base64url')
  const tokenHash = hashToken(token)
  const expiresAt = new Date(Date.now() + ACCESS_TOKEN_TTL_MINUTES * 60 * 1000).toISOString()

  const { error } = await supabase.from('access_tokens').insert({
    email: normalizedEmail,
    token_hash: tokenHash,
    expires_at: expiresAt
  })

  if (error) {
    throw new Error(`Impossible de créer le token d'accès: ${error.message}`)
  }

  return { token, expiresAt }
}

export async function consumeAccessToken(token: string): Promise<string | null> {
  if (!token) return null
  const supabase = getSupabaseAdmin()
  const tokenHash = hashToken(token)
  const nowIso = new Date().toISOString()

  // Consommation atomique : un seul appel concurrent peut marquer used_at et récupérer l'email
  const { data, error } = await supabase
    .from('access_tokens')
    .update({ used_at: nowIso })
    .eq('token_hash', tokenHash)
    .is('used_at', null)
    .gt('expires_at', nowIso)
    .select('email')
    .maybeSingle()

  if (error) {
    console.error('Supabase consumeAccessToken error:', error)
    return null
  }

  return data?.email || null
}

export async function createSession(email: string): Promise<string> {
  const normalizedEmail = normalizeEmail(email)
  if (!normalizedEmail) {
    throw new Error('Email manquant pour createSession')
  }

  const supabase = getSupabaseAdmin()
  const sessionToken = crypto.randomBytes(32).toString('base64url')
  const sessionHash = hashToken(sessionToken)
  const now = Date.now()
  const nowIso = new Date(now).toISOString()
  const expiresAt = new Date(now + SESSION_TTL_SECONDS * 1000).toISOString()

  const { error } = await supabase.from('sessions').insert({
    email: normalizedEmail,
    session_hash: sessionHash,
    last_seen: nowIso,
    expires_at: expiresAt
  })

  if (error) {
    throw new Error(`Impossible de créer la session: ${error.message}`)
  }

  return sessionToken
}

export async function upsertEntitlement(options: {
  email: string
  packId: string
  stripeSessionId?: string | null
  stripePaymentIntentId?: string | null
}): Promise<void> {
  const supabase = getSupabaseAdmin()
  const normalizedEmail = normalizeEmail(options.email)
  if (!normalizedEmail || !options.packId) {
    throw new Error('Email ou packId manquant pour upsertEntitlement')
  }

  const { error } = await supabase
    .from('entitlements')
    .upsert(
      {
        email: normalizedEmail,
        pack_id: options.packId,
        stripe_session_id: options.stripeSessionId || null,
        stripe_payment_intent_id: options.stripePaymentIntentId || null,
        revoked_at: null
      },
      { onConflict: 'email,pack_id' }
    )

  if (error) {
    throw new Error(`Impossible d'enregistrer l'accès pack: ${error.message}`)
  }
}

export async function revokeEntitlementBySession(stripeSessionId: string): Promise<void> {
  if (!stripeSessionId) return
  const supabase = getSupabaseAdmin()
  const { error } = await supabase
    .from('entitlements')
    .update({ revoked_at: new Date().toISOString() })
    .eq('stripe_session_id', stripeSessionId)

  if (error) {
    throw new Error(`Impossible de révoquer l'accès (session): ${error.message}`)
  }
}

export async function revokeEntitlementByPaymentIntent(paymentIntentId: string): Promise<void> {
  if (!paymentIntentId) return
  const supabase = getSupabaseAdmin()
  const { error } = await supabase
    .from('entitlements')
    .update({ revoked_at: new Date().toISOString() })
    .eq('stripe_payment_intent_id', paymentIntentId)

  if (error) {
    throw new Error(`Impossible de révoquer l'accès (paymentIntent): ${error.message}`)
  }
}
