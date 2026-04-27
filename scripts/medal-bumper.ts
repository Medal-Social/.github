/**
 * medal-bumper.ts
 *
 * Pattern B agentic upgrade workflow. Bumps deps, runs the test suite for
 * each, and bundles passing bumps into one PR per run. Failing bumps get
 * isolated single-dep PRs with the failure log in the body.
 *
 * Modeled on auto-cs/scripts/generate-changeset.mjs (Pattern B from
 * pilot/MedalSocial-SDK).
 *
 * Required env:
 *   ANTHROPIC_API_KEY  — for the agentic PR description
 *   GITHUB_TOKEN       — for `gh pr create`
 *   MODE               — "daily" (infra deps only) or "weekly"
 *   INFRA_DEPS         — comma-separated infra dep list
 *   EXCLUDED_DEPS      — comma-separated never-bump list
 *   BASE_BRANCH        — branch to PR against (default: dev)
 *   REPO               — owner/name (e.g. Medal-Social/pilot-talk)
 */

import { execSync, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import Anthropic from '@anthropic-ai/sdk'

interface OutdatedEntry {
  current: string
  latest: string
  wanted?: string
  dependencyType?: string
}

interface BumpResult {
  name: string
  from: string
  to: string
  ok: boolean
  log?: string
}

const MODE = (process.env.MODE ?? 'daily').toLowerCase()
const BASE_BRANCH = process.env.BASE_BRANCH ?? 'dev'
const REPO = process.env.REPO!
const INFRA_DEPS = parseList(process.env.INFRA_DEPS ?? '')
const EXCLUDED_DEPS = parseList(process.env.EXCLUDED_DEPS ?? '')

if (!process.env.GITHUB_TOKEN) {
  console.error('[bumper] GITHUB_TOKEN missing.')
  process.exit(1)
}

// ── 1. Enumerate outdated deps ─────────────────────────────────────────────

let outdatedJson = ''
try {
  outdatedJson = execSync('pnpm outdated --format json', {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
} catch (err: unknown) {
  // pnpm outdated exits non-zero when there ARE outdated deps — that's fine.
  const e = err as { stdout?: Buffer | string; stderr?: Buffer | string; status?: number }
  const out = typeof e.stdout === 'string' ? e.stdout : e.stdout?.toString() ?? ''
  if (out.trim().startsWith('{')) {
    outdatedJson = out
  } else {
    console.error('[bumper] pnpm outdated failed:', e.stderr?.toString() ?? '')
    process.exit(1)
  }
}

if (!outdatedJson.trim()) {
  console.log('[bumper] No outdated deps. Done.')
  process.exit(0)
}

const outdated: Record<string, OutdatedEntry> = JSON.parse(outdatedJson)
const allDeps = Object.entries(outdated)
console.log(`[bumper] Found ${allDeps.length} outdated deps total.`)

// ── 2. Filter by mode + exclusion list ─────────────────────────────────────

const candidates = allDeps.filter(([name]) => {
  if (EXCLUDED_DEPS.includes(name)) return false
  const isInfra = INFRA_DEPS.includes(name)
  return MODE === 'daily' ? isInfra : !isInfra
})

if (candidates.length === 0) {
  console.log(`[bumper] No ${MODE}-mode candidates after filtering. Done.`)
  process.exit(0)
}

console.log(`[bumper] ${candidates.length} candidates to attempt:`)
for (const [n, e] of candidates) console.log(`  - ${n}: ${e.current} → ${e.latest}`)

// ── 3. Snapshot baseline ───────────────────────────────────────────────────

const baselineSha = execSync('git rev-parse HEAD', { encoding: 'utf8' }).trim()

// ── 4. Per-candidate: bump → install → test ────────────────────────────────

const results: BumpResult[] = []
for (const [name, info] of candidates) {
  console.log(`\n[bumper] Trying ${name}@${info.latest}…`)
  // Reset working tree before each attempt to keep results independent.
  execSync(`git reset --hard ${baselineSha}`, { stdio: 'inherit' })

  const bump = spawnSync('pnpm', ['up', `${name}@${info.latest}`], { stdio: 'pipe', encoding: 'utf8' })
  if (bump.status !== 0) {
    console.log(`  ✗ pnpm up failed`)
    results.push({
      name,
      from: info.current,
      to: info.latest,
      ok: false,
      log: trimLog(bump.stdout + bump.stderr),
    })
    continue
  }

  const test = spawnSync('bash', ['-c', 'pnpm test && pnpm typecheck && pnpm build'], {
    stdio: 'pipe',
    encoding: 'utf8',
  })
  const ok = test.status === 0
  console.log(`  ${ok ? '✓' : '✗'} ${name}@${info.latest}`)
  results.push({
    name,
    from: info.current,
    to: info.latest,
    ok,
    log: ok ? undefined : trimLog(test.stdout + test.stderr),
  })
}

// Reset and replay only the green bumps for the bundled PR.
execSync(`git reset --hard ${baselineSha}`, { stdio: 'inherit' })

const greens = results.filter((r) => r.ok)
const reds = results.filter((r) => !r.ok)

console.log(`\n[bumper] ${greens.length} green / ${reds.length} red`)

// ── 5. Bundle green bumps into one PR ──────────────────────────────────────

if (greens.length > 0) {
  const branch = `medal-bumper/${MODE}-${todayStamp()}`
  execSync(`git switch -c ${branch}`, { stdio: 'inherit' })

  for (const g of greens) {
    spawnSync('pnpm', ['up', `${g.name}@${g.to}`], { stdio: 'inherit' })
  }
  spawnSync('git', ['add', 'package.json', 'pnpm-lock.yaml'], { stdio: 'inherit' })

  const commitMsg = `chore(deps): ${MODE} bump batch (${greens.length} packages)`
  spawnSync('git', ['commit', '-m', commitMsg], { stdio: 'inherit' })
  spawnSync('git', ['push', '-u', 'origin', branch], { stdio: 'inherit' })

  const body = await writePrBodyForBatch(greens, MODE, REPO)
  const bodyFile = path.join(mkdtempSync(path.join(tmpdir(), 'bumper-')), 'body.md')
  writeFileSync(bodyFile, body, 'utf8')

  spawnSync(
    'gh',
    [
      'pr',
      'create',
      '--repo',
      REPO,
      '--base',
      BASE_BRANCH,
      '--head',
      branch,
      '--title',
      commitMsg,
      '--body-file',
      bodyFile,
      '--label',
      'dependencies',
      '--label',
      'medal-bumper',
    ],
    { stdio: 'inherit' },
  )
}

// ── 6. Isolate red bumps into individual PRs ───────────────────────────────

for (const r of reds) {
  console.log(`\n[bumper] Opening isolated PR for failing bump ${r.name}…`)
  execSync(`git reset --hard ${baselineSha}`, { stdio: 'inherit' })

  const branch = `medal-bumper/needs-attention-${r.name.replace(/[@\/]/g, '-')}-${todayStamp()}`
  execSync(`git switch -c ${branch}`, { stdio: 'inherit' })

  // Bump (don't run tests — the PR exists to surface the failure to humans).
  spawnSync('pnpm', ['up', `${r.name}@${r.to}`], { stdio: 'inherit' })
  spawnSync('git', ['add', 'package.json', 'pnpm-lock.yaml'], { stdio: 'inherit' })
  spawnSync('git', ['commit', '-m', `chore(deps): bump ${r.name} to ${r.to} [needs attention]`], { stdio: 'inherit' })
  spawnSync('git', ['push', '-u', 'origin', branch], { stdio: 'inherit' })

  const body = await writePrBodyForRed(r, REPO)
  const bodyFile = path.join(mkdtempSync(path.join(tmpdir(), 'bumper-')), 'body.md')
  writeFileSync(bodyFile, body, 'utf8')

  spawnSync(
    'gh',
    [
      'pr',
      'create',
      '--repo',
      REPO,
      '--base',
      BASE_BRANCH,
      '--head',
      branch,
      '--title',
      `chore(deps): bump ${r.name} to ${r.to} [needs attention]`,
      '--body-file',
      bodyFile,
      '--label',
      'dependencies',
      '--label',
      'medal-bumper',
      '--label',
      'needs-attention',
    ],
    { stdio: 'inherit' },
  )

  // Cleanup tmp dir (best-effort).
  try { rmSync(path.dirname(bodyFile), { recursive: true, force: true }) } catch { /* noop */ }
}

console.log('\n[bumper] Done.')

// ─────────────────────────────────────────────────────────────────────────────

function parseList(s: string): string[] {
  return s.split(',').map((x) => x.trim()).filter(Boolean)
}

function todayStamp(): string {
  return new Date().toISOString().slice(0, 10)
}

function trimLog(s: string, maxLines = 60): string {
  const lines = s.split('\n')
  if (lines.length <= maxLines) return s
  return ['…(truncated)…', ...lines.slice(-maxLines)].join('\n')
}

async function writePrBodyForBatch(greens: BumpResult[], mode: string, repo: string): Promise<string> {
  const apiKey = process.env.ANTHROPIC_API_KEY
  const summary = greens.map((g) => `- \`${g.name}\`: ${g.from} → ${g.to}`).join('\n')

  // Fallback body if no AI key
  const fallback = `## Medal Bumper — ${mode} batch\n\nBumps the following dependencies. All bumps individually pass \`pnpm test && pnpm typecheck && pnpm build\` against \`${BASE_BRANCH}\`.\n\n${summary}\n\n---\n\n_Opened automatically by [Medal Bumper](https://github.com/Medal-Social/.github/blob/main/.github/workflows/medal-bumper.yml). Review and merge if CI is green._`

  if (!apiKey) return fallback

  try {
    const anthropic = new Anthropic({ apiKey })
    const msg = await anthropic.messages.create({
      model: 'claude-haiku-4-5-20251001',
      max_tokens: 800,
      messages: [
        {
          role: 'user',
          content: `You are a release engineer. Write a concise PR description for an automated dependency bump batch in repo ${repo}.\n\nMode: ${mode} (${mode === 'daily' ? 'infra deps only' : 'app-level deps'})\nAll bumps individually passed: pnpm test && pnpm typecheck && pnpm build.\n\nBumps:\n${summary}\n\nRules:\n- Start with a one-sentence summary.\n- Group bumps by ecosystem if it helps readability (e.g. "Test tooling", "Lint tooling", "Type definitions").\n- Flag any bump that's a notable major version jump as deserving extra review attention.\n- End with a line saying "All bumps individually passed pnpm test, typecheck, and build."\n- Markdown only. No emoji. No code blocks. No "## Summary" header.`,
        },
      ],
    })
    const text = msg.content
      .filter((b): b is Anthropic.TextBlock => b.type === 'text')
      .map((b) => b.text)
      .join('\n')
      .trim()
    if (!text) return fallback
    return `${text}\n\n---\n\n${summary}\n\n_Opened automatically by [Medal Bumper](https://github.com/Medal-Social/.github/blob/main/.github/workflows/medal-bumper.yml)._`
  } catch (err) {
    console.warn('[bumper] AI body generation failed; using fallback:', err)
    return fallback
  }
}

async function writePrBodyForRed(r: BumpResult, repo: string): Promise<string> {
  const apiKey = process.env.ANTHROPIC_API_KEY

  const fallback = `## Medal Bumper — needs attention\n\nBumping \`${r.name}\` from \`${r.from}\` to \`${r.to}\` failed CI.\n\n### Failure log (tail)\n\n\`\`\`\n${r.log ?? '(no log captured)'}\n\`\`\`\n\nReview the log, fix any breaking changes, and either merge or close.\n\n---\n\n_Opened automatically by [Medal Bumper](https://github.com/Medal-Social/.github/blob/main/.github/workflows/medal-bumper.yml)._`

  if (!apiKey) return fallback

  try {
    const anthropic = new Anthropic({ apiKey })
    const msg = await anthropic.messages.create({
      model: 'claude-haiku-4-5-20251001',
      max_tokens: 600,
      messages: [
        {
          role: 'user',
          content: `You are a release engineer. Write a brief PR description for an automated dependency bump that FAILED CI in repo ${repo}.\n\nDep: ${r.name}\nFrom: ${r.from}\nTo: ${r.to}\n\nFailure log tail:\n${r.log ?? '(none)'}\n\nRules:\n- Start with a one-sentence summary identifying which check failed (test/typecheck/build).\n- Quote the most relevant 2-5 lines from the log.\n- Suggest 1-2 likely root causes if obvious from the log.\n- End with "Reviewer: please diagnose, fix, and either merge or close."\n- Markdown only. No emoji.`,
        },
      ],
    })
    const text = msg.content
      .filter((b): b is Anthropic.TextBlock => b.type === 'text')
      .map((b) => b.text)
      .join('\n')
      .trim()
    if (!text) return fallback
    return `${text}\n\n<details>\n<summary>Full failure log (tail)</summary>\n\n\`\`\`\n${r.log ?? ''}\n\`\`\`\n\n</details>\n\n---\n\n_Opened automatically by [Medal Bumper](https://github.com/Medal-Social/.github/blob/main/.github/workflows/medal-bumper.yml)._`
  } catch (err) {
    console.warn('[bumper] AI body generation failed; using fallback:', err)
    return fallback
  }
}
