# RigScore: a score you can set beside another computer's

Decided 2026-10-12 with Dave. Builds the roadmap's "community score database", pulled forward from 1.0+, in an order that keeps the data promise.

## The question

The Match Score answers "which model suits my PC". It cannot be compared across computers: answer quality belongs to the model, and fit belongs to the card. RigScore answers a different question, "how fast is my PC at local AI", with a number that means the same thing on every computer.

LocalScore already publishes speed leaderboards from thousands of runs, so RigMatch will not win on breadth. What it can add is a speed score from the same app that measures quality and fit on the same machine.

## What a score is

- **Fixed work.** Every computer runs the same prompts on the same weights with the same settings (`RIG_WORKLOAD` in `src/lib/rigScore.ts`). Anything that changes a speed is in there, and its `version` moves when any of it changes. Scores of different versions are never set side by side.
- **Tiers**, like 3DMark's: Light (`llama3.2:3b`), Standard (`qwen3:8b`), Heavy (`qwen3:14b`), Extreme (`qwen3:30b-a3b`). A PC that cannot hold a tier shows "not run" for it, never zero.
- **Measured per tier:** prompt processing and generation, in tokens per second, as the median of 3 timed runs after a warm-up, plus the model load time.
- **Points:** 1000 at a written-down reference machine. Twice as fast at both halves is 2000. The two halves are combined as a geometric mean, so neither can hide the other.
- **Headline:** the Standard tier, which most computers that run local AI can hold. The other tiers are shown beside it.
- **Separate from the Match Score.** Never blended into it.

## What goes with every score (the rig stamp)

GPU, VRAM, driver, Ollama version, app version, the digest and quantization of the weights, the workload version and the context size. Two results are set side by side only if the weights, the workload version and the context size match. A different Ollama or driver is compared with the difference named, because speeds do move with them (the same card drifted 12 to 18 percent between two days).

## Where other computers' numbers come from

Changed 2026-11-07. Dave set 1.0 to wait for a shared rating that is anonymous. A prefilled GitHub issue shows the sender's account, so results now go to the scoreboard (`scoreboard/`), a Cloudflare Worker on the free plan with a D1 database:

1. A Share button on one result sends it (`src/lib/rigScoreSubmit.ts`): the rig stamp and the speeds, and a random id so a resend counts once. It's opt-in, one result at a time, never automatic. The dialog lists every field it sends with this result's values (`src/components/RigShareDialog.tsx`, `src/lib/rigScoreShare.ts`), and the main process sends it (`electron/scoreboard.cjs`). Built; hidden until the Worker's address is filled in.
2. The Worker checks every field against the test's own definition and keeps only the known fields. It refuses a run that spilled out of the graphics card, one something else disturbed, and the browser preview's samples.
3. `GET /v1/cards` serves a tier's board: per card, the result count, median speeds and points. Only results on the reference's own model file are ranked.

The submission carries no host name, account, prompts, transcripts, file paths or time of day. The sender's address isn't stored. `scoreboard/PRIVACY.md` is the privacy policy this section once said a server would need, and `scoreboard/README.md` has the setup steps.

## Phases

1. **Core** (done): `src/lib/rigScore.ts` and its tests. Tier models, the workload, the medians, the points, and whether two results can be compared.
2. **Runner** (done): `electron/rigScoreRunner.cjs` behind the `rigscore:run` IPC. It runs the fixed workload on the local Ollama and returns the per-run timings and the machine's stamp; `src/lib/rigScoreRun.ts` turns them into a `TierMeasure` and a `RigStamp`. It never pulls: a missing model comes back as not installed, and the screen offers the download through the usual consent dialog, with its size. It frees what RigMatch itself loaded (Labs, its chat) and, for anything another program loaded (the tier's own model included), does not start and says so. A model that comes to share the card during the test means nothing is kept. While it runs, App counts the card as busy, so no show, Labs test or RigMatch Chat request starts beside it.
3. **Reference** (Light, Standard and Heavy done, 2026-10-24): measure the reference machine for each tier and write the numbers into `RIG_REFERENCES`. Heavy sat wholly on the 12 GB card, with under 1 GiB to spare. Extreme is pending: it needs a 24 GB card, which the reference machine does not have.
4. **Screen** (done, card to follow): My PC › Speed score in Advanced Mode, with the tiers, the stamp, a plain-English speed scale and the history. The shareable card is still to do.
5. **Submit and compare**: the scoreboard Worker and its checks, the app's Share button and the board on the site (`site/scoreboard.html`) are built and wait for the Worker to be deployed; then, perhaps, real speeds from other people's cards beside the estimates in the app.

## Open

- **The reference machine** is the RTX 4070 12 GB on Ollama 0.35.1, Dave's own machine, so the number is one that can be checked. Light (139.9 tok/s writing, 8,579.5 reading), Standard (66.2 and 3,774.6) and Heavy (38.4 and 2,068.8) are measured; Extreme needs a second reference machine with a 24 GB card, or another way to score it.
- **The fixed passage** is written (`src/lib/rigScorePassage.ts`) and lands at 1,486 tokens on llama3.2 and 1,495 on qwen3. Each run opens with its own line, because Ollama skips the part of a prompt it has just read.
- **Pinning by digest.** The tags can move. Each result records the digest of the weights file (the modelfile's FROM line, not the manifest's), and a result on other weights gets no points against the reference and is not compared in the history.
- **Machines with unified memory** (Apple Silicon, Jetson) have no VRAM figure, so every tier is offered, and a tier too large for the memory has to fail clearly.
- **Remote hosts** are out. RigMatch cannot read another computer's card, so a score from one has no honest stamp.
