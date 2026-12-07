#!/usr/bin/env node
/**
 * Migre les abonnés newsletter de Sanity (public) vers Supabase (newsletter_subscribers + RLS).
 * Usage:
 *   node scripts/migrate-newsletter-to-supabase.mjs --dry-run
 *   node scripts/migrate-newsletter-to-supabase.mjs --apply
 *   node scripts/migrate-newsletter-to-supabase.mjs --apply --purge-sanity
 */
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { createClient as createSanityClient } from '@sanity/client'
import { createClient as createSupabaseClient } from '@supabase/supabase-js'

function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return
  const content = fs.readFileSync(filePath, 'utf-8')
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const idx = trimmed.indexOf('=')
    if (idx <= 0) continue
    const key = trimmed.slice(0, idx).trim()
    if (!key || process.env[key] !== undefined) continue
    let value = trimmed.slice(idx + 1).trim()
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1)
    }
    process.env[key] = value
  }
}

async function main() {
  const args = new Set(process.argv.slice(2))
  const apply = args.has('--apply')
  const purgeSanity = args.has('--purge-sanity')

  const root = process.cwd()
  ;[path.join(root, '.env.local'), path.join(root, '.env')].forEach(loadEnvFile)

  const sanityProjectId = process.env.SANITY_PROJECT_ID || process.env.PUBLIC_SANITY_PROJECT_ID
  const sanityDataset = process.env.SANITY_DATASET || process.env.PUBLIC_SANITY_DATASET || 'production'
  const sanityToken = process.env.SANITY_AUTH_TOKEN
  const supabaseUrl = process.env.SUPABASE_URL
  const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY

  if (!sanityProjectId || !sanityToken) {
    console.error('SANITY_PROJECT_ID ou SANITY_AUTH_TOKEN manquant.')
    process.exit(1)
  }
  if (apply && (!supabaseUrl || !supabaseKey)) {
    console.error('SUPABASE_URL ou SUPABASE_SERVICE_ROLE_KEY manquant.')
    process.exit(1)
  }

  const sanity = createSanityClient({
    projectId: sanityProjectId,
    dataset: sanityDataset,
    apiVersion: '2024-01-01',
    useCdn: false,
    token: sanityToken
  })

  const docs = await sanity.fetch(
    `*[_type == "newsletter"] | order(subscribedAt asc) { _id, email, subscribedAt, status }`
  )

  const byEmail = new Map()
  for (const doc of docs) {
    const email = String(doc.email || '').trim().toLowerCase()
    if (!email) continue
    const status = doc.status === 'unsubscribed' ? 'unsubscribed' : 'active'
    const subscribedAt =
      doc.subscribedAt && !Number.isNaN(Date.parse(doc.subscribedAt))
        ? new Date(doc.subscribedAt).toISOString()
        : new Date().toISOString()
    const prev = byEmail.get(email)
    if (!prev || subscribedAt < prev.subscribed_at) {
      byEmail.set(email, { email, status, subscribed_at: subscribedAt })
    }
  }

  const rows = Array.from(byEmail.values())
  console.log(`Sanity newsletter docs: ${docs.length} | Unique normalized emails: ${rows.length}`)

  if (!apply) {
    console.log('Dry-run terminé (aucune écriture). Relancer avec --apply pour migrer.')
    return
  }

  const supabase = createSupabaseClient(supabaseUrl, supabaseKey, {
    auth: { persistSession: false }
  })

  const batchSize = 100
  for (let i = 0; i < rows.length; i += batchSize) {
    const chunk = rows.slice(i, i + batchSize)
    const { error } = await supabase
      .from('newsletter_subscribers')
      .upsert(chunk, { onConflict: 'email' })
    if (error) {
      console.error(`Erreur upsert Supabase batch ${i}:`, error.message)
      process.exit(1)
    }
  }

  const { count, error: countError } = await supabase
    .from('newsletter_subscribers')
    .select('id', { count: 'exact', head: true })

  if (countError) {
    console.error('Erreur vérification count Supabase:', countError.message)
    process.exit(1)
  }

  console.log(`Supabase newsletter_subscribers count vérifié: ${count}`)
  if ((count || 0) < rows.length) {
    console.error('Arrêt de sécurité: count Supabase inférieur au nombre migré, purge annulée.')
    process.exit(1)
  }

  if (purgeSanity) {
    const ids = docs.map((d) => d._id).filter(Boolean)
    const txBatch = 50
    for (let i = 0; i < ids.length; i += txBatch) {
      const tx = sanity.transaction()
      for (const id of ids.slice(i, i + txBatch)) {
        tx.delete(id)
      }
      await tx.commit()
    }
    const remaining = await sanity.fetch(`count(*[_type == "newsletter"])`)
    console.log(`Purge Sanity terminée. Documents newsletter restants dans Sanity: ${remaining}`)
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
