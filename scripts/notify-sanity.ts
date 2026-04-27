/**
 * notify-sanity.ts
 *
 * Writes a release entry to NextMedal's collection.changelog Sanity schema.
 * Uses createOrReplace with a stable, commit-derived document ID so re-runs
 * of the workflow are idempotent.
 *
 * Schema (NextMedal/src/sanity/schemaTypes/documents/collections/changelog.tsx):
 *   - publishDate: date     (set to today)
 *   - body: internationalizedArrayBlockContent  (English-only in v1)
 *
 * Required env:
 *   SANITY_RELEASES_TOKEN  — write-scoped token from NextMedal Sanity project
 *   SANITY_PROJECT_ID      — NextMedal project ID
 *   SANITY_DATASET         — dataset name (typically "production")
 *   PAYLOAD                — canonical release payload JSON
 */

import { createClient } from '@sanity/client'
import { JSDOM } from 'jsdom'
import { htmlToBlocks } from '@portabletext/block-tools'
import { Schema } from '@sanity/schema'
import { marked } from 'marked'

const token = process.env.SANITY_RELEASES_TOKEN
const projectId = process.env.SANITY_PROJECT_ID
const dataset = process.env.SANITY_DATASET

if (!token || !projectId || !dataset) {
  console.log(
    `[sanity] missing config (token: ${!!token}, projectId: ${!!projectId}, dataset: ${!!dataset}) — skipping.`,
  )
  process.exit(0)
}

const payloadRaw = process.env.PAYLOAD
if (!payloadRaw) {
  console.error('[sanity] PAYLOAD env var missing.')
  process.exit(1)
}
const payload = JSON.parse(payloadRaw)

const client = createClient({
  projectId,
  dataset,
  token,
  // Match NextMedal's pinned API version (NextMedal/src/sanity/lib/project.ts).
  apiVersion: '2025-12-23',
  useCdn: false,
})

// Minimal block-content schema that mirrors the fields collection.changelog
// expects. block-tools uses the schema to know which marks/styles to keep.
const defaultSchema = Schema.compile({
  name: 'default',
  types: [
    {
      name: 'blockContent',
      type: 'array',
      of: [
        {
          type: 'block',
          styles: [
            { title: 'Normal', value: 'normal' },
            { title: 'H2', value: 'h2' },
            { title: 'H3', value: 'h3' },
          ],
          lists: [
            { title: 'Bullet', value: 'bullet' },
            { title: 'Number', value: 'number' },
          ],
          marks: {
            decorators: [
              { title: 'Strong', value: 'strong' },
              { title: 'Emphasis', value: 'em' },
              { title: 'Code', value: 'code' },
            ],
            annotations: [
              {
                name: 'link',
                type: 'object',
                fields: [{ name: 'href', type: 'string' }],
              },
            ],
          },
        },
      ],
    },
  ],
})

const blockContentType = defaultSchema
  .get('blockContent')
  .fields.find((f: { name: string }) => f.name === 'blockContent').type

// Render a small Markdown preamble + the summary as HTML, then convert to
// Portable Text. Sanity's block-tools needs a DOM parser, so we provide JSDOM.
const md = `## ${escapeMarkdown(payload.title)}\n\n${payload.summary}`
const html = await marked.parse(md, { async: true })
const blocks = htmlToBlocks(String(html), blockContentType, {
  parseHtml: (s: string) => new JSDOM(s).window.document,
})

const repoSlug = payload.repo.toLowerCase().replace(/[^a-z0-9]+/g, '-')
const docId = `release-${repoSlug}-${payload.commitSha.slice(0, 7)}`
const today = new Date().toISOString().slice(0, 10)

await client.createOrReplace({
  _id: docId,
  _type: 'collection.changelog',
  publishDate: today,
  body: [
    {
      _key: 'en',
      _type: 'internationalizedArrayBlockContentValue',
      value: blocks,
    },
  ],
})

console.log(`[sanity] wrote ${docId} → ${dataset} (publishDate=${today})`)

function escapeMarkdown(s: string): string {
  return s.replace(/([*_`\[\]])/g, '\\$1')
}
