# Gastronomade — Manger Vrai (`murielcruysmans.com`)

Site web officiel de **Muriel Cruysmans** (*Gastronomade — Manger Vrai*, Wavre, Belgique) : ateliers cuisine santé, privatisation d'entreprise, événements privés, restaurant éphémère, Thermomix et catalogue complet de recettes gratuites.

## Démarrage rapide

```bash
# Installation
npm install

# Développement local
npm run dev

# Vérifications qualité
npm run lint
npm run typecheck
npm test

# Build de production
npm run build

# Sanity Studio (port 3333)
npm run studio
npm run studio:build

# QA SEO & Performance
npm run seo:qa:sitemap
npm run seo:qa:recipes-data
npm run perf:cwv:baseline
```

## Architecture

- **Framework** : Astro (SSR hybride via `@astrojs/netlify`) + Tailwind CSS 3 + Sharp.
- **Hébergement & Functions** : Netlify (`https://murielcruysmans.com`), déploiement automatique sur `main`.
- **CMS éditorial** : Sanity Studio (`studio/`, projet `gjz41m8i`, dataset `production`).
- **Base de données (RGPD / RLS)** : Supabase (`gastronomade-prod`, région UE Paris `eu-west-3`) pour les abonnés newsletter (`newsletter_subscribers`), les métriques anonymisées Core Web Vitals (`web_vitals_events`) et le rate-limiting distribué (`rate_limits`).
- **Emails transactionnels** : Resend (`bonjour@murielcruysmans.com`) pour le formulaire de contact (`/api/contact/submit`).

## Structure principale

```text
src/
├── components/     # Composants réutilisables (.astro) et SEO (BaseHead, JsonLd)
├── layouts/        # Layout principal (MainLayout.astro)
├── lib/            # Client Sanity, PortableText, utilitaires serveur (Supabase, Resend, rateLimit)
├── pages/          # Pages statiques, routes SSR (/recette/[slug], /sitemap.xml) et APIs
├── scripts/        # Scripts client modulaires (filtres recettes, cartes, RUM CWV)
└── styles/         # Design system Tailwind / tokens MV
netlify/functions/  # Fonction newsletter (Supabase RLS)
studio/             # Interface d'administration Sanity
supabase/           # Schéma SQL et migrations
tests/              # Suite de tests automatisés (Vitest)
```

## Variables d'environnement

Voir [.env.example](./.env.example) pour la liste complète :
- **Sanity** : `SANITY_PROJECT_ID`, `SANITY_DATASET`, `SANITY_API_VERSION`, `SANITY_READ_TOKEN` (optionnel) / `SANITY_AUTH_TOKEN`.
- **Supabase** : `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`.
- **Resend** : `RESEND_API_KEY`, `CONTACT_EMAIL_FROM`, `CONTACT_EMAIL_TO`, `CONTACT_EMAIL_REPLY_TO`.
- **Site** : `PUBLIC_SITE_URL` (`https://murielcruysmans.com`).
