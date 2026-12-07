// src/lib/server/rateLimit.ts
import { getSupabaseAdmin } from './supabase'

const memoryBuckets = new Map<string, { count: number; resetAt: number }>()

function isRateLimitedInMemory(key: string, maxRequests: number, windowSeconds: number): boolean {
  const now = Date.now()
  const existing = memoryBuckets.get(key)
  if (!existing || existing.resetAt <= now) {
    memoryBuckets.set(key, { count: 1, resetAt: now + windowSeconds * 1000 })
    return false
  }
  existing.count += 1
  memoryBuckets.set(key, existing)
  return existing.count > maxRequests
}

export function getClientIp(request: Request): string {
  const nfIp = request.headers.get('x-nf-client-connection-ip')?.trim()
  if (nfIp) return nfIp
  const forwarded = request.headers.get('x-forwarded-for') || ''
  const ip = forwarded.split(',')[0]?.trim()
  return ip || request.headers.get('x-real-ip') || 'unknown'
}

export async function isRateLimited(
  bucketKey: string,
  maxRequests: number,
  windowSeconds: number
): Promise<boolean> {
  try {
    const supabase = getSupabaseAdmin()
    const { data, error } = await supabase.rpc('check_rate_limit', {
      p_key: bucketKey,
      p_max: maxRequests,
      p_window_seconds: windowSeconds
    })
    if (!error && typeof data === 'boolean') {
      return data
    }
  } catch {
    // Fallback mémoire si Supabase n'est pas configuré dans cet environnement
  }
  return isRateLimitedInMemory(bucketKey, maxRequests, windowSeconds)
}
