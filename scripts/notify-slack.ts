/**
 * notify-slack.ts
 *
 * Posts a release notification to the configured Slack channel as the
 * "Medal Releases" Slack app, using the chat package's Card abstraction
 * (same Card JSX is reused for the GChat adapter — single source of truth).
 *
 * Required env:
 *   SLACK_RELEASES_BOT_TOKEN  — xoxb-* token from the Medal Releases Slack app
 *   PAYLOAD                   — canonical release payload JSON (see workflow)
 *
 * Optional env:
 *   SLACK_CHANNEL  — defaults to #releases
 */

import { Chat, Card, Section, CardText, Fields, Field, Actions, LinkButton } from 'chat'
import { createSlackAdapter } from '@chat-adapter/slack'
import { createMemoryState } from '@chat-adapter/state-memory'
import { buildReleaseCard } from './lib/release-card.ts'

const token = process.env.SLACK_RELEASES_BOT_TOKEN
if (!token) {
  console.log('[slack] SLACK_RELEASES_BOT_TOKEN not set — skipping.')
  process.exit(0)
}

const payloadRaw = process.env.PAYLOAD
if (!payloadRaw) {
  console.error('[slack] PAYLOAD env var missing.')
  process.exit(1)
}
const payload = JSON.parse(payloadRaw)
const channel = process.env.SLACK_CHANNEL ?? '#releases'

const bot = new Chat({
  userName: 'Medal Releases',
  adapters: { slack: createSlackAdapter({ botToken: token }) },
  state: createMemoryState(),
})

const card = buildReleaseCard(payload, { Card, Section, CardText, Fields, Field, Actions, LinkButton })

await bot.channel(`slack:${channel}`).post(card)
console.log(`[slack] posted to ${channel} (commit ${payload.commitSha.slice(0, 7)})`)
