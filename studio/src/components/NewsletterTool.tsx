import { Card, Text, Button, Stack, Box, Heading } from '@sanity/ui'
import { LaunchIcon } from '@sanity/icons'

const SUPABASE_NEWSLETTER_URL =
  'https://supabase.com/dashboard/project/oqcymaaaxblzazaggfkx/editor'

export function NewsletterTool() {
  return (
    <Box padding={4}>
      <Stack space={4}>
        <Card padding={4} radius={2} shadow={1} tone="positive">
          <Stack space={3}>
            <Heading size={1}>Abonnés newsletter sécurisés dans Supabase (RGPD)</Heading>
            <Text size={2}>
              Pour protéger la confidentialité des adresses email (conformité RGPD), la liste des
              abonnés newsletter n&apos;est plus stockée dans le dataset public Sanity mais dans la
              table sécurisée <code>newsletter_subscribers</code> de Supabase (Row Level Security
              activée).
            </Text>
            <Text size={1} muted>
              Vous pouvez consulter la liste complète, filtrer par statut et exporter un fichier CSV
              en un clic depuis le Table Editor Supabase.
            </Text>
            <Box paddingTop={2}>
              <Button
                as="a"
                href={SUPABASE_NEWSLETTER_URL}
                target="_blank"
                rel="noopener noreferrer"
                tone="primary"
                icon={LaunchIcon}
                text="Ouvrir la liste des abonnés dans Supabase"
              />
            </Box>
          </Stack>
        </Card>
      </Stack>
    </Box>
  )
}
