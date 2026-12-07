import type { APIRoute } from 'astro';
import { getSupabaseAdmin } from '../../../lib/server/supabase';

export const prerender = false;

const ALLOWED_METRICS = new Set(['LCP', 'CLS', 'INP']);
const ALLOWED_RATINGS = new Set(['good', 'needs-improvement', 'poor']);
const MAX_BODY_BYTES = 16 * 1024;
const MAX_BATCH_SIZE = 10;
const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const RATE_LIMIT_MAX = 60;
const rateBucket = new Map<string, { count: number; resetAt: number }>();

function getClientIp(request: Request): string {
  const nfIp = request.headers.get('x-nf-client-connection-ip')?.trim();
  if (nfIp) return nfIp;
  const forwarded = request.headers.get('x-forwarded-for') || '';
  const ip = forwarded.split(',')[0]?.trim();
  return ip || request.headers.get('x-real-ip') || 'unknown';
}

function isRateLimited(key: string): boolean {
  const now = Date.now();
  const existing = rateBucket.get(key);
  if (!existing || existing.resetAt <= now) {
    rateBucket.set(key, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    return false;
  }
  existing.count += 1;
  rateBucket.set(key, existing);
  return existing.count > RATE_LIMIT_MAX;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function sanitizePath(rawPath: unknown): string {
  const str = String(rawPath || '').trim();
  if (!str) return '/';
  const withoutQuery = str.split(/[?#]/)[0] || '/';
  return withoutQuery.slice(0, 200);
}

function sanitizeMeta(rawMeta: unknown): Record<string, string | number | boolean> {
  if (!isObject(rawMeta)) return {};
  const safe: Record<string, string | number | boolean> = {};
  for (const [key, val] of Object.entries(rawMeta).slice(0, 8)) {
    const cleanKey = key.slice(0, 40);
    if (typeof val === 'string') safe[cleanKey] = val.slice(0, 120);
    else if (typeof val === 'number' && Number.isFinite(val)) safe[cleanKey] = val;
    else if (typeof val === 'boolean') safe[cleanKey] = val;
  }
  return safe;
}

function sanitizePayload(raw: unknown): Array<Record<string, unknown>> {
  const list = Array.isArray(raw) ? raw.slice(0, MAX_BATCH_SIZE) : [raw];
  return list
    .filter(item => isObject(item))
    .map(item => {
      const name = String(item.name || '').toUpperCase();
      const value = Number(item.value);
      const rawRating = String(item.rating || '').toLowerCase();
      const rating = ALLOWED_RATINGS.has(rawRating) ? rawRating : '';
      const id = String(item.id || '').slice(0, 80);
      const path = sanitizePath(item.path);
      const navigationType = String(item.navigationType || '').slice(0, 40);
      const tsNum = Number(item.ts);
      const tsDate = Number.isFinite(tsNum) ? new Date(tsNum) : new Date();
      const ts = Number.isNaN(tsDate.getTime())
        ? new Date().toISOString()
        : tsDate.toISOString();
      const meta = sanitizeMeta(item.meta);

      return {
        id,
        name,
        value: Number.isFinite(value) && value >= 0 && value <= 120000 ? value : null,
        rating,
        path,
        navigationType,
        ts,
        meta,
      };
    })
    .filter(item => ALLOWED_METRICS.has(item.name) && item.value !== null);
}

export const POST: APIRoute = async ({ request }) => {
  try {
    const ipKey = getClientIp(request);
    if (isRateLimited(ipKey)) {
      return new Response(JSON.stringify({ ok: false, error: 'rate_limited' }), {
        status: 429,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        },
      });
    }

    const rawText = await request.text();
    if (!rawText || rawText.length > MAX_BODY_BYTES) {
      return new Response(
        JSON.stringify({ ok: false, error: 'payload_too_large' }),
        {
          status: 400,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
          },
        }
      );
    }

    let body: unknown;
    try {
      body = JSON.parse(rawText);
    } catch {
      return new Response(
        JSON.stringify({ ok: false, error: 'invalid_json' }),
        {
          status: 400,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
          },
        }
      );
    }

    const metrics = sanitizePayload(body);
    if (metrics.length === 0) {
      return new Response(
        JSON.stringify({ ok: false, error: 'invalid_payload' }),
        {
          status: 400,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
          },
        }
      );
    }

    const userAgent = (request.headers.get('user-agent') || '').slice(0, 300);

    try {
      const supabase = getSupabaseAdmin();
      const rows = metrics.map(metric => ({
        metric_id: metric.id,
        metric_name: metric.name,
        metric_value: metric.value,
        rating: metric.rating,
        path: metric.path,
        navigation_type: metric.navigationType,
        measured_at: metric.ts,
        user_agent: userAgent,
        meta: metric.meta,
      }));
      const { error } = await supabase.from('web_vitals_events').insert(rows);
      if (error) {
        console.error('RUM web_vitals_events insert error:', error.message);
      }
    } catch (error) {
      if (error instanceof Error) {
        console.warn('RUM supabase unavailable:', error.message);
      }
    }

    return new Response(null, {
      status: 204,
      headers: {
        'Cache-Control': 'no-store',
      },
    });
  } catch (error) {
    console.error('RUM endpoint error:', error);
    return new Response(JSON.stringify({ ok: false, error: 'server_error' }), {
      status: 500,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    });
  }
};
