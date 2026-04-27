/**
 * Single source of truth for the release-notification Card. Reused by
 * notify-slack.ts and notify-gchat.ts — the chat package serializes the
 * same Card to Block Kit (Slack) and Cards v2 (Google Chat).
 *
 * Components are passed in (rather than imported) so the same module works
 * for both adapters without forcing them to share an import surface.
 */

export interface ReleasePayload {
  schemaVersion: string
  repo: string
  branch: string
  commitSha: string
  commitUrl: string
  compareUrl?: string
  shippedAt?: string
  author: { login: string; name?: string }
  title: string
  summary: string
  tags: string[]
  prs: { number: number; title: string; url: string }[]
  packages: { name: string; version: string }[]
}

export interface CardComponents {
  Card: (props: { children: unknown[] }) => unknown
  Section: (children: unknown[]) => unknown
  CardText: (text: string) => unknown
  Fields: (children: unknown[]) => unknown
  Field: (props: { label: string; value: string }) => unknown
  Actions: (children: unknown[]) => unknown
  LinkButton: (props: { url: string; label: string }) => unknown
}

const SUMMARY_LINE_CAP = 20
const SUMMARY_CHAR_CAP = 1800

function truncateSummary(md: string): string {
  const lines = md.split('\n').slice(0, SUMMARY_LINE_CAP)
  let out = lines.join('\n')
  if (out.length > SUMMARY_CHAR_CAP) out = out.slice(0, SUMMARY_CHAR_CAP)
  if (out.length < md.length) out += '\n\n…'
  return out
}

export function buildReleaseCard(p: ReleasePayload, c: CardComponents) {
  const tagLine = p.tags.length > 0 ? p.tags.join(', ') : '_none_'
  return c.Card({
    children: [
      c.Section([
        c.CardText(`🚀 *${p.repo}* released to \`${p.branch}\``),
        c.Fields([
          c.Field({ label: 'Author', value: `@${p.author.login}` }),
          c.Field({ label: 'Tags', value: tagLine }),
          c.Field({ label: 'Commit', value: `\`${p.commitSha.slice(0, 7)}\`` }),
        ]),
        c.CardText(`*${p.title}*\n${truncateSummary(p.summary)}`),
      ]),
      c.Actions([
        c.LinkButton({ url: p.commitUrl, label: `View commit ${p.commitSha.slice(0, 7)} ↗` }),
      ]),
    ],
  })
}
