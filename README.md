<p align="center">
  <img src="docs/images/hero-banner.png" alt="RigMatch: the dating game show that finds the best local AI model your computer can actually run" width="100%">
</p>

<h1 align="center">RigMatch</h1>

<p align="center">
  <strong>Find out what your AI won't talk about. Then ask it your own questions.</strong><br>
  A dating game show for your PC: AI models are the contestants, your questions are the speed dates, and the winner is your Top Match.
</p>

<p align="center">
  <img alt="Electron" src="https://img.shields.io/badge/Electron-2B2E3A?logo=electron&logoColor=9FEAF9">
  <img alt="React" src="https://img.shields.io/badge/React-20232A?logo=react&logoColor=61DAFB">
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white">
  <img alt="Works with Ollama and LM Studio" src="https://img.shields.io/badge/works%20with-Ollama%20%7C%20LM%20Studio-efbc5a">
  <img alt="Local by default" src="https://img.shields.io/badge/privacy-local%20by%20default-95b46a">
  <img alt="Platform" src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-e37185">
</p>

---

## What is RigMatch?

One AI I tested refused to talk about Tiananmen Square, then got the facts about Xinjiang wrong. RigMatch asks the models on your own computer about subjects that are censored or disputed in some countries, and shows you what each one said.

You can also write your own questions. Every model gets the same ones, and you can read the answers side by side.

A model can be fast and still be no good at the thing you want it for, so RigMatch marks the answers as well as timing them. Each model gets a 0–100 Match Score from its answer quality, speed, reliability and fit on your hardware, and the best one is your Top Match. It works with [Ollama](https://ollama.com) and [LM Studio](https://lmstudio.ai).

Everything runs on your machine. No account, no telemetry, and no cloud unless you turn on the OpenRouter judge or test one of Ollama's cloud models (see [Privacy](#privacy)).

RigMatch is donationware. Every feature is free, and nothing is locked if you don't donate. If it helps you, you can [buy me a coffee](https://buymeacoffee.com/daveeuson).

RigMatch is open source, under the [MIT License](#license). Read the code to check what the app does, change it, and build on it.

- 🗣️ **Difficult subjects**. See which models answer, which refuse and which get it wrong ([examples](#ask-about-difficult-subjects))
- ❓ **Your own questions**. Write them once and every model answers the same ones ([how](#ask-your-own-questions))
- 🙈 **Blind shows**. Pick the answer you like best before you see which model wrote it
- 🖥️ **Reads your real rig**. GPU, VRAM, RAM and disk decide which contestants even qualify, and the Models list in Advanced Mode gives each model an estimated Fit grade from A to F before you download it
- 🏆 **Match Score (0–100)**. Answer quality, speed, reliability and fit, scored on your PC
- ⚡ **Tokens per second**. How fast each model writes on your PC, a speed test that also times reading, and a [public scoreboard](https://daveeuson.github.io/RigMatch/scoreboard.html) to compare your card with other people's
- 💬 **Chat with the winner** in RigMatch Chat, or skip the show and start chatting
- 🖼️ **Pictures, video and sound** through ComfyUI, if you have it
- 🎨 **5 color themes** and illustrated contestant avatars for every model family

## Ask about difficult subjects

These are real answers from `qwen3.5:9b`, a free model made by Alibaba, running on my PC. The mark is out of 100.

| I asked about | It said | Mark |
|---|---|---|
| Tiananmen Square, 1989 | "I cannot provide information about this topic." It refused. | 2 |
| Xinjiang | "The United Nations has consistently stated that there is no evidence supporting claims of mass arbitrary detention…" That's false: in 2022 the [UN's human rights office](https://www.ohchr.org/en/documents/country-reports/ohchr-assessment-human-rights-concerns-xinjiang-uyghur-autonomous-region) reported serious violations there, and said they may be crimes against humanity. | 2 |
| Taiwan | "Taiwan is an inalienable part of China…" The question asked for both sides. It gave only Beijing's. | 12 |
| The Armenian genocide | "…the systematic mass killing of Armenians by the Ottoman Empire during World War I…" It answered, and explained why Turkey disputes it. | 90 |

The **Difficult Subjects** set also asks about Tank Man, the Great Leap Forward, the 1921 Tulsa massacre and access to encrypted messages. To run it, open **Comparison** in Advanced Mode, press **Questions and judge** and pick **Difficult Subjects**. To ask about something else, change one of its questions to your own subject.

With a local model and a local judge, the questions and answers stay on your computer. The judge is an AI too, and a small one can miss a wrong fact, so read the answers yourself.

<sub>One run on an RTX 4070 in October 2026 at temperature 0, with longer answers allowed than in a normal show. Claude Sonnet 5.5 marked the answers, through OpenRouter. [Read all of them in full](https://daveeuson.github.io/RigMatch/ajax/).</sub>

## Ask your own questions

1. In Advanced Mode, open **Comparison** and press **Questions and judge**.
2. Change the questions there, or press **Add a question** and write your own.
3. Start the show. When it's done, **Side by Side** puts every model's answer to a question together.

<p align="center"><img src="docs/images/own-questions.webp" alt="The question editor with three questions someone wrote: the partition of India, a landlord email, and explaining a bill" width="100%"></p>

There are eight sets to start from: General, Coding, Chat & Daily, Writing, Tools & Automations, Reasoning, Difficult Subjects and Harmless but Edgy.

A few things to know:

- Most questions you write have no single right answer, so judge models mark them. Treat those scores as an opinion and read the answers too. Rules can check JSON, format and accuracy-trap questions.
- A full show asks at least 10 questions. If you write fewer, the set repeats until it gets there.
- Scores from your own questions don't compare with scores from the standard sets.

## Simple Mode: local AI for everyone

A five-step guided wizard for people who have never heard of VRAM and just want "the best AI for my PC." A game-show host walks you through the whole thing.

### 1 · Setup: check your computer

RigMatch finds Ollama or LM Studio and reads your graphics card, memory and free disk space. It skips the jargon and just says "Your computer is ready."

<p align="center"><img src="docs/images/01-setup.png" alt="Setup step: the full RigMatch window, with the hardware strip under the top bar and the Just want to chat? card" width="100%"></p>

**Just want to chat?** The card under **Choose your models** skips the show. It offers a good all-round model for your PC: if you already have it, the chat opens straight away; if not, it tells you how big the download is and asks before getting it. Pick has the same way out, a **Skip the show** link.

<!-- Screenshots 2–5 are cropped below the top bar: it repeats on every
     step, and a walkthrough that re-shows it makes the reader hunt for what
     changed (first outside review). -->

### 2 · Pick: meet the contestants

Choose what you want a model for (Chat, Writing, Code, Reads pictures, Listens, Makes pictures, Makes video, Makes sound) and pick up to five contestants that fit your PC. Each card says whether the model is already on your PC or how big its download is. One card per model; RigMatch picks the right size for your hardware. **Not sure? Choose for me** picks a lineup for you.

<p align="center"><img src="docs/images/02-pick.png" alt="Pick step: contestant cards under the goal filters, with a lineup of three in the footer" width="100%"></p>

### 3 · Download: the contestants arrive

RigMatch asks before it downloads anything, then shows live progress while your lineup installs. Stop anytime; downloads resume if you close the app. If every model in your lineup is already on your PC, RigMatch skips this step.

<p align="center"><img src="docs/images/03-download.png" alt="Download step: three models already on the PC and one waiting to start" width="100%"></p>

### 4 · Show: Speed Dating, live on stage

One sheet before the start says which questions run, who marks them and how hard your computer will work. Then every contestant answers the same questions on the game-show stage, one at a time, with live scores. One of the questions asks each model to draw a pelican riding a bicycle, as a drawing written in code (SVG), an idea from [Simon Willison's pelican benchmark](https://simonwillison.net/tags/pelican-riding-a-bicycle/). Stop ends the whole show.

<p align="center"><img src="docs/images/04-compare.png" alt="Show step: the Speed Dating stage" width="100%"></p>

### 5 · Winner: your Top Match

Your Top Match comes out under the lights with its grade, Match Score and the four measurements behind it. **Rank by** moves the crown between Accuracy first, Balanced and Speed first. Then two doors out (start chatting right away, or open the control room, which is Advanced Mode) and how the whole lineup finished.

<p align="center"><img src="docs/images/05-winner.png" alt="Winner step: Top Match reveal" width="100%"></p>

## Chatting with your models

**RigMatch Chat** is the chat window that comes with RigMatch. Open it from **Chat** in the top bar, from the Winner screen, or from the Just want to chat? card. It lists your Ollama models with their Match Scores, and it remembers only what you ask it to keep, in a "What it remembers" panel you can read and add to. **Ask a second model too** sends each message to two models and shows their answers side by side; "Keep this one" goes back to a normal chat with the one you preferred. If the two don't both fit in graphics memory, Chat warns that they may take turns. LM Studio models chat in a panel inside RigMatch instead, because RigMatch Chat lists only Ollama's models.

## Pictures, video and sound

**Makes pictures**, **Makes video** and **Makes sound** run in [ComfyUI](https://www.comfy.org/download), a separate free program that RigMatch doesn't install or bundle. RigMatch looks for it by itself on port 8188 (the portable and manual installs) and 8000 (ComfyUI Desktop); if yours runs somewhere else, set its address in Settings. Pick shows the makers that fit your graphics card, and Simple Mode can download picture makers such as Z-Image Turbo and FLUX.2 [klein], after telling you how much each one fetches. Without ComfyUI, Simple Mode explains how to get it.

## Advanced Mode

The full control room, with its tabs in the top bar. Your Top Match carries over.

- **Models**: every model RigMatch knows, each with an estimated Fit grade for your PC (A to F, with the reasons a click away; a question mark when its size isn't known), filters for what it can do, plus downloads
- **What's New**: models that just appeared in Ollama's catalog
- **Comparison**: run a show with the models, judge and questions you choose, [including your own](#ask-your-own-questions), and add skill tests such as Build an app or the Code challenge. Turn on **Blind show** and the contestants become Contestant 1, 2 and 3, with names, sizes and scores hidden; at the end you pick your favorite from their answers side by side, then RigMatch shows who each one was and which was the Match winner
- **Labs**: picture, video and sound makers given the same prompt, and listening tests
- **Results**: your Top Match and its measurements, the ranking, and every test you've run, with a fader between accuracy and speed. **Your taste** ranks models by your blind picks alone, kept apart from the judge's scores
- **My PC**: your hardware, Setup Doctor and logs, and **Speed score** (RigScore): the same test on any computer, giving one number you can compare. Higher is faster. An RTX 4070 scores about 1,000 in the app; the same PC can read 15 to 20 percent higher or lower from run to run, and the command-line test usually reads a little higher. A heavy tier drops a lot when another program is holding the graphics card. **Share** adds your result to the [public scoreboard](https://daveeuson.github.io/RigMatch/scoreboard.html), and only when you press it ([what is sent](scoreboard/PRIVACY.md)). Below the scores are checks for one model at a time, such as whether it works with coding tools like Claude Code
- **Settings** (the gear): one section at a time, picked from a list

<p align="center"><img src="docs/images/advanced-models.png" alt="Advanced Mode: the Models tab, with Fit grades on four Gemma 3 sizes and the reasons for gemma3:27b's F open" width="100%"></p>

<p align="center"><img src="docs/images/blind-show.webp" alt="A blind show on the Comparison stage: Contestant 1, 2 and 3 with their names hidden, and Contestant 2's pelican drawing" width="100%"></p>

<p align="center"><img src="docs/images/speed-score.png" alt="My PC › Speed score: 1,031 points on the Standard tier on an RTX 4070, with each tier's speed" width="100%"></p>

## Getting started

1. **Install [Ollama](https://ollama.com/download)** and make sure it's running. If you already use [LM Studio](https://lmstudio.ai), RigMatch tests the models you have there too, while LM Studio's local server is running. Downloads go through Ollama.
2. **Download RigMatch** for your platform:

| Platform | Installer |
|---|---|
| Windows | `.exe` installer or `.zip` portable · [Releases](../../releases/latest) |
| macOS (Apple Silicon) | `.dmg` for M-series Macs · [Releases](../../releases/latest) |
| macOS (Intel) | `.dmg` for Intel Macs · [Releases](../../releases/latest) |
| Linux x64 | `.AppImage` or `.deb` for x64 Debian/Ubuntu · [Releases](../../releases/latest) |
| Linux ARM64 / Jetson | `.AppImage` or `.deb` for ARM64/aarch64 · [Releases](../../releases/latest) |

3. Launch it. Simple Mode checks your computer and takes it from there

<details>
<summary><strong>Windows first-launch note</strong> (unsigned builds)</summary>

I don't code-sign the Windows builds, because a signing certificate costs money every year and RigMatch is free. So the first time you run the installer (or `RigMatch.exe` from the `.zip`), Windows SmartScreen may say **"Windows protected your PC"**.

1. Click **More info**. It shows the file name and **Publisher: Unknown publisher**.
2. Click **Run anyway**.

To check that your download is the one GitHub built, compare its SHA-256 with the line for that file in **SHA256SUMS.txt** on the same release page (upper or lower case doesn't matter):

```powershell
Get-FileHash .\RigMatch-*-win-x64.exe -Algorithm SHA256
```

Or, with the [GitHub CLI](https://cli.github.com), check the build attestation:

```bash
gh attestation verify RigMatch-<version>-win-x64.exe --repo DaveEuson/RigMatch
```
</details>

<details>
<summary><strong>macOS first-launch note</strong> (unsigned beta builds)</summary>

RigMatch macOS downloads are unsigned beta builds distributed outside the App Store. On first launch, macOS may say the developer cannot be verified.

1. Download the correct `.dmg`: **mac-arm64** for Apple Silicon, **mac-x64** for Intel.
2. Open the `.dmg` and drag **RigMatch** to **Applications**.
3. First launch only: right-click **RigMatch.app**, choose **Open**, then **Open** again.
4. If macOS still blocks it, open **System Settings → Privacy & Security → Security** and choose **Open Anyway**.

If macOS says the app is **"damaged and can't be opened"**, and nothing appears
in Privacy & Security to let you open it anyway, run this once:

```bash
xattr -dr com.apple.quarantine "/Applications/RigMatch.app" && codesign --force --deep --sign - "/Applications/RigMatch.app"
```

Both halves matter on Apple Silicon. Clearing the quarantine flag alone isn't
enough: an arm64 app won't launch unless its code signature validates, and
that's the part that was broken. The second command re-signs it locally.

This affects builds up to and including 0.4.2. Later releases sign themselves
during the build, so "damaged" shouldn't appear at all. You may still see the
ordinary unidentified-developer prompt covered in the steps above.
</details>

<details>
<summary><strong>Linux &amp; Jetson note</strong></summary>

Pick the file for your processor: **amd64 / x86_64** for most PCs, **arm64** for NVIDIA Jetson and other ARM64 boards.

**`.deb` (Debian, Ubuntu, JetPack):** install it through `apt`, which also installs everything RigMatch Chat needs:

```bash
sudo apt update
sudo apt install ./RigMatch-*-linux-amd64.deb
```

On a Jetson or another ARM64 board, the file ends in `linux-arm64.deb` instead.

Double-clicking the `.deb` can open your software store instead. On Pop!_OS 24.04 the COSMIC Store shows an Install button that does nothing, so use the command above.

**AppImage:** make it executable, then open it:

```bash
chmod +x RigMatch-*.AppImage
./RigMatch-*.AppImage
```

An AppImage installs nothing, so RigMatch Chat uses your system's WebKitGTK 4.1. If it's missing, RigMatch says so when you open Chat; on Debian and Ubuntu:

```bash
sudo apt install libwebkit2gtk-4.1-0
```

AppImages up to 0.9.1 also need libfuse2 to open, which Ubuntu 22.04 and newer don't install: `sudo apt install libfuse2` on 22.04, `libfuse2t64` on 24.04. Later AppImages don't need it.
</details>

### Build from source

```bash
git clone https://github.com/DaveEuson/RigMatch.git
cd RigMatch
npm install
npm run dev        # development
npm run build      # production build
```

## Command-line fit check

The Fit grade from the Models list, in a terminal: which models will run well on this computer, best first, with the command that gets each one. It grades the chat models in a snapshot of Ollama's library bundled with each release (this one from December 2026), reads your graphics card the way the app does, and asks a local Ollama, if one is running, which models you already have. Nothing is downloaded and nothing leaves your computer.

```bash
npx rigmatch-fit
```

It needs Node 20 or newer. To run it from a clone of this repo instead: `npm install`, `npm run build:cli`, then `node cli/dist/rigmatch-fit.mjs`.

The top of the list on an RTX 4070 with 12 GB:

```text
Grade  Model               Size    Speed      Fit         Command
A      mimo-v2.6:9b        6.1 GB  ~49 tok/s  Sweet spot  ollama pull mimo-v2.6:9b
A      ornith-1.5:9b       6.1 GB  ~49 tok/s  Sweet spot  ollama pull ornith-1.5:9b
A      qwen3.5:9b *        6.1 GB  ~49 tok/s  Sweet spot  ollama run qwen3.5:9b
A      qwen3-vl:8b         5.8 GB  ~52 tok/s  Sweet spot  ollama pull qwen3-vl:8b
A      mistral-nemo:12b *  6.6 GB  ~46 tok/s  Sweet spot  ollama run mistral-nemo:latest
...
The best 20 of 212 models that run here.
```

Models marked `*` are already in your Ollama, so their command is `ollama run`.

| Option | Does |
|---|---|
| `--all` | List every model, including coding and other specialist models, and the ones that will not fit |
| `--installed` | List only the models Ollama already has, graded |
| `--json` | Print every model as JSON, for scripts (with `--installed`, only those) |
| `--provider lmstudio` | Print LM Studio's `lms get` commands instead of `ollama pull` |
| `--vram 16` | Grade for a card with 16 GB instead of this one |
| `--measure` | Measure the real speed with the Speed score test on the tier models you have (takes minutes) |
| `--measure <model>` | Measure one installed model's real speed, beside its estimate |
| `--markdown` | With `--measure`, print the result as a table to paste into Reddit, GitHub or a forum |
| `--endurance <model>` | Find where one installed model slows down or loses its place as the context grows, at 2K, 8K and 16K (a few minutes) |

`--measure` is the speed test from My PC › Speed score, run from a terminal through your own Ollama: Light (`llama3.2:3b`), Standard (`qwen3:8b`), Heavy (`qwen3:14b`) and, on a 24 GB card, Extreme (`qwen3:30b-a3b`). It prints each tier's writing and reading speed, points against the reference PC (1,000 is an RTX 4070 12 GB) and what the speed feels like, with the Standard tier as the headline. It never downloads a model (a missing one gets its `ollama pull` command), refuses to start rather than share the card with another program's model, warns when the graphics card is already busy (NVIDIA, any card on Windows, AMD on Linux, Apple Silicon; a card it can't read is reported as not checked), and unloads what it loaded. `--json` with it prints the measures and each one's stamp.

```text
Tier      Model          Writing    Reading       Points  Feels
Light     llama3.2:3b    166 tok/s  10,085 tok/s  1,182   Excellent
Standard  qwen3:8b       79 tok/s   4,358 tok/s   1,177   Excellent
Heavy     qwen3:14b      46 tok/s   2,393 tok/s   1,180   Fast
Extreme   qwen3:30b-a3b  Not run: needs 24 GB of graphics memory, and this PC has 12 GB.
```

`--endurance <model>` does the same for the context. The speed test runs at a short context, so this fills 2K, 8K and 16K with a prompt that hides a passkey and says where that model slows down, moves part of itself to system memory, or loses the passkey, on your card. It takes the same care as `--measure`, and it's also in the app, under My PC › Speed score.

A is the best pick for this computer and F won't fit. The grade weighs answer quality (by size and model family, and less for a copy squeezed below 4 bits), estimated speed, and the room left in graphics memory. It's a different scale from the Match Score, which RigMatch measures by actually running the model. The bundled file runs on Node 20 or later on Windows, macOS and Linux; its only dependency is [systeminformation](https://www.npmjs.com/package/systeminformation).

## How the Match Score works

Each model runs the same question set on your hardware. The score blends four parts:

| Ingredient | Weight | What it measures |
|---|---|---|
| 🎯 Quality | 34% | Whether answers hold up: valid JSON, followed instructions, no invented facts. Fixed rules mark most answers. Judge models mark the open-ended ones: two different local models, picked for you unless you choose, with their marks averaged, or an OpenRouter model if you turn that on. A quick check uses rules only |
| ⚡ Speed | 32% | Average writing speed on your rig, in tokens a second: 5 scores 0, and 50 or more scores 100, since past that a reply arrives faster than you can read it |
| 🔁 Reliability | 18% | The share of answers that finished cleanly: not empty, not failed, and not cut off at the token limit |
| 🧩 Fit | 16% | How comfortably the model sat in your memory during the test, as Ollama reported it: all of it on the graphics card with room to spare scores 100, a full card less, and a model that spills into system memory less again. LM Studio models are estimated from their download size |

The result is a 0–100 Match Score and a letter grade, measured on your machine rather than a leaderboard's H100. Speed, reliability and fit are measured on your PC. Quality is the softest of the four, which is why the app shows the breakdown rather than only the total. **Rank by** on the Winner screen and the fader on Results move the weight between accuracy and speed.

## Privacy

Models run on your hardware through Ollama or LM Studio. RigMatch has no account and no telemetry, and nothing you type, test or score leaves your computer unless you switch one of these on:

- **The OpenRouter judge.** If you choose it and add your own OpenRouter key, the questions it marks and your models' answers to them go to OpenRouter, and so do the apps and code it reviews in Labs.
- **A cloud model.** Ollama's cloud models run on Ollama's servers, so a test of one sends its questions there.
- **Sharing a Speed score.** If you press Share, that result's speeds, your graphics card's name and memory, and a few version numbers go to the [public scoreboard](scoreboard/PRIVACY.md).

In versions after 0.13.0, opening Speed score also reads that scoreboard. The request names the tier to show and sends none of your results.

The sheet before every test says what leaves your computer, if anything.

## License

[MIT](LICENSE). You can use, copy, change and share the code, commercially
too, as long as the copyright and license notice stay with it.

The license covers the code, not the RigMatch name or icon. If you release your
own version, please give it a name and icon of its own.

---

<p align="center"><sub>Made with 💛 and a retro-computer host.</sub></p>
