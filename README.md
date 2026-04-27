# Medal-Social/.github

Org-wide reusable GitHub Actions workflows for every Medal-Social repo.

The `profile/README.md` here is the org's public profile (visible at
[github.com/Medal-Social](https://github.com/Medal-Social)). The workflows in
`.github/workflows/` are **reusable** (`workflow_call`) — consumer repos invoke them
via `uses: Medal-Social/.github/.github/workflows/<name>.yml@main`.

## Workflows

### `release-notify.yml` — release notification

Triggered by consumer repos on `push: prod` (or `push: main` for single-trunk repos).
Diffs against the previous prod commit, builds a canonical release payload from the
changeset/CHANGELOG content, and dispatches it to up to three destinations:

- **Slack** — posts to `#releases` as the "Medal Releases" Slack app, using the
  [`chat`](https://www.npmjs.com/package/chat) package + `@chat-adapter/slack`.
- **Google Chat** — posts to the "Releases" space as the "Medal Releases" GChat app,
  using `chat` + `@chat-adapter/gchat`.
- **Sanity** — writes a `collection.changelog` document to NextMedal's Sanity dataset
  via `@sanity/client`. Uses `createOrReplace` with a stable, commit-derived document
  ID for idempotent re-runs.

**Consumer wiring** (save as `<consumer>/.github/workflows/release-notify.yml`):

```yaml
name: Notify on prod release
on:
  push:
    branches: [prod]   # or [main] for single-trunk repos
permissions:
  contents: read
jobs:
  notify:
    uses: Medal-Social/.github/.github/workflows/release-notify.yml@main
    secrets: inherit
```

Inputs (all optional):

| Input            | Default                | Notes                                                  |
|------------------|------------------------|--------------------------------------------------------|
| `channels`       | `slack,gchat,sanity`   | Comma list. To limit, e.g. `slack` or `slack,sanity`. |
| `slack-channel`  | `#releases`            | Override Slack channel.                                |
| `gchat-space`    | `Releases`             | Override Google Chat space name.                       |
| `sanity-dataset` | `(SANITY_DATASET secret)` | Override Sanity dataset (e.g. for staging).         |

### `medal-bumper.yml` — agentic dependency upgrades

Pattern B agentic workflow modeled on
[`medal-customers/auto-cs/.github/workflows/auto-changeset.yml`](https://github.com/MedalSocial-Customers/auto-cs).
Bumps deps, runs the test suite per bump, and bundles passing bumps into one PR per run.
Failing bumps get isolated single-dep PRs with the failure log embedded.

- **daily** mode: bumps infra deps only (Node toolchain — vitest, biome, typescript,
  tsx, eslint, prettier, `@types/node`).
- **weekly** mode: bumps everything else (excluding deps in the `excluded-deps` list:
  `react`, `react-dom`, `next`, `meda`, `@medalsocial/sdk` by default).

**Consumer wiring** (save as `<consumer>/.github/workflows/medal-bumper.yml`):

```yaml
name: Medal Bumper
on:
  schedule:
    - cron: '0 6 * * *'    # daily at 06:00 UTC — infra deps
    - cron: '0 6 * * 1'    # weekly Monday 06:00 UTC — app deps
  workflow_dispatch:
    inputs:
      mode:
        description: 'daily or weekly'
        type: choice
        options: [daily, weekly]
        default: daily

jobs:
  bump:
    uses: Medal-Social/.github/.github/workflows/medal-bumper.yml@main
    with:
      mode: ${{ github.event.schedule == '0 6 * * 1' && 'weekly' || (github.event.inputs.mode || 'daily') }}
    secrets: inherit
```

Inputs:

| Input           | Default                                                                  | Notes                                                            |
|-----------------|--------------------------------------------------------------------------|------------------------------------------------------------------|
| `mode`          | (required)                                                               | `daily` or `weekly`.                                             |
| `infra-deps`    | `vitest,biome,@biomejs/biome,typescript,tsx,eslint,prettier,@types/node`| Comma list. Override per repo if your infra dep set differs.     |
| `excluded-deps` | `react,react-dom,next,meda,@medalsocial/sdk`                             | Comma list. Never auto-bumped — manual review only.              |
| `base-branch`   | `dev`                                                                     | Branch to PR against. Use `main` for single-trunk repos.         |

### `example-consumer.yml`

Reference-only. Documents the consumer-side opt-in pattern. Never auto-runs.

## Required org-level secrets

Set once by an org admin before any consumer repo can succeed. Use `--visibility all`
to make them available to every repo, or `--visibility selected --repos <list>` to
restrict.

| Secret                       | Required by                       | Source                                                                               |
|------------------------------|-----------------------------------|--------------------------------------------------------------------------------------|
| `SLACK_RELEASES_BOT_TOKEN`   | `release-notify` (Slack adapter)  | Install the "Medal Releases" Slack app to the workspace; copy `xoxb-…` bot token.    |
| `GCHAT_RELEASES_BOT_TOKEN`   | `release-notify` (GChat adapter)  | Full service-account JSON blob for the "Medal Releases" Google Chat app (passed to `@chat-adapter/gchat` as `credentials`). Raw access tokens are not supported. |
| `SANITY_RELEASES_TOKEN`      | `release-notify` (Sanity adapter) | NextMedal Sanity → API → Tokens → "Medal Releases (write)" with Editor scope.        |
| `SANITY_PROJECT_ID`          | `release-notify` (Sanity adapter) | NextMedal Sanity project ID (visible in `sanity.config.ts` or the management UI).    |
| `SANITY_DATASET`             | `release-notify` (Sanity adapter) | Production dataset name (typically `production`).                                    |
| `ANTHROPIC_API_KEY`          | `medal-bumper`                    | Anthropic API key — used for Pattern-B PR descriptions.                              |

```bash
gh secret set SLACK_RELEASES_BOT_TOKEN  --org Medal-Social --visibility all --body "$SLACK_TOKEN"
gh secret set GCHAT_RELEASES_BOT_TOKEN  --org Medal-Social --visibility all --body "$(cat sa.json)"
gh secret set SANITY_RELEASES_TOKEN     --org Medal-Social --visibility all --body "$SANITY_TOKEN"
gh secret set SANITY_PROJECT_ID         --org Medal-Social --visibility all --body "$PROJECT_ID"
gh secret set SANITY_DATASET            --org Medal-Social --visibility all --body "production"
gh secret set ANTHROPIC_API_KEY         --org Medal-Social --visibility all --body "$ANTHROPIC_KEY"
```

## Manual app-creation steps (one-time)

These cannot be automated — an admin does each once before the relevant secret can be
populated.

### 1. Create the "Medal Releases" Slack app

1. Visit https://api.slack.com/apps → "Create New App" → "From scratch".
2. Name: `Medal Releases`. Workspace: Medal-Social.
3. Under **OAuth & Permissions**, add Bot Token Scopes:
   - `chat:write`
   - `chat:write.public`
   - `channels:read`
4. Install the app to the workspace (top of the same page).
5. Copy the **Bot User OAuth Token** (`xoxb-…`) and store it as
   `SLACK_RELEASES_BOT_TOKEN`.
6. In Slack, in the `#releases` channel, type `/invite @Medal Releases`.

### 2. Create the "Medal Releases" Google Chat app

1. In GCP Console for the project that owns the bot, enable the **Google Chat API**.
2. Create a service account with the `chat.bot` role.
3. Download the SA JSON key.
4. Store the entire JSON blob as `GCHAT_RELEASES_BOT_TOKEN`.
5. In Google Chat, open the **Releases** space → **Apps & integrations** → **Add apps** →
   search for "Medal Releases" → **Add**.

## Scripts

The reusable workflows shell out to small TypeScript scripts under `scripts/`. They run
under Node 24 with `--experimental-strip-types` (no transpile step needed).

| Script                            | Used by              | Purpose                                                                  |
|-----------------------------------|----------------------|--------------------------------------------------------------------------|
| `notify-slack.ts`                 | `release-notify.yml` | POSTs the canonical payload to Slack via `chat` + `@chat-adapter/slack`. |
| `notify-gchat.ts`                 | `release-notify.yml` | POSTs the canonical payload to GChat via `chat` + `@chat-adapter/gchat`. |
| `notify-sanity.ts`                | `release-notify.yml` | Writes a `collection.changelog` doc via `@sanity/client`.                |
| `lib/release-card.ts`             | both notify-slack/gchat | Single source of truth for the release Card JSX (chat package).         |
| `medal-bumper.ts`                 | `medal-bumper.yml`   | Pattern B agentic upgrade flow.                                          |

The scripts share a `package.json` (`scripts/package.json`); the workflow installs deps
with `npm install` before running each step.

## Validation

Pilot consumer: `Medal-Social/pilot-talk`. Wired up in
[Medal-Social/pilot-talk PR — see Phase 3 of the rollout](https://github.com/Medal-Social/pilot-talk/pulls).

After merging this repo's PR + populating the org secrets:

1. Trigger a real prod release on `pilot-talk` (next dev→prod merge).
2. Verify a message appears in `#releases` (Slack), the Releases space (GChat), and a
   new `collection.changelog` document in NextMedal Sanity.
3. Wait 24h for Medal Bumper's daily run; expect a PR with infra-dep bumps if any are
   outdated.
4. After 1 week of stability, fan out to other repos (meda, NextMedal, etc.) per
   `medal-social-best-practices/bots/README.md`.

## Source-of-truth docs

- `medal-social-best-practices/bots/` — the policy + rationale.
- This repo — the implementation.

The two travel together: a doc change here usually means a workflow change there, and
vice versa.
