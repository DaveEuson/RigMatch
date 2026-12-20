# RigMatch Release Checklist

Use this before tagging or publishing a beta release.

## Build prerequisites

- Node.js 24.x (the release workflow pins setup-node to 24, and the scoring tests import a .ts module directly)
- Rust stable toolchain for RigMatch Chat
- Ollama installed locally for smoke tests
- Platform-specific build host for each installer target
- Linux release artifacts include x64 and ARM64 builds. ARM64 was smoke-tested on a Jetson Orin Nano for 0.7.1: it launches, reads the board through the device tree, and runs the companion

## Required commands

```bash
npm ci
npm --prefix rigmatch-chat ci
npm test
npm run lint
npm run typecheck
npm run sweep
npm run gates
npm run smoke:ui
npm run audit:screens
npm audit --audit-level=critical
npm --prefix rigmatch-chat audit --audit-level=high
npm run build
npm --prefix rigmatch-chat run build
npm run smoke:bench:strict -- --model qwen3:1.7b
npm run smoke:bench:strict -- --model mistral:7b
npm run compare:ollama-speed -- --model qwen3:1.7b
```

**Use `npm run typecheck`, never `tsc -p tsconfig.json`.** The root config is a
solution file (`"files": []` with references), so `-p` type-checks *nothing*
and exits 0. It looks exactly like a clean run. `typecheck` is `tsc -b`, which
builds the referenced projects; `tsc -b --force` when you want to be sure an
incremental cache is not answering for you.

`sweep`, `gates`, `smoke:ui` and `audit:screens` are the checks that catch the
failures the unit tests structurally cannot: a starting state nobody was in,
code that exists twice and drifted, a claim in the source that stopped matching
reality, a window that does not fit the screen. They were added over 0.6 and 0.7
and were missing from this list, which is how the list came to describe a
smaller release process than the one actually run.

If `qwen3:1.7b` is not installed, any small installed thinking model (for
example `qwen3.5:0.8b`) covers the same thinking-mode check. The smoke must
show the empty answers from default mode coming back as real answers in
RigMatch mode.

Refresh what RigMatch knows about each Ollama model before building, and
commit the result if it changed:

```bash
node scripts/snapshot-ollama-capabilities.mjs
```

It reads every catalog family's Ollama page (what each size accepts, and the
tools, thinking, hearing, embedding and cloud badges) into
`electron/ollamaCapabilities.json`. The app reads the same facts live, but only
for the families its catalog scan opens, and none when offline; everything else
uses this file. A stale file is how a model ends up under the wrong filter.

After packaging, confirm the build contains what was committed:

```bash
node scripts/verify-package.mjs release/win-unpacked/resources/app.asar
```

For installers, build on the matching OS:

```bash
npm run dist:win
npm run dist:mac
npm run dist:linux
```

For local Windows smoke packaging without executable signing edits:

```bash
npm run pack:win:local
```

For the Rust companion audit, run `cargo audit` from `rigmatch-chat/src-tauri`.

The Checks workflow (`.github/workflows/checks.yml`) runs all three audits every day on `main` and on every pull request. Before tagging, look at its latest run on `main`: `gh run list --workflow checks.yml --branch main --limit 1`. A red audit there means the tag build fails the same way, so fix it first. A new advisory can appear between a green build and the tag; that failed the 0.11.4 tag build twice.

## Scoring changes

A saved score must mean the same thing in every release, so a score from last
month can sit beside one from today. Two numbers guard that:

- `CURRENT_SCORE_SCHEMA_VERSION` in `src/lib/scoring.ts`, for the Match Score
- `RIG_WORKLOAD.version` in `src/lib/rigScore.ts`, for the Speed score

Move the number for any change that would give the same model on the same PC a
different saved score: a weight, a signal, a scale, which answers count as
graded, the questions, the judges, or how runs are timed. For the Speed score,
any change to a field of `RIG_WORKLOAD`.

A change like that ships with all three of these, or it doesn't ship:

1. **The bump**, with a paragraph in the comment above the number saying what
   changed and why an old score and a new one can't be ranked together (v5 to
   v7 in `scoring.ts` are the pattern).
2. **Old scores flagged.** Match Scores from an older schema say **Retest
   recommended** and leave the category picks (`isLegacyScore`). Speed scores
   with a different workload version are never put in one table
   (`compareStamps`). Both follow from the bump alone; check them in the built
   app on a profile that holds scores from the last release.
3. **A release note** that says what changed, why, and that older scores say
   Retest recommended.

A bump goes in a minor release (0.12.0, 1.1.0), never a fix release (0.11.1,
1.0.1).

Not a bump: the Fit grade (A to F) and the fit labels on the Models list. They
are advice before a download, not a saved score, so a change to them needs a
release note and nothing more (0.11.1 did this).

Before tagging, check whether either number moved since the last release:

```bash
git diff "$(git describe --tags --abbrev=0)" -- src/lib/scoring.ts src/lib/rigScore.ts
```

## Manual smoke tests

- Fresh install opens RigMatch and shows the expected version.
- Upgrade install over the previous beta keeps existing scorecards/settings.
- RigMatch Chat launches from the main app without a "not found" error. Any scripted version of this step must set `RIGMATCH_CHAT_DATA_DIR` to a temp folder first, or its test chats land in the real history (`rigmatch-chat/README.md`).
- Check Local detects Ollama, installed models, CPU, RAM, VRAM, and storage.
- Provider Support copy names the current version and says Ollama runs downloads while LM Studio can be tested when its local server is running.
- A five-model Speed Dating lineup completes and writes scorecards.
- Missing selected models open setup/download instead of disabling the flow.
- Close cleanup modal supports Cancel, I understand, delete not scored, and delete low scored.
- Support, bug report, GitHub, and hardware affiliate links open expected URLs.

## Artifact checks

- Release output contains the expected platform installers/packages.
- Linux artifacts are labeled by architecture; confirm x64 and ARM64 files are both present before advertising Jetson support.
- The release body includes the macOS unsigned beta first-launch note. It goes out the moment the tag is pushed, so it has to be right beforehand.
- `SHA256SUMS.txt` is generated and uploaded with the release.
- The nested `RigMatch.AI-main/` scratch folder is not committed or included.
- **Artifacts are NOT drafts.** The workflow publishes on a `v*` tag with `draft: false`, and anything not matching nightly/alpha/canary/preview is marked Latest immediately. Smoke-test before tagging, not after. To build without publishing, run the workflow via `workflow_dispatch`. The release job is gated on `refs/tags/`, so that run produces artifacts and publishes nothing. Then run the install smoke on that build's artifacts, still before tagging: `gh workflow run post-release-install-smoke.yml -f run_id=<that run's id>`. After publishing, run it again with `-f tag=<tag>`: a release made by the workflow does not start it.
- **After publishing, `rigmatch-fit` goes to npm from the same tag.** Dave does this himself (it needs his npm sign-in and 2FA): follow `docs/publishing-cli.md`.

## Logs for beta reports

Ask testers for:

- RigMatch version
- OS and hardware summary
- Ollama version
- Current provider/test engine shown in the app
- Model name/tag
- Repro steps
- Relevant app log lines from **Open logs folder**

Do not ask testers to share private prompts unless they are comfortable doing so.

## Rollback

To roll back:

1. Close RigMatch and RigMatch Chat.
2. Uninstall the current build.
3. Install the previous GitHub release.
4. Keep the app user-data folder intact unless a clean reset is required.
5. If model state looks wrong, click **Check Local** to refresh from Ollama.

Rollback should not delete Ollama models. Ollama model cleanup should only happen through explicit user action in RigMatch or Ollama.
