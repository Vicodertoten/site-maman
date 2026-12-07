// Fonction Netlify pour la newsletter (Supabase prioritaire + RLS, fallback Sanity transitoire)
import { createClient as createSanityClient } from '@sanity/client';
import { createClient as createSupabaseClient, type SupabaseClient } from '@supabase/supabase-js';

let supabaseAdmin: SupabaseClient | null = null;
let sanityClient: ReturnType<typeof createSanityClient> | null = null;
const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const RATE_LIMIT_MAX = 5;
const rateBucket = new Map<string, { count: number; resetAt: number }>();

function getClientIp(req: Request): string {
  const nfIp = req.headers.get('x-nf-client-connection-ip')?.trim();
  if (nfIp) return nfIp;
  const forwarded = req.headers.get('x-forwarded-for') || '';
  const ip = forwarded.split(',')[0]?.trim();
  return ip || req.headers.get('x-real-ip') || 'unknown';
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

// 1) Initialiser Supabase (stockage RGPD sécurisé avec RLS)
try {
  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (supabaseUrl && supabaseKey) {
    supabaseAdmin = createSupabaseClient(supabaseUrl, supabaseKey, {
      auth: { persistSession: false },
    });
  }
} catch (error) {
  console.error('Failed to initialize Supabase client:', error);
}

// 2) Fallback transitoire Sanity uniquement si Supabase n'est pas encore configuré
if (!supabaseAdmin) {
  try {
    const projectId =
      process.env.SANITY_PROJECT_ID || process.env.PUBLIC_SANITY_PROJECT_ID;
    const dataset =
      process.env.SANITY_DATASET ||
      process.env.PUBLIC_SANITY_DATASET ||
      'production';
    const token = process.env.SANITY_AUTH_TOKEN;
    const apiVersion = process.env.SANITY_API_VERSION || '2024-01-01';

    if (projectId && token) {
      sanityClient = createSanityClient({
        projectId,
        dataset,
        useCdn: false,
        token,
        apiVersion,
      });
    }
  } catch (error) {
    console.error('Failed to initialize Sanity fallback client:', error);
  }
}

export default async (req: Request) => {
  // Uniquement accepter les requêtes POST
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  try {
    const ipKey = getClientIp(req);
    if (isRateLimited(ipKey)) {
      return new Response(JSON.stringify({ error: 'Trop de requêtes' }), {
        status: 429,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (!supabaseAdmin && !sanityClient) {
      console.error('Newsletter storage backend not configured');
      return new Response(
        JSON.stringify({
          error: 'Service temporairement indisponible',
        }),
        {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        }
      );
    }

    // Récupérer les données du formulaire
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

    if (supabaseAdmin) {
      const { error } = await supabaseAdmin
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
    }

    // Fallback Sanity transitoire
    const existingSubscription = await sanityClient!.fetch(
      `*[_type == "newsletter" && email == $email][0]`,
      { email }
    );

    if (existingSubscription) {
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

    await sanityClient!.create({
      _type: 'newsletter',
      email,
      subscribedAt: new Date().toISOString(),
      status: 'active',
    });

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
