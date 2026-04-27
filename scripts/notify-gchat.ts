/**
 * notify-gchat.ts
 *
 * Posts a release notification to the configured Google Chat space as the
 * "Medal Releases" GChat app, using the chat package's Card abstraction.
 *
 * Required env:
 *   GCHAT_RELEASES_BOT_TOKEN  — service-account JSON OR access token from
 *                              the Medal Releases GChat app
 *   PAYLOAD                   — canonical release payload JSON (see workflow)
 *
 * Optional env:
 *   GCHAT_SPACE  — defaults to "Releases"
 */

import { Chat, Card, Section, CardText, Fields, Field, Actions, LinkButton } from 'chat'
import { createGoogleChatAdapter } from '@chat-adapter/gchat'
import { createMemoryState } from '@chat-adapter/state-memory'
import { buildReleaseCard } from './lib/release-card.ts'

const token = process.env.GCHAT_RELEASES_BOT_TOKEN
if (!token) {
  console.log('[gchat] GCHAT_RELEASES_BOT_TOKEN not set — skipping.')
  process.exit(0)
}

const payloadRaw = process.env.PAYLOAD
if (!payloadRaw) {
  console.error('[gchat] PAYLOAD env var missing.')
  process.exit(1)
}
const payload = JSON.parse(payloadRaw)
const space = process.env.GCHAT_SPACE ?? 'Releases'

// The adapter accepts either a raw access token or a service-account JSON
// blob; we detect by checking if the token parses as JSON.
let adapterConfig: Record<string, unknown>
try {
  const parsed = JSON.parse(token)
  adapterConfig = { serviceAccount: parsed }
} catch {
  adapterConfig = { serviceAccountToken: token }
}

const bot = new Chat({
  userName: 'Medal Releases',
  adapters: { gchat: createGoogleChatAdapter(adapterConfig) },
  state: createMemoryState(),
})

const card = buildReleaseCard(payload, { Card, Section, CardText, Fields, Field, Actions, LinkButton })

await bot.channel(`gchat:${space}`).post(card)
console.log(`[gchat] posted to ${space} (commit ${payload.commitSha.slice(0, 7)})`)
