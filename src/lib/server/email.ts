// src/lib/server/email.ts
import { Resend } from 'resend'

function getEnv(name: string): string {
  const metaEnv = (import.meta as { env?: Record<string, string | undefined> }).env
  return (
    metaEnv?.[name] ||
    (typeof process !== 'undefined' ? process.env[name] : undefined) ||
    ''
  )
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export function sanitizeHeader(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim()
}

export async function sendContactRequestEmail(options: {
  name: string
  email: string
  need: string
  preferredDate?: string | null
  message?: string | null
}): Promise<void> {
  const apiKey = getEnv('RESEND_API_KEY')
  const from = getEnv('CONTACT_EMAIL_FROM') || 'Gastronomade <bonjour@murielcruysmans.com>'
  const to = getEnv('CONTACT_EMAIL_TO') || 'muriel.cruysmans@gmail.com'
  const defaultReplyTo = getEnv('CONTACT_EMAIL_REPLY_TO') || ''

  if (!apiKey) {
    throw new Error('RESEND_API_KEY manquant')
  }

  if (!to) {
    throw new Error('CONTACT_EMAIL_TO ou destinataire par défaut manquant')
  }

  const resend = new Resend(apiKey)
  const preferredDate = options.preferredDate?.trim() || 'Non renseignée'
  const note = options.message?.trim() || 'Aucun message complémentaire.'

  const safeName = escapeHtml(options.name)
  const safeEmail = escapeHtml(options.email)
  const safeNeed = escapeHtml(options.need)
  const safePreferredDate = escapeHtml(preferredDate)
  const safeNoteHtml = escapeHtml(note).replace(/\r?\n/g, '<br/>')

  const subject = sanitizeHeader(`Nouveau contact: ${options.need} - ${options.name}`)
  const text = `Nouveau message depuis le formulaire contact.\n\nNom: ${options.name}\nEmail: ${options.email}\nBesoin: ${options.need}\nDate souhaitée: ${preferredDate}\n\nMessage:\n${note}\n`

  const html = `
    <div style="font-family: Arial, sans-serif; color: #2A3D34; line-height: 1.6;">
      <h2 style="margin: 0 0 12px;">Nouveau contact</h2>
      <p><strong>Nom:</strong> ${safeName}</p>
      <p><strong>Email:</strong> ${safeEmail}</p>
      <p><strong>Besoin:</strong> ${safeNeed}</p>
      <p><strong>Date souhaitée:</strong> ${safePreferredDate}</p>
      <p><strong>Message:</strong><br/>${safeNoteHtml}</p>
    </div>
  `

  const { error } = await resend.emails.send({
    from,
    to,
    subject,
    text,
    html,
    replyTo: sanitizeHeader(options.email || defaultReplyTo) || undefined
  })

  if (error) {
    throw new Error(`Erreur Resend (sendContactRequestEmail): ${error.message}`)
  }
}
