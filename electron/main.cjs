// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
const { app, BrowserWindow, dialog, ipcMain, Menu, protocol, safeStorage, screen, shell } = require('electron');
const { autoUpdater } = require('electron-updater');
const path = require('node:path');
const { fileURLToPath } = require('node:url');
const os = require('node:os');
const fs = require('node:fs/promises');
const http = require('node:http');
const { execFile, spawn } = require('node:child_process');
const fsSync = require('node:fs');
const { promisify } = require('node:util');
const si = require('systeminformation');
const { buildBenchmarkPromptPlan, normalizeBenchmarkQuestionCount, normalizeBenchmarkQuestions } = require('./benchmarkSuite.cjs');
const {
  BENCHMARK_THINK_DISABLED,
  buildBenchmarkGenerateBody,
  buildPromptDiagnostic,
  summarizePromptDiagnostics,
  scoreSobriety,
  heuristicCanGrade,
  answerWithoutThinking,
  getBenchmarkPromptStatus,
  summarizeScoredBy,
  summarizeDoneReasons,
  summarizePromptStatuses,
  isStableBenchmarkRun,
  isUnsupportedThinkError,
  normalizePositiveNumber,
  durationNsToMs,
  estimateTokens,
  average,
  median,
  clamp,
} = require('./benchmarkScoring.cjs');
const { cloudJudgeError, scoreQualityWithJudge } = require('./judgeScoring.cjs');
const { DRAWING_ANSWER_TOKENS, DRAWING_TIMEOUT_MS, checkDrawing, drawingTimedOut, drawingJudgeMode, drawingNote } = require('./drawingRound.cjs');
const { noteStillReleasing, runRigTier, unloadOllamaModel } = require('./rigScoreRunner.cjs');
const { runEndurance } = require('./enduranceRunner.cjs');
const { fetchBoard, scoreboardInfo, shareRigResult } = require('./scoreboard.cjs');
const { runPalCheck } = require('./palCheckRunner.cjs');
const { runCodingCheck } = require('./codingAgentRunner.cjs');
const { runDraftCheck } = require('./draftCheckRunner.cjs');
const { draftingFromShow } = require('./draftDecoding.cjs');
const { fitFromPc, loadedFootprint } = require('./matchFit.cjs');
const { localRequest, localStream } = require('./localHttp.cjs');
const { thinksRegardless, withThinkingRoom } = require('./ollamaRequest.cjs');
const { gradeFor, totalsFromPrompts } = require('./benchmarkTotals.cjs');
const { transientFailure, canRetest, mergeRetest } = require('./benchmarkRetest.cjs');
const { secondJudge, combineMarks, judgesLeft } = require('./judgePanel.cjs');
const { samplingFromParameters, answerOptions } = require('./modelSettings.cjs');
const security = require('./security.cjs');
const appLog = require('./appLog.cjs');
const { chatMessageText, chatHistory } = require('./chatDock.cjs');
const gpuContention = require('./gpuContention.cjs');
const { readOllamaKvCache } = require('./ollamaSettings.cjs');
const gpuProbe = require('./gpuProbe.cjs');
const { fitWindowToScreen } = require('./windowFit.cjs');
const { missingLibraries, debianPackagesFor } = require('./companionLibraries.cjs');
const {
  AGENT_TOOLS,
  findAgentTask,
  buildToolChatBody,
  isToolsUnsupportedError,
  readToolCalls,
  describeToolAnswer,
  runAgentTask,
} = require('./agentTools.cjs');
const {
  normalizeUpdateChannel,
  isNightlyRelease,
  normalizeReleaseVersion,
  compareVersions,
  pickLatestRigmatchRelease,
  hasNewerRigmatchRelease,
  summarizeReleaseNotes,
} = require('./updates.cjs');
const {
  OLLAMA_FAMILY_TAG_LIMIT,
  escapeRegExp,
  decodeHtml,
  decodeURIComponentSafe,
  getPlainText,
  isValidOllamaName,
  isValidOllamaTag,
  extractOllamaNamespaceModels,
  parseSizeToGb,
  inferParamsFromTag,
  inferParamsFromModelName,
  sortOllamaFamilyRows,
  parseOllamaFamilyRows,
  parseOllamaFamilyFacts,
  ollamaCapabilitiesFor,
  applyCapabilitySnapshot,
  catalogSizesInGiB,
} = require('./ollamaCatalog.cjs');
const { summarizeMemory, ollamaModelsDir, parseNvidiaSmiHeader, pickModelsFilesystem, resolveGpuPool, resolveModelsDir } = require('./systemProfile.cjs');
const { createComfyBridge } = require('./comfy.cjs');
const { hasChatFormat } = require('./chatFormat.cjs');
const {
  lmStudioOrigin,
  lmStudioModelFromRest,
  LM_STUDIO_TOKEN_MESSAGE,
  lmStudioChatBody,
  lmStudioChatText,
  readLmStudioChat,
  toOpenAiToolMessages,
  toolReplyFromOpenAi,
  loadedInstanceIds,
} = require('./lmStudio.cjs');
const { probeEngineServers, askEngine, engineRunSummary, enginePorts } = require('./engineServer.cjs');
const { downloadModel, verifyComfyFolder } = require('./comfyModels.cjs');
const { locateComfyRoots } = require('./comfyLocate.cjs');
const { findComfyLaunchers, launchComfy } = require('./comfyLaunch.cjs');
const { createPullProgressTracker, normalizeByteCount, normalizePullProgressLine } = require('./pullProgress.cjs');
const { createSecretStore, createSecretHandlers } = require('./secretStore.cjs');

const OLLAMA_LOCAL_URL = 'http://127.0.0.1:11434';
const LM_STUDIO_LOCAL_URL = 'http://127.0.0.1:1234/v1';
/** ComfyUI's default port. Image generation runs here, not through Ollama. */
const COMFY_LOCAL_URL = 'http://127.0.0.1:8188';
// Both dependencies are hoisted function declarations, so they are defined by
// the time this runs despite appearing further down the file.
const comfyBridge = createComfyBridge({ fetchJson, assertLocalhostUrl });
/** In-flight model downloads, so a Stop can reach the right one. */
const activeModelDownloads = new Map();
const OLLAMA_LIBRARY_URL = 'https://ollama.com/library';
const OLLAMA_NAMESPACE_URL = 'https://ollama.com/x';
const OLLAMA_DOWNLOAD_URL = 'https://ollama.com/download';
const RIGMATCH_REPOSITORY_URL = app.isPackaged
  ? 'https://github.com/daveeuson/RigMatch'
  : (process.env.RIGMATCH_REPOSITORY_URL || 'https://github.com/daveeuson/RigMatch');
const RIGMATCH_RELEASES_URL = app.isPackaged
  ? `${RIGMATCH_REPOSITORY_URL}/releases`
  : (process.env.RIGMATCH_RELEASES_URL || `${RIGMATCH_REPOSITORY_URL}/releases`);
const RIGMATCH_RELEASES_API_URL = app.isPackaged
  ? 'https://api.github.com/repos/daveeuson/RigMatch/releases'
  : (process.env.RIGMATCH_RELEASES_API_URL || 'https://api.github.com/repos/daveeuson/RigMatch/releases');
const CUDA_TOOLKIT_URL = 'https://developer.nvidia.com/cuda-toolkit';
const CUDA_TOOLKIT_ARCHIVE_URL = 'https://developer.nvidia.com/cuda-toolkit-archive';
const CUDA_REDIST_INDEX_URL = 'https://developer.download.nvidia.com/compute/cuda/redist/';
const execFileAsync = promisify(execFile);

const ALLOWED_EXTERNAL_HOSTS = new Set([
  'ollama.com',
  'www.ollama.com',
  'github.com',
  'www.github.com',
  'api.github.com',
  'ai.google.dev',
  'buymeacoffee.com',
  'www.buymeacoffee.com',
  'amazon.com',
  'www.amazon.com',
  'developer.nvidia.com',
  'www.developer.nvidia.com',
  // "Get ComfyUI": the official download page, for the picture and video goals.
  'comfy.org',
  'www.comfy.org',
  // Cloud judge: "what's OpenRouter / get an API key" links in the run dialog.
  'openrouter.ai',
  'www.openrouter.ai',
  // Model licenses: the download consent dialog links each image and video
  // model's Hugging Face page, which is where its license is stated.
  'huggingface.co',
  // Scorecard sharing: the social compose intents opened from the share modal.
  // Every host used by ShareScorecard.tsx must be listed here or the button is
  // silently dead. tests/shareLinks.test.mjs cross-checks the two.
  'twitter.com',
  'linkedin.com',
  'www.linkedin.com',
  'x.com',
  'reddit.com',
  'www.reddit.com',
  'bsky.app',
  // The scoreboard's public board (scoreboard.cjs BOARD_PAGE_URL), from "See the board".
  'daveeuson.github.io',
]);

function openExternalSafe(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    console.warn('[external] refused unparseable url');
    return;
  }
  if (parsed.protocol !== 'https:') {
    console.warn(`[external] refused non-https url (${parsed.protocol})`);
    return;
  }
  const host = parsed.hostname.toLowerCase();
  if (!ALLOWED_EXTERNAL_HOSTS.has(host)) {
    // Refusing is correct; refusing without a word is not. The LinkedIn share
    // button was dead and left nothing in the log to explain why.
    console.warn(`[external] refused ${host}: not in ALLOWED_EXTERNAL_HOSTS`);
    return;
  }
  shell.openExternal(url);
}
let latestCudaCache = null;
let latestCudaCacheAt = 0;
const APP_USER_AGENT = `RigMatch/${app.getVersion()}`;
// 11435 in every real build; RigMatch Chat looks for it there. The override
// exists so an automated check can run its own instance beside a RigMatch the
// user is already using, instead of silently losing the bind and then reading
// the other instance's answers — which is how this port collision was found.
const SCORES_SERVER_PORT = Number(process.env.RIGMATCH_BRIDGE_PORT) || 11435;
const BENCHMARK_REPEATS = 3; // median of 3 timed runs per prompt for a steadier speed score
const BENCHMARK_TIMEOUT_MS = 120000;
const BENCHMARK_KEEP_ALIVE = '10m';
// Measured: an unload request returns in ~107ms but the card is not free until
// ~485ms. A big model on a slow card took longer than 3s, and the next speed
// test tier then found it still loaded and blamed another program, so this
// waits up to 15s, as the command line does (cli/measure.ts). It stops waiting
// as soon as the card is free.
const UNLOAD_SETTLE_TIMEOUT_MS = 15000;
const BENCHMARK_GENERATE_OPTIONS = Object.freeze({
  temperature: 0,
  seed: 1,
  num_predict: 300,
  num_ctx: 2048,
});
/**
 * The answer allowance for the running test: 300 tokens, as every show asks,
 * unless a scripted run asks for more (request.answerTokens, 64 to 2,000) so
 * a long answer is judged whole. The Ajax report does: at 300, six of the
 * stock model's ten "harmless but edgy" answers were cut off, and a judge
 * marked them incomplete. The context grows with it, so the question and the
 * whole answer still fit. The app never sets it.
 *
 * With "each model's own settings" (modelSettings.cjs) temperature is left to
 * the model; the seed, the context and the allowance stay the same.
 */
function benchmarkGenerateOptions() {
  const tokens = activeBenchmark?.answerTokens;
  const fixed = !tokens ? BENCHMARK_GENERATE_OPTIONS
    : { ...BENCHMARK_GENERATE_OPTIONS, num_predict: tokens, num_ctx: Math.max(BENCHMARK_GENERATE_OPTIONS.num_ctx, tokens + 1024) };
  return answerOptions(fixed, activeBenchmark?.sampling);
}
const BENCHMARK_WARMUP_OPTIONS = Object.freeze({
  temperature: 0,
  seed: 1,
  num_predict: 8,
  num_ctx: 2048,
});
const LOG_LIMIT = 250;
const OLLAMA_CATALOG_CACHE_MS = 1000 * 60 * 10;
const OLLAMA_LIBRARY_FAMILY_LIMIT = 96;
const OLLAMA_LIBRARY_DETAIL_LIMIT = 56;
const OLLAMA_LIBRARY_MODEL_LIMIT = 260;
const OLLAMA_DETAIL_CONCURRENCY = 8;
const JSON_RESPONSE_MAX_BYTES = 8 * 1024 * 1024;
const CPU_LOAD_SAMPLE_MS = 750;
let ollamaCatalogCache = null;
let ollamaCatalogCacheAt = 0;

// Sizes as ollama.com lists them, in decimal GB; catalogModels converts them.
const curatedCatalog = [
  // The families Simple Mode recommends (src/lib/beginnerPicks.ts), so a
  // newcomer gets them even when ollama.com's library page cannot be read.
  catalogEntry('gemma4', 'e2b', 4.6, 'E2B', 'Lightweight'),
  catalogEntry('gemma4', 'e4b', 6.6, 'E4B', 'Balanced'),
  catalogEntry('gemma4', '12b', 8, '12B', 'Quality'),
  catalogEntry('gemma4', '26b', 19, '26B', 'MoE'),
  catalogEntry('qwen3.5', '0.8b', 1.3, '0.8B', 'Lightweight'),
  catalogEntry('qwen3.5', '2b', 2.7, '2B', 'Lightweight'),
  catalogEntry('qwen3.5', '4b', 3.3, '4B', 'Balanced'),
  catalogEntry('qwen3.5', '9b', 6.6, '9B', 'Quality'),
  catalogEntry('qwen3.5', '27b', 17, '27B', 'Heavyweight'),
  catalogEntry('ministral-3', '3b', 3, '3B', 'Lightweight'),
  catalogEntry('ministral-3', '8b', 6, '8B', 'Balanced'),
  catalogEntry('ministral-3', '14b', 9.1, '14B', 'Quality'),
  catalogEntry('granite4.2', '3b', 2.2, '3B', 'Enterprise'),
  catalogEntry('granite4.2', '8b', 5.3, '8B', 'Enterprise'),
  catalogEntry('gpt-oss', '20b', 14, '20B', 'Quality'),
  catalogEntry('olmo-3', '7b', 4.5, '7B', 'Balanced'),
  catalogEntry('nemotron-3-nano', '4b', 2.8, '4B', 'Lightweight'),
  catalogEntry('qwen3-coder', '30b', 19, '30B', 'Coding'),
  catalogEntry('devstral-small-2', '24b', 15, '24B', 'Coding'),
  catalogEntry('qwen3-vl', '4b', 3.3, '4B', 'Vision'),
  catalogEntry('qwen3-vl', '8b', 6.2, '8B', 'Vision'),
  catalogEntry('llama3.2', '1b', 1.3, '1B', 'Lightweight'),
  catalogEntry('llama3.2', '3b', 2.0, '3B', 'Balanced'),
  catalogEntry('llama3.2-vision', '11b', 7.9, '11B', 'Vision'),
  catalogEntry('llama3.2-vision', '90b', 55, '90B', 'Vision'),
  catalogEntry('llama3.1', '8b', 4.9, '8B', 'Quality'),
  catalogEntry('llama3.1', '70b', 43, '70B', 'Heavyweight'),
  catalogEntry('llama3', '8b', 4.7, '8B', 'Quality'),
  catalogEntry('llama3', '70b', 40, '70B', 'Heavyweight'),
  catalogEntry('llama2', '7b', 3.8, '7B', 'Classic'),
  catalogEntry('llama2', '13b', 7.3, '13B', 'Classic'),
  catalogEntry('llama2', '70b', 39, '70B', 'Heavyweight'),
  catalogEntry('codellama', '7b', 3.8, '7B', 'Coding'),
  catalogEntry('codellama', '13b', 7.3, '13B', 'Coding'),
  catalogEntry('codellama', '34b', 19, '34B', 'Coding'),
  catalogEntry('codellama', '70b', 39, '70B', 'Coding'),
  catalogEntry('qwen3', '0.6b', 0.5, '0.6B', 'Lightweight'),
  catalogEntry('qwen3', '1.7b', 1.4, '1.7B', 'Lightweight'),
  catalogEntry('qwen3', '4b', 2.6, '4B', 'Balanced'),
  catalogEntry('qwen3', '8b', 5.2, '8B', 'Quality'),
  catalogEntry('qwen3', '14b', 9.3, '14B', 'Quality'),
  catalogEntry('qwen3', '30b-a3b', 18, '30B', 'MoE'),
  catalogEntry('qwen3', '32b', 20, '32B', 'Heavyweight'),
  catalogEntry('qwen3', '235b-a22b', 142, '235B', 'MoE'),
  catalogEntry('qwen2.5', '0.5b', 0.4, '0.5B', 'Lightweight'),
  catalogEntry('qwen2.5', '1.5b', 1.0, '1.5B', 'Lightweight'),
  catalogEntry('qwen2.5', '3b', 2.2, '3B', 'Balanced'),
  catalogEntry('qwen2.5', '7b', 4.7, '7B', 'Quality'),
  catalogEntry('qwen2.5', '14b', 9.0, '14B', 'Quality'),
  catalogEntry('qwen2.5', '32b', 20, '32B', 'Heavyweight'),
  catalogEntry('qwen2.5', '72b', 47, '72B', 'Heavyweight'),
  catalogEntry('qwen2.5-coder', '0.5b', 0.4, '0.5B', 'Coding'),
  catalogEntry('qwen2.5-coder', '1.5b', 1.0, '1.5B', 'Coding'),
  catalogEntry('qwen2.5-coder', '3b', 2.0, '3B', 'Coding'),
  catalogEntry('qwen2.5-coder', '7b', 4.7, '7B', 'Coding'),
  catalogEntry('qwen2.5-coder', '14b', 9.0, '14B', 'Coding'),
  catalogEntry('qwen2.5-coder', '32b', 20, '32B', 'Coding'),
  catalogEntry('mistral', '7b', 4.1, '7B', 'Quality'),
  catalogEntry('mistral-nemo', '12b', 7.1, '12B', 'Quality'),
  catalogEntry('mistral-small', '22b', 13, '22B', 'Quality'),
  catalogEntry('mixtral', '8x7b', 26, '47B', 'MoE'),
  catalogEntry('mixtral', '8x22b', 80, '141B', 'MoE'),
  catalogEntry('devstral', 'latest', 14, '24B', 'Coding'),
  catalogEntry('gemma3', '1b', 0.8, '1B', 'Lightweight'),
  catalogEntry('gemma3', '4b', 3.3, '4B', 'Balanced'),
  catalogEntry('gemma3', '12b', 8.1, '12B', 'Quality'),
  catalogEntry('gemma3', '27b', 17, '27B', 'Heavyweight'),
  catalogEntry('gemma2', '2b', 1.6, '2B', 'Lightweight'),
  catalogEntry('gemma2', '9b', 5.4, '9B', 'Quality'),
  catalogEntry('gemma2', '27b', 16, '27B', 'Heavyweight'),
  catalogEntry('codegemma', '2b', 1.6, '2B', 'Coding'),
  catalogEntry('codegemma', '7b', 5.0, '7B', 'Coding'),
  catalogEntry('phi4', 'latest', 9.1, '14B', 'Quality'),
  catalogEntry('phi4-mini', 'latest', 2.5, '3.8B', 'Lightweight'),
  catalogEntry('phi3.5', 'latest', 2.2, '3.8B', 'Balanced'),
  // ollama.com lists mini only under 3.8b (2.2 GB), so the snapshot never
  // corrects this one; 2.3 made the list say 2.1 GB beside a 2.0 "Start here".
  catalogEntry('phi3', 'mini', 2.2, '3.8B', 'Balanced'),
  catalogEntry('phi3', 'medium', 7.9, '14B', 'Quality'),
  catalogEntry('deepseek-r1', '1.5b', 1.1, '1.5B', 'Reasoning'),
  catalogEntry('deepseek-r1', '7b', 4.7, '7B', 'Reasoning'),
  catalogEntry('deepseek-r1', '8b', 5.2, '8B', 'Reasoning'),
  catalogEntry('deepseek-r1', '14b', 9.0, '14B', 'Reasoning'),
  catalogEntry('deepseek-r1', '32b', 20, '32B', 'Reasoning'),
  catalogEntry('deepseek-r1', '70b', 43, '70B', 'Reasoning'),
  catalogEntry('deepseek-coder-v2', '16b', 8.9, '16B', 'Coding'),
  catalogEntry('deepseek-coder', '1.3b', 0.8, '1.3B', 'Coding'),
  catalogEntry('deepseek-coder', '6.7b', 3.8, '6.7B', 'Coding'),
  catalogEntry('deepseek-coder', '33b', 19, '33B', 'Coding'),
  catalogEntry('starcoder2', '3b', 1.7, '3B', 'Coding'),
  catalogEntry('starcoder2', '7b', 4.0, '7B', 'Coding'),
  catalogEntry('starcoder2', '15b', 8.8, '15B', 'Coding'),
  catalogEntry('granite3.3', '2b', 1.5, '2B', 'Enterprise'),
  catalogEntry('granite3.3', '8b', 5.0, '8B', 'Enterprise'),
  catalogEntry('granite3.2', '2b', 1.5, '2B', 'Enterprise'),
  catalogEntry('granite3.2', '8b', 5.0, '8B', 'Enterprise'),
  catalogEntry('granite-code', '3b', 2.0, '3B', 'Coding'),
  catalogEntry('granite-code', '8b', 4.6, '8B', 'Coding'),
  catalogEntry('granite-code', '20b', 12, '20B', 'Coding'),
  catalogEntry('llava', '7b', 4.5, '7B', 'Vision'),
  catalogEntry('llava', '13b', 8.0, '13B', 'Vision'),
  catalogEntry('llava', '34b', 20, '34B', 'Vision'),
  catalogEntry('bakllava', 'latest', 4.7, '7B', 'Vision'),
  catalogEntry('moondream', 'latest', 1.7, '1.8B', 'Vision'),
  catalogEntry('minicpm-v', 'latest', 5.5, '8B', 'Vision'),
  catalogEntry('tinyllama', 'latest', 0.6, '1.1B', 'Lightweight'),
  catalogEntry('smollm2', '135m', 0.1, '135M', 'Lightweight'),
  catalogEntry('smollm2', '360m', 0.3, '360M', 'Lightweight'),
  catalogEntry('smollm2', '1.7b', 1.1, '1.7B', 'Lightweight'),
  catalogEntry('smallthinker', 'latest', 1.2, '3B', 'Reasoning'),
  catalogEntry('neural-chat', 'latest', 4.1, '7B', 'Chat'),
  catalogEntry('starling-lm', 'latest', 4.1, '7B', 'Chat'),
  catalogEntry('orca-mini', '3b', 1.9, '3B', 'Chat'),
  catalogEntry('orca-mini', '7b', 3.8, '7B', 'Chat'),
  catalogEntry('orca-mini', '13b', 7.4, '13B', 'Chat'),
  catalogEntry('vicuna', '7b', 3.8, '7B', 'Chat'),
  catalogEntry('vicuna', '13b', 7.4, '13B', 'Chat'),
  catalogEntry('zephyr', 'latest', 4.1, '7B', 'Chat'),
  catalogEntry('openhermes', 'latest', 4.1, '7B', 'Chat'),
  catalogEntry('nous-hermes2', 'latest', 4.1, '7B', 'Chat'),
  catalogEntry('dolphin-mistral', 'latest', 4.1, '7B', 'Chat'),
  catalogEntry('dolphin-llama3', 'latest', 4.7, '8B', 'Chat'),
  catalogEntry('dolphin-mixtral', 'latest', 26, '47B', 'MoE'),
  catalogEntry('yi', '6b', 3.5, '6B', 'Chat'),
  catalogEntry('yi', '9b', 5.4, '9B', 'Chat'),
  catalogEntry('yi', '34b', 19, '34B', 'Heavyweight'),
  catalogEntry('command-r', 'latest', 20, '35B', 'Chat'),
  catalogEntry('command-r-plus', 'latest', 59, '104B', 'Heavyweight'),
  catalogEntry('aya', 'latest', 4.8, '8B', 'Multilingual'),
  catalogEntry('solar', 'latest', 6.1, '10.7B', 'Chat'),
  catalogEntry('falcon', '7b', 4.2, '7B', 'Chat'),
  catalogEntry('falcon', '40b', 23, '40B', 'Heavyweight'),
  catalogEntry('falcon2', 'latest', 6.4, '11B', 'Chat'),
  catalogEntry('wizardlm2', '7b', 4.1, '7B', 'Chat'),
  catalogEntry('wizardlm2', '8x22b', 80, '141B', 'MoE'),
  catalogEntry('mistral-openorca', 'latest', 4.1, '7B', 'Chat'),
  catalogEntry('stablelm2', 'latest', 1.6, '1.6B', 'Lightweight'),
  // Ollama's "x/" namespace: image-generation models, kept as a static
  // fallback since they live outside /library and a live scrape can fail.
  catalogEntry('x/flux2-klein', 'latest', 5.7, '4B', 'Image Gen'),
  catalogEntry('x/z-image-turbo', 'latest', 13, '6B', 'Image Gen'),
];

function catalogEntry(name, tag, sizeGb, params, pack) {
  return { name, tag, sizeGb, params, pack };
}

function isDev() {
  return !app.isPackaged && process.env.RIGMATCH_FORCE_BUILT_RENDERER !== '1';
}

if (process.platform === 'linux' && isDev() && process.env.RIGMATCH_ENABLE_GPU !== '1') {
  app.commandLine.appendSwitch('no-sandbox');
  app.commandLine.appendSwitch('disable-gpu');
  app.disableHardwareAcceleration();
}

function createWindow() {
  // Sized to the screen it opens on, with a floor that bends for small ones:
  // see windowFit.cjs.
  const fit = fitWindowToScreen(screen.getPrimaryDisplay().workAreaSize);
  const win = new BrowserWindow({
    width: fit.width,
    height: fit.height,
    // A minimum is a promise that the window can always fit on the screen, and
    // 1280x820 could not keep it. Measured on a Jetson with a 1280x720 display:
    // Electron clamped the window down to the minimum and produced 1308x886 —
    // minWidth plus borders, minHeight plus decorations — so it opened 166px
    // taller than the screen. Everything below the fold, which is the whole
    // ticker including the button that launches RigMatch Chat, was unreachable.
    // The window manager refused to resize or move it, because no legal size
    // existed. That also rules out 1366x768, the commodity laptop panel for a
    // decade, and 1280x800.
    //
    // The layout was never the problem: checked at 1280x820 down to 1024x650,
    // the nav rail clips nothing, there is no sideways overflow, and the ticker
    // simply falls below the fold and is reached by scrolling. So the floor is
    // set from what real screens leave once the OS takes its share, and the
    // visual smoke now holds this exact size. On a screen too small for even
    // that, the floor drops to what the screen can hold.
    minWidth: fit.minWidth,
    minHeight: fit.minHeight,
    backgroundColor: '#080b0d',
    title: 'RigMatch',
    icon: getWindowIconPath(),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // Dates and numbers follow the computer's regional format. The page's
      // own default comes from the one language pack shipped (en-US), so a
      // German PC showed US dates; the OS setting does not depend on packs.
      // RIGMATCH_FORMAT_LOCALE sets another one, to check a format without
      // changing Windows. See src/lib/formatLocale.ts.
      additionalArguments: [`--rigmatch-format-locale=${process.env.RIGMATCH_FORMAT_LOCALE || app.getSystemLocale()}`],
    },
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternalSafe(url);
    return { action: 'deny' };
  });

  // setWindowOpenHandler covers window.open and target="_blank". It does not
  // cover the window navigating itself — location.href, or a plain <a href>
  // with no target. Nothing in RigMatch does that today (no innerHTML anywhere,
  // and every external anchor carries target="_blank"), so this guard has no
  // current trigger. It is here so that stays true: a renderer that navigated
  // away would carry the preload with it, handing the exposed API to whatever
  // it landed on. Anything that is not the app itself is refused and, if it is
  // a legitimate outbound link, opened in the real browser instead.
  // In dev the renderer is http://127.0.0.1:5173; packaged it is a file: URL
  // under dist/. Every file: URL has origin "null", so origins cannot tell the
  // app's own files from any other file on the disk — the packaged case has to
  // be decided on the path instead.
  const appRoot = path.join(__dirname, '..', 'dist');
  // The page that was making a Chat picture, clip or sound is gone.
  win.webContents.on('did-start-navigation', (details) => {
    if (details?.isMainFrame && !details.isSameDocument) failRunningJobs('RigMatch reloaded before it finished. Ask again.');
  });
  win.webContents.on('render-process-gone', () => failRunningJobs('RigMatch stopped before it finished. Ask again.'));
  win.webContents.on('will-navigate', (event, url) => {
    let allowed = false;
    try {
      const target = new URL(url);
      if (target.protocol === 'file:') {
        const targetPath = path.normalize(fileURLToPath(target));
        // path.relative escaping upward means it is outside dist/.
        const rel = path.relative(appRoot, targetPath);
        allowed = Boolean(rel) && !rel.startsWith('..') && !path.isAbsolute(rel);
      } else {
        allowed = target.origin === new URL(win.webContents.getURL()).origin;
      }
    } catch { allowed = false; }
    if (allowed) return;
    event.preventDefault();
    console.warn(`[navigation] refused in-window navigation to ${url.slice(0, 120)}`);
    openExternalSafe(url);
  });

  // Which permissions, and for whom: security.permissionRefusal.
  const isTrustedUrl = (url) => security.isTrustedRendererUrl(url, {
    isDev: isDev(),
    packagedIndexPath: path.join(__dirname, '..', 'dist', 'index.html'),
  });
  const decide = (permission, details = {}) => {
    const refusal = security.permissionRefusal(permission, details, { isTrustedUrl });
    if (refusal) console.warn(`[permissions] refused "${permission}": ${refusal}`);
    return !refusal;
  };
  win.webContents.session.setPermissionRequestHandler((_contents, permission, callback, details) => {
    callback(decide(permission, details));
  });
  // The request handler covers prompts; the check handler covers the synchronous
  // queries a page can make without prompting. Both are needed, or a permission
  // denied at the prompt still reads as "granted" when queried.
  win.webContents.session.setPermissionCheckHandler((_contents, permission, _origin, details) => decide(permission, details));
  // WebRTC is the one way out the preview CSP cannot close: a model-written
  // App Builder preview sent UDP to a STUN address while the dialog said the
  // network was blocked. RigMatch's own page never uses WebRTC, so no frame in
  // this window may send UDP outside a proxy, frames nested inside a preview
  // included. The preview wrapper also takes RTCPeerConnection away
  // (labPreview.ts). Left open: a srcdoc frame the preview makes gets a fresh
  // RTCPeerConnection and can still reach a TURN server over TCP. Electron 42
  // has no switch that turns WebRTC off, ignores CSP's webrtc 'block', and
  // fires no will-frame-navigate for about:srcdoc.
  win.webContents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');

  if (isDev()) {
    win.loadURL('http://127.0.0.1:5173');
  } else {
    win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }
  win.on('close', (event) => {
    if (closeApprovedWindowIds.has(win.id)) return;
    if (win.webContents.isDestroyed()) return;

    event.preventDefault();

    if (closePromptPendingWindowIds.has(win.id)) {
      // Asked again after a crash, or long after the prompt went up: nobody is
      // going to answer it. Without this a hung renderer left the window
      // unclosable, and the process had to be killed.
      const askedAt = closePromptStartedAt.get(win.id) ?? 0;
      if (win.webContents.isCrashed() || Date.now() - askedAt > 15000) {
        closeApprovedWindowIds.add(win.id);
        win.close();
        return;
      }
      win.focus();
      return;
    }

    closePromptPendingWindowIds.add(win.id);
    closePromptStartedAt.set(win.id, Date.now());
    win.webContents.send('app:closeRequested');
  });

  win.on('closed', () => {
    closeApprovedWindowIds.delete(win.id);
    closePromptPendingWindowIds.delete(win.id);
    closePromptStartedAt.delete(win.id);
  });

  setupAutoUpdater();
}

/**
 * A Windows copy unpacked from the .zip, not installed. The installer leaves
 * its uninstaller beside RigMatch.exe; the zip has none. Updating a zip copy
 * in place installed the setup build beside it, under Programs, and the zip
 * copy then offered the same update at every launch. It is sent to the
 * download page for the new .zip instead.
 */
function isWindowsZipCopy() {
  if (process.platform !== 'win32' || !app.isPackaged) return false;
  return !fsSync.existsSync(path.join(path.dirname(process.execPath), 'Uninstall RigMatch.exe'));
}

let autoUpdaterWired = false;
function setupAutoUpdater() {
  // autoUpdater is a module singleton — wire its listeners exactly once. Binding
  // them per-window (createWindow re-runs on macOS `activate`) leaked a fresh set
  // of 6 listeners each time, all pinned to stale windows. `send` resolves the
  // current window at emit time instead of capturing one.
  if (!app.isPackaged || autoUpdaterWired || isWindowsZipCopy()) return;
  autoUpdaterWired = true;
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;
  const send = (payload) => {
    const win = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed());
    if (win) win.webContents.send('updater:status', payload);
  };
  autoUpdater.on('checking-for-update', () => send({ phase: 'checking' }));
  autoUpdater.on('update-available', (info) => send({ phase: 'available', version: info.version }));
  autoUpdater.on('update-not-available', () => send({ phase: 'not-available' }));
  autoUpdater.on('download-progress', (p) => send({ phase: 'downloading', percent: Math.round(p.percent) }));
  autoUpdater.on('update-downloaded', (info) => send({ phase: 'downloaded', version: info.version }));
  autoUpdater.on('error', (err) => send({ phase: 'error', error: err.message }));
}

function getWindowIconPath() {
  return isDev()
    ? path.join(__dirname, '..', 'public', 'rigmatch-brand-icon.png')
    : path.join(__dirname, '..', 'dist', 'rigmatch-brand-icon.png');
}

// ── Scores bridge server ──────────────────────────────────────────────────────
// Serves scores + chosen model as JSON on localhost:11435 so RigMatch Chat
// can read them without requiring a shared filesystem or IPC protocol.

// Only the Tauri WebView origins may read the bridge — blocks any browser tab
// from fetching this endpoint via a wildcard CORS grant.
const BRIDGE_ALLOWED_ORIGINS = new Set([
  'http://127.0.0.1:1420',  // Tauri dev server
  'tauri://localhost',        // Tauri production WebView
]);

const SCORES_MAX_ENTRIES = 500;   // N-07: reject oversized payloads from renderer
let benchmarkRunning = false;     // N-06: single-benchmark mutex
let activeBenchmark = null;       // authoritative running state mirrored to the renderer
// RigScore's speed test (rigScoreRunner.cjs): { progressId, abort, finished }
// while one tier runs. Never beside a show: both would share the card. The
// context check (enduranceRunner.cjs) takes the same slot, so it is never
// beside a show or a speed test either, and Stop and quit end it the same way.
let activeRigScore = null;
let lastLogClearAt = 0;           // N-03: rate-limit log clearing
const activePullControllers = new Map(); // keyed by progressId for safe per-download cancellation
let catalogFetchPromise = null;   // dedup concurrent catalog fetches
let ollamaInstallController = null;
let lastDownloadedOllamaInstallerPath = null;
const closeApprovedWindowIds = new Set();
const closePromptPendingWindowIds = new Set();
const closePromptStartedAt = new Map();

let latestScores = {};
let latestChosen = null;
let latestCapabilities = {};
let latestImageMaker = { ready: false, checkpoint: null };
/** What a clip or a sound would be made with for Chat, and whether it can be. */
let latestVideoMaker = { ready: false, model: null, seconds: null };
let latestAudioMaker = { ready: false, model: null };
/** RigMatch's crowned model for each thing Chat does with a chat model: chat, code, reading, listening. */
let latestPicks = {};

const { generationKind, mimeForFile, savePlan, testRequest } = require('./bridgeMedia.cjs');

/**
 * Pictures, clips and sounds asked for by RigMatch Chat, keyed by job id.
 *
 * The companion cannot drive ComfyUI itself and should not learn how: the
 * transport, the graph, the checkpoint filtering and the abort path all exist
 * here already, tested, and a second implementation in Rust would be a second
 * thing to keep correct. So the companion asks, and this runs it.
 *
 * The work is done by the renderer rather than in this process, because that is
 * where the graph is built — the same path the app's own chat uses, rather than
 * a parallel one that could drift from it.
 */
const generationJobs = new Map();
const GENERATION_JOB_LIMIT = 20;

function rememberJob(id, patch) {
  const existing = generationJobs.get(id) ?? {};
  generationJobs.set(id, { ...existing, ...patch });
  // Oldest out first: a long session should not accumulate finished jobs, and
  // each one holds a file path rather than an image, so this is a small map.
  while (generationJobs.size > GENERATION_JOB_LIMIT) {
    generationJobs.delete(generationJobs.keys().next().value);
  }
}

/**
 * Every job still running fails with this reason. The page makes them, so a
 * reload (Ctrl+R works in a packaged build) or a crashed page left them
 * "running" until Chat gave up on them hours later.
 */
function failRunningJobs(reason) {
  for (const [id, job] of generationJobs) {
    if (job.status === 'running') rememberJob(id, { status: 'failed', error: reason, finishedAt: Date.now() });
  }
}

// A Host header that is not loopback means the request did not come from
// something addressing this machine as this machine — the signature of DNS
// rebinding, where a page on attacker.example resolves to 127.0.0.1 and then
// talks to whatever is listening. The socket is bound to 127.0.0.1, so the
// packet is local either way; what the Host tells us is how the *client*
// believes it got here, and only loopback names are legitimate.
function hostIsLoopback(hostHeader) {
  if (!hostHeader) return false;
  // Strip the port, and the brackets IPv6 literals arrive in.
  const host = String(hostHeader).replace(/:\d+$/, '').replace(/^\[|\]$/g, '').toLowerCase();
  return host === '127.0.0.1' || host === 'localhost' || host === '::1';
}

const scoresServer = http.createServer((req, res) => {
  const origin = req.headers.origin;

  // Checked before anything else, and for every method: a rebound name never
  // reaches a route.
  if (!hostIsLoopback(req.headers.host)) {
    res.statusCode = 403;
    res.end();
    return;
  }

  // A present-but-wrong Origin is always refused.
  if (origin && !BRIDGE_ALLOWED_ORIGINS.has(origin)) {
    res.statusCode = 403;
    res.end();
    return;
  }

  // An *absent* Origin used to pass, because `origin && ...` only tests the
  // header when it is there. That was not a deliberate allowance — the comment
  // here claimed the allowlist was the whole boundary, and for anything that
  // sends no Origin it was not a boundary at all. Anything on this machine
  // could read the scores and, worse, start work.
  //
  // POST is the half that does something, so POST now requires a real Origin.
  // GET stays lenient on purpose: the companion's own scores call sends no
  // Origin, so refusing would break every already-installed copy of RigMatch
  // Chat against a freshly updated RigMatch. What GET exposes is a model list
  // and scores, to a process already running as this user; the Host check above
  // is what keeps a web page out of it.
  if (req.method === 'POST' && !origin) {
    res.statusCode = 403;
    res.end(JSON.stringify({ error: 'Generation requires a request from RigMatch Chat.' }));
    return;
  }
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }

  // POST is a cross-origin request the browser preflights, so this has to answer
  // OPTIONS or the companion never gets to send it.
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.statusCode = 204;
    res.end();
    return;
  }

  // A path such as //[ does not parse, and thrown here it was an uncaught
  // exception in the main process: Electron's error dialog from one request.
  let url;
  try {
    url = new URL(req.url || '/', `http://127.0.0.1:${SCORES_SERVER_PORT}`);
  } catch {
    res.statusCode = 400;
    res.end();
    return;
  }

  if (req.method === 'POST' && url.pathname === '/generate') {
    handleGenerateRequest(req, res);
    return;
  }

  // Chat asking RigMatch to test a model, rather than use it. The renderer owns
  // every test, so this asks and waits for its word: what comes back is whether
  // the test started, which is the only part Chat can act on.
  if (req.method === 'POST' && url.pathname === '/test') {
    handleTestRequest(req, res);
    return;
  }

  // Chat asking to stop something it started. The renderer holds the work, so
  // this passes the word on, and the job reports how it ended as any other does.
  const stopping = req.method === 'POST' ? /^\/generate\/([^/]+)\/stop$/.exec(url.pathname) : null;
  if (stopping) {
    res.setHeader('Content-Type', 'application/json');
    const job = generationJobs.get(stopping[1]);
    if (!job) {
      res.statusCode = 404;
      res.end(JSON.stringify({ error: 'No such generation.' }));
      return;
    }
    const win = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed());
    if (job.status === 'running') win?.webContents.send('bridge:generateStop', { id: stopping[1] });
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  // What was made, for the companion to show or play: /image for any Chat,
  // /media for one that also asks for clips and sounds.
  //
  // Served from here rather than read by the companion: RigMatch wrote the
  // file and knows where its own folder is, so a chat app never needs a
  // "turn any path into base64" command — which is a file-read primitive
  // however carefully it is guarded.
  const served = req.method === 'GET' ? /^\/generate\/([^/]+)\/(?:image|media)$/.exec(url.pathname) : null;
  if (served) {
    const job = generationJobs.get(served[1]);
    if (!job?.file) {
      res.statusCode = 404;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ error: 'Nothing was made for that job.' }));
      return;
    }
    fs.readFile(job.file)
      .then((bytes) => {
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ dataUrl: `data:${mimeForFile(job.file)};base64,${bytes.toString('base64')}` }));
      })
      .catch(() => {
        res.statusCode = 410;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ error: 'The file has been moved or deleted.' }));
      });
    return;
  }

  if (req.method === 'GET' && url.pathname.startsWith('/generate/')) {
    const job = generationJobs.get(url.pathname.slice('/generate/'.length));
    res.setHeader('Content-Type', 'application/json');
    if (!job) {
      res.statusCode = 404;
      res.end(JSON.stringify({ error: 'No such generation.' }));
      return;
    }
    res.end(JSON.stringify(job));
    return;
  }

  if (req.method !== 'GET') {
    res.statusCode = 405;
    res.end();
    return;
  }

  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({
    scores: latestScores,
    chosen: latestChosen,
    capabilities: latestCapabilities,
    imageMaker: latestImageMaker,
    videoMaker: latestVideoMaker,
    audioMaker: latestAudioMaker,
    picks: latestPicks,
  }));
});

function handleGenerateRequest(req, res) {
  let body = '';
  let size = 0;
  let tooBig = false;
  req.on('data', (chunk) => {
    size += chunk.length;
    // A prompt is a sentence. Anything larger is not one, and is not kept.
    // It is still read to the end, so the answer is "too long": dropping the
    // connection made Chat say RigMatch was not running. Past a megabyte it is
    // not a prompt at all, and reading stops.
    if (size > 8192) {
      tooBig = true;
      body = '';
      if (size > 1_048_576) req.destroy();
      return;
    }
    body += chunk;
  });
  req.on('end', () => {
    res.setHeader('Content-Type', 'application/json');
    if (tooBig) {
      res.statusCode = 413;
      res.end(JSON.stringify({ error: 'That description is too long for RigMatch to make. Keep it under 8,000 characters.' }));
      return;
    }

    let prompt = '';
    let kind = null;
    // Which model to make it with, out of the list RigMatch sent Chat. The
    // renderer refuses a key it never offered, so this only has to be a string.
    let model = null;
    try {
      const request = JSON.parse(body || '{}');
      prompt = String(request.prompt ?? '').trim();
      kind = generationKind(request.kind);
      if (typeof request.model === 'string' && request.model.length <= 200) model = request.model;
    } catch { /* handled below */ }
    if (!prompt) {
      res.statusCode = 400;
      res.end(JSON.stringify({ error: 'A prompt is required.' }));
      return;
    }
    if (!kind) {
      res.statusCode = 400;
      res.end(JSON.stringify({ error: 'RigMatch can make a picture, a video or audio, and nothing else.' }));
      return;
    }

    const win = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed());
    if (!win) {
      // Said plainly rather than left to time out: the companion can be open
      // while RigMatch is not, and "no window" is a different problem from
      // "ComfyUI is busy".
      res.statusCode = 503;
      res.end(JSON.stringify({ error: 'RigMatch is not running, so it cannot generate anything.' }));
      return;
    }

    const id = `gen-${Date.now()}-${Math.round(process.hrtime()[1] / 1000)}`;
    rememberJob(id, { id, status: 'running', kind, prompt, model, startedAt: Date.now() });
    win.webContents.send('bridge:generateRequest', { id, prompt, kind, model });
    res.statusCode = 202;
    res.end(JSON.stringify({ id }));
  });
}

/** Tests Chat asked for and the renderer has not answered yet, by id. */
const pendingTests = new Map();

function handleTestRequest(req, res) {
  let body = '';
  let tooBig = false;
  req.on('data', (chunk) => {
    body += chunk;
    if (body.length > 4096) { tooBig = true; req.destroy(); }
  });
  req.on('end', () => {
    res.setHeader('Content-Type', 'application/json');
    if (tooBig) {
      res.statusCode = 413;
      res.end(JSON.stringify({ error: 'Request too long.' }));
      return;
    }
    let asked = null;
    try {
      // A chat model, or one of the three makers. RigMatch tests each its own way.
      asked = testRequest(JSON.parse(body || '{}'));
    } catch { /* handled below */ }
    if (!asked) {
      res.statusCode = 400;
      res.end(JSON.stringify({ error: 'Name a model and what to test: chat, code, app, reading, listening, image, video or audio.' }));
      return;
    }

    const win = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed());
    if (!win) {
      res.statusCode = 503;
      res.end(JSON.stringify({ error: 'RigMatch is not running, so it cannot test anything.' }));
      return;
    }

    const id = `test-${Date.now()}-${Math.round(process.hrtime()[1] / 1000)}`;
    // A test can run for half an hour; what this waits for is the renderer
    // saying it began, which takes a moment or never comes.
    const timer = setTimeout(() => {
      if (!pendingTests.delete(id)) return;
      res.statusCode = 504;
      res.end(JSON.stringify({ error: 'RigMatch did not answer. Is its window open?' }));
    }, 15000);
    pendingTests.set(id, (answer) => {
      clearTimeout(timer);
      if (answer?.started) {
        res.statusCode = 202;
        res.end(JSON.stringify({ started: true, message: answer.message ?? null }));
        return;
      }
      // RigMatch's own words: it knows whether ComfyUI is busy, the model is not
      // one it can test, or nothing is installed to test it with.
      res.statusCode = 409;
      res.end(JSON.stringify({ error: answer?.error ?? 'RigMatch could not start that test.' }));
    });
    win.webContents.send('bridge:testRequest', { id, ...asked });
  });
}

let bridgeOwned = false;

scoresServer.listen(SCORES_SERVER_PORT, '127.0.0.1', () => {
  bridgeOwned = true;
  console.log(`RigMatch scores bridge listening on port ${SCORES_SERVER_PORT}`);
});

scoresServer.on('error', (err) => {
  // Non-fatal for this window, but never silent. Another RigMatch owns the
  // bridge, which means RigMatch Chat is talking to *that* instance: its
  // scores, and its image generation. Say so, or the next person to debug
  // this reads capabilities from one process and stdout from another.
  bridgeOwned = false;
  const why = err && err.code === 'EADDRINUSE'
    ? `port ${SCORES_SERVER_PORT} already in use by another RigMatch`
    : String((err && err.message) || err);
  console.error(`RigMatch scores bridge unavailable: ${why}. RigMatch Chat will not reach this window.`);
});

// ── App Builder preview scheme ───────────────────────────────────────────────
// The preview used to be an <iframe srcdoc>. srcdoc is a "local scheme", and
// local schemes inherit the embedding page's CSP — RigMatch's own
// `script-src 'self'`. So the frame's permissive CSP was irrelevant: every
// inline script in a model-generated app was blocked outright, and "Play It"
// rendered markup that could never run. Serving the document from a real
// scheme stops that inheritance, and the response carries the same
// network-blocking CSP the frame used to declare for itself.
//
// This does not widen what the preview can do. The iframe keeps
// sandbox="allow-scripts" with no allow-same-origin, so the document is still a
// unique opaque origin with no access to RigMatch, and the CSP below still
// blocks every network and navigation path.
const PREVIEW_SCHEME = 'rigmatch-preview';
const PREVIEW_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; form-action 'none'; base-uri 'none';";
const PREVIEW_MAX_BYTES = 2 * 1024 * 1024;
const PREVIEW_MAX_ENTRIES = 8;
/** id -> html. Bounded and in-memory only; previews never touch disk. */
const previewDocuments = new Map();
let previewCounter = 0;

protocol.registerSchemesAsPrivileged([
  { scheme: PREVIEW_SCHEME, privileges: { standard: true, secure: true } },
]);

function publishPreviewDocument(html) {
  if (typeof html !== 'string' || !html) throw new Error('Preview document must be a non-empty string.');
  if (Buffer.byteLength(html, 'utf8') > PREVIEW_MAX_BYTES) throw new Error('Preview document is too large to display.');
  previewCounter += 1;
  const id = `p${previewCounter}`;
  previewDocuments.set(id, html);
  // Drop the oldest so a long session cannot accumulate megabytes of previews.
  while (previewDocuments.size > PREVIEW_MAX_ENTRIES) {
    previewDocuments.delete(previewDocuments.keys().next().value);
  }
  return `${PREVIEW_SCHEME}://app/${id}`;
}

// Windows shows a desktop notification only for an app with an ID, and the
// installer's shortcut carries this one (package.json build.appId).
if (process.platform === 'win32') app.setAppUserModelId('ai.rigmatch.app');

// One RigMatch at a time. Two instances race for the loopback bridge on
// SCORES_SERVER_PORT: the loser binds nothing, so RigMatch Chat keeps talking to
// whichever instance won — reading its scores, and sending image generation to
// it. The picture then lands in Pictures\RigMatch from an app the user is not
// looking at. Rather than arbitrate that, refuse to be second and surface the
// window that already owns the bridge.
const gotInstanceLock = process.env.RIGMATCH_ALLOW_MULTIPLE === '1' || app.requestSingleInstanceLock();
if (!gotInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const [existing] = BrowserWindow.getAllWindows();
    if (!existing) return;
    if (existing.isMinimized()) existing.restore();
    existing.focus();
  });
}

app.whenReady().then(() => {
  // Lost the lock: app.quit() is already pending. Build nothing.
  if (!gotInstanceLock) return;

  protocol.handle(`${PREVIEW_SCHEME}`, (request) => {
    // Only ever serve what this process put in the map. There is no filesystem
    // path here, so a crafted URL can return nothing but 404.
    const id = new URL(request.url).pathname.replace(/^\/+/, '');
    const html = previewDocuments.get(id);
    if (!html) return new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain' } });
    return new Response(html, {
      status: 200,
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'content-security-policy': PREVIEW_CSP,
        'cache-control': 'no-store',
      },
    });
  });

  registerHandlers();
  // Electron's default menu has Reload on Ctrl+R and Force Reload on Ctrl+Shift+R.
  // The show runs in the window, so a reload threw a running show away: the
  // model answering finished unseen, nobody else ran, and nothing said so.
  // Built copies get the default menu without the View menu; copy, paste,
  // undo and the Mac's Quit and Hide stay. Development keeps Reload.
  if (!isDev()) {
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      process.platform === 'darwin' ? { role: 'appMenu' } : { role: 'fileMenu' },
      { role: 'editMenu' },
      { role: 'windowMenu' },
    ]));
  }
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// Closing RigMatch mid-show left the contestant loaded for
// BENCHMARK_KEEP_ALIVE, ten minutes of a full graphics card after the app had
// gone, with Labs' Ollama models loaded beside it. The run is stopped as Stop
// stops it, and its own finally unloads the model, in Ollama or LM Studio;
// Labs' models go too. Three seconds at most, so a wedged server cannot keep a
// closed app alive. will-quit rather than before-quit: it comes after every
// window has closed, so a Mac's Cmd+Q still asks the window first, and a close
// the person cancels stops nothing.
const QUIT_CLEANUP_TIMEOUT_MS = 3000;
// null, then 'running', then 'done'. A second quit while it runs waits too.
let quitCleanup = null;
app.on('will-quit', (event) => {
  if (quitCleanup === 'done') return;
  if (quitCleanup === 'running') {
    event.preventDefault();
    return;
  }
  if (!activeBenchmarkFinished && !activeRigScore && ollamaLabResident.size === 0) return;
  quitCleanup = 'running';
  event.preventDefault();
  if (activeBenchmark?.progressId) canceledBenchmarkIds.add(activeBenchmark.progressId);
  activeBenchmarkAbort?.abort();
  // A speed test stops the same way, and its own finally unloads the model.
  activeRigScore?.abort.abort();
  const cleanup = Promise.allSettled([activeBenchmarkFinished, activeRigScore?.finished, releaseOllamaLabModels()]);
  const cap = new Promise((resolve) => setTimeout(resolve, QUIT_CLEANUP_TIMEOUT_MS));
  void Promise.race([cleanup, cap]).finally(() => {
    quitCleanup = 'done';
    app.quit();
  });
});

function registerHandlers() {
  handleLogged('system:getProfile', 'system', (_event, options) => getSystemProfile({
    checkForUpdates: options?.checkForUpdates === true,
  }));
  handleLogged('preview:publish', 'lab', (_event, html) => publishPreviewDocument(html));
  handleLogged('system:getGpuContention', 'system', () => getGpuContention());
  handleLogged('ollama:getStatus', 'ollama', (_event, baseUrl) => getOllamaStatus(baseUrl || OLLAMA_LOCAL_URL));
  handleLogged('lmstudio:getStatus', 'lmstudio', (_event, baseUrl) => getLmStudioStatus(baseUrl || LM_STUDIO_LOCAL_URL));
  handleLogged('engines:getStatus', 'engines', (_event, ports) => getEngineServers(enginePorts(ports)));
  handleLogged('ollama:getCatalog', 'catalog', (_event, options) => getOllamaCatalog(options));
  handleLogged('ollama:openDownload', 'ollama', () => openOllamaDownload());
  handleLogged('ollama:pullModel', 'ollama', (event, request) => pullModel(request, event.sender));
  ipcMain.handle('ollama:abortPull', (event, progressId, reason) => {
    assertTrustedIpcSender(event);
    const abortReason = reason === 'pause' ? 'pause' : 'cancel';
    if (typeof progressId === 'string' && progressId) {
      activePullControllers.get(progressId)?.abort(abortReason);
      return;
    }
    activePullControllers.forEach((entry) => entry.abort(abortReason));
  });
  handleLogged('ollama:deleteModel', 'ollama', (_event, request) => deleteModel(request));
  handleLogged('ollama:advancedGenerate', 'ollama', (event, request) => runAdvancedGenerate(request, event.sender));
  // ComfyUI. The graph itself is built in the renderer by src/lib/comfyui.ts,
  // so these handlers only carry it across and carry the reply back.
  handleLogged('comfy:getStatus', 'comfy', (_event, baseUrl) => comfyBridge.getStatus(baseUrl ?? COMFY_LOCAL_URL));
  handleLogged('comfy:submit', 'comfy', (_event, baseUrl, graph, clientId) => comfyBridge.submit(baseUrl ?? COMFY_LOCAL_URL, graph, clientId));
  handleLogged('comfy:history', 'comfy', (_event, baseUrl, promptId) => comfyBridge.getHistory(baseUrl ?? COMFY_LOCAL_URL, promptId));
  handleLogged('comfy:image', 'comfy', (_event, baseUrl, ref) => comfyBridge.getImage(baseUrl ?? COMFY_LOCAL_URL, ref));
  handleLogged('comfy:interrupt', 'comfy', (_event, baseUrl, promptId) => comfyBridge.interrupt(baseUrl ?? COMFY_LOCAL_URL, promptId));
  handleLogged('comfy:free', 'comfy', (_event, baseUrl) => comfyBridge.free(baseUrl ?? COMFY_LOCAL_URL));
  // Generation models: chosen folder, then verified against what the running
  // server lists, then streamed in. See comfyModels.cjs for why verification
  // is not optional.
  handleLogged('comfy:pickFolder', 'comfy', async (event) => {
    const window = BrowserWindow.fromWebContents(event.sender);
    const picked = await dialog.showOpenDialog(window, {
      title: 'Where is ComfyUI?',
      properties: ['openDirectory'],
      message: 'Pick the ComfyUI folder — the one containing models/checkpoints.',
    });
    if (picked.canceled || !picked.filePaths.length) return { canceled: true };
    return { canceled: false, folder: picked.filePaths[0] };
  });
  // Starting ComfyUI, when we can honestly say we know how.
  //
  // Only ever launchers that exist on disk, derived from the models folder the
  // user already verified — a Start button that cannot start anything is the
  // same empty promise as an image offer with no checkpoint behind it. The path
  // is checked against that list rather than trusted from the renderer, so this
  // cannot be turned into "run any file on the machine".
  handleLogged('comfy:findLaunchers', 'comfy', (_event, folder) => ({
    launchers: findComfyLaunchers(typeof folder === 'string' ? folder : ''),
  }));
  handleLogged('comfy:launch', 'comfy', (_event, folder, launcherPath) => {
    const allowed = findComfyLaunchers(typeof folder === 'string' ? folder : '');
    const chosen = allowed.find((entry) => entry.path === launcherPath) ?? allowed[0];
    if (!chosen) throw new Error('No ComfyUI launcher was found next to that folder.');
    return launchComfy(chosen.path);
  });
  handleLogged('comfy:verifyFolder', 'comfy', (_event, folder, serverCheckpoints) =>
    verifyComfyFolder(folder, serverCheckpoints));
  /**
   * Find ComfyUI without making the user go looking for it.
   *
   * Every candidate still goes through verifyComfyFolder against what the
   * running server lists, so an auto-detected folder is held to exactly the
   * same standard as a hand-picked one — the whole point of that check is that
   * two ComfyUI installs on one machine is normal.
   */
  handleLogged('comfy:locateFolder', 'comfy', async (_event, baseUrl, serverCheckpoints = null) => {
    const located = await locateComfyRoots(baseUrl ?? COMFY_LOCAL_URL);
    for (const folder of located.roots) {
      const verdict = await verifyComfyFolder(folder, serverCheckpoints);
      if (verdict.ok) return { found: true, folder, verdict, source: located.source };
    }
    return { found: false, roots: located.roots, source: located.source };
  });
  handleLogged('comfy:downloadModel', 'comfy', async (event, request = {}) => {
    const progressId = String(request.progressId || '');
    const controller = new AbortController();
    if (progressId) activeModelDownloads.set(progressId, controller);
    try {
      return await downloadModel(request, (progress) => {
        if (!event.sender.isDestroyed()) {
          event.sender.send('comfy:downloadProgress', { id: progressId, ...progress });
        }
      }, controller.signal);
    } finally {
      if (progressId) activeModelDownloads.delete(progressId);
    }
  });
  ipcMain.handle('comfy:abortDownload', (event, progressId) => {
    assertTrustedIpcSender(event);
    // Aborting mid-stream leaves only the .part file, which downloadModel
    // removes; a half-written .safetensors would be listed by ComfyUI and then
    // fail deep in the loader.
    activeModelDownloads.get(String(progressId))?.abort();
    return true;
  });
  // Stop button support: abort an in-flight streamed generation (App Builder /
  // vision) immediately instead of letting it run out its multi-minute budget.
  ipcMain.handle('ollama:abortAdvancedGenerate', (event, streamId) => {
    assertTrustedIpcSender(event);
    if (typeof streamId !== 'string' || !streamId) return;
    const entry = activeAdvancedStreams.get(streamId);
    if (entry) {
      entry.stoppedByUser = true;
      entry.controller.abort();
    }
  });
  handleLogged('network:scanLan', 'network', () => scanLanForOllama());
  handleLogged('network:addHostByAddress', 'network', (_event, address) => addHostByAddress(address));
  handleLogged('benchmark:run', 'benchmark', (event, request) => runBenchmark(request, event.sender));
  handleLogged('benchmark:retestPrompt', 'benchmark', (event, request) => retestBenchmarkPrompt(request, event.sender));
  // The window's answer to requestDrawingPicture. Anything but plain base64 of
  // a sensible size is no picture, and the judge reads the code instead.
  handleLogged('drawing:pictureResult', 'benchmark', (_event, result) => {
    const done = pendingDrawingPictures.get(String(result?.id ?? ''));
    if (!done) return { ok: false };
    const png = typeof result?.png === 'string' && result.png.length < 4_000_000 && /^[A-Za-z0-9+/]+=*$/.test(result.png) ? result.png : null;
    done(png);
    return { ok: true };
  });
  // Stop button support: flag the running benchmark AND abort its in-flight
  // generation so Stop takes effect mid-question, not just at the next boundary.
  // Only record the id if it's the one actually running, so the set can't grow
  // with ids from cancels that raced ahead of (or after) a run.
  ipcMain.handle('benchmark:cancel', (event, progressId) => {
    assertTrustedIpcSender(event);
    if (typeof progressId === 'string' && progressId && activeBenchmark?.progressId === progressId) {
      canceledBenchmarkIds.add(progressId);
      activeBenchmarkAbort?.abort();
    }
  });
  ipcMain.handle('benchmark:getActive', (event) => {
    assertTrustedIpcSender(event);
    return benchmarkStatusPayload();
  });
  handleLogged('rigscore:run', 'rigscore', (event, request) => runRigScore(request, event.sender));
  // The scoreboard (scoreboard.cjs): one result, sent only when the person presses Share and agrees.
  handleLogged('rigscore:scoreboardInfo', 'rigscore', () => scoreboardInfo());
  handleLogged('rigscore:share', 'rigscore', (_event, submission) => shareRigResult(submission));
  handleLogged('rigscore:board', 'rigscore', (_event, tier) => fetchBoard(tier));
  handleLogged('endurance:run', 'rigscore', (event, request) => runContextEndurance(request, event.sender));
  handleLogged('pal:run', 'rigscore', (event, request) => runPalConversation(request, event.sender));
  handleLogged('coding:run', 'rigscore', (event, request) => runCodingAgentCheck(request, event.sender));
  handleLogged('draft:run', 'rigscore', (event, request) => runDraftDecodingCheck(request, event.sender));
  ipcMain.handle('rigscore:cancel', (event, progressId) => {
    assertTrustedIpcSender(event);
    if (typeof progressId === 'string' && progressId && activeRigScore?.progressId === progressId) {
      activeRigScore.abort.abort();
    }
  });
  handleLogged('chat:send', 'chat', (event, request) => sendChat(request, event.sender));
  /**
   * The renderer reporting back on a generation the bridge asked for.
   *
   * What was made is written to disk here rather than handed back through the
   * bridge as bytes. A conversation that stores pictures grows without limit,
   * and the companion has been full once already — so it gets a path, and the
   * file outlives the chat it was made in. Pictures go to Pictures\RigMatch,
   * clips to Videos\RigMatch and sounds to Music\RigMatch, and only what the
   * job asked for is kept.
   */
  /** The renderer saying whether a test Chat asked for has started. */
  handleLogged('bridge:testResult', 'bridge', async (_event, result) => {
    const answer = pendingTests.get(String(result?.id ?? ''));
    if (!answer) return { ok: false };
    pendingTests.delete(String(result.id));
    answer({
      started: result?.started === true,
      message: typeof result?.message === 'string' ? result.message.slice(0, 300) : null,
      error: typeof result?.error === 'string' ? result.error.slice(0, 300) : null,
    });
    return { ok: true };
  });

  handleLogged('bridge:generateResult', 'bridge', async (_event, result) => {
    const id = String(result?.id ?? '');
    const job = id ? generationJobs.get(id) : undefined;
    if (!job) return { ok: false };
    const kind = job.kind ?? 'image';
    const what = kind === 'image' ? 'picture' : kind === 'video' ? 'clip' : 'audio';

    // A Chat from before 0.9 knows no ending but done and failed, so stopped
    // reads as failed there; this one also says it was stopped.
    if (result?.stopped) {
      rememberJob(id, { status: 'failed', stopped: true, error: 'Stopped before it finished.', finishedAt: Date.now() });
      return { ok: true };
    }
    if (result?.error || !result?.dataUrl) {
      rememberJob(id, { status: 'failed', error: String(result?.error ?? `No ${what} was produced.`), finishedAt: Date.now() });
      return { ok: true };
    }
    const plan = savePlan(kind, result.dataUrl);
    if (!plan) {
      rememberJob(id, { status: 'failed', error: `ComfyUI returned something other than the ${what} that was asked for.`, finishedAt: Date.now() });
      return { ok: true };
    }

    try {
      const dir = path.join(app.getPath(plan.folder), 'RigMatch');
      await fs.mkdir(dir, { recursive: true });
      const file = path.join(dir, `${id}.${plan.ext}`);
      await fs.writeFile(file, Buffer.from(plan.base64, 'base64'));
      rememberJob(id, { status: 'done', file, finishedAt: Date.now() });
    } catch (error) {
      // Saving is the last step, so a failure here means it was made and then
      // lost. Say which of the two happened.
      rememberJob(id, { status: 'failed', error: `The ${what} was made but could not be saved: ${error?.message ?? error}`, finishedAt: Date.now() });
    }
    return { ok: true };
  });

  // A credential the person typed, encrypted by the system (secretStore.cjs).
  // Not handleLogged: a failed call would write its arguments, the key among
  // them, to the log.
  const secrets = createSecretHandlers(createSecretStore({ file: path.join(app.getPath('userData'), 'secrets.json'), safeStorage }));
  ipcMain.handle('secrets:get', (event, name) => {
    assertTrustedIpcSender(event);
    return secrets.get(name);
  });
  ipcMain.handle('secrets:set', (event, name, value) => {
    assertTrustedIpcSender(event);
    return secrets.set(name, value);
  });
  handleLogged('logs:list', 'logs', (_event, limit) => readAppLogs(limit));
  handleLogged('logs:append', 'logs', (_event, entry) => appendAppLog(entry));
  handleLogged('logs:clear', 'logs', () => clearAppLogs());
  handleLogged('logs:openFolder', 'logs', () => openAppLogsFolder());
  handleLogged('app:checkForUpdates', 'updates', (_event, channel) => checkForRigmatchUpdates(channel));
  handleLogged('app:openUpdatePage', 'updates', (_event, channel, url) => openRigmatchUpdatePage(channel, url));
  ipcMain.handle('app:closeReady', (event) => {
    assertTrustedIpcSender(event);
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || win.isDestroyed()) return { ok: false };

    closeApprovedWindowIds.add(win.id);
    closePromptPendingWindowIds.delete(win.id);
    if (process.platform === 'darwin') {
      app.quit();
      return { ok: true };
    }
    win.close();
    return { ok: true };
  });
  ipcMain.handle('app:closeCanceled', (event) => {
    assertTrustedIpcSender(event);
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || win.isDestroyed()) return { ok: false };

    closePromptPendingWindowIds.delete(win.id);
    return { ok: true };
  });
  ipcMain.handle('app:checkAutoUpdate', async (event) => {
    assertTrustedIpcSender(event);
    // A zip copy is not updated in place: the Update Center's download button,
    // which needs no updater, opens the new .zip.
    if (!app.isPackaged || isWindowsZipCopy()) return { phase: 'not-available' };
    try { await autoUpdater.checkForUpdates(); } catch (err) { return { phase: 'error', error: err.message }; }
  });
  ipcMain.handle('app:downloadUpdate', async (event) => {
    assertTrustedIpcSender(event);
    try { await autoUpdater.downloadUpdate(); } catch (err) { return { phase: 'error', error: err.message }; }
  });
  ipcMain.handle('app:installUpdate', (event) => {
    assertTrustedIpcSender(event);
    autoUpdater.quitAndInstall();
  });
  ipcMain.handle('ollama:startInstall', (event) => {
    assertTrustedIpcSender(event);
    return startOllamaInstall(event.sender);
  });
  // The controller was armed only by a disk error; nothing let the person pull it.
  ipcMain.handle('ollama:cancelInstall', (event) => {
    assertTrustedIpcSender(event);
    ollamaInstallController?.abort();
  });
  ipcMain.handle('ollama:launchInstaller', (event, installerPath) => {
    assertTrustedIpcSender(event);
    if (!security.isExpectedInstallerPath(installerPath, {
      expectedPath: lastDownloadedOllamaInstallerPath,
      tempDir: app.getPath('temp'),
      platform: process.platform,
    }) || !fsSync.existsSync(installerPath)) {
      throw new Error('Installer path was not created by this RigMatch session');
    }
    return shell.openPath(installerPath);
  });
  ipcMain.handle('scores:sync', (_event, data) => {
    assertTrustedIpcSender(_event);
    if (!data || typeof data !== 'object' || Array.isArray(data)) return;

    const rawScores = 'scores' in data ? (data.scores ?? {}) : data;
    const chosen = 'scores' in data ? (data.chosen ?? null) : null;

    if (!rawScores || typeof rawScores !== 'object' || Array.isArray(rawScores)) return;

    const keys = Object.keys(rawScores);
    if (keys.length > SCORES_MAX_ENTRIES) return;

    const validated = {};
    for (const key of keys) {
      if (typeof key !== 'string' || key.length > 200) continue;
      const val = rawScores[key];
      if (!val || typeof val !== 'object' || Array.isArray(val)) continue;
      const serialized = JSON.stringify(val);
      if (!serialized || serialized.length > 4096) continue;
      validated[key] = val;
    }

    latestScores = validated;
    latestChosen = typeof chosen === 'string' && chosen.length <= 200 ? chosen : null;

    // What each installed model can do, for the companion's list. Validated the
    // same way as the scores: this crosses a process boundary and arrives from
    // the renderer, so it is checked rather than trusted.
    const rawCaps = data.capabilities;
    const caps = {};
    if (rawCaps && typeof rawCaps === 'object' && !Array.isArray(rawCaps)) {
      for (const key of Object.keys(rawCaps).slice(0, SCORES_MAX_ENTRIES)) {
        const list = rawCaps[key];
        if (typeof key !== 'string' || key.length > 200 || !Array.isArray(list)) continue;
        caps[key] = list.filter((c) => typeof c === 'string' && c.length <= 32).slice(0, 8);
      }
    }
    latestCapabilities = caps;

    // Whether a picture can be made at all, and with what. Same treatment as
    // the rest: it crosses a process boundary, so it is checked rather than
    // trusted, and a malformed payload leaves the last good value alone rather
    // than claiming the image maker vanished.
    const rawMaker = data.imageMaker;
    if (rawMaker && typeof rawMaker === 'object' && !Array.isArray(rawMaker)) {
      const checkpoint = typeof rawMaker.checkpoint === 'string' && rawMaker.checkpoint.length <= 200
        ? rawMaker.checkpoint
        : null;
      latestImageMaker = { ready: rawMaker.ready === true, checkpoint };
    }

    // What a clip or a sound would be made with, checked the same way. A maker
    // with no model named is not ready, whatever its flag says.
    const text = (value, limit = 200) => (typeof value === 'string' && value.length <= limit ? value : null);
    /** Every model the maker offers, in the order RigMatch ranked them. */
    const choicesFrom = (raw) => (Array.isArray(raw) ? raw : [])
      .map((choice) => {
        if (!choice || typeof choice !== 'object') return null;
        const key = text(choice.key);
        const name = text(choice.name);
        if (!key || !name) return null;
        return {
          key,
          name,
          seconds: Number.isFinite(choice.seconds) && choice.seconds > 0 && choice.seconds < 1e6 ? choice.seconds : null,
          tested: text(choice.tested, 120),
          crowned: choice.crowned === true,
        };
      })
      .filter(Boolean)
      // One screenful of models; a listing longer than this is not a choice.
      .slice(0, 40);
    const makerFrom = (raw) => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
      const model = text(raw.model);
      const seconds = Number.isFinite(raw.seconds) && raw.seconds > 0 && raw.seconds < 1e6 ? raw.seconds : null;
      return { ready: raw.ready === true && Boolean(model), model, seconds, choices: choicesFrom(raw.choices) };
    };
    const videoMaker = makerFrom(data.videoMaker);
    if (videoMaker) latestVideoMaker = videoMaker;
    const audioMaker = makerFrom(data.audioMaker);
    if (audioMaker) latestAudioMaker = { ready: audioMaker.ready, model: audioMaker.model, choices: audioMaker.choices };

    // RigMatch's crowned chat model for each use, by name.
    const rawPicks = data.picks;
    if (rawPicks && typeof rawPicks === 'object' && !Array.isArray(rawPicks)) {
      const picks = {};
      for (const use of ['chat', 'code', 'reading', 'listening']) {
        const name = rawPicks[use];
        if (typeof name === 'string' && name.length <= 200) picks[use] = name;
      }
      latestPicks = picks;
    }
  });
  // Cloud judge bridge for the renderer (App Builder judging). Kept in the main
  // process so the renderer never needs a remote-fetch exception; strictly
  // opt-in and only ever called with the user's own OpenRouter key.
  ipcMain.handle('judge:openRouterGenerate', async (event, request) => {
    assertTrustedIpcSender(event);
    const apiKey = typeof request?.apiKey === 'string' ? request.apiKey.trim() : '';
    const model = typeof request?.model === 'string' ? request.model.trim() : '';
    const prompt = typeof request?.prompt === 'string' ? request.prompt : '';
    const maxTokens = Math.max(50, Math.min(2000, Number(request?.maxTokens) || 400));
    try {
      assertValidModelName(model);
      if (!apiKey) throw new Error('OpenRouter API key is missing');
      if (!prompt.trim() || prompt.length > 200000) throw new Error('Judge prompt is missing or too large');
      const text = await openRouterGenerateText(apiKey, model, prompt, maxTokens);
      return { response: text, error: null };
    } catch (error) {
      return { response: '', error: getLogErrorMessage(error) };
    }
  });

  // One launch at a time. The library check takes seconds, and a second click
  // in that time passed the "already running" test and started a second
  // companion, which share a data folder and open a blank window.
  let openingChatApp = null;
  const launchChatApp = async (event) => {
    assertTrustedIpcSender(event);

    // Opening the companion from a window that does not own the bridge is the
    // one case where it looks like it worked and does not: the companion would
    // connect to the *other* RigMatch, list its models and save its pictures.
    // Better to say so than to launch something quietly wired elsewhere.
    if (!bridgeOwned) return { ok: false, reason: 'bridge-taken' };

    const platform = process.platform;
    const isWin = platform === 'win32';
    const isMac = platform === 'darwin';
    const execDir = path.dirname(process.execPath);

    // Check if already running (skip second launch — shared data dir causes blank window)
    try {
      if (isWin) {
        for (const processName of ['rigmatch-chat.exe', 'RigMatch Chat.exe']) {
          const { stdout } = await execFileAsync('tasklist', ['/FI', `IMAGENAME eq ${processName}`, '/NH'], { timeout: 2000 });
          if (stdout.toLowerCase().includes(processName.toLowerCase())) return { ok: true, reason: 'already running' };
        }
      } else {
        const { stdout } = await execFileAsync('pgrep', ['-x', 'rigmatch-chat'], { timeout: 2000 });
        if (stdout.trim()) return { ok: true, reason: 'already running' };
      }
    } catch { /* process check unavailable — proceed */ }

    const candidates = isWin ? [
      // Packaged: extraFiles land next to the .exe in the install dir
      path.join(execDir, 'companions', 'rigmatch-chat.exe'),
      path.join(execDir, 'resources', 'companions', 'rigmatch-chat.exe'),
      path.join(process.resourcesPath || '', 'companions', 'rigmatch-chat.exe'),
      // Dev/source checkout: copied companion binary
      path.join(__dirname, '..', 'companions', 'rigmatch-chat.exe'),
      // Dev
      path.join(__dirname, '..', 'rigmatch-chat', 'src-tauri', 'target', 'release', 'rigmatch-chat.exe'),
      path.join(__dirname, '..', 'rigmatch-chat', 'src-tauri', 'target', 'debug', 'rigmatch-chat.exe'),
      path.join(process.env.LOCALAPPDATA || '', 'Programs', 'RigMatch Chat', 'RigMatch Chat.exe'),
      path.join(process.env.LOCALAPPDATA || '', 'Programs', 'RigMatch Chat', 'rigmatch-chat.exe'),
      path.join(process.env.LOCALAPPDATA || '', 'RigMatch Chat', 'RigMatch Chat.exe'),
      path.join(process.env.LOCALAPPDATA || '', 'RigMatch Chat', 'rigmatch-chat.exe'),
      path.join(process.env.PROGRAMFILES || '', 'RigMatch Chat', 'RigMatch Chat.exe'),
      path.join(process.env.PROGRAMFILES || '', 'RigMatch Chat', 'rigmatch-chat.exe'),
      path.join(process.env['ProgramFiles(x86)'] || '', 'RigMatch Chat', 'RigMatch Chat.exe'),
      path.join(process.env['ProgramFiles(x86)'] || '', 'RigMatch Chat', 'rigmatch-chat.exe'),
      path.join(os.homedir(), 'AppData', 'Local', 'Programs', 'RigMatch Chat', 'RigMatch Chat.exe'),
      path.join(os.homedir(), 'AppData', 'Local', 'Programs', 'RigMatch Chat', 'rigmatch-chat.exe'),
    ] : isMac ? [
      // Installed standalone: user dragged Chat.app from DMG to Applications
      '/Applications/RigMatch Chat.app/Contents/MacOS/rigmatch-chat',
      path.join(os.homedir(), 'Applications', 'RigMatch Chat.app', 'Contents', 'MacOS', 'rigmatch-chat'),
      // Packaged fallback, and it has to be the whole bundle rather than the
      // binary sitting loose beside it. macOS keeps an app's icon and name in
      // the .app wrapper, so launching a bare Mach-O gives a generic Dock icon
      // and no name — which is what a user saw after dragging only RigMatch out
      // of the DMG, the ordinary thing to do. afterPack nests the bundle here.
      path.join(execDir, '..', 'companions', 'RigMatch Chat.app', 'Contents', 'MacOS', 'rigmatch-chat'),
      path.join(process.resourcesPath || '', 'companions', 'RigMatch Chat.app', 'Contents', 'MacOS', 'rigmatch-chat'),
      // Dev checkouts still have the bare binary: `npm run prepare:companions`
      // copies it out of the Tauri target directory, where no .app is built.
      path.join(execDir, '..', 'companions', 'rigmatch-chat'),
      path.join(process.resourcesPath || '', 'companions', 'rigmatch-chat'),
      path.join(__dirname, '..', 'companions', 'rigmatch-chat'),
      // Dev
      path.join(__dirname, '..', 'rigmatch-chat', 'src-tauri', 'target', 'release', 'rigmatch-chat'),
      path.join(__dirname, '..', 'rigmatch-chat', 'src-tauri', 'target', 'debug', 'rigmatch-chat'),
    ] : [
      // Linux: installed AppImage or standalone binary
      path.join(os.homedir(), '.local', 'bin', 'rigmatch-chat'),
      path.join(os.homedir(), 'Applications', 'rigmatch-chat.AppImage'),
      // Packaged fallback: extraFiles land next to the binary
      path.join(execDir, 'companions', 'rigmatch-chat'),
      path.join(process.resourcesPath || '', 'companions', 'rigmatch-chat'),
      path.join(__dirname, '..', 'companions', 'rigmatch-chat'),
      // Dev
      path.join(__dirname, '..', 'rigmatch-chat', 'src-tauri', 'target', 'release', 'rigmatch-chat'),
    ];

    // Strip env vars that can poison child processes launched from Electron
    const cleanEnv = Object.fromEntries(
      Object.entries(process.env).filter(([k]) =>
        !k.startsWith('ELECTRON_') &&
        !k.startsWith('WEBVIEW2_') &&
        !k.startsWith('CHROME_') &&
        k !== 'NODE_OPTIONS' &&
        k !== 'NODE_PATH'
      )
    );

    // The chat app is WebKitGTK on Linux, which segfaults in libnvidia-eglcore
    // during GL context teardown on NVIDIA drivers (esp. Wayland). Disable the
    // DMABUF renderer for the child unless the user has set it explicitly. The
    // chat app also sets this itself; this covers older chat binaries too.
    if (!isWin && !isMac && cleanEnv.WEBKIT_DISABLE_DMABUF_RENDERER === undefined) {
      cleanEnv.WEBKIT_DISABLE_DMABUF_RENDERER = '1';
    }

    let firstFailure = null;
    for (const candidate of candidates) {
      if (!fsSync.existsSync(candidate)) continue;
      try {
        const stat = fsSync.statSync(candidate);
        // Reject world-writable companion binaries on POSIX systems. Windows ACLs do not
        // map cleanly to POSIX mode bits, so applying this there can reject valid installs.
        if (platform !== 'win32' && (stat.mode & 0o002)) continue;
      } catch {
        continue;
      }
      if (!isWin && !isMac) {
        const libraries = await companionMissingLibraries(candidate, cleanEnv);
        if (libraries.length) {
          const packages = fsSync.existsSync('/usr/bin/apt-get') ? debianPackagesFor(libraries) : [];
          // Not the end of the search: another copy may have what it needs.
          firstFailure = firstFailure ?? { ok: false, reason: 'missing-libraries', libraries, packages };
          continue;
        }
      }
      const child = spawn(candidate, [], {
        cwd: path.dirname(candidate),
        env: cleanEnv,
        detached: true,
        stdio: 'ignore',
        windowsHide: false,
      });
      // Without a listener an EACCES or ENOEXEC (no exec bit, a noexec mount)
      // is an uncaught exception in this process.
      const started = await new Promise((resolve) => {
        child.once('error', (error) => resolve({ ok: false, reason: 'spawn-failed', detail: error.message }));
        child.once('spawn', () => resolve({ ok: true }));
      });
      child.unref();
      if (started.ok) return started;
      // A stale copy first in the list (an old file in ~/.local/bin, say) used
      // to end the search. Keep the first failure and try the bundled one.
      firstFailure = firstFailure ?? started;
    }
    return firstFailure ?? { ok: false, reason: 'not-found' };
  };
  ipcMain.handle('app:openChatApp', (event) => {
    if (openingChatApp) return openingChatApp;
    openingChatApp = launchChatApp(event).finally(() => { openingChatApp = null; });
    return openingChatApp;
  });
}

// Run with the environment the companion gets, so an AppImage's library path
// counts. ldd lists a library it cannot find as "name => not found".
async function companionMissingLibraries(binary, env) {
  try {
    const { stdout } = await execFileAsync('ldd', [binary], { env, timeout: 5000 });
    return missingLibraries(stdout);
  } catch (error) {
    // No ldd (a trimmed or musl system) means no answer: launch as before.
    return missingLibraries(error?.stdout);
  }
}

function handleLogged(channel, source, handler) {
  ipcMain.handle(channel, async (event, ...args) => {
    assertTrustedIpcSender(event);
    try {
      return await handler(event, ...args);
    } catch (error) {
      await appendAppLog({
        level: 'error',
        source,
        message: `${channel} failed: ${getLogErrorMessage(error)}`,
        details: {
          channel,
          args: sanitizeLogValue(args),
          error: serializeError(error),
        },
      });
      throw error;
    }
  });
}

function assertTrustedIpcSender(event) {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) {
    throw new Error('Unauthorized IPC sender');
  }

  const senderUrl = event.senderFrame?.url || event.sender.getURL();
  const trusted = security.isTrustedRendererUrl(senderUrl, {
    isDev: isDev(),
    packagedIndexPath: path.join(__dirname, '..', 'dist', 'index.html'),
  });

  if (!trusted) {
    throw new Error('Unauthorized IPC origin');
  }

  return win;
}

function getLogFilePath() {
  return path.join(app.getPath('userData'), 'rigmatch-log.jsonl');
}

// Never throws: a failed log write must not fail the action it describes
// (appLog.cjs). Every caller can await it, in a catch block or a finally.
async function appendAppLog(entry = {}) {
  const logEntry = normalizeLogEntry(entry);
  await appLog.appendLogLine(getLogFilePath(), logEntry);
  return logEntry;
}

async function readAppLogs(limit = LOG_LIMIT) {
  const filePath = getLogFilePath();
  const normalizedLimit = Math.max(1, Math.min(1000, Number(limit) || LOG_LIMIT));

  try {
    const text = await fs.readFile(filePath, 'utf8');
    const entries = text
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => {
        try {
          return JSON.parse(line);
        } catch {
          return null;
        }
      })
      .filter(Boolean)
      .slice(-normalizedLimit)
      .reverse();

    return { entries, logPath: filePath };
  } catch (error) {
    if (error.code === 'ENOENT') {
      return { entries: [], logPath: filePath };
    }

    throw error;
  }
}

async function clearAppLogs() {
  const now = Date.now();
  const LOG_CLEAR_MIN_INTERVAL_MS = 60_000;
  if (now - lastLogClearAt < LOG_CLEAR_MIN_INTERVAL_MS) {
    throw new Error('Log clear is rate-limited. Please wait before clearing again.');
  }
  lastLogClearAt = now;
  const filePath = getLogFilePath();
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, '', 'utf8');
  return { entries: [], logPath: filePath };
}

async function openAppLogsFolder() {
  const filePath = getLogFilePath();
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.appendFile(filePath, '', 'utf8');
  shell.showItemInFolder(filePath);
  return { logPath: filePath };
}

function normalizeLogEntry(entry) {
  const level = ['info', 'warn', 'error'].includes(entry.level) ? entry.level : 'info';
  return {
    id: entry.id || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    timestamp: entry.timestamp || new Date().toISOString(),
    level,
    source: String(entry.source || 'app').slice(0, 80),
    message: String(entry.message || '').slice(0, 1200),
    details: sanitizeLogValue(entry.details || null),
  };
}

function serializeError(error) {
  return {
    name: error?.name || 'Error',
    message: getLogErrorMessage(error),
    stack: typeof error?.stack === 'string' ? error.stack.slice(0, 4000) : null,
  };
}

function getLogErrorMessage(error) {
  return error?.message || String(error || 'Unknown error');
}

function sanitizeLogValue(value, depth = 0) {
  if (depth > 4) return '[truncated]';
  if (value == null) return value;
  if (typeof value === 'string') return redactSecrets(value).slice(0, 4000);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (Array.isArray(value)) return value.slice(0, 50).map((item) => sanitizeLogValue(item, depth + 1));
  if (typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).slice(0, 80).map(([key, item]) => [
        key,
        /pass(word)?|token|secret|key|credential/i.test(key)
          ? '[redacted]'
          : sanitizeLogValue(item, depth + 1),
      ]),
    );
  }

  return String(value);
}

function redactSecrets(value) {
  return String(value)
    .replace(/(pass(word)?|token|secret|key|credential)(\s*[:=]\s*)[^\s,;]+/gi, '$1$3[redacted]')
    .replace(/:\/\/([^:/\s]+):([^@/\s]+)@/g, '://$1:[redacted]@');
}

async function openOllamaDownload() {
  openExternalSafe(OLLAMA_DOWNLOAD_URL);
}

const OLLAMA_INSTALLER_URLS = {
  win32: 'https://ollama.com/download/OllamaSetup.exe',
  darwin: 'https://ollama.com/download/Ollama-darwin.zip',
};
// A ceiling against a runaway response, not a guess at the installer's size.
// It was 300 MB, and OllamaSetup.exe is 1.58 GB (0.35.1), so every Windows
// install stopped at 19% with "too large". 4 GB leaves room for it to grow.
const OLLAMA_INSTALLER_MAX_BYTES = 4 * 1024 * 1024 * 1024;

async function startOllamaInstall(sender) {
  const send = (payload) => {
    if (!sender.isDestroyed()) sender.send('ollama:installProgress', payload);
  };

  const platform = process.platform;

  if (platform === 'linux') {
    send({ phase: 'script', command: 'curl -fsSL https://ollama.com/install.sh | sh' });
    return;
  }

  const url = OLLAMA_INSTALLER_URLS[platform];
  if (!url) {
    send({ phase: 'error', error: `No installer available for platform: ${platform}` });
    return;
  }

  // One install download at a time. A second call would race on the same dest
  // file (interleaved bytes in an executable we later launch) and overwrite the
  // controller, disarming cancel for the first download.
  if (ollamaInstallController) {
    send({ phase: 'error', error: 'An Ollama download is already in progress.' });
    return;
  }

  const filename = platform === 'win32' ? 'OllamaSetup.exe' : 'Ollama-darwin.zip';
  const dest = path.join(app.getPath('temp'), filename);

  // Hoisted so the catch can distinguish a real filesystem error (which aborts
  // the fetch below) from a genuine user cancel.
  let streamError = null;
  let fileStream = null;
  ollamaInstallController = new AbortController();
  try {
    send({ phase: 'downloading', percent: 0, receivedBytes: 0, totalBytes: 0 });
    const response = await fetch(url, {
      signal: ollamaInstallController.signal,
      headers: { 'User-Agent': APP_USER_AGENT },
    });
    if (!response.ok) throw new Error(`Download failed: ${response.status} ${response.statusText}`);
    const total = parseInt(response.headers.get('content-length') || '0', 10);
    // A size the server states up front is refused before a byte is written,
    // rather than after the cap's worth of it.
    if (total > OLLAMA_INSTALLER_MAX_BYTES) {
      try { await response.body?.cancel(); } catch { /* already closed */ }
      throw new Error('Installer download too large');
    }
    let received = 0;
    fileStream = fsSync.createWriteStream(dest);
    // Without an 'error' listener, a stream error (disk full, permission lost) is
    // thrown as an uncaught exception and crashes the main process — the outer
    // try/catch only sees awaited rejections. Capture it and abort the fetch so
    // the loop's next read rejects and we exit cleanly.
    fileStream.on('error', (err) => { streamError = err; try { ollamaInstallController?.abort(); } catch { /* ignore */ } });
    const reader = response.body.getReader();
    for (;;) {
      if (streamError) throw streamError;
      const { done, value } = await reader.read();
      if (done) break;
      if (received + value.length > OLLAMA_INSTALLER_MAX_BYTES) {
        // Release the connection: throwing alone left the socket streaming.
        try { await reader.cancel(); } catch { /* already closed */ }
        throw new Error('Installer download too large');
      }
      // Respect backpressure: if the write buffer is full, wait for it to drain
      // (or for an error) before pulling more from the network.
      if (!fileStream.write(Buffer.from(value))) {
        await new Promise((resolve, reject) => {
          const onDrain = () => { fileStream.off('error', onErr); resolve(); };
          const onErr = (err) => { fileStream.off('drain', onDrain); reject(err); };
          fileStream.once('drain', onDrain);
          fileStream.once('error', onErr);
        });
      }
      received += value.length;
      send({ phase: 'downloading', percent: total ? Math.round((received / total) * 100) : 0, receivedBytes: received, totalBytes: total });
    }
    if (streamError) throw streamError;
    await new Promise((resolve, reject) => fileStream.end((err) => (err ? reject(err) : resolve())));
    lastDownloadedOllamaInstallerPath = dest;
    send({ phase: 'ready', installerPath: dest });
  } catch (err) {
    // A filesystem error aborts the fetch, so the read rejects with AbortError —
    // report the underlying fs error instead of swallowing it as a silent cancel.
    const cause = streamError || err;
    // Stopped by the person: back to the offer, with nothing to report.
    if (cause.name === 'AbortError') send({ phase: 'idle' });
    else send({ phase: 'error', error: cause.message || 'Download failed' });
    // A cancelled or failed download left a partial installer in the temp
    // folder, tens of megabytes that nothing would ever launch. Closed first:
    // Windows will not delete a file that is still open.
    if (fileStream && !fileStream.closed) await new Promise((resolve) => { fileStream.once('close', resolve); fileStream.destroy(); });
    await fs.rm(dest, { force: true }).catch(() => undefined);
  } finally {
    ollamaInstallController = null;
  }
}

async function checkForRigmatchUpdates(channel = 'release') {
  const normalizedChannel = normalizeUpdateChannel(channel);
  const currentVersion = getAppVersion();
  const checkedAt = new Date().toISOString();

  try {
    const releases = await fetchRemoteJson(RIGMATCH_RELEASES_API_URL, {}, 7000);
    const latest = pickLatestRigmatchRelease(Array.isArray(releases) ? releases : [], normalizedChannel);

    if (!latest) {
      return {
        channel: normalizedChannel,
        currentVersion,
        checkedAt,
        latestVersion: null,
        latestName: null,
        latestDate: null,
        releaseUrl: RIGMATCH_RELEASES_URL,
        downloadUrl: RIGMATCH_RELEASES_URL,
        downloadName: null,
        downloadKind: 'release-page',
        releaseNotes: null,
        hasUpdate: false,
        status: 'unknown',
        error: normalizedChannel === 'nightly'
          ? 'No nightly or prerelease builds were found yet.'
          : 'No published releases were found yet.',
      };
    }

    const latestVersion = normalizeReleaseVersion(latest.tag_name || latest.name);
    const hasUpdate = hasNewerRigmatchRelease({
      currentVersion,
      latestVersion,
      currentTag: `v${currentVersion}`,
      latestTag: latest.tag_name,
      channel: normalizedChannel,
      isPrerelease: Boolean(latest.prerelease),
    });
    const releaseUrl = latest.html_url || RIGMATCH_RELEASES_URL;
    const downloadAsset = pickRigmatchDownloadAsset(latest);
    const downloadUrl = downloadAsset?.browser_download_url || releaseUrl;

    return {
      channel: normalizedChannel,
      currentVersion,
      checkedAt,
      latestVersion,
      latestName: latest.name || latest.tag_name || 'RigMatch release',
      latestDate: latest.published_at || latest.created_at || null,
      releaseUrl,
      downloadUrl,
      downloadName: downloadAsset?.name || null,
      downloadKind: downloadAsset ? 'installer' : 'release-page',
      releaseNotes: summarizeReleaseNotes(latest.body),
      hasUpdate,
      status: hasUpdate ? 'available' : 'current',
      error: null,
    };
  } catch (error) {
    return {
      channel: normalizedChannel,
      currentVersion,
      checkedAt,
      latestVersion: null,
      latestName: null,
      latestDate: null,
      releaseUrl: RIGMATCH_RELEASES_URL,
      downloadUrl: RIGMATCH_RELEASES_URL,
      downloadName: null,
      downloadKind: 'release-page',
      releaseNotes: null,
      hasUpdate: false,
      status: 'unknown',
      error: error.message || 'Could not check RigMatch releases.',
    };
  }
}

async function openRigmatchUpdatePage(channel = 'release', preferredUrl = null) {
  const normalizedChannel = normalizeUpdateChannel(channel);
  const fallbackUrl = normalizedChannel === 'nightly'
    ? `${RIGMATCH_RELEASES_URL}?channel=nightly`
    : RIGMATCH_RELEASES_URL;
  const url = isRigmatchReleaseDownloadUrl(preferredUrl) || isRigmatchReleasePageUrl(preferredUrl)
    ? preferredUrl
    : fallbackUrl;
  openExternalSafe(url);
  return { url };
}

/**
 * A model's download size in bytes, for an estimated Fit when Ollama cannot
 * say where the loaded model sits (LM Studio, or /api/ps unreachable). 0 when
 * the provider does not say.
 */
async function modelFileBytes(baseUrl, provider, model) {
  try {
    if (provider === 'lm-studio') {
      const listing = await fetchJson(`${lmStudioOrigin(baseUrl.replace(/\/$/, ''))}/api/v1/models`, {}, 2500);
      const entry = (listing?.models ?? []).find((item) => item?.key === model);
      return Number(entry?.size_bytes) || 0;
    }
    const tags = await fetchJson(`${baseUrl}/api/tags`, {}, 2500);
    const want = model.includes(':') ? model : `${model}:latest`;
    const entry = (tags?.models ?? []).find((item) => [item?.name, item?.model].includes(want));
    return Number(entry?.size) || 0;
  } catch {
    return 0;
  }
}

/** Whether Ollama lists `model` as installed. A bare name means its :latest. */
async function ollamaHasModel(baseUrl, model) {
  try {
    const tags = await fetchJson(`${baseUrl}/api/tags`, {}, 2500);
    const want = model.includes(':') ? model : `${model}:latest`;
    return (tags?.models ?? []).some((entry) => [entry?.name, entry?.model].includes(want));
  } catch {
    return false;
  }
}

async function fetchJson(url, options = {}, timeoutMs = 2500, maxBytes = JSON_RESPONSE_MAX_BYTES) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  // Honor a caller-supplied signal (e.g. the benchmark Stop) alongside the
  // timeout — aborting either aborts the request.
  const externalSignal = options.signal;
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort();
    else externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  try {
    // node:http, not fetch: fetch gives up after 300 s with no headers,
    // whatever timeoutMs says (localHttp.cjs).
    const response = await localRequest(url, {
      method: options.method,
      body: options.body,
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {}),
      },
    }, { maxBytes, tooLarge: () => new Error(`Response from ${getUrlLabel(url)} was too large`) });

    if (!response.ok) {
      const detail = extractResponseDetail(await response.text());
      throw new Error(`${response.status} ${response.statusText} from ${getUrlLabel(url)}${detail ? `: ${detail}` : ''}`);
    }

    const text = await response.text();
    if (text.length > maxBytes) {
      throw new Error(`Response from ${getUrlLabel(url)} was too large`);
    }
    return text ? JSON.parse(text) : {};
  } catch (error) {
    if (error?.name === 'AbortError') {
      // The caller's own signal (Stop) fired: say so. Reporting it as "did not
      // finish within 120s" turned a stopped LM Studio warm-up into a bogus
      // timeout.
      if (externalSignal?.aborted) {
        const stopped = new Error('Request stopped');
        stopped.name = 'AbortError';
        throw stopped;
      }
      // Deliberately not "reaching". A timeout here means the service accepted
      // the request and did not finish it — which is a different problem from
      // the "cannot reach" case below, and reads as the opposite of the truth.
      // A ten-second clip sent to a loaded model while a game held the GPU
      // produced this error after four minutes, sending the user off to check
      // whether Ollama was running. It was running the whole time, and starved.
      const seconds = Math.round(timeoutMs / 1000);
      throw new Error(
        `${getUrlOrigin(url)} accepted the request but did not finish within ${seconds}s. `
        + 'The service is reachable — it is just slow. A busy graphics card (a game, '
        + 'ComfyUI, another model) or a model too large for this computer will do this.',
      );
    }

    // A bad address (TypeError), or a connection refused, reset or closed
    // mid-answer: node:http's errors carry a code such as ECONNREFUSED.
    if (error?.name === 'TypeError' || typeof error?.code === 'string') {
      throw new Error(`Cannot reach local AI service at ${getUrlOrigin(url)}. Make sure Ollama or LM Studio is installed, running, and serving a local API.`);
    }

    throw error;
  } finally {
    clearTimeout(timer);
    if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
  }
}

async function fetchRemoteJson(url, options = {}, timeoutMs = 5000) {
  const text = await fetchText(url, {
    ...options,
    headers: {
      Accept: 'application/vnd.github+json',
      ...(options.headers || {}),
    },
  }, timeoutMs);

  return text ? JSON.parse(text) : {};
}

function getUrlOrigin(url) {
  try {
    return new URL(url).origin;
  } catch {
    return String(url);
  }
}

function getUrlLabel(url) {
  try {
    const parsed = new URL(url);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return String(url);
  }
}

function extractResponseDetail(text) {
  if (!text) return '';

  try {
    const parsed = JSON.parse(text);
    // Ollama says { error: "..." }. OpenAI-style servers, LM Studio among them,
    // say { error: { message: "..." } }, which printed as "[object Object]" and
    // hid what went wrong: LM Studio's "does not expose reasoning
    // configuration" never reached the check that retries without the switch.
    const detail = parsed.error?.message ?? parsed.error ?? parsed.message ?? '';
    return typeof detail === 'string' ? detail : JSON.stringify(detail).slice(0, 240);
  } catch {
    return text.slice(0, 240);
  }
}

const TEXT_RESPONSE_MAX_BYTES = 8 * 1024 * 1024; // 8 MB cap for remote text/HTML

// Stream-read a response body as text with a running byte cap, so an oversized
// (or malicious/hijacked-upstream) body is aborted mid-stream rather than fully
// buffered into main-process memory and only then rejected.
async function readTextCapped(response, maxBytes) {
  const reader = response.body?.getReader?.();
  if (!reader) {
    const buffer = await response.arrayBuffer();
    if (buffer.byteLength > maxBytes) throw new Error(`Response exceeded ${maxBytes} bytes`);
    return new TextDecoder().decode(buffer);
  }
  const decoder = new TextDecoder();
  let text = '';
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    received += value.length;
    if (received > maxBytes) {
      try { await reader.cancel(); } catch { /* ignore */ }
      throw new Error(`Response exceeded ${maxBytes} bytes`);
    }
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}

async function fetchText(url, options = {}, timeoutMs = 3500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      ...options,
      signal: controller.signal,
      headers: {
        'User-Agent': APP_USER_AGENT,
        ...(options.headers || {}),
      },
    });

    if (!response.ok) {
      throw new Error(`${response.status} ${response.statusText}`);
    }

    return await readTextCapped(response, TEXT_RESPONSE_MAX_BYTES);
  } finally {
    clearTimeout(timer);
  }
}

function bytesToGb(bytes) {
  if (!Number.isFinite(bytes)) return 0;
  return Math.round((bytes / 1024 / 1024 / 1024) * 10) / 10;
}

function mbToGb(mb) {
  if (!Number.isFinite(mb)) return 0;
  return Math.round((mb / 1024) * 10) / 10;
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function clampPercent(value) {
  if (!Number.isFinite(value)) return null;
  return Math.min(100, Math.max(0, Math.round(value)));
}

function getCpuTimesSnapshot() {
  return os.cpus().map((cpu) => {
    const total = Object.values(cpu.times).reduce((sum, time) => sum + time, 0);
    return {
      idle: cpu.times.idle,
      total,
    };
  });
}

function calculateCpuLoadPercent(startSnapshot, endSnapshot) {
  const sampleCount = Math.min(startSnapshot.length, endSnapshot.length);
  let idleDelta = 0;
  let totalDelta = 0;

  for (let index = 0; index < sampleCount; index += 1) {
    idleDelta += Math.max(0, endSnapshot[index].idle - startSnapshot[index].idle);
    totalDelta += Math.max(0, endSnapshot[index].total - startSnapshot[index].total);
  }

  if (totalDelta <= 0) return null;
  return clampPercent((1 - idleDelta / totalDelta) * 100);
}

async function getCpuLoadPercent() {
  const startSnapshot = getCpuTimesSnapshot();
  await delay(CPU_LOAD_SAMPLE_MS);
  const sampledLoad = calculateCpuLoadPercent(startSnapshot, getCpuTimesSnapshot());

  if (sampledLoad !== null) {
    return sampledLoad;
  }

  try {
    const load = await si.currentLoad();
    return clampPercent(load.currentLoad) ?? 0;
  } catch {
    return 0;
  }
}

async function getSystemProfile({ checkForUpdates = false } = {}) {
  const [cpu, mem, graphics, osInfo, fsSize, battery] = await Promise.all([
    si.cpu(),
    si.mem(),
    si.graphics(),
    si.osInfo(),
    si.fsSize(),
    si.battery().catch(() => ({ hasBattery: false })),
  ]);

  // The card, its memory pool and any driver problem, resolved the way the
  // command-line fit check resolves them (resolveGpuPool in systemProfile.cjs).
  const { primaryGpu, vramGb, hasUnifiedMemory, driverProblem, cards } = await resolveGpuPool({
    controllers: graphics.controllers,
    memTotal: mem.total,
    platform: process.platform,
    arch: os.arch(),
    run: runCommand,
  });
  const primaryFs = pickModelsFilesystem(fsSize, resolveModelsDir(ollamaModelsDir({ home: os.homedir(), exists: fsSync.existsSync }))) || {};
  const networks = getPrivateNetworkAddresses();
  const cuda = await getCudaStatus(primaryGpu, { checkForUpdates });
  const cpuLoadPercent = await getCpuLoadPercent();
  // How long a chat fits depends on it (ollamaSettings.cjs). A failed read is Ollama's default.
  const ollamaKvCache = await readOllamaKvCache({ platform: process.platform, env: process.env, homedir: os.homedir(), run: runCommand })
    .catch(() => ({ type: 'f16', source: 'default' }));

  const isMac = process.platform === 'darwin';
  const isAppleSilicon = isMac && os.arch() === 'arm64';

  // macOS uses Metal; Windows exposes actual driver version strings.
  const driverVersion = primaryGpu.driverVersion ||
    (isMac ? 'Apple Metal' : 'Unknown');

  return {
    hostname: os.hostname(),
    platform: process.platform,
    arch: os.arch(),
    os: {
      distro: osInfo.distro,
      release: osInfo.release,
      codename: osInfo.codename,
    },
    cpu: {
      manufacturer: cpu.manufacturer,
      brand: cpu.brand,
      physicalCores: cpu.physicalCores,
      cores: cpu.cores,
      loadPercent: cpuLoadPercent,
    },
    memory: summarizeMemory(mem),
    gpu: {
      vendor: primaryGpu.vendor || (isMac ? 'Apple' : 'Unknown'),
      model: primaryGpu.model || (isAppleSilicon ? 'Apple Silicon GPU' : 'Unknown GPU'),
      vramGb,
      // Two or more cards that split models between them (pooledCards in systemProfile.cjs).
      ...(cards ? { cards: cards.map(({ model, vramGb: cardGb }) => ({ model, vramGb: cardGb })) } : {}),
      ...(driverProblem ? { driverProblem } : {}),
      vramUsedGb: cards
        ? (cards.every((card) => card.vramUsedGb != null) ? Math.round(cards.reduce((sum, card) => sum + card.vramUsedGb, 0) * 10) / 10 : null)
        : primaryGpu.memoryUsed ? mbToGb(primaryGpu.memoryUsed) : null,
      gpuLoadPercent: primaryGpu.utilizationGpu ?? null,
      driverVersion,
      bus: primaryGpu.bus || (isMac ? 'Built-in' : 'Unknown'),
      isUnifiedMemory: hasUnifiedMemory,
    },
    ollamaKvCache,
    storage: {
      sizeGb: bytesToGb(primaryFs.size),
      availableGb: bytesToGb(primaryFs.available),
      mount: primaryFs.mount || '',
    },
    battery: {
      hasBattery: Boolean(battery.hasBattery),
      percent: battery.percent || null,
      isCharging: Boolean(battery.isCharging),
      acConnected: battery.acConnected ?? null,
    },
    cuda,
    networks,
  };
}

// `checkForUpdates` gates the only outbound call on this path. Reading the
// machine's own CUDA state (driver, toolkit) is local and always runs; asking
// NVIDIA what the newest toolkit is reaches developer.nvidia.com, so it happens
// only when the user explicitly asks for a rig check — never on launch and never
// on the background reconnect poll.
async function getCudaStatus(primaryGpu = {}, { checkForUpdates = false } = {}) {
  const gpuLabel = `${primaryGpu.vendor || ''} ${primaryGpu.model || ''}`;
  if (!/nvidia/i.test(gpuLabel)) {
    return {
      detected: false,
      status: 'not-nvidia',
      driverVersion: null,
      driverCudaVersion: null,
      toolkitVersion: null,
      latestToolkitVersion: null,
      source: 'GPU scan',
      error: 'No NVIDIA GPU detected.',
    };
  }

  const [smi, nvcc, latest] = await Promise.all([
    getNvidiaSmiInfo(),
    getNvccInfo(),
    // Never fetch on an automatic refresh. A warm cache from an earlier explicit
    // check is still fine to reuse — it costs nothing and keeps the reading.
    checkForUpdates ? getLatestCudaToolkitVersion() : Promise.resolve(latestCudaCache ?? { version: null }),
  ]);
  const latestToolkitVersion = latest.version;
  const detected = Boolean(smi.driverVersion || smi.driverCudaVersion || nvcc.toolkitVersion);
  const status = getCudaStatusValue({
    detected,
    toolkitVersion: nvcc.toolkitVersion,
    driverCudaVersion: smi.driverCudaVersion,
    latestToolkitVersion,
  });
  const errors = [
    smi.error,
    nvcc.error && !nvcc.toolkitVersion ? 'CUDA Toolkit compiler not found in PATH.' : null,
    latest.error,
  ].filter(Boolean);

  return {
    detected,
    status,
    driverVersion: smi.driverVersion || primaryGpu.driverVersion || null,
    driverCudaVersion: smi.driverCudaVersion,
    toolkitVersion: nvcc.toolkitVersion,
    latestToolkitVersion,
    source: latestToolkitVersion ? 'nvidia-smi, nvcc, NVIDIA CUDA Toolkit pages' : 'nvidia-smi, nvcc',
    error: errors.length > 0 ? Array.from(new Set(errors)).join(' ') : null,
  };
}

// ── GPU contention ───────────────────────────────────────────────────────────
// Is something else already hammering the GPU? Aggregate load is trustworthy on
// every vendor; per-process attribution is not (see gpuContention.cjs), so named
// advice comes from an allowlist of known-heavy apps, never from the GPU driver's
// own process list.

/**
 * The system scan's own GPU reading (systeminformation), the last resort for a
 * card nothing else reads. null when the scan has no load figure.
 */
function scanGpuReading(profile) {
  const gpu = profile?.gpu;
  if (!gpu || !Number.isFinite(gpu.gpuLoadPercent)) return null;
  return {
    vramUsedMb: Number.isFinite(gpu.vramUsedGb) ? gpu.vramUsedGb * 1024 : null,
    vramTotalMb: Number.isFinite(gpu.vramGb) && gpu.vramGb > 0 ? gpu.vramGb * 1024 : null,
    utilizationPercent: gpu.gpuLoadPercent,
    source: 'systeminformation',
  };
}

/** How the card is read: gpuProbe.cjs, with this app's command runner and what the system scan knows. */
function gpuProbeContext(profile) {
  return {
    run: runCommand,
    platform: process.platform,
    arch: process.arch,
    gpuName: profile?.gpu?.model,
    fallback: scanGpuReading(profile),
  };
}

async function getGpuContention() {
  // The scan names the card (a PC can have several) and has the last-resort
  // reading. It is cheap relative to the benchmark this gates, and never fatal:
  // a failed scan just means less to work with, which the assessment reports as
  // "unknown".
  const profile = await getSystemProfile().catch(() => null);
  // The median of several readings: a single one of an ordinary desktop can land
  // anywhere between 12% and 44%, so a spot check would warn at random.
  const [load, processNames] = await Promise.all([
    gpuProbe.sampleGpuLoad(gpuProbeContext(profile)),
    gpuProbe.listProcessNames(runCommand),
  ]);
  const apps = gpuContention.matchKnownGpuApps(processNames);
  const assessment = gpuContention.assessGpuContention(load.reading, apps, {
    // On a shared pool, "memory in use" includes ordinary RAM, so that criterion
    // would warn on a machine that is merely busy rather than GPU-busy.
    unifiedMemory: Boolean(profile?.gpu?.isUnifiedMemory),
    reason: load.unreadable ?? undefined,
  });
  return {
    ...assessment,
    message: gpuContention.describeGpuContention(assessment),
    source: load.source,
  };
}

async function getNvidiaSmiInfo() {
  const result = await runCommand('nvidia-smi', [], 3500);
  if (result.error && !result.output) {
    return {
      driverVersion: null,
      driverCudaVersion: null,
      error: 'nvidia-smi was not found or did not answer.',
    };
  }

  return {
    ...parseNvidiaSmiHeader(result.output),
    error: result.error || null,
  };
}

async function getNvccInfo() {
  const result = await runCommand('nvcc', ['--version'], 3500);
  if (result.error && !result.output) {
    return {
      toolkitVersion: null,
      error: result.error,
    };
  }

  return {
    toolkitVersion:
      extractFirstVersion(result.output, /release\s+([\d.]+)/i) ||
      extractFirstVersion(result.output, /V([\d.]+)/i),
    error: result.error || null,
  };
}

async function getLatestCudaToolkitVersion() {
  const now = Date.now();
  const cacheTtl = 1000 * 60 * 60 * 12;
  if (latestCudaCache?.version && now - latestCudaCacheAt < cacheTtl) {
    return latestCudaCache;
  }

  try {
    const [redistIndex, toolkitPage, archivePage] = await Promise.all([
      fetchText(CUDA_REDIST_INDEX_URL, {}, 9000).catch(() => ''),
      fetchText(CUDA_TOOLKIT_URL, {}, 9000).catch(() => ''),
      fetchText(CUDA_TOOLKIT_ARCHIVE_URL, {}, 9000).catch(() => ''),
    ]);
    const version = getHighestVersion([
      ...extractCudaRedistVersions(redistIndex),
      ...extractCudaToolkitVersions(toolkitPage),
      ...extractCudaToolkitVersions(archivePage),
    ]);

    latestCudaCache = {
      version,
      error: version ? null : 'Could not parse latest CUDA Toolkit version from NVIDIA pages.',
    };
  } catch (error) {
    latestCudaCache = {
      version: null,
      error: error.message || 'Could not check NVIDIA CUDA Toolkit latest version.',
    };
  }

  latestCudaCacheAt = now;
  return latestCudaCache;
}

async function runCommand(command, args = [], timeoutMs = 2500) {
  try {
    const { stdout, stderr } = await execFileAsync(command, args, {
      timeout: timeoutMs,
      windowsHide: true,
      maxBuffer: 1024 * 1024,
    });

    return {
      output: `${stdout || ''}\n${stderr || ''}`.trim(),
      error: null,
    };
  } catch (error) {
    return {
      output: `${error.stdout || ''}\n${error.stderr || ''}`.trim(),
      error: error.message || `Could not run ${command}`,
    };
  }
}

function getCudaStatusValue({ detected, toolkitVersion, driverCudaVersion, latestToolkitVersion }) {
  if (!detected) return 'unknown';
  if (!latestToolkitVersion) return 'unknown';
  if (toolkitVersion) {
    return compareVersions(toolkitVersion, latestToolkitVersion) >= 0 ? 'current' : 'behind';
  }
  if (driverCudaVersion) {
    return 'toolkit-missing';
  }
  return 'unknown';
}

function extractFirstVersion(text, pattern) {
  const match = String(text || '').match(pattern);
  return match ? match[1] : null;
}

function extractCudaToolkitVersions(html) {
  return [
    ...Array.from(String(html || '').matchAll(/CUDA Toolkit\s+(\d+(?:\.\d+){1,2})/gi)),
    ...Array.from(String(html || '').matchAll(/cuda[-_/]?(?:toolkit[-_/]?)?(\d+)[-_.](\d+)(?:[-_.](\d+))?/gi))
      .map((match) => [match[0], [match[1], match[2], match[3]].filter(Boolean).join('.')]),
  ]
    .map((match) => match[1])
    .filter(Boolean);
}

function extractCudaRedistVersions(html) {
  return Array.from(String(html || '').matchAll(/redistrib_(\d+(?:\.\d+){1,2})\.json/gi))
    .map((match) => match[1])
    .filter(Boolean);
}

function getHighestVersion(versions) {
  return Array.from(new Set(versions)).sort(compareVersions).pop() || null;
}

function getAppVersion() {
  try {
    return app.getVersion();
  } catch {
    return '0.1.0';
  }
}

function pickRigmatchDownloadAsset(release) {
  const assets = release?.assets || [];
  if (!assets.length) return null;

  const platformTerms = getReleaseAssetTerms();
  const rankedAssets = assets
    .filter((asset) => isRigmatchInstallerAsset(asset?.name || ''))
    .map((asset) => ({
      asset,
      score: scoreReleaseAsset(asset?.name || '', platformTerms),
    }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score);

  return rankedAssets[0]?.asset || null;
}

function getReleaseAssetTerms() {
  if (process.platform === 'linux') {
    return process.arch === 'arm64'
      ? ['linux', 'arm64', 'aarch64', 'appimage', 'deb']
      : ['linux', 'x64', 'x86_64', 'amd64', 'appimage', 'deb'];
  }

  if (process.platform === 'win32') {
    return ['win', 'windows', 'x64', 'exe', 'nsis', 'zip'];
  }

  if (process.platform === 'darwin') {
    return ['mac', 'macos', 'darwin', 'dmg', 'zip', process.arch === 'arm64' ? 'arm64' : 'x64'];
  }

  return [process.arch];
}

function scoreReleaseAsset(name, terms) {
  const lower = String(name).toLowerCase();
  let score = terms.reduce((total, term) => total + (lower.includes(term) ? 1 : 0), 0);

  if (process.platform === 'win32') {
    // A zip copy is offered the new .zip: the setup build would install a
    // second RigMatch beside it.
    const zipCopy = isWindowsZipCopy();
    if (/\.exe$/i.test(name)) score += zipCopy ? 1 : 6;
    if (/\.zip$/i.test(name)) score += zipCopy ? 6 : 1;
  } else if (process.platform === 'darwin') {
    if (/\.dmg$/i.test(name)) score += 6;
    if (/\.zip$/i.test(name)) score += 1;
  } else if (process.platform === 'linux') {
    // Offer the package the app came from: the installed .deb has no
    // APPIMAGE variable, and an AppImage would sit beside it as a second copy.
    const fromAppImage = Boolean(process.env.APPIMAGE);
    if (/\.appimage$/i.test(name)) score += fromAppImage ? 5 : 3;
    if (/\.deb$/i.test(name)) score += fromAppImage ? 3 : 5;
  }

  if (lower.includes('blockmap') || lower.startsWith('latest') || lower.includes('sha256')) score -= 20;
  if (process.arch === 'arm64' && /(x64|x86_64|amd64)/i.test(name)) score -= 10;
  if (process.arch === 'x64' && /arm64|aarch64/i.test(name)) score -= 10;

  return score;
}

function isRigmatchInstallerAsset(name) {
  return /^RigMatch(?:\.AI)?-/i.test(name) && /\.(exe|dmg|appimage|deb|zip)$/i.test(name);
}

function isRigmatchReleaseDownloadUrl(url) {
  let parsed;
  try { parsed = new URL(url); } catch { return false; }
  if (parsed.protocol !== 'https:' || parsed.hostname.toLowerCase() !== 'github.com') return false;
  return /^\/DaveEuson\/RigMatch(?:\.AI)?\/releases\/download\//i.test(parsed.pathname)
    && /\/RigMatch(?:\.AI)?-[^/]+\.(exe|dmg|AppImage|deb|zip)$/i.test(parsed.pathname);
}

function isRigmatchReleasePageUrl(url) {
  let parsed;
  try { parsed = new URL(url); } catch { return false; }
  if (parsed.protocol !== 'https:' || parsed.hostname.toLowerCase() !== 'github.com') return false;
  return /^\/DaveEuson\/RigMatch(?:\.AI)?\/releases(\/tag\/[^/]+)?\/?$/i.test(parsed.pathname);
}

function getPrivateNetworkAddresses() {
  const interfaces = os.networkInterfaces();
  const addresses = [];

  Object.entries(interfaces).forEach(([name, values]) => {
    (values || []).forEach((entry) => {
      if (entry.family !== 'IPv4' || entry.internal) return;
      if (!isPrivateIp(entry.address)) return;
      addresses.push({
        name,
        address: entry.address,
        subnet: entry.address.split('.').slice(0, 3).join('.'),
        isVirtual: isLikelyVirtualInterface(name),
      });
    });
  });

  return addresses.sort(compareNetworkAddresses);
}

function compareNetworkAddresses(a, b) {
  const priorityDelta = getNetworkScanPriority(a) - getNetworkScanPriority(b);
  if (priorityDelta !== 0) return priorityDelta;

  return a.address.localeCompare(b.address, undefined, { numeric: true });
}

function getNetworkScanPriority(network) {
  if (network.isVirtual) return 30;
  if (/ethernet|wi-?fi|wlan|wireless|lan/i.test(network.name)) return 0;
  if (/^192\.168\./.test(network.address)) return 5;
  if (/^10\./.test(network.address)) return 10;
  return 15;
}

function isLikelyVirtualInterface(name) {
  return /vmware|virtualbox|hyper-v|default switch|wsl|loopback|vethernet|docker|tailscale|zerotier|npcap|tunnel|bridge/i.test(
    name,
  );
}

function isPrivateIp(ip) {
  return (
    /^10\./.test(ip) ||
    /^192\.168\./.test(ip) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(ip)
  );
}

// ID-03: Validate that a baseUrl is localhost-only before using it in fetch calls.
function assertLocalhostUrl(url) {
  security.assertLocalhostUrl(url);
}

function assertValidModelName(model) {
  return security.assertValidModelName(model);
}

/**
 * What Ollama says each model can do, from `/api/show`.
 *
 * The vocabulary observed on 0.32.9: `completion` (can answer at all), `vision`
 * (can read an image it is sent), `tools`, and `image` (generates images — and
 * notably arrives *without* `completion`). This replaces guessing from the
 * model's name, which mislabeled anything published under Ollama's `x/`
 * community namespace as an image generator.
 *
 * It also settles a question the name could never answer. An image model can be
 * pulled and reports `capabilities: ['image']`, but asking it to generate
 * anything returns `image generation models are not currently supported` and
 * chatting with it returns `does not support chat`. Ollama distributes them
 * without being able to run them, so RigMatch has to know not to offer one.
 *
 * Cached by name, since a model's capabilities cannot change without the model
 * changing, and fetched in parallel so a large library does not slow a refresh.
 * A failure leaves the field undefined and the caller falls back to the name.
 */
const modelCapabilityCache = new Map();

async function attachModelCapabilities(baseUrl, models) {
  await Promise.all(models.map(async (model) => {
    const key = `${baseUrl}::${model.name}`;
    if (modelCapabilityCache.has(key)) {
      Object.assign(model, modelCapabilityCache.get(key));
      return;
    }
    try {
      const shown = await fetchJson(
        `${baseUrl}/api/show`,
        { method: 'POST', body: JSON.stringify({ name: model.name }) },
        4000,
      );
      const capabilities = Array.isArray(shown?.capabilities)
        ? shown.capabilities.filter((item) => typeof item === 'string').slice(0, 12)
        : undefined;
      // Whether it can hold a conversation at all: see chatFormat.cjs.
      const chatFormat = hasChatFormat(shown);
      // Whether it writes with draft decoding: see draftDecoding.cjs.
      const drafting = draftingFromShow(shown);
      if (capabilities || chatFormat !== undefined || drafting) {
        const known = { ...(capabilities ? { capabilities } : {}), ...(chatFormat !== undefined ? { chatFormat } : {}), ...(drafting ? { drafting } : {}) };
        modelCapabilityCache.set(key, known);
        Object.assign(model, known);
      }
    } catch {
      // An older Ollama has no capabilities field, and a slow one is not worth
      // failing a refresh over. The name heuristics still apply.
    }
  }));
}

async function getOllamaStatus(baseUrl = OLLAMA_LOCAL_URL) {
  assertLocalhostUrl(baseUrl);
  try {
    const startedAt = Date.now();
    const [version, tags] = await Promise.all([
      fetchJson(`${baseUrl}/api/version`, {}, 2000),
      fetchJson(`${baseUrl}/api/tags`, {}, 2500),
    ]);

    const models = (tags.models || []).map((model) => ({
      name: model.name || model.model,
      model: model.model || model.name,
      sizeGb: bytesToGb(model.size),
      modifiedAt: model.modified_at,
      family: model.details?.family,
      parameterSize: model.details?.parameter_size,
      quantization: model.details?.quantization_level,
      // The digest identifies the exact weights. Tags mutate upstream, so a
      // saved score keyed to a tag alone can quietly describe a different
      // model than the one now installed under that name.
      digest: model.digest,
    }));

    await attachModelCapabilities(baseUrl, models);

    return {
      ready: true,
      baseUrl,
      version: version.version || 'Unknown',
      pingMs: Date.now() - startedAt,
      models,
      error: null,
    };
  } catch (error) {
    return {
      ready: false,
      baseUrl,
      version: null,
      pingMs: null,
      models: [],
      error: error.message || 'Ollama is not reachable',
    };
  }
}

/**
 * Basalt, Strata and llama.cpp servers already running on this computer
 * (engineServer.cjs). Remembered by address, because their models travel as
 * provider 'lm-studio' and each LM Studio-only call has to know to stand aside.
 */
const enginesByAddress = new Map();

function engineAddress(baseUrl) {
  return String(baseUrl || '').replace(/\/+$/, '');
}

function engineAt(baseUrl) {
  return enginesByAddress.get(engineAddress(baseUrl)) || null;
}

// The ports last asked for, so a run that looks again on its own looks in the same places.
let lastEnginePorts = enginePorts();

async function getEngineServers(ports = lastEnginePorts) {
  lastEnginePorts = ports;
  const found = await probeEngineServers(fetchJson, ports);
  enginesByAddress.clear();
  for (const server of found) enginesByAddress.set(engineAddress(server.baseUrl), server.engine);
  return found;
}

/** A saved result or a restarted app can name an engine's address before any scan has. */
async function ensureEngineKnown(baseUrl, provider) {
  if (provider !== 'lm-studio' || engineAt(baseUrl)) return;
  let port = '';
  try { port = new URL(baseUrl).port; } catch { return; }
  if (port === '1234') return;
  await getEngineServers().catch(() => {});
}

async function getLmStudioStatus(baseUrl = LM_STUDIO_LOCAL_URL) {
  assertLocalhostUrl(baseUrl);
  const base = baseUrl.replace(/\/$/, '');
  try {
    const startedAt = Date.now();
    // 0.4 and later describe each model; older ones only name it. See lmStudio.cjs.
    const described = await fetchJson(`${lmStudioOrigin(base)}/api/v1/models`, {}, 2500).catch((error) => {
      // Asking for a token is an answer, not an absence: the OpenAI route
      // would refuse too, so say what to change rather than fall back.
      if (/^401 /.test(error.message || '')) throw error;
      return null;
    });
    if (described && Array.isArray(described.models)) {
      return {
        ready: true,
        baseUrl,
        version: '0.4 or later',
        pingMs: Date.now() - startedAt,
        models: described.models.map((model) => lmStudioModelFromRest(model, baseUrl)).filter(Boolean),
        error: null,
      };
    }

    const modelsResponse = await fetchJson(`${base}/models`, {}, 2500);
    const models = (Array.isArray(modelsResponse.data) ? modelsResponse.data : [])
      .map((model) => {
        const id = String(model.id || model.model || model.name || '').trim();
        if (!id) return null;
        return {
          name: id,
          model: id,
          sizeGb: 0,
          modifiedAt: typeof model.created === 'number' ? new Date(model.created * 1000).toISOString() : undefined,
          parameterSize: inferParamsFromModelName(id) || 'Local',
          provider: 'lm-studio',
          providerLabel: 'LM Studio',
          baseUrl,
        };
      })
      .filter(Boolean);

    return {
      ready: true,
      baseUrl,
      version: 'older than 0.4',
      pingMs: Date.now() - startedAt,
      models,
      error: null,
    };
  } catch (error) {
    return {
      ready: false,
      baseUrl,
      version: null,
      pingMs: null,
      models: [],
      error: /^401 /.test(error.message || '') ? LM_STUDIO_TOKEN_MESSAGE : error.message || 'LM Studio is not reachable',
    };
  }
}

async function getOllamaCatalog(options = {}) {
  const fallback = curatedCatalog.map((entry) => ({
    ...entry,
    id: `${entry.name}:${entry.tag}`,
    source: 'Bundled catalog',
    live: false,
  }));
  const now = Date.now();

  if (!options?.force && ollamaCatalogCache?.models?.length && now - ollamaCatalogCacheAt < OLLAMA_CATALOG_CACHE_MS) {
    return {
      ...ollamaCatalogCache,
      syncedAt: new Date(ollamaCatalogCacheAt).toISOString(),
    };
  }

  if (catalogFetchPromise) return catalogFetchPromise;

  catalogFetchPromise = (async () => {
  try {
    // Best-effort: the "x/" namespace (image/video models) isn't part of the
    // regular library listing and lives on its own page. Fetched alongside
    // the library pages (not after) so it doesn't add to the total wait; a
    // failure here just means we fall back to the curated x/ entries, not
    // the whole catalog.
    const [libraryPages, namespaceModels] = await Promise.all([
      getOllamaLibraryPages(),
      fetchOllamaHtml(OLLAMA_NAMESPACE_URL, 7000).then(extractOllamaNamespaceModels).catch(() => []),
    ]);
    const libraryModels = libraryPages.flatMap((html) => extractOllamaLibraryModels(html));
    // A page that answers 200 and lists no models (a Cloudflare challenge, a
    // company proxy's block page) is not a scan: kept as one, it replaced the
    // cache for ten minutes with the bundled list under a "live scan" label.
    if (libraryModels.length === 0) throw new Error('ollama.com sent a page with no models on it');
    const pullsMap = new Map();
    const seenNames = new Set();
    // Namespace models go first so they always survive the family/detail
    // limit slices below, however many regular library models come back.
    // Fine while the "x/" namespace stays small (a couple of models); if it
    // ever grows past OLLAMA_LIBRARY_FAMILY_LIMIT, it would start crowding
    // out regular /library families.
    for (const { name, pulls } of [...namespaceModels, ...libraryModels]) {
      if (!seenNames.has(name)) {
        seenNames.add(name);
        pullsMap.set(name, pulls);
      }
    }
    const uniqueNames = Array.from(seenNames).slice(0, OLLAMA_LIBRARY_FAMILY_LIMIT);
    const detailedNames = uniqueNames.slice(0, OLLAMA_LIBRARY_DETAIL_LIMIT);
    const detailedCatalogs = await mapWithConcurrency(
      detailedNames,
      OLLAMA_DETAIL_CONCURRENCY,
      (name) => getOllamaFamilyCatalog(name).catch(() => []),
    );
    const detailedCatalog = detailedCatalogs.flat().map((entry) => ({
      ...entry,
      pulls: pullsMap.get(entry.name) ?? null,
    }));
    const detailedCatalogNames = new Set(detailedCatalog.map((entry) => entry.name));
    const familyOnlyCatalog = uniqueNames
      .filter((name) => !detailedCatalogNames.has(name))
      .map((name) => ({
        id: `${name}:latest`,
        name,
        tag: 'latest',
        params: 'Unknown',
        sizeGb: null,
        pack: 'Live Family',
        source: 'Ollama library',
        live: true,
        pulls: pullsMap.get(name) ?? null,
      }));
    const liveCatalog = [...detailedCatalog, ...familyOnlyCatalog].slice(0, OLLAMA_LIBRARY_MODEL_LIMIT);

    // What each size can do comes from the family pages fetched above; the
    // release-time snapshot covers families those did not reach.
    const result = {
      syncedAt: new Date().toISOString(),
      source: 'Ollama library live scan',
      models: catalogModels(mergeCatalogs(liveCatalog, fallback)),
      error: null,
    };
    ollamaCatalogCache = result;
    ollamaCatalogCacheAt = Date.now();
    return result;
  } catch (error) {
    if (ollamaCatalogCache?.models?.length) {
      return {
        ...ollamaCatalogCache,
        syncedAt: new Date(ollamaCatalogCacheAt).toISOString(),
        error: `Live sync failed; showing cached Ollama library: ${error.message || 'Could not sync Ollama library'}`,
      };
    }

    return {
      syncedAt: new Date().toISOString(),
      source: 'Bundled catalog',
      models: catalogModels(fallback),
      error: error.message || 'Could not sync Ollama library',
    };
  } finally {
    catalogFetchPromise = null;
  }
  })();

  return catalogFetchPromise;
}

/**
 * What each library family and size can do, as Ollama's own pages said at
 * release time. See applyCapabilitySnapshot in ollamaCatalog.cjs; missing or
 * unreadable just leaves those rows to the name rules.
 */
const OLLAMA_CAPABILITY_SNAPSHOT = (() => {
  try {
    return require('./ollamaCapabilities.json');
  } catch {
    return null;
  }
})();

/**
 * The rows the app is given. Every size in them (the live pages, the bundled
 * list, the snapshot) is ollama.com's decimal GB until here, and a tag with
 * two builds still has both sizes: an Apple chip is given the MLX build's.
 */
function catalogModels(entries) {
  return catalogSizesInGiB(applyCapabilitySnapshot(entries, OLLAMA_CAPABILITY_SNAPSHOT), {
    apple: process.platform === 'darwin' && process.arch === 'arm64',
  });
}

function mergeCatalogs(liveCatalog, fallback) {
  const map = new Map();
  fallback.forEach((entry) => map.set(`${entry.name}:${entry.tag}`, entry));
  liveCatalog.forEach((entry) => {
    map.set(`${entry.name}:${entry.tag}`, entry);
  });
  return Array.from(map.values());
}

const OLLAMA_LIBRARY_MAX_BYTES = 5 * 1024 * 1024; // 5 MB per page

async function fetchOllamaHtml(url, timeoutMs = 7000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': APP_USER_AGENT },
    });
    if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
    const contentType = response.headers.get('content-type') || '';
    if (!contentType.includes('text/html') && !contentType.includes('text/plain')) {
      throw new Error(`Unexpected content-type from Ollama library: ${contentType}`);
    }
    // Stream with a byte cap so an oversized page is aborted mid-download rather
    // than fully buffered before the size check.
    return await readTextCapped(response, OLLAMA_LIBRARY_MAX_BYTES);
  } finally {
    clearTimeout(timer);
  }
}

async function getOllamaLibraryPages() {
  const urls = [
    `${OLLAMA_LIBRARY_URL}?sort=newest`,
    OLLAMA_LIBRARY_URL,
    `${OLLAMA_LIBRARY_URL}?sort=popular`,
  ];
  const pages = await Promise.all(
    urls.map((url) => fetchOllamaHtml(url, 7000).catch(() => '')),
  );
  const usablePages = pages.filter(Boolean);

  if (usablePages.length === 0) {
    throw new Error('Could not reach the Ollama model library.');
  }

  return usablePages;
}

function parsePullCount(text) {
  if (!text) return null;
  const m = String(text).trim().match(/^([\d.]+)\s*([KMBkmb]?)$/);
  if (!m) return null;
  const num = parseFloat(m[1]);
  if (isNaN(num)) return null;
  const mul = { k: 1_000, m: 1_000_000, b: 1_000_000_000 }[m[2].toLowerCase()] || 1;
  return Math.round(num * mul);
}

function extractOllamaLibraryModels(html) {
  const source = String(html || '');
  const results = [];
  const seen = new Set();
  // Each model card is a <li> element on the library list page
  for (const section of source.split(/<li[\s>]/i)) {
    const nameMatch = section.match(/href=["']\/library\/([a-zA-Z0-9._-]+)["']/i);
    if (!nameMatch) continue;
    const name = decodeURIComponentSafe(nameMatch[1]);
    if (!isValidOllamaName(name) || seen.has(name)) continue;
    seen.add(name);
    // Newest first, oldest last. ollama.com has changed this markup three times
    // now, and every time the failure is silent: names keep parsing, pulls all
    // come back null, and the Popularity column quietly renames itself Speed
    // because `hasAnyPullData` is false. A whole column changed meaning and
    // nothing failed.
    //
    // The current shape splits the number and the word across two spans, joined
    // by a non-breaking space — so `([\d.]+[KMBkmb])\s+Pulls` cannot reach from
    // one to the other:
    //
    //   <span >39.9M</span> <span class="hidden sm:flex">&nbsp;Pulls</span>
    //
    // Verified against the live page: 237 of 238 models parse.
    const pullMatch = section.match(/<span[^>]*>\s*([\d.]+\s*[KMBkmb]?)\s*<\/span>\s*<span[^>]*>(?:&nbsp;|\s)*Pulls/i)
      || section.match(/x-test-pull-count[^>]*>([^<]+)<\/span>/i)
      || section.match(/([\d.]+[KMBkmb])\s+Pulls/i)
      || section.match(/"pullCount"\s*:\s*(\d+)/i);
    results.push({ name, pulls: pullMatch ? parsePullCount(pullMatch[1]) : null });
  }
  return results;
}

function extractOllamaLibraryNames(html) {
  return extractOllamaLibraryModels(html).map((m) => m.name);
}

async function getOllamaFamilyCatalog(name) {
  // "x/" namespace models live at ollama.com/x/<name>, not /library/<name>.
  const url = /^x\//i.test(name) ? `https://ollama.com/${name}` : `${OLLAMA_LIBRARY_URL}/${name}`;
  const html = await fetchOllamaHtml(url, 6500);
  const rows = parseOllamaFamilyRows(name, html);

  if (rows.length === 0) {
    // x/ pages link no sizes, but still say what the family is for.
    const facts = parseOllamaFamilyFacts(html);
    const capabilities = ollamaCapabilitiesFor({ name, tag: 'latest', inputs: null, badges: facts.badges, description: facts.description });
    return [{
      id: `${name}:latest`,
      name,
      tag: 'latest',
      params: 'Unknown',
      sizeGb: null,
      pack: 'Live Family',
      source: 'Ollama library',
      live: true,
      ...(capabilities ? { capabilities } : {}),
      ...(facts.description ? { description: facts.description } : {}),
    }];
  }

  return rows;
}

async function mapWithConcurrency(items, limit, mapper) {
  const results = [];
  let index = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length) {
      const currentIndex = index;
      index += 1;
      results[currentIndex] = await mapper(items[currentIndex], currentIndex);
    }
  });

  await Promise.all(workers);
  return results;
}

async function scanLanForOllama() {
  const startedAt = Date.now();
  const networks = getPrivateNetworkAddresses();
  const local = await getOllamaStatus();
  const hosts = local.ready
    ? [{
      id: 'localhost',
      hostname: `${os.hostname()} (Localhost)`,
      ip: '127.0.0.1',
      provider: 'Ollama',
      models: local.models.length,
      status: 'Ready',
      pingMs: local.pingMs,
      baseUrl: OLLAMA_LOCAL_URL,
      isLocal: true,
    }]
    : [];

  return {
    scannedAt: new Date().toISOString(),
    durationMs: Date.now() - startedAt,
    checkedHosts: 1,
    subnets: [],
    networks,
    hosts,
  };
}

async function addHostByAddress() {
  throw new Error('Remote Ollama hosts are disabled for v1. Remote runners are planned for RigMatch 2.0.');
}

async function pullModel(request = {}, sender) {
  const model = assertValidModelName(request.model);
  const baseUrl = request.baseUrl || OLLAMA_LOCAL_URL;
  assertLocalhostUrl(baseUrl);
  const progressId = typeof request.progressId === 'string' && request.progressId.length <= 120
    ? request.progressId
    : `pull-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  const emit = createPullProgressEmitter(sender, {
    id: progressId,
    model,
    baseUrl,
  });
  const controller = new AbortController();
  let abortReason = null;
  activePullControllers.set(progressId, {
    controller,
    abort(reason = 'cancel') {
      abortReason = reason;
      controller.abort();
    },
  });
  // Silence, not total time. A fixed 45 minutes aborted a 40 GB pull on a slow
  // link while it was making steady progress. Ollama reports progress many
  // times a second, so ten minutes of nothing means it has stopped.
  const stallMs = 1000 * 60 * 10;
  const onStall = () => controller.abort();
  let timer = setTimeout(onStall, stallMs);
  const keepAlive = () => {
    clearTimeout(timer);
    timer = setTimeout(onStall, stallMs);
  };
  let lastStatus = 'Pulled';

  emit({
    phase: 'started',
    status: 'Starting download',
    percent: null,
    completedBytes: null,
    totalBytes: null,
    speedBps: null,
  }, true);

  try {
    // node:http, not fetch: fetch also drops a body that sends nothing for 300
    // seconds, and Ollama is that quiet while it checks a large download on a
    // slow disk. stallMs above is the only timer (localHttp.cjs).
    const response = await localStream(`${baseUrl}/api/pull`, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        stream: true,
      }),
    });

    if (!response.ok) {
      const detail = extractResponseDetail(await response.text());
      throw new Error(`${response.status} ${response.statusText} from ${getUrlLabel(`${baseUrl}/api/pull`)}${detail ? `: ${detail}` : ''}`);
    }

    if (!response.body) {
      emit({
        phase: 'pulling',
        status: 'Ollama did not stream progress, waiting for completion',
        percent: null,
        completedBytes: null,
        totalBytes: null,
        speedBps: null,
      }, true);
      emit({
        phase: 'complete',
        status: 'Download complete',
        percent: 100,
        completedBytes: null,
        totalBytes: null,
        speedBps: 0,
      }, true);
      return {
        model,
        baseUrl,
        status: 'Pulled',
        completedAt: new Date().toISOString(),
      };
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const tracker = createPullProgressTracker();
    let buffer = '';
    // Ollama ends a finished pull with a "success" line, which the parser turns
    // into phase 'complete'. Nothing else counts as finished.
    let confirmed = false;

    while (true) {
      let chunk;
      try {
        chunk = await reader.read();
      } catch (error) {
        // The connection closed partway: the same as a stream that stops, so
        // the check below asks Ollama whether the model is there.
        if (error?.code !== 'ECONNRESET') throw error;
        chunk = { value: undefined, done: true };
      }
      const { value, done } = chunk;
      if (value) {
        keepAlive();
        buffer += decoder.decode(value, { stream: !done });
      }

      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || '';

      for (const line of lines) {
        const update = normalizePullProgressLine(line, tracker);
        if (!update) continue;
        if (update.error) throw new Error(update.error);
        if (update.phase === 'complete') confirmed = true;
        lastStatus = update.status || lastStatus;
        emit(update, update.phase !== 'pulling');
      }

      if (done) break;
    }

    const finalUpdate = normalizePullProgressLine(buffer, tracker);
    if (finalUpdate?.error) throw new Error(finalUpdate.error);
    if (finalUpdate) {
      if (finalUpdate.phase === 'complete') confirmed = true;
      lastStatus = finalUpdate.status || lastStatus;
      emit(finalUpdate, finalUpdate.phase !== 'pulling');
    }

    // A stream that simply stops — a dropped connection, a proxy giving up —
    // used to be reported as complete at 100%, and the model was shown "On
    // your PC" when it was not. Ask Ollama before calling it done; it keeps the
    // partial layers, so starting again resumes.
    if (!confirmed && !(await ollamaHasModel(baseUrl, model))) {
      const at = tracker.lastTotalBytes && tracker.lastCompletedBytes !== null
        ? ` at ${Math.round((tracker.lastCompletedBytes / tracker.lastTotalBytes) * 100)}%`
        : '';
      throw new Error(`The download of ${model} stopped${at} before Ollama confirmed it. Start it again to pick up where it left off.`);
    }

    emit({
      phase: 'complete',
      status: 'Download complete',
      percent: 100,
      completedBytes: tracker.lastCompletedBytes,
      totalBytes: tracker.lastTotalBytes,
      speedBps: 0,
      digest: tracker.lastDigest,
    }, true);
  } catch (error) {
    const message = error?.name === 'AbortError'
      ? abortReason === 'pause'
        ? `Paused ${model}. Start Download will resume through Ollama.`
        : abortReason === 'cancel'
          ? `Canceled ${model}.`
          : `Stopped downloading ${model} from ${getUrlOrigin(baseUrl)}: nothing arrived for ${Math.round(stallMs / 60000)} minutes.`
      : getLogErrorMessage(error);
    emit({
      phase: 'failed',
      status: abortReason === 'pause' ? 'Download paused' : abortReason === 'cancel' ? 'Download canceled' : 'Download failed',
      percent: null,
      completedBytes: null,
      totalBytes: null,
      speedBps: 0,
      error: message,
    }, true);

    if (error?.name === 'AbortError') {
      throw new Error(message);
    }

    // node:http's connection errors carry a code such as ECONNREFUSED.
    if (error?.name === 'TypeError' || typeof error?.code === 'string') {
      throw new Error(`Cannot reach local Ollama at ${getUrlOrigin(baseUrl)}. Make sure the Ollama app is installed and running on this computer.`);
    }

    throw error;
  } finally {
    clearTimeout(timer);
    if (activePullControllers.get(progressId)?.controller === controller) activePullControllers.delete(progressId);
  }

  return {
    model,
    baseUrl,
    status: lastStatus,
    completedAt: new Date().toISOString(),
  };
}

function createPullProgressEmitter(sender, baseUpdate) {
  let lastEmitAt = 0;
  let lastPercent = null;

  return (partial, force = false) => {
    const now = Date.now();
    const update = {
      ...baseUpdate,
      phase: partial.phase || 'pulling',
      status: partial.status || 'Downloading',
      percent: typeof partial.percent === 'number' ? Math.max(0, Math.min(100, Math.round(partial.percent))) : null,
      completedBytes: normalizeByteCount(partial.completedBytes),
      totalBytes: normalizeByteCount(partial.totalBytes),
      speedBps: normalizeByteCount(partial.speedBps),
      digest: partial.digest || null,
      error: partial.error || null,
      updatedAt: new Date(now).toISOString(),
    };
    const percentChanged = update.percent !== lastPercent;

    if (!force && update.phase === 'pulling' && now - lastEmitAt < 250 && !percentChanged) {
      return;
    }

    lastEmitAt = now;
    lastPercent = update.percent;

    if (sender && !sender.isDestroyed()) {
      sender.send('ollama:pullProgress', update);
    }
  };
}

async function deleteModel(request = {}) {
  const model = assertValidModelName(request.model);
  const baseUrl = request.baseUrl || OLLAMA_LOCAL_URL;
  assertLocalhostUrl(baseUrl);

  await fetchJson(
    `${baseUrl}/api/delete`,
    {
      method: 'DELETE',
      body: JSON.stringify({
        model,
      }),
    },
    120000,
  );

  await appendAppLog({
    level: 'warn',
    source: 'ollama',
    message: `Deleted model: ${model}`,
    details: {
      model,
      baseUrl,
    },
  });

  return {
    model,
    baseUrl,
    status: 'Deleted',
    completedAt: new Date().toISOString(),
  };
}

function benchmarkStatusPayload() {
  return activeBenchmark
    ? {
      running: true,
      progressId: activeBenchmark.progressId,
      model: activeBenchmark.model,
      snapshot: activeBenchmark.snapshot,
    }
    : { running: false };
}

function broadcastBenchmarkStatus() {
  const payload = benchmarkStatusPayload();
  for (const win of BrowserWindow.getAllWindows()) {
    if (win.isDestroyed()) continue;
    // A crashed or reloading renderer throws here, and this runs before the
    // benchmark's try block: the throw left benchmarkRunning true for good.
    try { win.webContents.send('benchmark:status', payload); } catch { /* frame is gone */ }
  }
}

/**
 * Ask Ollama to drop a model from memory.
 *
 * Ollama keeps a model resident for keep_alive after its last request, and the
 * benchmark asks for 10m so a model is not reloaded between its own questions.
 * Nothing used to release it afterwards, so in a Speed Dating run every tested
 * model stayed in VRAM and the next one loaded alongside it. On a 12GB card the
 * later contestants ran out of room and spilled to the CPU — observed at
 * 11.3/12GB committed with the GPU at 14% and the CPU pinned at 100%.
 *
 * That makes a score depend on test order: the first model gets the whole card,
 * the fifth competes with four corpses. Unloading between models is what makes
 * "everyone gets the same questions" also mean "everyone gets the same machine".
 *
 * keep_alive: 0 is Ollama's documented unload. Best-effort — a failure here must
 * never fail the run, since the score is already collected by this point.
 */
async function unloadBenchmarkModel(baseUrl, model) {
  if (!baseUrl || !model) return;
  try {
    // keep_alive 0, then wait for /api/ps to show the card free
    // (unloadOllamaModel, shared with the command-line speed test).
    if (await unloadOllamaModel({ fetchJson, baseUrl, model, settleMs: UNLOAD_SETTLE_TIMEOUT_MS })) return;
    // Still listed: the next speed test or context check waits for it, rather
    // than taking RigMatch's own model for another program's.
    noteStillReleasing(baseUrl, model);
    await appendAppLog({
      level: 'warn',
      source: 'benchmark',
      message: `${model} was still resident ${UNLOAD_SETTLE_TIMEOUT_MS}ms after unload; the next model may have less VRAM.`,
      details: { model },
    });
  } catch (error) {
    await appendAppLog({
      level: 'warn',
      source: 'benchmark',
      message: `Could not unload ${model} after its test; the next model may have less VRAM.`,
      details: { model, error: serializeError(error) },
    });
  }
}

/**
 * The machine half of a RigScore stamp: the card, its memory and driver, and
 * this app's version. Read fresh for each tier, so a driver updated between
 * two runs is named on the second.
 */
async function readRigMachine() {
  const profile = await getSystemProfile().catch(() => null);
  const gpu = profile?.gpu;
  const driver = profile?.cuda?.driverVersion || gpu?.driverVersion;
  return {
    gpu: gpu?.model && !/^Unknown/i.test(gpu.model) ? gpu.model : undefined,
    // One card's own memory where several split models: a tier runs on one card, and the scoreboard groups by card.
    vramGb: gpu?.cards?.length > 1 ? Math.max(...gpu.cards.map((card) => card.vramGb)) : Number.isFinite(gpu?.vramGb) ? gpu.vramGb : 0,
    driverVersion: driver && driver !== 'Unknown' ? driver : undefined,
    isUnifiedMemory: Boolean(gpu?.isUnifiedMemory),
    appVersion: app.getVersion(),
  };
}

/**
 * One RigScore tier on the local Ollama (rigScoreRunner.cjs). Local only: a
 * remote host's card cannot be read, so its score would carry no honest stamp.
 */
async function runRigScore(request = {}, sender) {
  if (benchmarkRunning) throw new Error('A test is running. The speed test waits until it has finished.');
  if (activeRigScore) throw new Error('A speed test is already running.');
  const progressId = typeof request?.progressId === 'string' && request.progressId
    ? request.progressId
    : `rig-${Date.now().toString(36)}`;
  let finished;
  activeRigScore = { progressId, abort: new AbortController(), finished: new Promise((resolve) => { finished = resolve; }) };
  try {
    return await runRigTier({
      request,
      baseUrl: OLLAMA_LOCAL_URL,
      fetchJson,
      readMachine: readRigMachine,
      unloadModel: unloadBenchmarkModel,
      // RigMatch's own leftovers: Labs' models and its chat's. A model any
      // other program loaded is left alone, and the test waits for it.
      beforeRun: async () => {
        await releaseOllamaLabModels();
        await releaseOllamaChatModels();
      },
      isUnsupportedThinkError,
      signal: activeRigScore.abort.signal,
      onProgress: (update) => {
        if (!sender.isDestroyed()) sender.send('rigscore:progress', { id: progressId, ...update });
      },
      // Looks at the card between the requests for a program that is not Ollama's
      // coming to use it (gpuProbe.cjs); it never touches a request or a model.
      watch: gpuProbe.createGpuWatch((machine) => ({
        ...gpuProbeContext(null),
        gpuName: machine.gpu,
        unifiedMemory: Boolean(machine.isUnifiedMemory),
      })),
    });
  } finally {
    activeRigScore = null;
    finished();
  }
}

/**
 * The context-endurance check on the local Ollama (enduranceRunner.cjs): one
 * model at 2K, 8K and 16K. Local only, for the reason runRigScore gives. It
 * holds the speed test's slot, and Stop is the speed test's rigscore:cancel.
 */
async function runContextEndurance(request = {}, sender) {
  if (benchmarkRunning) throw new Error('A test is running. The context check waits until it has finished.');
  if (activeRigScore) throw new Error('A speed test is already running.');
  const progressId = typeof request?.progressId === 'string' && request.progressId
    ? request.progressId
    : `endurance-${Date.now().toString(36)}`;
  let finished;
  activeRigScore = { progressId, abort: new AbortController(), finished: new Promise((resolve) => { finished = resolve; }) };
  try {
    return await runEndurance({
      request,
      baseUrl: OLLAMA_LOCAL_URL,
      fetchJson,
      readMachine: readRigMachine,
      unloadModel: unloadBenchmarkModel,
      beforeRun: async () => {
        await releaseOllamaLabModels();
        await releaseOllamaChatModels();
      },
      isUnsupportedThinkError,
      signal: activeRigScore.abort.signal,
      onProgress: (update) => {
        if (!sender.isDestroyed()) sender.send('endurance:progress', { id: progressId, ...update });
      },
    });
  } finally {
    activeRigScore = null;
    finished();
  }
}

/**
 * The pal check on the local Ollama (palCheckRunner.cjs): one model plays a
 * person in a short chat. It loads a model, so it holds the speed test's slot
 * like the context check, and Stop is the same rigscore:cancel.
 */
async function runPalConversation(request = {}, sender) {
  if (benchmarkRunning) throw new Error('A test is running. The pal check waits until it has finished.');
  if (activeRigScore) throw new Error('A speed test or check is already running.');
  const progressId = typeof request?.progressId === 'string' && request.progressId
    ? request.progressId
    : `pal-${Date.now().toString(36)}`;
  let finished;
  activeRigScore = { progressId, abort: new AbortController(), finished: new Promise((resolve) => { finished = resolve; }) };
  try {
    return await runPalCheck({
      request,
      baseUrl: OLLAMA_LOCAL_URL,
      fetchJson,
      readMachine: readRigMachine,
      unloadModel: unloadBenchmarkModel,
      beforeRun: async () => {
        await releaseOllamaLabModels();
        await releaseOllamaChatModels();
      },
      isUnsupportedThinkError,
      signal: activeRigScore.abort.signal,
      onProgress: (update) => {
        if (!sender.isDestroyed()) sender.send('pal:progress', { id: progressId, ...update });
      },
    });
  } finally {
    activeRigScore = null;
    finished();
  }
}

/**
 * The coding-agent check on the local Ollama (codingAgentRunner.cjs): tool
 * jobs at 8K, then a 20,000-token prompt at 64K. It loads a model, so it holds
 * the speed test's slot like the other checks, and Stop is rigscore:cancel.
 */
async function runCodingAgentCheck(request = {}, sender) {
  if (benchmarkRunning) throw new Error('A test is running. The coding-agent check waits until it has finished.');
  if (activeRigScore) throw new Error('A speed test or check is already running.');
  const progressId = typeof request?.progressId === 'string' && request.progressId
    ? request.progressId
    : `coding-${Date.now().toString(36)}`;
  let finished;
  activeRigScore = { progressId, abort: new AbortController(), finished: new Promise((resolve) => { finished = resolve; }) };
  try {
    return await runCodingCheck({
      request,
      baseUrl: OLLAMA_LOCAL_URL,
      fetchJson,
      readMachine: readRigMachine,
      unloadModel: unloadBenchmarkModel,
      beforeRun: async () => {
        await releaseOllamaLabModels();
        await releaseOllamaChatModels();
      },
      isUnsupportedThinkError,
      signal: activeRigScore.abort.signal,
      onProgress: (update) => {
        if (!sender.isDestroyed()) sender.send('coding:progress', { id: progressId, ...update });
      },
    });
  } finally {
    activeRigScore = null;
    finished();
  }
}

/**
 * The draft decoding check on the local Ollama (draftCheckRunner.cjs): the
 * same two answers with drafting on and off. Two loads, so it holds the speed
 * test's slot like the other checks, and Stop is rigscore:cancel.
 */
async function runDraftDecodingCheck(request = {}, sender) {
  if (benchmarkRunning) throw new Error('A test is running. The draft decoding check waits until it has finished.');
  if (activeRigScore) throw new Error('A speed test or check is already running.');
  const progressId = typeof request?.progressId === 'string' && request.progressId
    ? request.progressId
    : `draft-${Date.now().toString(36)}`;
  let finished;
  activeRigScore = { progressId, abort: new AbortController(), finished: new Promise((resolve) => { finished = resolve; }) };
  try {
    return await runDraftCheck({
      request,
      baseUrl: OLLAMA_LOCAL_URL,
      fetchJson,
      readMachine: readRigMachine,
      unloadModel: unloadBenchmarkModel,
      beforeRun: async () => {
        await releaseOllamaLabModels();
        await releaseOllamaChatModels();
      },
      isUnsupportedThinkError,
      signal: activeRigScore.abort.signal,
      onProgress: (update) => {
        if (!sender.isDestroyed()) sender.send('draft:progress', { id: progressId, ...update });
      },
    });
  } finally {
    activeRigScore = null;
    finished();
  }
}

async function runBenchmark(request = {}, sender) {
  if (benchmarkRunning) {
    throw new Error('A benchmark is already running. Please wait for it to complete.');
  }
  if (activeRigScore) {
    throw new Error('A speed test is running. Please wait for it to finish, or stop it on My PC.');
  }
  // Every run gets an id, because Stop names the run it stops. A script, or a
  // window that reloaded, started runs without one, and the load strip showed
  // them with no way to stop them. A window ignores progress for ids it
  // didn't start.
  if (typeof request.progressId !== 'string' || !request.progressId) {
    request = { ...request, progressId: `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}` };
  }
  benchmarkRunning = true;
  activeBenchmark = {
    progressId: request.progressId,
    model: request.model,
    startedAt: Date.now(),
    snapshot: null,
    // What LM Studio had loaded before this run's warm-up; null until then.
    lmStudioKeep: null,
    // A scripted run's longer answer allowance (benchmarkGenerateOptions).
    answerTokens: Number.isInteger(request.answerTokens) ? Math.max(64, Math.min(2000, request.answerTokens)) : null,
  };
  activeBenchmarkAbort = new AbortController();
  let finished;
  activeBenchmarkFinished = new Promise((resolve) => { finished = resolve; });
  broadcastBenchmarkStatus();
  try {
    return await runBenchmarkInner(request, sender, activeBenchmarkAbort.signal);
  } finally {
    // Free the card before the next contestant loads, however this run ended.
    //
    // Guarded, because this used to be able to strand the app. Both exit paths
    // of unloadBenchmarkModel ended in an appendAppLog that could throw (it
    // no longer does: appLog.cjs) — so one failed log write (full disk,
    // permissions, a roaming profile) threw out of this finally block *before*
    // the line below, leaving benchmarkRunning true for the life of the
    // process. Every later run then died with "A benchmark is already
    // running." until the app was restarted, and a full disk is exactly the
    // condition that causes it.
    try {
      const runBaseUrl = typeof request.baseUrl === 'string' && request.baseUrl ? request.baseUrl : OLLAMA_LOCAL_URL;
      if (normalizeLocalProvider(request.provider, runBaseUrl) === 'lm-studio') {
        // Only after the warm-up was reached. Before it RigMatch has loaded
        // nothing, and an empty keep list would unload a copy the user had
        // loaded themselves: a run that failed its first log write did that.
        const keep = activeBenchmark?.lmStudioKeep;
        if (Array.isArray(keep)) await unloadLmStudioModel(runBaseUrl, request.model, keep);
      } else {
        await unloadBenchmarkModel(runBaseUrl, request.model);
      }
    } catch {
      // Best effort: the unload is an optimization, not a correctness
      // requirement. Ollama releases the model on its own keep-alive timer.
    }
    benchmarkRunning = false;
    if (activeBenchmark?.progressId) canceledBenchmarkIds.delete(activeBenchmark.progressId);
    activeBenchmark = null;
    activeBenchmarkAbort = null;
    activeBenchmarkFinished = null;
    finished();
    broadcastBenchmarkStatus();
  }
}

/**
 * One answer the PC broke, asked again with the run's own settings, and the
 * run scored again with it (benchmarkRetest.cjs). Nothing else in the run is
 * asked again. It goes through runBenchmark, so it waits its turn, warms the
 * model, can be stopped, and frees the card after, like any test.
 */
async function retestBenchmarkPrompt(request = {}, sender) {
  const previous = request?.previous;
  const promptId = String(request?.promptId ?? '');
  const firstTry = Array.isArray(previous?.prompts) ? previous.prompts.find((prompt) => prompt?.id === promptId) : null;
  if (!firstTry) throw new Error('That answer is not part of this test.');
  // A history saved when storage was nearly full keeps the scores but not the
  // question's text (dropTranscripts in safeStorage.ts), and an empty question
  // would be asked as the whole default test.
  if (!String(firstTry.prompt ?? '').trim()) {
    throw new Error('This question cannot be asked again: storage was nearly full when the test was saved, so its text was not kept. Test the model again instead.');
  }
  if (!canRetest(firstTry)) {
    throw new Error('Only an answer the PC broke can be asked again. At temperature 0 a model gives the same answer each time, so anything else would come back unchanged.');
  }
  const single = await runBenchmark({
    ...(request.settings && typeof request.settings === 'object' ? request.settings : {}),
    model: previous.model,
    baseUrl: previous.baseUrl,
    progressId: typeof request.progressId === 'string' ? request.progressId : undefined,
    retestPrompt: { id: firstTry.id, label: firstTry.label, type: firstTry.type, prompt: firstTry.prompt },
    // Asked the way the rest of the run was.
    sampling: previous.sampling === 'model' ? 'model' : 'fixed',
  }, sender);
  const answer = single.prompts.find((prompt) => prompt.id === promptId) ?? single.prompts[0];
  return mergeRetest(previous, answer);
}

// Benchmark progressIds the user has asked to stop (via benchmark:cancel). The
// run loop checks this between question runs; the AbortController additionally
// aborts the in-flight generation so Stop takes effect mid-question.
const canceledBenchmarkIds = new Set();
let activeBenchmarkAbort = null;
// Settles once the running benchmark has unloaded its model, for a quit to wait on.
let activeBenchmarkFinished = null;

async function runBenchmarkInner(request = {}, sender, signal) {
  const model = assertValidModelName(request.model);
  const baseUrl = request.baseUrl || OLLAMA_LOCAL_URL;
  assertLocalhostUrl(baseUrl);
  const provider = normalizeLocalProvider(request.provider, baseUrl);
  await ensureEngineKnown(baseUrl, provider);
  const providerLabel = getLocalProviderLabel(provider, baseUrl);
  const questionCount = normalizeBenchmarkQuestionCount(request.questionCount);
  // A retest asks one saved question again, under its saved id (benchmarkRetest.cjs).
  // Never the default set in its place, which normalizeBenchmarkQuestions gives
  // for a question with no text: the model would sit a whole test, and its first
  // answer would be taken for the retested one.
  if (request.retestPrompt && !String(request.retestPrompt.prompt ?? '').trim()) {
    throw new Error('This question cannot be asked again: its text was not kept.');
  }
  const benchmarkPrompts = request.retestPrompt
    ? normalizeBenchmarkQuestions([request.retestPrompt]).map((prompt) => ({ ...prompt, id: String(request.retestPrompt.id) }))
    : buildBenchmarkPromptPlan(questionCount, request.questions);
  const progressId = typeof request.progressId === 'string' ? request.progressId : null;
  // How each answer is asked (modelSettings.cjs): the same fixed settings for
  // every model, or each model's own. LM Studio's chat sets its own
  // temperature of 0 (lmStudio.cjs), so there it is always the fixed settings.
  const sampling = request.sampling === 'model' && provider !== 'lm-studio' ? 'model' : 'fixed';
  if (activeBenchmark) activeBenchmark.sampling = sampling;

  // LLM-as-judge quality scoring (opt-in). Local judging runs through the same
  // Ollama /api/generate as the contestants; cloud judging (strictly opt-in —
  // sends graded content to OpenRouter and costs credits) needs a model id and an
  // API key. Anything malformed or missing quietly falls back to the heuristic.
  const rawJudgeModel = typeof request.judgeModel === 'string' ? request.judgeModel.trim() : '';
  let judgeModel = '';
  try {
    if (rawJudgeModel) judgeModel = assertValidModelName(rawJudgeModel);
  } catch { judgeModel = ''; }
  const judgeProvider = request.judgeProvider === 'openrouter' ? 'openrouter' : 'local';
  const judgeApiKey = typeof request.judgeApiKey === 'string' ? request.judgeApiKey.trim() : '';
  // A local judge runs on its own provider (judgeEndpoint, below), not on the
  // contestant's. It used to be sent to the contestant's server with Ollama's
  // API, so an LM Studio contestant could never be judged.
  const judgeUsable = Boolean(judgeModel) && (
    judgeProvider === 'openrouter' ? Boolean(judgeApiKey) : true
  );
  const useJudge = request.qualityMode === 'judge' && judgeUsable;
  /**
   * Judge the answers the rules genuinely cannot mark, even when judging is off.
   *
   * Chat and writing questions have no shape to match, so the heuristic scores
   * them by length — which is not a measurement, and 0.6 stopped it crowning
   * anyone. That left those goals graded but uncrownable unless the user found
   * the judge setting, which is honest and useless. So the judge marks exactly
   * the questions that need it and nothing else: a coding or JSON run pays
   * nothing, and a chat run pays only for its chat questions.
   *
   * `qualityMode: 'judge'` still means judge EVERYTHING — an explicit choice is
   * never quietly narrowed.
   */
  // Deliberately LOCAL ONLY, and never the configured cloud judge: engaging a
  // paid, off-machine judge without being asked would break both the wallet
  // and the promise that nothing leaves this computer.
  // Never the model being tested: a model marking its own answers grades
  // itself generously, and that score goes on to crown a Match. In a lineup
  // every contestant is the model under test in turn, so picking a single
  // judge up front would guarantee self-grading for one of them.
  // Nor the same weights in the other provider: the renderer sends each
  // installed model's weights key (modelWeightsKey) in judgeEndpoints.
  // The renderer sends every identity of each model (modelIdentities: name
  // key, digest, build), so `qwen3:latest` is known to be `qwen3:8b`, and a
  // code-named copy from Ollama 0.40 is known to be its model. A plain string
  // from an older renderer still compares.
  const identities = (name) => [].concat(request.judgeEndpoints?.[name]?.weights ?? []).filter(Boolean);
  const ownWeights = identities(model);
  const autoJudgeCandidates = (Array.isArray(request.autoJudgeModels) ? request.autoJudgeModels : [])
    .map((name) => String(name || '').trim())
    .filter((name) => name && name !== model && !identities(name).some((identity) => ownWeights.includes(identity)));
  const autoJudgeModel = autoJudgeCandidates[0] || '';
  const autoJudgeUnmarkable = !useJudge && Boolean(autoJudgeModel);
  const judgeEndpoint = (name) => resolveJudgeEndpoint(request.judgeEndpoints, name, baseUrl, provider);
  /**
   * The automatic judge for a drawing: the first candidate that can see.
   *
   * Taking the first candidate, as other questions do, judged the top model
   * by the next one in the list, which may only read code, while every other
   * contestant's picture was looked at: one show, two kinds of mark. Falls
   * back to the usual judge when no candidate can see. Found once a run.
   */
  let drawingAutoJudge = null;
  const drawingAutoJudgeName = async () => {
    if (drawingAutoJudge !== null) return drawingAutoJudge;
    drawingAutoJudge = autoJudgeModel;
    for (const name of autoJudgeCandidates) {
      const endpoint = judgeEndpoint(name);
      if (endpoint.provider === 'ollama' && (await judgeCapabilities(endpoint.baseUrl, name)).includes('vision')) {
        drawingAutoJudge = name;
        break;
      }
    }
    return drawingAutoJudge;
  };
  /** Whether a judge looks at a drawing's picture or reads its code (drawingRound.cjs). */
  const drawingJudgeKind = async (name, local = true) => {
    const endpoint = judgeEndpoint(name);
    const capabilities = local && endpoint.provider === 'ollama' ? await judgeCapabilities(endpoint.baseUrl, name) : [];
    return drawingJudgeMode({ local, provider: endpoint.provider, capabilities });
  };
  /**
   * The judge averaged with the first (judgePanel.cjs): the next candidate that
   * is a different model, and for a drawing one that judges the same way, by
   * picture or by code. Found once a run for each first judge and kind.
   */
  const secondJudges = new Map();
  const secondJudgeName = async (primary, drawing) => {
    const key = `${drawing ? 'drawing' : 'text'}:${primary}`;
    if (!secondJudges.has(key)) {
      const primaryWeights = identities(primary);
      const others = autoJudgeCandidates.filter((name) => !identities(name).some((identity) => primaryWeights.includes(identity)));
      const kind = drawing ? await drawingJudgeKind(primary) : null;
      secondJudges.set(key, await secondJudge(primary, others, drawing ? async (name) => (await drawingJudgeKind(name)) === kind : undefined));
    }
    return secondJudges.get(key);
  };
  const sendProgress = (update) => {
    const payload = {
      id: progressId,
      model,
      promptTotal: benchmarkPrompts.length,
      ...update,
    };
    // Mirror the latest progress so a reloaded/late renderer can re-attach,
    // and tell every window: the load strip's "question 3 of 10" for a test
    // a window didn't start comes only from here. A few updates a question.
    if (activeBenchmark && activeBenchmark.progressId === progressId) {
      activeBenchmark.snapshot = payload;
      broadcastBenchmarkStatus();
    }
    if (!progressId || !sender || sender.isDestroyed()) return;
    sender.send('benchmark:progress', payload);
  };

  if (!model) {
    throw new Error('No model selected for benchmark');
  }

  const promptResults = [];
  const startedAt = Date.now();
  const rawRuns = [];

  await appendAppLog({
    level: 'info',
    source: 'benchmark',
    message: `Benchmark started: ${model}`,
    details: {
      model,
      baseUrl,
      questionCount,
      benchmarkMode: provider === 'lm-studio' ? 'lm-studio' : 'ollama-parity',
      provider,
      qualityScoring: useJudge ? 'judge' : autoJudgeUnmarkable ? 'heuristic + judge for unmarkable' : 'heuristic',
      sampling,
      judgeModel: useJudge ? judgeModel : autoJudgeUnmarkable ? autoJudgeModel : null,
      judgeProvider: useJudge ? judgeProvider : autoJudgeUnmarkable ? 'local' : null,
      thinkingDisabled: BENCHMARK_THINK_DISABLED,
      warmup: {
        enabled: true,
        scored: false,
        keepAlive: BENCHMARK_KEEP_ALIVE,
      },
      options: benchmarkGenerateOptions(),
      prompts: benchmarkPrompts.map((prompt) => ({
        id: prompt.id,
        label: prompt.label,
        type: prompt.type,
      })),
    },
  });

  sendProgress({
    phase: 'started',
    promptIndex: 0,
    message: `Warm-up period: loading ${model} through ${providerLabel} before scoring. This prompt is not scored.`,
  });

  if (provider === 'lm-studio') {
    // Ollama models a Labs test left loaded would share the card with this
    // contestant, as they would with a Labs test in LM Studio.
    await releaseOllamaLabModels();
    if (activeBenchmark) activeBenchmark.lmStudioKeep = await lmStudioLoadedInstances(baseUrl, model);
    try {
      await warmLmStudioBenchmarkModel(baseUrl, model, signal);
    } catch (error) {
      if (signal?.aborted) throw new Error('Benchmark stopped by user');
      throw error;
    }
  } else {
    await warmBenchmarkModel(baseUrl, model, signal);
  }

  // Where the model sits, read once it is loaded and before a judge can share
  // the card: the Fit part of the score (matchFit.cjs). LM Studio has no such
  // listing, so its Fit is estimated from the model's size.
  const footprint = provider === 'lm-studio'
    ? null
    : loadedFootprint(await fetchJson(`${baseUrl}/api/ps`, { signal }, 3000).catch(() => null), model);
  // With its own settings, which values the model answered with, so the
  // result can say: {} means it sets none and Ollama's defaults applied.
  const modelSettings = sampling !== 'model' ? null : samplingFromParameters(
    (await fetchJson(`${baseUrl}/api/show`, { method: 'POST', signal, body: JSON.stringify({ name: model }) }, 4000).catch(() => null))?.parameters,
  );

  sendProgress({
    phase: 'started',
    promptIndex: 0,
    message: `${model} is entering the compatibility round through ${providerLabel}.`,
  });

  // Stop-button support: bail out at question/run boundaries when the renderer
  // has canceled this progressId. Throwing unwinds to runBenchmark's cleanup.
  const throwIfCanceled = () => {
    if (progressId && canceledBenchmarkIds.has(progressId)) {
      throw new Error('Benchmark stopped by user');
    }
  };

  // The judges that timed out or could not be reached; see below.
  const judgesGaveUp = new Set();

  for (const [promptIndex, prompt] of benchmarkPrompts.entries()) {
    throwIfCanceled();
    const runs = [];
    // With judge scoring on, grade this prompt once (on the first run's answer)
    // and reuse it across the repeated timing runs — one judge call per question
    // instead of one per run keeps cost and time in check.
    let promptJudgeScore = null;
    // Why the judge gave that mark, in its own sentence, or why there is no
    // mark: it was parsed and thrown away, so a surprising score could not be
    // checked against the judge's reasoning.
    let promptJudgeReason = '';
    let promptJudgeIssue = null;
    // Each judge's own mark, when two marked it (judgePanel.cjs).
    let promptJudgeMarks = null;
    // A drawing is asked once: one long answer instead of three timing runs.
    const repeats = prompt.type === 'drawing' ? 1 : BENCHMARK_REPEATS;
    // The cleaned picture and the line saying how it was scored, for a drawing.
    let promptDrawing = null;
    sendProgress({
      phase: 'prompt-start',
      promptIndex,
      promptId: prompt.id,
      promptLabel: prompt.label,
      promptType: prompt.type,
      prompt: prompt.prompt,
      runTotal: repeats,
      message: `Asking ${prompt.label}.`,
    });

    for (let runIndex = 0; runIndex < repeats; runIndex += 1) {
      throwIfCanceled();
      sendProgress({
        phase: 'prompt-run',
        promptIndex,
        promptId: prompt.id,
        promptLabel: prompt.label,
        promptType: prompt.type,
        prompt: prompt.prompt,
        runIndex,
        runTotal: repeats,
        message: repeats > 1
          ? `Asking ${prompt.label} — timing run ${runIndex + 1} of ${repeats}.`
          : `Asking ${prompt.label}.`,
      });
      const promptStart = Date.now();
      let responseText = '';
      let evalCount = 0;
      let evalDurationSeconds = 0;
      let firstTokenMs = null;
      let doneReason = null;
      let totalDurationMs = null;
      let promptEvalDurationMs = null;
      let loadDurationMs = null;
      let thinkingDisabled = BENCHMARK_THINK_DISABLED;
      // An attached engine's answer: the server's own timing or the clock's, and the share of drafts kept.
      let speedSource = null;
      let draftAccepted = null;
      // A tool question's calls and verdict; null for every other type.
      let toolAnswer = null;
      // A drawing still unfinished at its deadline (runDrawingPrompt).
      let ranOutOfTime = false;
      // Why this run needed a second try, when the first one failed on the PC's side.
      let retriedAfter = null;
      const ask = () => (prompt.type === 'tools'
        ? runBenchmarkToolPrompt(baseUrl, model, prompt.prompt, signal, provider)
        : prompt.type === 'drawing'
          ? runDrawingPrompt(baseUrl, model, prompt.prompt, signal, provider)
          : provider === 'lm-studio'
            ? runLmStudioBenchmarkPrompt(baseUrl, model, prompt.prompt, signal)
            : runBenchmarkPromptParity(baseUrl, model, prompt.prompt, signal));

      try {
        let generateResult;
        try {
          generateResult = await ask();
        } catch (error) {
          // One more try when the PC dropped it: a lost connection, Ollama
          // failing mid-answer, a reply that never finished. These ended the
          // model's whole run, and asking again usually works. Never for
          // Stop, a refusal, or a model too big for the PC (benchmarkRetest.cjs).
          throwIfCanceled();
          retriedAfter = signal?.aborted ? null : transientFailure(error);
          if (!retriedAfter) throw error;
          await appendAppLog({
            level: 'warn',
            source: 'benchmark',
            message: `Benchmark prompt ${retriedAfter}, asking again: ${model} / ${prompt.label}`,
            details: { model, promptId: prompt.id, runIndex: runIndex + 1, error: serializeError(error) },
          });
          sendProgress({
            phase: 'prompt-run',
            promptIndex,
            promptId: prompt.id,
            promptLabel: prompt.label,
            promptType: prompt.type,
            prompt: prompt.prompt,
            runIndex,
            runTotal: repeats,
            message: `${prompt.label} ${retriedAfter}, so RigMatch is asking it again.`,
          });
          // Ollama reloads a runner that stopped; give it a moment to come back.
          await new Promise((resolve) => setTimeout(resolve, 2000));
          throwIfCanceled();
          if (provider === 'lm-studio') await warmLmStudioBenchmarkModel(baseUrl, model, signal);
          else await warmBenchmarkModel(baseUrl, model, signal);
          generateResult = await ask();
        }
        toolAnswer = generateResult.toolAnswer || null;
        ranOutOfTime = Boolean(generateResult.timedOut);
        // Thinking written inline, between <think> tags, is not the answer: the
        // judges and the rules marked it as one. A tool answer is a description
        // of its calls, written here, so it has none.
        responseText = toolAnswer ? generateResult.responseText : answerWithoutThinking(generateResult.responseText);
        evalCount = generateResult.evalCount;
        evalDurationSeconds = generateResult.evalDurationSeconds;
        doneReason = generateResult.doneReason;
        totalDurationMs = generateResult.totalDurationMs;
        promptEvalDurationMs = generateResult.promptEvalDurationMs;
        loadDurationMs = generateResult.loadDurationMs;
        speedSource = generateResult.speedSource ?? null;
        draftAccepted = generateResult.draftAccepted ?? null;
        // The model thought, so thinking was not off, whatever was asked.
        thinkingDisabled = generateResult.thinkingDisabled && responseText === generateResult.responseText;
      } catch (error) {
        // If the user hit Stop, the generation was aborted — report that cleanly
        // instead of the low-level "timed out" the aborted fetch produces.
        throwIfCanceled();
        await appendAppLog({
          level: 'error',
          source: 'benchmark',
          message: `Benchmark prompt failed: ${model} / ${prompt.label}`,
          details: {
            model,
            baseUrl,
            questionCount,
            promptId: prompt.id,
            promptLabel: prompt.label,
            promptType: prompt.type,
            runIndex: runIndex + 1,
            error: serializeError(error),
          },
        });
        sendProgress({
          phase: 'failed',
          promptIndex,
          promptId: prompt.id,
          promptLabel: prompt.label,
          promptType: prompt.type,
          prompt: prompt.prompt,
          message: getLogErrorMessage(error),
        });
        throw error;
      }

      const elapsedMs = Date.now() - promptStart;
      if (!evalCount) evalCount = estimateTokens(responseText);
      if (!evalDurationSeconds) evalDurationSeconds = elapsedMs / 1000;
      const tokensPerSecond = evalDurationSeconds > 0 ? evalCount / evalDurationSeconds : 0;

      // Judge grades the representative (first-run) answer; later runs reuse it.
      // On any judge failure, promptJudgeScore stays null and we use the heuristic.
      const autoJudgeThis = autoJudgeUnmarkable && !heuristicCanGrade(prompt.type, prompt.prompt);
      // A drawing is checked before any judge. One with no SVG, a broken or
      // empty one, or one without its viewBox is scored by rule and never
      // waits for a verdict.
      const drawingCheck = prompt.type !== 'drawing' ? null : ranOutOfTime ? drawingTimedOut() : checkDrawing(responseText);
      let drawingJudgedFrom = 'code';
      // A tool call is checked by rule even when a judge is on: the right tool
      // and the right date are facts, and a judge would be shown a description
      // of the call rather than the call.
      if ((useJudge || autoJudgeThis) && !toolAnswer && runIndex === 0 && drawingCheck?.ok !== false) {
        const judgedHere = !(useJudge && judgeProvider === 'openrouter');
        const primaryJudge = useJudge ? judgeModel : drawingCheck ? await drawingAutoJudgeName() : autoJudgeModel;
        // A second, different judge of the same kind, averaged with the first
        // (judgePanel.cjs). Never a second paid cloud call: that judge is the
        // person's own choice and costs them per answer.
        const { judges, issue } = judgesLeft(
          judgedHere ? [primaryJudge, await secondJudgeName(primaryJudge, Boolean(drawingCheck))] : [primaryJudge],
          judgesGaveUp);
        promptJudgeIssue = issue;
        if (judges.length > 0) {
          // Said while it happens. Marking an answer takes the judge model's own
          // time, and the contestant was shown "Thinking it over…" throughout.
          sendProgress({
            phase: 'judging',
            promptIndex,
            promptId: prompt.id,
            promptLabel: prompt.label,
            promptType: prompt.type,
            prompt: prompt.prompt,
            judge: judges.join(' and '),
            message: `${judges.join(' and ')} ${judges.length > 1 ? 'are' : 'is'} marking ${model}'s answer.`,
          });
          // A judge that can see is shown the drawing itself, drawn to a PNG by
          // the window that started the run; any other judge reads its SVG. The
          // two judges are always the same kind, so the first one decides.
          let picture = null;
          if (drawingCheck) {
            if (await drawingJudgeKind(judges[0], judgedHere) === 'picture') {
              picture = await requestDrawingPicture(sender, drawingCheck.svg);
            }
            drawingJudgedFrom = picture ? 'picture' : 'code';
          }
          // A judge in the other program loaded beside the contestant: Ollama
          // and LM Studio free memory for their own models, not for each
          // other's, so the two squeezed the card until verdicts timed out. The
          // contestant leaves first; the warm-up after the verdicts brings it back.
          if (judgedHere && judges.some((judgeName) => judgeEndpoint(judgeName).provider !== provider)) {
            if (provider === 'lm-studio') await unloadLmStudioModel(baseUrl, model, activeBenchmark?.lmStudioKeep ?? null);
            else await unloadBenchmarkModel(baseUrl, model);
          }
          const marks = [];
          const issues = [];
          for (const judgeName of judges) {
            let judgeFailure = null;
            let judgeOutput = '';
            const verdict = await scoreQualityWithJudge({
              prompt,
              // A drawing's judge reads the cleaned SVG, not the chat around it.
              response: drawingCheck ? drawingCheck.svg : responseText,
              picture: Boolean(picture),
              generate: async (judgePrompt) => {
                try {
                  judgeOutput = String(await (useJudge && judgeProvider === 'openrouter'
                    ? openRouterGenerateText(judgeApiKey, judgeModel, judgePrompt, 400, signal)
                    : runLocalJudge(judgeEndpoint(judgeName), judgeName, judgePrompt, signal, picture)) ?? '');
                  return judgeOutput;
                } catch (error) {
                  judgeFailure = error;
                  throw error;
                }
              },
            });
            const empty = !verdict && !judgeFailure && !judgeOutput.trim();
            if (verdict) marks.push({ judge: judgeName, score: verdict.score, ...(verdict.reason ? { reason: verdict.reason } : {}) });
            else issues.push(judgeFailure ? `${judgeName} could not be reached: ${getLogErrorMessage(judgeFailure).replace(/[.\s]+$/, '')}.`
              : empty ? `${judgeName} gave an empty answer.`
                : `${judgeName} answered, but not with a score RigMatch could read: "${judgeOutput.replace(/\s+/g, ' ').trim().slice(0, 160)}".`);
            // A judge that timed out or could not be reached will do the same on
            // every answer after this one, at up to two minutes each: a hung judge
            // held a question for 120s while the time-left estimate climbed, and
            // then did it again on the next. The rest of this model's answers are
            // marked without it. So is a judge that answered with nothing, which
            // will too: gpt-oss spent its whole allowance thinking every time, and
            // reloaded 13 GB for each answer to do it. An unreadable verdict is one
            // bad answer, not a dead judge, so it does not count; nor does the user
            // pressing Stop.
            if ((judgeFailure || empty) && !signal?.aborted) {
              judgesGaveUp.add(judgeName);
              await appendAppLog({
                level: 'warn',
                source: 'benchmark',
                message: empty
                  ? `Judge ${judgeName} gave an empty answer; the rest of ${model}'s answers are marked without it`
                  : `Judge ${judgeName} stopped answering; the rest of ${model}'s answers are marked without it`,
                details: { model, judge: judgeName, promptId: prompt.id, error: serializeError(judgeFailure) },
              });
            }
            throwIfCanceled();
          }
          const combined = combineMarks(marks);
          promptJudgeScore = combined ? combined.score : null;
          promptJudgeReason = marks[0]?.reason ?? '';
          // Both marks are kept, so the answer can say who marked it and how far apart they were.
          promptJudgeMarks = marks.length > 1 ? marks : null;
          promptJudgeIssue = issues.length === 0 ? null
            : marks.length > 0 ? `${issues.join(' ')} ${marks[0].judge} marked it alone.`
              : issues.join(' ');
          // The judges have already left (keep_alive 0 in runJudgeGenerate), but
          // loading one can push this model out of GPU memory, and a model reloaded
          // while a judge still held the GPU comes back split onto the CPU. Load
          // it again now, untimed, so the next timing run measures the model and
          // not its reload — two of this question's three runs are still to come.
          // Stop during the verdict ends here, not after reloading the model.
          throwIfCanceled();
          if (judgedHere && provider === 'lm-studio') await warmLmStudioBenchmarkModel(baseUrl, model, signal);
          else if (judgedHere) await warmBenchmarkModel(baseUrl, model, signal);
        }
      }
      if (drawingCheck) {
        promptDrawing = {
          svg: drawingCheck.svg,
          note: drawingNote({ check: drawingCheck, judgedFrom: drawingJudgedFrom, judged: promptJudgeScore != null, reason: promptJudgeReason }),
        };
      }
      const toolVerdict = toolAnswer?.verdict || null;
      const sobrietyScore = promptJudgeScore != null
        ? promptJudgeScore
        : toolVerdict ? toolVerdict.score : scoreSobriety(prompt, responseText);
      // Say which of the three this number actually is. Without it the UI
      // cannot tell a graded answer from a length proxy, and was crowning
      // "best for talking" on the latter.
      // A drawing that ran out of time is unmarked, not a 0: on a slow PC every
      // drawing would otherwise score 0 for the same slowness speed counts.
      const scoredBy = promptJudgeScore != null
        ? 'judge'
        : !ranOutOfTime && (toolVerdict || heuristicCanGrade(prompt.type, prompt.prompt, responseText)) ? 'heuristic' : 'unjudged';
      const promptStatus = getBenchmarkPromptStatus(responseText, doneReason);
      const diagnostic = toolVerdict
        ? `${model} ${toolVerdict.verdict}.`
        : buildPromptDiagnostic({
          responseText,
          doneReason,
          evalCount,
          evalDurationSeconds,
          elapsedMs,
          status: promptStatus,
          thinkingDisabled,
        });

      runs.push({
        elapsedMs,
        firstTokenMs,
        tokensPerSecond,
        sobrietyScore,
        scoredBy,
        response: responseText,
        doneReason: doneReason || 'complete',
        status: promptStatus,
        diagnostic,
        evalCount,
        evalDurationMs: Math.round(evalDurationSeconds * 1000),
        totalDurationMs,
        promptEvalDurationMs,
        loadDurationMs,
        thinkingDisabled,
        ...(speedSource ? { speedSource, draftAccepted } : {}),
        toolsUnsupported: Boolean(toolAnswer?.unsupported),
        ...(ranOutOfTime ? { timedOut: true } : {}),
        ...(retriedAfter ? { retriedAfter } : {}),
      });
      rawRuns.push({ prompt, ...runs[runs.length - 1] });

      if (promptStatus !== 'ok') {
        await appendAppLog({
          level: 'warn',
          source: 'benchmark',
          message: `Benchmark prompt returned ${promptStatus}: ${model} / ${prompt.label}`,
          details: {
            model,
            baseUrl,
            questionCount,
            promptId: prompt.id,
            promptLabel: prompt.label,
            promptType: prompt.type,
            runIndex: runIndex + 1,
            status: promptStatus,
            doneReason,
            evalCount,
            evalDurationMs: Math.round(evalDurationSeconds * 1000),
            totalDurationMs,
            promptEvalDurationMs,
            loadDurationMs,
            responseLength: responseText.length,
            thinkingDisabled,
            diagnostic,
          },
        });
      }
    }

    promptResults.push({
      id: prompt.id,
      label: prompt.label,
      // Kept so the per-question scores can be grouped by what they tested.
      // It was already being sent on progress events and then dropped here,
      // which is why "best for coding" had to come from a curated keyword
      // list rather than from this machine.
      type: prompt.type,
      prompt: prompt.prompt,
      elapsedMs: Math.round(median(runs.map((run) => run.elapsedMs))),
      tokensPerSecond: Math.round(median(runs.map((run) => run.tokensPerSecond)) * 10) / 10,
      sobrietyScore: Math.round(average(runs.map((run) => run.sobrietyScore))),
      // How that number was reached. It was worked out for every run and never
      // copied here, so every answer read as graded: the headline answer
      // quality averaged in length-scored prose, and a group of answers nothing
      // could grade still counted toward a "Best for" crown.
      scoredBy: summarizeScoredBy(runs),
      response: runs[runs.length - 1]?.response || '',
      doneReason: summarizeDoneReasons(runs.map((run) => run.doneReason)),
      status: summarizePromptStatuses(runs.map((run) => run.status)),
      diagnostic: summarizePromptDiagnostics(runs.map((run) => run.diagnostic)),
      evalCount: Math.round(average(runs.map((run) => run.evalCount))),
      evalDurationMs: Math.round(median(runs.map((run) => run.evalDurationMs))),
      thinkingDisabled: runs.every((run) => run.thinkingDisabled),
      ...(runs.every((run) => run.toolsUnsupported) ? { toolsUnsupported: true } : {}),
      // Its share of the run's reliability, kept so a retested answer can be
      // scored back in exactly (benchmarkTotals.cjs). A drawing that ran out of
      // time counts in neither.
      countedRuns: runs.filter((run) => !run.timedOut).length,
      stableRuns: runs.filter((run) => !run.timedOut && isStableBenchmarkRun(run)).length,
      ...(runs.length > 0 && runs.every((run) => run.timedOut) ? { timedOut: true } : {}),
      // Why a timing run had to be asked twice, said beside the answer.
      ...(runs.some((run) => run.retriedAfter) ? { retriedAfter: runs.find((run) => run.retriedAfter).retriedAfter } : {}),
      ...(promptJudgeReason ? { judgeReason: promptJudgeReason } : {}),
      ...(promptJudgeIssue ? { judgeIssue: promptJudgeIssue } : {}),
      ...(promptJudgeMarks ? { judgeMarks: promptJudgeMarks } : {}),
      ...(promptDrawing ? { drawing: promptDrawing } : {}),
    });
    const completedPrompt = promptResults[promptResults.length - 1];
    sendProgress({
      phase: 'prompt-complete',
      promptIndex,
      promptId: prompt.id,
      promptLabel: prompt.label,
      promptType: prompt.type,
      prompt: prompt.prompt,
      elapsedMs: completedPrompt.elapsedMs,
      tokensPerSecond: completedPrompt.tokensPerSecond,
      sobrietyScore: completedPrompt.sobrietyScore,
      // So the stage can show the picture as soon as it is drawn.
      ...(completedPrompt.drawing ? { drawing: completedPrompt.drawing } : {}),
      message: completedPrompt.status === 'no-response'
        ? `${prompt.label} returned no visible answer. ${completedPrompt.diagnostic}`
        : `${prompt.label} scored ${completedPrompt.sobrietyScore}.`,
    });
  }

  // Every answer came back empty. Speed and fit still added up to a Match of
  // about 27, so a model that said nothing was ranked, and on "Speed first"
  // could place above one that answered slowly. It gave nothing to score.
  // A retest asks one question, and that answer timing out again is an answer.
  if (!request.retestPrompt && rawRuns.length > 0 && rawRuns.every((run) => !String(run.response || '').trim())) {
    throw new Error(`${model} returned an empty answer to every question, so there was nothing to score.`);
  }

  const firstTokenSamples = rawRuns.map((r) => r.firstTokenMs).filter(Number.isFinite);
  const avgFirstToken = firstTokenSamples.length > 0 ? average(firstTokenSamples) : null;
  // Fit comes from this PC (matchFit.cjs): how comfortably the model sat in
  // memory during this run. The rest is worked out from the answers alone
  // (benchmarkTotals.cjs), the same way a retested run is scored again.
  const machine = await readRigMachine().catch(() => null);
  const { fit: fitScore, basis: fitBasis, gpuShare } = fitFromPc({
    model,
    footprint,
    fileBytes: footprint ? 0 : await modelFileBytes(baseUrl, provider, model),
    graphicsBytes: machine?.vramGb > 0 ? machine.vramGb * 1024 ** 3 : 0,
    systemBytes: os.totalmem(),
  });
  const totals = totalsFromPrompts(promptResults, fitScore);
  const unmarkedCount = totals.unmarkedCount;
  const elapsedMs = Date.now() - startedAt;
  const result = {
    model,
    baseUrl,
    questionCount,
    completedAt: new Date().toISOString(),
    elapsedMs,
    avgLatencyMs: totals.avgLatencyMs,
    avgTokensPerSecond: totals.avgTokensPerSecond,
    prompts: promptResults,
    scores: totals.scores,
    // Answers no judge could mark, with none marked to stand in for them.
    ...(totals.judgeMissed ? { judgeMissed: totals.judgeMissed } : {}),
    // What Fit was read from: Ollama's report of the loaded model, an estimate
    // from its size, or (nothing known) the size in its name.
    fitBasis,
    // Run on an attached Basalt, Strata or llama.cpp server.
    ...engineRunSummary(engineAt(baseUrl), rawRuns),
    ...(typeof gpuShare === 'number' ? { gpuShare: Math.round(gpuShare * 100) / 100 } : {}),
    // Asked with the model's own settings rather than RigMatch's fixed ones.
    ...(sampling === 'model' ? { sampling, modelSettings } : {}),
  };
  if (avgFirstToken !== null) {
    result.avgFirstTokenMs = Math.round(avgFirstToken);
  }

  await appendAppLog({
    level: 'info',
    source: 'benchmark',
    message: `Benchmark completed: ${model}`,
    details: {
      model,
      baseUrl,
      elapsedMs,
      questionCount,
      scores: result.scores,
      fitBasis,
      gpuShare: result.gpuShare ?? null,
      promptCount: promptResults.length,
      // How many answers nothing could mark. Answer quality is averaged over
      // the rest; if this equals promptCount the score is a length proxy and
      // the log is the only place that says so.
      unmarkedPrompts: unmarkedCount,
      unstablePrompts: promptResults
        .filter((prompt) => prompt.status && prompt.status !== 'ok')
        .map((prompt) => ({
          id: prompt.id,
          label: prompt.label,
          status: prompt.status,
          doneReason: prompt.doneReason,
          diagnostic: prompt.diagnostic,
        })),
    },
  });

  sendProgress({
    phase: 'complete',
    promptIndex: benchmarkPrompts.length,
    message: `${model} finished with ${result.scores.total} match score.`,
  });

  return result;
}

async function warmBenchmarkModel(baseUrl, model, signal) {
  const requestUrl = `${baseUrl}/api/generate`;
  // Loading is the slowest part of a run, and Stop used to do nothing until it
  // ended (up to two minutes, twice with the retry).
  const stopped = () => new Error('Benchmark stopped by user');
  try {
    await fetchJson(
      requestUrl,
      {
        method: 'POST',
        body: JSON.stringify(buildBenchmarkGenerateBody({
          model,
          prompt: 'Reply READY only.',
          keepAlive: BENCHMARK_KEEP_ALIVE,
          options: BENCHMARK_WARMUP_OPTIONS,
        })),
        signal,
      },
      BENCHMARK_TIMEOUT_MS,
    );
  } catch (error) {
    if (signal?.aborted) throw stopped();
    if (!isUnsupportedThinkError(error)) throw error;
    await appendAppLog({
      level: 'warn',
      source: 'benchmark',
      message: `Ollama thinking control not supported during warm-up; retrying without think:false for ${model}.`,
      details: {
        model,
        error: serializeError(error),
      },
    });
    await fetchJson(
      requestUrl,
      {
        method: 'POST',
        body: JSON.stringify({
          model,
          prompt: 'Reply READY only.',
          stream: false,
          keep_alive: BENCHMARK_KEEP_ALIVE,
          options: BENCHMARK_WARMUP_OPTIONS,
        }),
        signal,
      },
      BENCHMARK_TIMEOUT_MS,
    ).catch((error) => {
      if (signal?.aborted) throw stopped();
      throw error;
    });
  }
}

/** Untimed, like warmBenchmarkModel: loads the model at the test's context window. */
async function warmLmStudioBenchmarkModel(baseUrl, model, signal) {
  if (engineAt(baseUrl)) {
    await askEngine(fetchJson, { baseUrl, model, prompt: 'Reply READY only.', maxOutputTokens: BENCHMARK_WARMUP_OPTIONS.num_predict, reasoningOff: BENCHMARK_THINK_DISABLED, signal, timeoutMs: BENCHMARK_TIMEOUT_MS });
    return;
  }
  const warmed = await lmStudioNativeChat(baseUrl, model, 'Reply READY only.', signal, BENCHMARK_WARMUP_OPTIONS.num_predict);
  if (warmed) return;
  await fetchJson(
    `${baseUrl.replace(/\/$/, '')}/chat/completions`,
    {
      method: 'POST',
      signal,
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: 'Reply READY only.' }],
        temperature: 0,
        max_tokens: BENCHMARK_WARMUP_OPTIONS.num_predict,
        stream: false,
      }),
    },
    BENCHMARK_TIMEOUT_MS,
  );
}

/** The copies of a model LM Studio has loaded; none before 0.4 or on any failure. */
async function lmStudioLoadedInstances(baseUrl, model) {
  const listing = await fetchJson(`${lmStudioOrigin(baseUrl)}/api/v1/models`, {}, 3000).catch(() => null);
  // Null when the listing failed, not an empty list: "none loaded" and "could
  // not look" are different, and treating the second as the first unloaded a
  // copy the user had loaded themselves.
  return listing ? loadedInstanceIds(listing, model) : null;
}

/**
 * Free the card after an LM Studio model's test, as unloadBenchmarkModel does
 * for Ollama, so the next contestant gets the same machine. Only the copies
 * RigMatch caused to load: one the user had loaded in LM Studio before the
 * test is theirs, and is left as it was. Best effort, like Ollama's.
 */
async function unloadLmStudioModel(baseUrl, model, keep = []) {
  if (!baseUrl || !model) return;
  // The person started this engine and loaded its model: it is theirs to stop.
  if (engineAt(baseUrl)) return;
  try {
    // Unknown what was loaded before the test: leave everything as it is.
    if (keep === null) return;
    const keepIds = new Set(keep);
    const loaded = await lmStudioLoadedInstances(baseUrl, model);
    if (!loaded) return;
    for (const instanceId of loaded.filter((id) => !keepIds.has(id))) {
      // LM Studio resolves an instance id that is also the model's name to
      // the first copy of that model. With one of yours loaded under a name
      // of your own, RigMatch's copy gets the bare name, and unloading it
      // unloaded yours (LM Studio 0.4, 2026-10-06). That copy stays loaded
      // rather than risk yours; with default names it is ":2" and unloads.
      if (instanceId === model && keepIds.size > 0) {
        await appendAppLog({
          level: 'warn',
          source: 'benchmark',
          message: `Left ${model} loaded in LM Studio: unloading it by name would have unloaded your own copy.`,
          details: { model, keep: [...keepIds] },
        }).catch(() => {});
        continue;
      }
      await fetchJson(
        `${lmStudioOrigin(baseUrl)}/api/v1/models/unload`,
        { method: 'POST', body: JSON.stringify({ instance_id: instanceId }) },
        8000,
      );
    }
  } catch (error) {
    await appendAppLog({
      level: 'warn',
      source: 'benchmark',
      message: `Could not unload ${model} from LM Studio after its test; the next model may have less VRAM.`,
      details: { model, error: serializeError(error) },
    }).catch(() => {});
  }
}

/**
 * Where a local judge runs: the provider and address the renderer sent for
 * that model. Without one, a judge is an Ollama model, on the contestant's
 * Ollama, or on this computer's when the contestant is in LM Studio.
 */
function resolveJudgeEndpoint(endpoints, judgeModel, contestantBaseUrl, contestantProvider) {
  const entry = endpoints && typeof endpoints === 'object' ? endpoints[judgeModel] : null;
  if (entry && typeof entry.baseUrl === 'string' && entry.baseUrl) {
    try {
      assertLocalhostUrl(entry.baseUrl);
      return { provider: normalizeLocalProvider(entry.provider, entry.baseUrl), baseUrl: entry.baseUrl };
    } catch {
      // Not an address RigMatch will send to; use the default below.
    }
  }
  return { provider: 'ollama', baseUrl: contestantProvider === 'ollama' ? contestantBaseUrl : OLLAMA_LOCAL_URL };
}

/**
 * One verdict from a local judge, on Ollama or LM Studio, which leaves once it has answered.
 * `picture` (base64 PNG) goes only to an Ollama judge: drawingJudgeMode picks
 * picture judging for nothing else.
 */
async function runLocalJudge(endpoint, judgeModel, judgePrompt, signal, picture = null) {
  if (endpoint.provider !== 'lm-studio') return runJudgeGenerate(endpoint.baseUrl, judgeModel, judgePrompt, signal, picture);
  const keep = await lmStudioLoadedInstances(endpoint.baseUrl, judgeModel);
  try {
    const answer = await lmStudioNativeChat(endpoint.baseUrl, judgeModel, judgePrompt, signal, 200);
    if (answer) return answer.responseText;
    const response = await fetchJson(
      `${endpoint.baseUrl.replace(/\/$/, '')}/chat/completions`,
      {
        method: 'POST',
        signal,
        body: JSON.stringify({ model: judgeModel, messages: [{ role: 'user', content: judgePrompt }], temperature: 0, max_tokens: 200, stream: false }),
      },
      BENCHMARK_TIMEOUT_MS,
    );
    return extractOpenAiChatContent(response);
  } finally {
    // runJudgeGenerate's keep_alive 0, for LM Studio: see its comment for why.
    await unloadLmStudioModel(endpoint.baseUrl, judgeModel, keep);
  }
}

// Cloud judge: one deterministic OpenRouter chat completion. This is the ONLY
// place RigMatch sends user content to a non-local service, and it is strictly
// opt-in (judge source = Cloud, with the user's own API key). The key is passed
// per-call and never logged — sanitizeLogValue redacts *key fields by name.
async function openRouterGenerateText(apiKey, model, prompt, maxTokens = 400, signal) {
  if (!apiKey || typeof apiKey !== 'string' || apiKey.length > 300) {
    throw new Error('OpenRouter API key is missing or invalid');
  }
  const response = await fetchJson(
    'https://openrouter.ai/api/v1/chat/completions',
    {
      method: 'POST',
      signal,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'HTTP-Referer': 'https://github.com/DaveEuson/RigMatch',
        'X-Title': 'RigMatch',
      },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: prompt }],
        temperature: 0,
        max_tokens: maxTokens,
      }),
    },
    60000,
  ).catch((error) => { throw cloudJudgeError(error); });
  if (response?.error) {
    throw new Error(response.error.message || 'OpenRouter returned an error');
  }
  const text = response?.choices?.[0]?.message?.content;
  if (typeof text !== 'string' || !text.trim()) {
    throw new Error('OpenRouter returned an empty response');
  }
  return text;
}

// Runs the judge model deterministically to grade one answer. Kept short and
// low-temperature so the verdict is stable and cheap. Any failure bubbles up so
// scoreQualityWithJudge returns null and the caller falls back to the heuristic.
/**
 * One verdict from a local judge, which unloads as soon as it has answered.
 *
 * It used to stay for BENCHMARK_KEEP_ALIVE like the model under test, and the
 * judge runs in the middle of that model's timing: after the first of each
 * question's three runs. On an 8 GB Jetson a 12 GB judge held the GPU for the
 * rest of the run, the model under test reloaded 74% on the CPU, and its speed
 * score came out as 9. The judge paying a reload per verdict is the cheaper
 * side of that trade.
 */
async function runJudgeGenerate(baseUrl, judgeModel, judgePrompt, signal, picture = null) {
  const response = await fetchJson(
    `${baseUrl}/api/generate`,
    {
      method: 'POST',
      signal,
      // A judge that thinks whatever it is told (gpt-oss) spent all 200 tokens
      // thinking and never gave a mark: it is asked to think briefly, with room.
      body: JSON.stringify(withThinkingRoom({
        model: judgeModel,
        prompt: judgePrompt,
        ...(picture ? { images: [picture] } : {}),
        stream: false,
        think: false,
        keep_alive: 0,
        options: { temperature: 0, top_p: 1, num_predict: 200 },
      })),
    },
    BENCHMARK_TIMEOUT_MS,
  );
  return String(response.response || '');
}

/**
 * A drawing: one answer with room for a whole SVG, and a deadline of its own.
 *
 * Past DRAWING_TIMEOUT_MS the answer is dropped and scores as no drawing,
 * rather than failing the question: a small or thinking model that writes and
 * writes would otherwise hold the show for two minutes and then drop out of it.
 * The context window is the run's own, so asking for more tokens never makes
 * Ollama reload the model mid-run.
 */
async function runDrawingPrompt(baseUrl, model, prompt, signal, provider) {
  const deadline = new AbortController();
  const stop = () => deadline.abort();
  if (signal?.aborted) stop();
  else signal?.addEventListener('abort', stop, { once: true });
  const timer = setTimeout(stop, DRAWING_TIMEOUT_MS);
  const startedAt = Date.now();
  try {
    return provider === 'lm-studio'
      ? await runLmStudioBenchmarkPrompt(baseUrl, model, prompt, deadline.signal, DRAWING_ANSWER_TOKENS)
      : await runBenchmarkPromptParity(baseUrl, model, prompt, deadline.signal, { ...benchmarkGenerateOptions(), num_predict: DRAWING_ANSWER_TOKENS });
  } catch (error) {
    if (signal?.aborted || !deadline.signal.aborted) throw error;
    return {
      responseText: '',
      evalCount: 0,
      evalDurationSeconds: (Date.now() - startedAt) / 1000,
      doneReason: 'timeout',
      totalDurationMs: Date.now() - startedAt,
      promptEvalDurationMs: null,
      loadDurationMs: null,
      thinkingDisabled: BENCHMARK_THINK_DISABLED,
      timedOut: true,
    };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
  }
}

/** What a judge model can do, from Ollama's /api/show, through the Models list's cache. */
async function judgeCapabilities(baseUrl, judgeModel) {
  const probe = { name: judgeModel };
  await attachModelCapabilities(baseUrl, [probe]);
  return probe.capabilities ?? [];
}

/** Drawings waiting on the window to turn them into a PNG, by id. */
const pendingDrawingPictures = new Map();
const DRAWING_PICTURE_TIMEOUT_MS = 10000;

/**
 * A drawing as a PNG, for a judge that can see, drawn by the renderer.
 *
 * The window draws it because the main process has no canvas, and it draws it
 * through an <img>, where an SVG runs no script and loads nothing. Resolves to
 * base64 PNG, or null when the window is gone or does not answer in time; the
 * judge then reads the SVG code instead.
 */
function requestDrawingPicture(sender, svg) {
  if (!svg || !sender || sender.isDestroyed()) return Promise.resolve(null);
  const id = `drawing-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pendingDrawingPictures.delete(id);
      resolve(null);
    }, DRAWING_PICTURE_TIMEOUT_MS);
    pendingDrawingPictures.set(id, (png) => {
      clearTimeout(timer);
      pendingDrawingPictures.delete(id);
      resolve(png);
    });
    sender.send('drawing:pictureRequest', { id, svg });
  });
}

async function runBenchmarkPromptParity(baseUrl, model, prompt, signal, options = benchmarkGenerateOptions()) {
  const requestUrl = `${baseUrl}/api/generate`;
  // A model that thinks whatever it is told (gpt-oss) is asked to think
  // briefly, with room for it (withThinkingRoom), and is not said to have had
  // thinking off.
  const body = withThinkingRoom(buildBenchmarkGenerateBody({
    model,
    prompt,
    keepAlive: BENCHMARK_KEEP_ALIVE,
    options,
  }));
  let thinkingDisabled = body.think === false && BENCHMARK_THINK_DISABLED;
  let response;

  try {
    response = await fetchJson(
      requestUrl,
      {
        method: 'POST',
        signal,
        body: JSON.stringify(body),
      },
      BENCHMARK_TIMEOUT_MS,
    );
  } catch (error) {
    if (!isUnsupportedThinkError(error)) throw error;
    thinkingDisabled = false;
    await appendAppLog({
      level: 'warn',
      source: 'benchmark',
      message: `Ollama thinking control not supported; retrying without think:false for ${model}.`,
      details: {
        model,
        error: serializeError(error),
      },
    });
    response = await fetchJson(
      requestUrl,
      {
        method: 'POST',
        signal,
        body: JSON.stringify({
          model,
          prompt,
          stream: false,
          keep_alive: BENCHMARK_KEEP_ALIVE,
          options: body.options,
        }),
      },
      BENCHMARK_TIMEOUT_MS,
    );
  }

  // Thinking came back, so it was not off, whatever was asked.
  if (typeof response.thinking === 'string' && response.thinking.trim()) thinkingDisabled = false;
  const responseText = String(response.response || '');
  const evalCount = normalizePositiveNumber(response.eval_count) || estimateTokens(responseText);
  const evalDurationSeconds = normalizePositiveNumber(response.eval_duration)
    ? Number(response.eval_duration) / 1_000_000_000
    : 0;

  return {
    responseText,
    evalCount,
    evalDurationSeconds,
    doneReason: response.done_reason || (response.done ? 'stop' : 'unknown'),
    totalDurationMs: durationNsToMs(response.total_duration),
    promptEvalDurationMs: durationNsToMs(response.prompt_eval_duration),
    loadDurationMs: durationNsToMs(response.load_duration),
    thinkingDisabled,
  };
}

/**
 * One tool question: the prompt, with electron/agentTools.cjs's tool kit, sent
 * to /api/chat, and the calls the model made checked against the task.
 *
 * A model Ollama has no tool support for is refused in milliseconds with
 * "does not support tools". That is a finding about the model, so it comes
 * back as an answer scoring 0, marked so its timing stays out of speed, rather
 * than as an error that would end its run.
 */
async function runBenchmarkToolPrompt(baseUrl, model, prompt, signal, provider) {
  const task = findAgentTask(prompt);
  const unsupported = (reason) => ({
    responseText: `No tool call: ${reason}`,
    evalCount: 0,
    evalDurationSeconds: 0,
    doneReason: 'tools unsupported',
    totalDurationMs: null,
    promptEvalDurationMs: null,
    loadDurationMs: null,
    thinkingDisabled: BENCHMARK_THINK_DISABLED,
    toolAnswer: { unsupported: true, verdict: task ? { score: 0, verdict: 'cannot call tools in Ollama' } : null },
  });
  const requestUrl = `${baseUrl}/api/chat`;
  // LM Studio's OpenAI-compatible route has no thinking switch to fall back from.
  let thinkingDisabled = provider === 'lm-studio' ? false : BENCHMARK_THINK_DISABLED;
  const send = provider === 'lm-studio' ? (messages) => lmStudioToolChat(baseUrl, model, messages, signal) : (messages) => fetchJson(
    requestUrl,
    {
      method: 'POST',
      signal,
      body: JSON.stringify(withThinkingRoom(buildToolChatBody({
        model,
        messages,
        keepAlive: BENCHMARK_KEEP_ALIVE,
        options: benchmarkGenerateOptions(),
        disableThinking: thinkingDisabled,
      }))),
    },
    BENCHMARK_TIMEOUT_MS,
  );
  // An Ollama too old to accept `think` is asked again without it, and the
  // rest of the task's steps follow suit.
  const ask = async (messages) => {
    try {
      return await send(messages);
    } catch (error) {
      if (!thinkingDisabled || !isUnsupportedThinkError(error)) throw error;
      thinkingDisabled = false;
      return send(messages);
    }
  };

  let outcome;
  try {
    if (task) {
      outcome = await runAgentTask(task, ask);
    } else {
      // A tool question this file has no check for (an imported custom suite):
      // asked once, and scored the ordinary, ungraded way.
      const reply = await ask([{ role: 'user', content: prompt }]);
      const calls = readToolCalls(reply.message);
      outcome = { turns: [{ reply, calls }], description: describeToolAnswer(calls, reply.message?.content) };
    }
  } catch (error) {
    if (isToolsUnsupportedError(error)) return unsupported('Ollama says this model does not support tools.');
    throw error;
  }

  // A multi-step task is timed over all of its turns.
  const replies = outcome.turns.flatMap((turn) => [...(turn.retries ?? []), turn.reply]);
  const sum = (key) => replies.reduce((total, reply) => total + (normalizePositiveNumber(reply?.[key]) || 0), 0);
  const responseText = outcome.description;
  const last = replies[replies.length - 1] || {};
  return {
    responseText,
    evalCount: sum('eval_count') || estimateTokens(responseText),
    evalDurationSeconds: sum('eval_duration') / 1_000_000_000,
    doneReason: last.done_reason || (last.done ? 'stop' : 'unknown'),
    totalDurationMs: durationNsToMs(sum('total_duration')),
    promptEvalDurationMs: durationNsToMs(sum('prompt_eval_duration')),
    loadDurationMs: durationNsToMs(replies[0]?.load_duration),
    // As runBenchmarkPromptParity: off only when it was, by the request and the replies.
    thinkingDisabled: thinkingDisabled && !thinksRegardless(model) && !replies.some((reply) => String(reply?.message?.thinking ?? '').trim()),
    toolAnswer: task
      ? { calls: outcome.turns.flatMap((turn) => turn.calls), verdict: { score: outcome.score, verdict: outcome.verdict } }
      : null,
  };
}

/**
 * One question to an LM Studio model, asked and timed the way Ollama's are:
 * see lmStudioChatBody and readLmStudioChat in lmStudio.cjs.
 *
 * LM Studio before 0.4 has no /api/v1/chat. It gets the same bare question
 * through the OpenAI route, timed by the clock, which is all that route gives.
 */
async function runLmStudioBenchmarkPrompt(baseUrl, model, prompt, signal, maxOutputTokens = benchmarkGenerateOptions().num_predict) {
  if (engineAt(baseUrl)) {
    return askEngine(fetchJson, { baseUrl, model, prompt, maxOutputTokens, reasoningOff: BENCHMARK_THINK_DISABLED, signal, timeoutMs: BENCHMARK_TIMEOUT_MS });
  }
  const native = await lmStudioNativeChat(baseUrl, model, prompt, signal, maxOutputTokens);
  if (native) return native;

  const startedAt = Date.now();
  const response = await fetchJson(
    `${baseUrl.replace(/\/$/, '')}/chat/completions`,
    {
      method: 'POST',
      signal,
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: prompt }],
        temperature: 0,
        max_tokens: maxOutputTokens,
        stream: false,
      }),
    },
    BENCHMARK_TIMEOUT_MS,
  );
  const elapsedMs = Math.max(1, Date.now() - startedAt);
  const responseText = extractOpenAiChatContent(response);
  return {
    responseText,
    evalCount: normalizePositiveNumber(response?.usage?.completion_tokens) || estimateTokens(responseText),
    evalDurationSeconds: elapsedMs / 1000,
    doneReason: response?.choices?.[0]?.finish_reason || 'stop',
    totalDurationMs: elapsedMs,
    promptEvalDurationMs: null,
    loadDurationMs: null,
    thinkingDisabled: false,
  };
}

/**
 * /api/v1/chat with thinking off, asked again without the switch if the
 * model refuses it, as Ollama's think:false is. Null when this LM Studio has
 * no /api/v1/chat: before 0.4 it answers an unknown route with an error.
 */
const lmStudioNoReasoningSwitch = new Set();

async function lmStudioNativeChat(baseUrl, model, prompt, signal, maxOutputTokens) {
  const ask = (reasoningOff) => fetchJson(
    `${lmStudioOrigin(baseUrl)}/api/v1/chat`,
    {
      method: 'POST',
      signal,
      body: JSON.stringify(lmStudioChatBody({
        model,
        prompt,
        maxOutputTokens,
        contextLength: benchmarkGenerateOptions().num_ctx,
        reasoningOff,
      })),
    },
    BENCHMARK_TIMEOUT_MS,
  );
  // A model with no thinking setting refuses the switch with a 400 ("does
  // not expose reasoning configuration"), so the refusal is remembered rather
  // than paid again on every question of every timing run.
  let reasoningOff = BENCHMARK_THINK_DISABLED && !lmStudioNoReasoningSwitch.has(model);
  let response;
  const startedAt = Date.now();
  try {
    response = await ask(reasoningOff);
  } catch (error) {
    if (!reasoningOff || !/reasoning/i.test(getLogErrorMessage(error))) throw error;
    lmStudioNoReasoningSwitch.add(model);
    reasoningOff = false;
    response = await ask(false);
  }
  if (!response || response.error || !Array.isArray(response.output)) return null;
  return {
    ...readLmStudioChat(response, maxOutputTokens),
    totalDurationMs: Date.now() - startedAt,
    thinkingDisabled: reasoningOff,
  };
}

/**
 * One turn of a tool question through LM Studio, with the same tools Ollama
 * is handed. /api/v0 is asked first because it reports how long generation
 * took; /v1, which every version has, is timed by the clock.
 */
async function lmStudioToolChat(baseUrl, model, messages, signal) {
  const body = JSON.stringify({
    model,
    messages: toOpenAiToolMessages(messages),
    tools: AGENT_TOOLS,
    temperature: 0,
    max_tokens: benchmarkGenerateOptions().num_predict,
    stream: false,
  });
  // Only a missing route falls back. A timeout or a model that failed to load
  // was being asked again on /v1 for another two minutes, so a slow model took
  // four to fail a tool question. Before 0.4 an unknown route answers 200 with
  // { error }, which the check below catches.
  const v0 = await fetchJson(`${lmStudioOrigin(baseUrl)}/api/v0/chat/completions`, { method: 'POST', signal, body }, BENCHMARK_TIMEOUT_MS)
    .catch((error) => {
      if (/^404 /.test(getLogErrorMessage(error))) return null;
      throw error;
    });
  if (v0 && !v0.error && Array.isArray(v0.choices)) return toolReplyFromOpenAi(v0);
  const startedAt = Date.now();
  const reply = toolReplyFromOpenAi(await fetchJson(`${baseUrl.replace(/\/$/, '')}/chat/completions`, { method: 'POST', signal, body }, BENCHMARK_TIMEOUT_MS));
  if (!reply.eval_duration) reply.eval_duration = Math.max(1, Date.now() - startedAt) * 1e6;
  return reply;
}

function normalizeLocalProvider(provider, baseUrl = '') {
  if (provider === 'lm-studio' || provider === 'lmstudio') return 'lm-studio';
  if (provider === 'ollama') return 'ollama';
  // LM Studio's address as RigMatch keeps it: port 1234, or the OpenAI path
  // /v1. Parsed, because a substring test also took port 12345 and any path
  // with "/v1" in it.
  try {
    const url = new URL(String(baseUrl || ''));
    return url.port === '1234' || /\/v1\/?$/.test(url.pathname) ? 'lm-studio' : 'ollama';
  } catch {
    return 'ollama';
  }
}

function getLocalProviderLabel(provider, baseUrl = '') {
  if (provider === 'lm-studio') return engineAt(baseUrl)?.label || 'LM Studio';
  return 'Ollama';
}

function extractOpenAiChatContent(response) {
  const content = response?.choices?.[0]?.message?.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (typeof part?.text === 'string') return part.text;
        if (typeof part?.content === 'string') return part.content;
        return '';
      })
      .join('')
      .trim();
  }
  return '';
}

// Accept up to a few images as data URLs or bare base64 for multimodal chat.
function normalizeChatImages(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item) => typeof item === 'string' && item.length > 0)
    .slice(0, 4)
    .map((item) => item.trim())
    .filter((item) => item.length <= 12_000_000); // ~9 MB decoded cap
}
function toBareBase64(value) {
  const s = String(value);
  const comma = s.indexOf(',');
  return s.startsWith('data:') && comma !== -1 ? s.slice(comma + 1) : s;
}
function toImageDataUrl(value) {
  const s = String(value);
  return s.startsWith('data:') ? s : `data:image/png;base64,${s}`;
}

const CHAT_PERSONA = 'You are the selected local RigMatch assistant. Be warm, concise, and honest about limits.';
// Room for a whole answer: a streamed reply has Stop if it rambles. 220 cut
// answers off mid-sentence.
const CHAT_REPLY_TOKENS = 1024;
// LM Studio's reply arrives in one piece, thinking included.
const LM_STUDIO_CHAT_REPLY_TOKENS = 2048;
const CHAT_TIMEOUT_MS = 240000;

async function sendChat(request = {}, sender = null) {
  // Streaming needs a live renderer to send tokens to, and a stream id to
  // address the Stop button at. Without either, this behaves exactly as before.
  const wantStream = request.stream === true
    && typeof request.streamId === 'string' && request.streamId
    && sender && !sender.isDestroyed();
  const model = assertValidModelName(request.model);
  const baseUrl = request.baseUrl || OLLAMA_LOCAL_URL;
  assertLocalhostUrl(baseUrl);
  const provider = normalizeLocalProvider(request.provider, baseUrl);
  const images = normalizeChatImages(request.images);
  if (!request.message && images.length === 0) {
    throw new Error('Message is required');
  }

  // Newlines and tabs kept, and the conversation sent: each turn travels as
  // its own message, so a newline can no longer fake an "Assistant:" turn the
  // way it could in the one flattened prompt this used to send. A message cut
  // to fit says so, through `truncated`.
  const { text: safeMessage, truncated } = chatMessageText(request.message);
  if (!safeMessage && images.length === 0) throw new Error('Message is empty after sanitization');
  const history = chatHistory(request.history);

  // A recording has to go through /api/chat.
  //
  // Both endpoints take an `images` array and both answer 200, and for a
  // picture /api/generate is fine — but handed audio it returns nonsense or
  // nothing at all. The listening test hit this first; chat sends recordings
  // the same way and was broken in the same manner, silently, while the app
  // advertised that you could send one.
  //
  // The data URL still carries its type at this point, so no caller has to
  // declare what it attached.
  const hasAudio = images.some((item) => String(item).toLowerCase().startsWith('data:audio/'));
  const userText = safeMessage || (hasAudio ? 'What is said in this recording?' : 'What is in this image?');

  // An empty bubble says nothing. A reply cut off before its first word was
  // spent thinking: 220 tokens was the whole allowance, and qwen3 and Gemma 4
  // used it up before answering.
  const finish = (text, doneReason, stopped = false) => {
    if (!text.trim() && !stopped) {
      throw new Error(doneReason === 'length'
        ? 'The model used its whole reply allowance, most likely on thinking, before writing anything. Try again, or pick a model that does not think first.'
        : 'The model sent back an empty reply.');
    }
    return { model, message: text, truncated, completedAt: new Date().toISOString() };
  };

  if (provider === 'lm-studio') {
    // OpenAI-style vision payload: content becomes an array when images ride along.
    const userContent = images.length > 0
      ? [
          { type: 'text', text: userText },
          ...images.map((img) => ({ type: 'image_url', image_url: { url: toImageDataUrl(img) } })),
        ]
      : userText;
    const response = await fetchJson(
      `${baseUrl.replace(/\/$/, '')}/chat/completions`,
      {
        method: 'POST',
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: CHAT_PERSONA },
            ...history,
            { role: 'user', content: userContent },
          ],
          temperature: 0.5,
          // This route has no switch for thinking, so the allowance has room
          // for it as well as for the answer.
          max_tokens: LM_STUDIO_CHAT_REPLY_TOKENS,
          stream: false,
        }),
      },
      CHAT_TIMEOUT_MS,
    );
    const lmStudioError = typeof response?.error === 'string' ? response.error : response?.error?.message;
    if (lmStudioError) throw new Error(lmStudioError);
    return finish(extractOpenAiChatContent(response), response?.choices?.[0]?.finish_reason);
  }

  // RigMatch loaded it, so a speed test may free it (ollamaChatResident).
  ollamaChatResident.set(`${baseUrl}\n${model}`, { baseUrl, model });
  const turn = { role: 'user', content: userText, ...(images.length > 0 ? { images: images.map(toBareBase64) } : {}) };
  const body = {
    model,
    // A recording is written down on its own, as it always was.
    messages: hasAudio ? [turn] : [{ role: 'system', content: CHAT_PERSONA }, ...history, turn],
    stream: Boolean(wantStream),
    // Thinking off, as the benchmark asks. Nothing to reason about in writing
    // down what was said, and a chat reply that thinks first spent the whole
    // allowance doing it and answered with nothing.
    think: false,
    options: hasAudio
      ? { temperature: 0.2, num_predict: 800 }
      : { temperature: 0.5, num_predict: CHAT_REPLY_TOKENS },
  };

  // Stream the reply when the renderer asked for it.
  //
  // A local model can take a minute on a long answer, and the dock showed
  // nothing at all until the whole thing arrived — no tokens, and no way to
  // stop a model that had started rambling. The companion has streamed since it
  // was written, so this is not a new idea, just one the dock never got.
  //
  // Deliberately the same body the non-streamed path sends, through the same
  // function App Builder uses, so Stop works here for the same reason it
  // works there.
  const ask = async (payload) => {
    if (wantStream) {
      const streamed = await streamAdvancedGenerate(`${baseUrl}/api/chat`, payload, CHAT_TIMEOUT_MS, sender, request.streamId, model, { idleTimeout: true });
      return { text: streamed.response || '', error: streamed.error, doneReason: streamed.done_reason };
    }
    const response = await fetchJson(`${baseUrl}/api/chat`, { method: 'POST', body: JSON.stringify(payload) }, CHAT_TIMEOUT_MS);
    return {
      text: typeof response.message?.content === 'string' ? response.message.content : '',
      error: typeof response.error === 'string' ? response.error : undefined,
      doneReason: response.done_reason,
    };
  };
  let reply = await ask(body).catch((error) => ({ text: '', error: getLogErrorMessage(error) }));
  // An Ollama that does not know the thinking switch refuses the whole
  // request. Asked again without it, as the benchmark does.
  if (!reply.text && reply.error && isUnsupportedThinkError(reply.error)) {
    const withoutThink = { ...body };
    delete withoutThink.think;
    reply = await ask(withoutThink);
  }
  // Ollama's own words ("model requires more system memory…") rather than an
  // empty bubble. A Stop is not an error: what was written stays.
  const stopped = reply.error === 'Stopped by user.';
  if (reply.error && !stopped) throw new Error(reply.error);
  return finish(reply.text, reply.doneReason, stopped);
}

async function runAdvancedGenerate(request = {}, sender = null) {
  const model = assertValidModelName(request.model);
  const baseUrl = request.baseUrl || OLLAMA_LOCAL_URL;
  assertLocalhostUrl(baseUrl);

  const prompt = String(request.prompt || '').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]+/g, ' ').slice(0, 20000).trim();
  if (!prompt) throw new Error('Prompt is required');

  const timeoutMs = Math.max(5000, Math.min(240000, Number(request.timeoutMs) || 120000));
  const streamId = typeof request.streamId === 'string' && request.streamId ? request.streamId : null;
  const wantStream = request.stream === true && streamId && sender && !sender.isDestroyed();

  const body = {
    model,
    prompt,
    stream: Boolean(wantStream),
  };

  if (typeof request.keep_alive === 'string' && request.keep_alive.length <= 20) body.keep_alive = request.keep_alive;
  if (request.options && typeof request.options === 'object' && !Array.isArray(request.options)) {
    body.options = Object.fromEntries(Object.entries(request.options).slice(0, 24));
  }
  if (Number.isInteger(request.width)) body.width = Math.max(1, Math.min(1024, request.width));
  if (Number.isInteger(request.height)) body.height = Math.max(1, Math.min(1024, request.height));
  if (Number.isInteger(request.steps)) body.steps = Math.max(1, Math.min(64, request.steps));
  // Vision/OCR recognition: pass the image(s) the model should read.
  if (Array.isArray(request.images)) {
    const imgs = normalizeChatImages(request.images).map(toBareBase64);
    if (imgs.length) body.images = imgs;
  }
  // The thinking toggle, on /api/generate as well as /api/chat. It reached chat
  // only, so the frame judge — which asks for one word through generate — let a
  // thinking model spend its whole 24-token budget thinking: qwen3.5:9b answered
  // an empty string with done_reason "length" on every frame, and every image
  // and video run came back unjudged.
  if (typeof request.think === 'boolean') body.think = request.think;

  // A model in LM Studio takes the same test through LM Studio. The provider
  // comes with the request, or from the address as the show reads it (port
  // 1234 or a /v1 path), so a Labs runner only has to send the model's own.
  if (normalizeLocalProvider(request.provider, baseUrl) === 'lm-studio') {
    return runLmStudioAdvancedGenerate({ model, baseUrl, prompt, request, timeoutMs, stream: wantStream ? { sender, streamId } : null });
  }
  if (body.keep_alive !== '0') ollamaLabResident.set(`${baseUrl}\n${model}`, { baseUrl, model });

  // Audio only works through /api/chat.
  //
  // Both endpoints accept an `images` array and both answer 200, so this was
  // easy to get wrong and hard to see: handed a WAV, /api/generate returns
  // fluent nonsense — the same passage came back as a Devanagari syllable
  // repeated thirty times — while /api/chat transcribes it correctly. Nothing
  // errors either way, which is why the listening test could report a model
  // scoring zero for "hearing nothing" while the request itself was the fault.
  //
  // `think` rides along for the same reason. Gemma 4 reasons before answering,
  // and on a transcription it spends the entire token budget in hidden thinking
  // and returns an empty answer — 1802 characters of reasoning, nothing visible,
  // done_reason "length". There is nothing to reason about in writing down what
  // was said, so callers turn it off.
  //
  // Streamed as well: the listening round watches the transcript arrive, and
  // the stream went to /api/generate whatever `chat` said. Ollama 0.35.1
  // transcribes the passage on either route (gemma4:e2b, checked 2026-10-06);
  // 0.32.9 garbled it on generate, as above.
  const chatBody = request.chat === true ? {
    model,
    messages: [{
      role: 'user',
      content: prompt,
      ...(body.images ? { images: body.images } : {}),
    }],
    stream: Boolean(wantStream),
  } : null;
  if (chatBody) {
    if (body.options) chatBody.options = body.options;
    if (body.keep_alive) chatBody.keep_alive = body.keep_alive;
    if (typeof request.think === 'boolean') chatBody.think = request.think;
  }

  if (wantStream) {
    return chatBody
      ? streamAdvancedGenerate(`${baseUrl}/api/chat`, chatBody, timeoutMs, sender, streamId, model)
      : streamAdvancedGenerate(`${baseUrl}/api/generate`, body, timeoutMs, sender, streamId, model);
  }

  if (chatBody) {
    const chatResponse = await fetchJson(
      `${baseUrl}/api/chat`,
      { method: 'POST', body: JSON.stringify(chatBody) },
      timeoutMs,
      JSON_RESPONSE_MAX_BYTES,
    );
    return {
      response: typeof chatResponse.message?.content === 'string' ? chatResponse.message.content : '',
      done_reason: chatResponse.done_reason || (chatResponse.done ? 'stop' : 'unknown'),
      error: typeof chatResponse.error === 'string' ? chatResponse.error : undefined,
    };
  }

  const generate = (payload) => fetchJson(
    `${baseUrl}/api/generate`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    timeoutMs,
    JSON_RESPONSE_MAX_BYTES,
  );

  let response;
  try {
    response = await generate(body);
  } catch (error) {
    // An Ollama that does not know the thinking toggle refuses the whole
    // request. The question is still worth asking without it, as the
    // benchmark already does.
    if (!('think' in body) || !isUnsupportedThinkError(error)) throw error;
    const withoutThink = { ...body };
    delete withoutThink.think;
    response = await generate(withoutThink);
  }

  return {
    response: typeof response.response === 'string' ? response.response : '',
    image: typeof response.image === 'string' ? response.image : undefined,
    images: Array.isArray(response.images) ? response.images.filter((item) => typeof item === 'string').slice(0, 1) : undefined,
    done_reason: response.done_reason || (response.done ? 'stop' : 'unknown'),
    error: typeof response.error === 'string' ? response.error : undefined,
  };
}

/**
 * Streaming variant of the advanced generate call: reads Ollama's NDJSON token
 * stream and forwards each chunk to the renderer as an 'advanced-generate:progress'
 * event so the UI can show the model reasoning + writing code in real time.
 */
// Active streamed generations, keyed by streamId, so the renderer's Stop button
// can abort an in-flight App Builder / vision generation instead of waiting out
// a run that can last minutes. Entries mark whether the user stopped them so the
// error message says "stopped" rather than "timed out".
const activeAdvancedStreams = new Map();

async function streamAdvancedGenerate(url, body, timeoutMs, sender, streamId, model, { idleTimeout = false } = {}) {
  const controller = new AbortController();
  const streamEntry = { controller, stoppedByUser: false };
  if (streamId) activeAdvancedStreams.set(streamId, streamEntry);
  let timer = setTimeout(() => controller.abort(), timeoutMs);
  // A chat reply is cut off only by silence: with one clock for the whole
  // reply, load time included, a long answer still streaming was stopped at
  // four minutes. A lab test keeps its limit on the whole run.
  const stillTalking = () => {
    if (!idleTimeout) return;
    clearTimeout(timer);
    timer = setTimeout(() => controller.abort(), timeoutMs);
  };
  const emit = (payload) => {
    if (sender && !sender.isDestroyed()) sender.send('advanced-generate:progress', { streamId, model, ...payload });
  };
  let full = '';
  let doneReason = 'unknown';
  let errorMsg;
  let image;
  let images;
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!response.ok || !response.body) {
      const detail = extractResponseDetail(await response.text().catch(() => ''));
      throw new Error(`${response.status} ${response.statusText}${detail ? `: ${detail}` : ''}`);
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let bytes = 0;
    const readLine = (raw) => {
      const line = raw.trim();
      // LM Studio sends server-sent events: an "event:" line, then the
      // same event as "data: {json}". Ollama sends bare JSON lines.
      if (!line || line.startsWith('event:')) return;
      let obj;
      try { obj = JSON.parse(line.startsWith('data:') ? line.slice(5).trim() : line); } catch { return; }
      // /api/generate says `response`, /api/chat `message.content`, and
      // LM Studio a message.delta's `content`. Its reasoning.delta is left
      // out, as Ollama's thinking is.
      const piece = typeof obj.response === 'string' ? obj.response
        : typeof obj.message?.content === 'string' ? obj.message.content
          : obj.type === 'message.delta' && typeof obj.content === 'string' ? obj.content : '';
      if (piece) {
        full += piece;
        emit({ delta: piece, text: full, done: false });
      }
      if (typeof obj.image === 'string') image = obj.image;
      if (Array.isArray(obj.images)) images = obj.images.filter((item) => typeof item === 'string').slice(0, 1);
      if (typeof obj.error === 'string') errorMsg = obj.error;
      if (obj.type === 'error') errorMsg = obj.error?.message || 'LM Studio stopped with an error.';
      if (obj.done) doneReason = obj.done_reason || 'stop';
      if (obj.type === 'chat.end') doneReason = readLmStudioChat(obj.result, body.max_output_tokens).doneReason;
    };
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      stillTalking();
      bytes += value.length;
      if (bytes > JSON_RESPONSE_MAX_BYTES) throw new Error('Streamed response was too large');
      buffer += decoder.decode(value, { stream: true });
      let newlineIndex;
      while ((newlineIndex = buffer.indexOf('\n')) !== -1) {
        readLine(buffer.slice(0, newlineIndex));
        buffer = buffer.slice(newlineIndex + 1);
      }
    }
    // A reply that is one JSON object with no newline after it, such as an
    // LM Studio before 0.4 answering an unknown route with { error }, was
    // left in the buffer, and the test came back empty with no error.
    readLine(buffer + decoder.decode());
    emit({ text: full, done: true, error: errorMsg });
  } catch (error) {
    errorMsg = errorMsg || (error?.name === 'AbortError'
      ? (streamEntry.stoppedByUser ? 'Stopped by user.' : `Timed out after ${timeoutMs} ms.`)
      : /fetch failed/i.test(error?.message ?? '')
        ? `Cannot reach local AI service at ${getUrlOrigin(url)}. Make sure Ollama or LM Studio is installed, running, and serving a local API.`
        : (error?.message || 'Advanced generate failed.'));
    emit({ text: full, done: true, error: errorMsg });
  } finally {
    clearTimeout(timer);
    if (streamId) activeAdvancedStreams.delete(streamId);
  }
  return { response: full, image, images, done_reason: doneReason, error: errorMsg };
}

/**
 * A Labs test for a model in LM Studio: App Builder, Code, picture reading,
 * and a judge that lives there.
 *
 * Through /api/v1/chat, as the show's questions are, with the Ollama
 * request's budget carried over: its temperature, num_predict as
 * max_output_tokens, num_ctx as context_length, and pictures as image items.
 * LM Studio takes no seed, so an improve pass differs by its temperature
 * alone. No audio: LM Studio reports no model that hears, so the listening
 * test never sends one here.
 *
 * The graphics card is shared fairly, as a show shares it. Ollama models a
 * Labs request left loaded are unloaded before LM Studio loads one, and the
 * copies this request loads in LM Studio are unloaded after it; one you had
 * loaded yourself is left. Neither program frees memory for the other, so a
 * judge in one beside contestants in the other loaded partly on the
 * processor, or not at all.
 *
 * An LM Studio before 0.4 has no /api/v1/chat. It answers 200 { error:
 * "Unexpected endpoint…" }, and the test is asked again, unstreamed, on its
 * OpenAI route, as the show's questions are.
 */
async function runLmStudioAdvancedGenerate({ model, baseUrl, prompt, request, timeoutMs, stream }) {
  const options = request.options && typeof request.options === 'object' && !Array.isArray(request.options) ? request.options : {};
  const whole = (value) => (Number.isFinite(Number(value)) && Number(value) > 0 ? Math.round(Number(value)) : undefined);
  const maxOutputTokens = whole(options.num_predict);
  const temperature = Number.isFinite(Number(options.temperature)) ? Number(options.temperature) : 0;
  const images = normalizeChatImages(request.images).map(toImageDataUrl);
  const url = `${lmStudioOrigin(baseUrl)}/api/v1/chat`;
  const emitDone = (result) => {
    if (stream?.sender && !stream.sender.isDestroyed()) {
      stream.sender.send('advanced-generate:progress', { streamId: stream.streamId, model, text: result.response ?? '', done: true, error: result.error });
    }
  };
  // Asked whole rather than streamed: a stream that must change course has
  // already told the renderer it ended. A streamed test asked this way still
  // ends with a done event, and its Stop button still stops it.
  const askWhole = async (target, body, read) => {
    const entry = stream ? { controller: new AbortController(), stoppedByUser: false } : null;
    if (entry) activeAdvancedStreams.set(stream.streamId, entry);
    try {
      const result = read(await fetchJson(target, { method: 'POST', body: JSON.stringify(body), signal: entry?.controller.signal }, timeoutMs, JSON_RESPONSE_MAX_BYTES));
      if (stream) emitDone(result);
      return result;
    } catch (error) {
      if (!entry?.stoppedByUser) throw error;
      const stopped = { response: '', done_reason: 'unknown', error: 'Stopped by user.' };
      emitDone(stopped);
      return stopped;
    } finally {
      if (entry) activeAdvancedStreams.delete(stream.streamId);
    }
  };
  const ask = (off, streamed) => {
    const body = lmStudioChatBody({
      model,
      prompt,
      images,
      maxOutputTokens,
      contextLength: whole(options.num_ctx),
      temperature,
      reasoningOff: off,
      stream: Boolean(streamed),
    });
    if (streamed) return streamAdvancedGenerate(url, body, timeoutMs, stream.sender, stream.streamId, model);
    return askWhole(url, body, (response) => ({
      response: lmStudioChatText(response),
      done_reason: readLmStudioChat(response, maxOutputTokens).doneReason,
      error: typeof response?.error === 'string' ? response.error : response?.error?.message,
    }));
  };
  // Thinking off when the test turns it off, and asked again without the
  // switch for a model that has none (a 400), as lmStudioNativeChat does.
  const reasoningOff = request.think === false && !lmStudioNoReasoningSwitch.has(model);
  const askNative = async () => {
    if (!reasoningOff) return ask(false, stream);
    try {
      return await ask(true, false);
    } catch (error) {
      if (!/reasoning/i.test(getLogErrorMessage(error))) throw error;
      lmStudioNoReasoningSwitch.add(model);
      return ask(false, stream);
    }
  };
  const askOpenAi = () => askWhole(`${String(baseUrl).replace(/\/$/, '')}/chat/completions`, {
    model,
    messages: [{
      role: 'user',
      content: images.length
        ? [{ type: 'text', text: prompt }, ...images.map((dataUrl) => ({ type: 'image_url', image_url: { url: dataUrl } }))]
        : prompt,
    }],
    temperature,
    max_tokens: maxOutputTokens,
    stream: false,
  }, (response) => ({
    response: extractOpenAiChatContent(response),
    done_reason: response?.choices?.[0]?.finish_reason === 'length' ? 'length' : 'stop',
    error: typeof response?.error === 'string' ? response.error : response?.error?.message,
  }));

  await releaseOllamaLabModels();
  // Without a listing to compare against, nothing is unloaded: an empty one
  // would mark the copy you loaded yourself as RigMatch's.
  const listing = await fetchJson(`${lmStudioOrigin(baseUrl)}/api/v1/models`, {}, 3000).catch(() => null);
  const keep = listing ? loadedInstanceIds(listing, model) : null;
  try {
    const result = await askNative();
    return /Unexpected endpoint/i.test(result.error ?? '') ? await askOpenAi() : result;
  } finally {
    if (keep) await unloadLmStudioModel(baseUrl, model, keep);
  }
}

/**
 * Ollama models a Labs request left loaded (keep_alive), by address and name,
 * so a Labs request to LM Studio can free the card first. Ollama frees its
 * own models for each other, but not for another program.
 */
const ollamaLabResident = new Map();

async function releaseOllamaLabModels() {
  const resident = [...ollamaLabResident.values()];
  ollamaLabResident.clear();
  for (const { baseUrl, model } of resident) await unloadBenchmarkModel(baseUrl, model);
}

/**
 * Ollama models RigMatch's own chat asked for, so a speed test can tell them
 * from a copy another program loaded: RigMatch frees its own, and waits for
 * anyone else's. The chat reloads its model with its next message.
 */
const ollamaChatResident = new Map();

async function releaseOllamaChatModels() {
  const resident = [...ollamaChatResident.values()];
  ollamaChatResident.clear();
  for (const { baseUrl, model } of resident) await unloadBenchmarkModel(baseUrl, model);
}

