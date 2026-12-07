// Fonction Netlify pour la newsletter — stockage RGPD sécurisé dans Supabase (RLS activé)
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let supabaseAdmin: SupabaseClient | null = null;
const RATE_LIMIT_WINDOW_SECONDS = 10 * 60;
const RATE_LIMIT_MAX = 5;
const rateBucket = new Map<string, { count: number; resetAt: number }>();

function getClientIp(req: Request): string {
  const nfIp = req.headers.get('x-nf-client-connection-ip')?.trim();
  if (nfIp) return nfIp;
  const forwarded = req.headers.get('x-forwarded-for') || '';
  const ip = forwarded.split(',')[0]?.trim();
  return ip || req.headers.get('x-real-ip') || 'unknown';
}

function isRateLimitedInMemory(key: string): boolean {
  const now = Date.now();
  const existing = rateBucket.get(key);
  if (!existing || existing.resetAt <= now) {
    rateBucket.set(key, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_SECONDS * 1000 });
    return false;
  }
  existing.count += 1;
  rateBucket.set(key, existing);
  return existing.count > RATE_LIMIT_MAX;
}

async function isRateLimited(supabase: SupabaseClient | null, key: string): Promise<boolean> {
  if (supabase) {
    try {
      const { data, error } = await supabase.rpc('check_rate_limit', {
        p_key: `newsletter:${key}`,
        p_max: RATE_LIMIT_MAX,
        p_window_seconds: RATE_LIMIT_WINDOW_SECONDS,
      });
      if (!error && typeof data === 'boolean') {
        return data;
      }
    } catch {
      // Fallback mémoire ci-dessous
    }
  }
  return isRateLimitedInMemory(key);
}

function getSupabaseClient(): SupabaseClient | null {
  if (supabaseAdmin) return supabaseAdmin;
  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !supabaseKey) return null;
  supabaseAdmin = createClient(supabaseUrl, supabaseKey, {
    auth: { persistSession: false },
  });
  return supabaseAdmin;
}

export default async (req: Request) => {
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  try {
    const supabase = getSupabaseClient();
    const ipKey = getClientIp(req);
    if (await isRateLimited(supabase, ipKey)) {
      return new Response(JSON.stringify({ error: 'Trop de requêtes' }), {
        status: 429,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (!supabase) {
      console.error('Supabase newsletter storage not configured');
      return new Response(
        JSON.stringify({ error: 'Service temporairement indisponible' }),
        {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        }
      );
    }

    const formData = await req.formData();
    const email = ((formData.get('email') as string | null) || '')
      .trim()
      .toLowerCase();
    const honeypot = (formData.get('website') as string | null) || '';

    if (honeypot.trim()) {
      return new Response(
        JSON.stringify({
          success: true,
          message: 'Inscription prise en compte.',
        }),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }
      );
    }

    if (!email) {
      return new Response(JSON.stringify({ error: 'Email requis' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email) || email.length > 254) {
      return new Response(JSON.stringify({ error: 'Email invalide' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const { error } = await supabase
      .from('newsletter_subscribers')
      .upsert(
        {
          email,
          status: 'active',
          subscribed_at: new Date().toISOString(),
        },
        { onConflict: 'email', ignoreDuplicates: true }
      );

    if (error) {
      console.error('Supabase newsletter upsert error:', error);
      return new Response(
        JSON.stringify({ error: "Erreur serveur lors de l'inscription" }),
        {
          status: 500,
          headers: { 'Content-Type': 'application/json' },
        }
      );
    }

    return new Response(
      JSON.stringify({
        success: true,
        message: 'Inscription prise en compte.',
      }),
      {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }
    );
  } catch (error) {
    console.error("Erreur lors de l'inscription newsletter:", error);
    return new Response(
      JSON.stringify({
        error: "Erreur serveur lors de l'inscription",
      }),
      {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      }
    );
  }
};
