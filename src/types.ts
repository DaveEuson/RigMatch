// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
import type { BenchmarkQuestionType } from './benchmarkSuite.ts';
import type { TaskScores } from './lib/taskScores.ts';
import type { HardwareFit } from './lib/modelCatalog.ts';
import type { KvCacheType } from './lib/modelGrade.ts';
import type { EnduranceProgress, EnduranceRunReply, EnduranceRunRequest } from './lib/contextEndurance.ts';
import type { CodingProgress, CodingRunReply, CodingRunRequest } from './lib/codingAgentCheck.ts';
import type { DraftProgress, DraftRunReply, DraftRunRequest, Drafting } from './lib/draftCheck.ts';
import type { PalProgress, PalRunReply, PalRunRequest } from './lib/palCheck.ts';
import type { RigProgress, RigRunReply, RigRunRequest } from './lib/rigScoreRun.ts';
import type { RigShareReply, RigSubmission, ScoreboardInfo } from './lib/rigScoreSubmit.ts';
import type { RigBoardReply } from './lib/rigScoreBoard.ts';
import type { RigTierId } from './lib/rigScore.ts';

export type SystemProfile = {
  hostname: string;
  platform: string;
  arch: string;
  os: {
    distro: string;
    release: string;
    codename?: string;
  };
  cpu: {
    manufacturer: string;
    brand: string;
    physicalCores: number;
    cores: number;
    loadPercent: number;
  };
  memory: {
    totalGb: number;
    availableGb: number;
    usedGb: number;
  };
  /**
   * The KV cache the local Ollama keeps chats in (ollamaSettings.cjs): f16 is
   * its default, q8_0 takes about half the memory, q4_0 about a quarter.
   */
  ollamaKvCache?: { type: KvCacheType; source: 'loaded' | 'settings' | 'service' | 'environment' | 'default' };
  gpu: {
    vendor: string;
    model: string;
    /** The memory models are sized for: one card's, or what two or more cards hold together (cards). */
    vramGb: number;
    /**
     * Two or more cards of one make that Ollama splits a model across, the
     * biggest first, each with its own memory. Absent for one card.
     */
    cards?: Array<{ model: string; vramGb: number }>;
    vramUsedGb: number | null;
    gpuLoadPercent: number | null;
    driverVersion: string;
    bus: string;
    isUnifiedMemory?: boolean;
    /**
     * An NVIDIA card nvidia-smi could not read: the driver is missing or not
     * loaded, or was updated and needs a restart ("version mismatch").
     */
    driverProblem?: 'driver-missing' | 'reboot-required';
  };
  storage: {
    sizeGb: number;
    availableGb: number;
    mount: string;
  };
  battery: {
    hasBattery: boolean;
    percent: number | null;
    isCharging: boolean;
    acConnected: boolean | null;
  };
  cuda: {
    detected: boolean;
    status: 'current' | 'behind' | 'toolkit-missing' | 'unknown' | 'not-nvidia';
    driverVersion: string | null;
    driverCudaVersion: string | null;
    toolkitVersion: string | null;
    latestToolkitVersion: string | null;
    source: string;
    error: string | null;
  };
  networks: Array<{
    name: string;
    address: string;
    subnet: string;
    isVirtual?: boolean;
  }>;
};

export type OllamaModel = {
  name: string;
  model: string;
  sizeGb: number;
  modifiedAt?: string;
  family?: string;
  parameterSize?: string;
  quantization?: string;
  /**
   * Ollama's content digest for these exact weights. Tags mutate — pulling
   * `llama3.1:8b` next month can fetch different weights under the same name —
   * so the digest, not the tag, is what a saved score was actually measured on.
   */
  digest?: string;
  provider?: LocalModelProvider;
  providerLabel?: string;
  /** Which program serves an OpenAI-style model when it is not LM Studio: 'basalt', 'strata', 'llama.cpp'. */
  engine?: string;
  baseUrl?: string;
  /**
   * What the provider says this model can do — 'completion', 'vision',
   * 'tools', 'image'. Absent for models that are not installed (the browsable
   * catalog cannot be asked) and for providers that do not report it, in
   * which case callers fall back to reading the name.
   */
  capabilities?: string[];
  /**
   * False when the model has no chat format: no template roles and no
   * built-in renderer (electron/chatFormat.cjs), so it cannot hold a
   * conversation. Undefined when Ollama said nothing to judge by.
   */
  chatFormat?: boolean;
  /**
   * How it writes with draft decoding as Ollama runs it (electron/draftDecoding.cjs):
   * with a separate draft model, with its own built-in one, or able to but
   * off. Absent when nothing says it can draft.
   */
  drafting?: Drafting;
};

export type LocalModelProvider = 'ollama' | 'lm-studio';

/** A Basalt, Strata or llama.cpp server RigMatch found already running (electron/engineServer.cjs). */
export type EngineServer = {
  ready: boolean;
  baseUrl: string;
  engine: { id: string; label: string };
  pingMs: number | null;
  models: OllamaModel[];
  error: string | null;
};

export type OllamaStatus = {
  ready: boolean;
  baseUrl: string;
  version: string | null;
  pingMs: number | null;
  models: OllamaModel[];
  error: string | null;
};

export type CatalogModel = {
  id: string;
  name: string;
  tag: string;
  params: string;
  sizeGb: number | null;
  pack: string;
  source: string;
  live: boolean;
  pulls?: number | null;
  /**
   * What this size can do according to its Ollama family page, in /api/show's
   * words: what it accepts is per size, tools, thinking and hearing per family.
   * An installed model's own report replaces it.
   */
  capabilities?: string[];
  /** The family's one-line description from its Ollama page. */
  description?: string;
  /** This size runs only in Ollama's cloud and cannot be downloaded. */
  cloudOnly?: boolean;
  /**
   * For a "latest" row, the size it is: ollama.com lists latest beside the
   * sizes, as the same download as one of them (ollamaCatalog.cjs
   * latestSizeTag). The grade reads it, so gpt-oss:latest is graded as the
   * mixture of experts gpt-oss:20b is.
   */
  sizeTag?: string;
  /**
   * What runs this model. Absent means Ollama, which is nearly everything.
   *
   * Deliberately a property of the row rather than a separate screen: someone
   * who wants to make a video should search for "makes video", not learn that
   * video lives in a different registry from chat. Where the file comes from
   * is our problem.
   */
  runtime?: 'ollama' | 'comfyui';
  /** Links a ComfyUI row back to its catalog entry, for downloading. */
  generationId?: string;
  /** Who published it. Set for generation rows, whose names match no Ollama
      family and would otherwise read "Unknown model family". */
  publisher?: string;
  /** What this produces, for the capability filters. */
  generationKind?: 'image' | 'video' | 'audio' | 'text-encoder';
};

export type CatalogResponse = {
  syncedAt: string;
  source: string;
  models: CatalogModel[];
  error: string | null;
};

export type NetworkHost = {
  id: string;
  hostname: string;
  ip: string;
  provider: string;
  discovery?: 'ollama' | 'lm-studio' | 'computer';
  version?: string;
  models: number;
  status: string;
  pingMs: number | null;
  baseUrl: string;
  isLocal: boolean;
  isDemo?: boolean;
  openPorts?: number[];
  setupHint?: string;
};

export type ScanResponse = {
  scannedAt: string;
  subnets: string[];
  checkedHosts?: number;
  durationMs?: number;
  networks?: SystemProfile['networks'];
  hosts: NetworkHost[];
};

export type BenchmarkPromptResult = {
  id: string;
  label: string;
  /**
   * What this question was testing. Optional because runs recorded before it
   * was kept have no way to say — those simply produce no per-task breakdown
   * rather than an average over unknown material.
   */
  type?: BenchmarkQuestionType;
  prompt: string;
  elapsedMs: number;
  tokensPerSecond: number;
  sobrietyScore: number;
  /**
   * How sobrietyScore was arrived at. 'judge' is a real quality reading;
   * 'heuristic' means a rule matched (JSON keys, a refusal, a list shape);
   * 'unjudged' means nothing could actually grade this answer and the number
   * is a placeholder — prose scored by length, or code the scorer can only
   * confirm is code. Absent on runs recorded before this was kept.
   */
  scoredBy?: 'judge' | 'heuristic' | 'unjudged';
  response: string;
  doneReason: string;
  status?: 'ok' | 'no-response' | 'truncated' | 'failed';
  diagnostic?: string;
  evalCount?: number;
  evalDurationMs?: number;
  thinkingDisabled?: boolean;
  /**
   * A tool question Ollama refused to pass this model tools for. It scores 0,
   * and its timing (a refusal in milliseconds) is left out of speed.
   */
  toolsUnsupported?: boolean;
  /** The judge's one-sentence reason for its mark, when a judge marked it. */
  judgeReason?: string;
  /** Why a judge was asked and gave no mark: unreachable, or unreadable. */
  judgeIssue?: string;
  /**
   * Each judge's own mark when two different judges marked it; sobrietyScore
   * is their average (electron/judgePanel.cjs). Absent for one judge or none.
   */
  judgeMarks?: Array<{ judge: string; score: number; reason?: string }>;
  /** A drawing question's picture, as the main process checked and cleaned it. */
  drawing?: PromptDrawing;
  /**
   * Its share of the run's reliability: timing runs counted, and how many of
   * them finished cleanly. Kept so a retested answer can be scored back in
   * exactly (electron/benchmarkTotals.cjs). Absent on runs from before 0.11.0.
   */
  countedRuns?: number;
  stableRuns?: number;
  /** Every timing run behind it ran out of time (a drawing at its deadline). */
  timedOut?: boolean;
  /** Asked a second time during the run, because the first try failed on the PC's side. */
  retriedAfter?: 'timed out' | 'connection lost';
  /** Asked again after the run with "Test this question again"; the first try is kept. */
  retest?: {
    at: string;
    firstTry: { status?: BenchmarkPromptResult['status']; doneReason: string; diagnostic?: string; timedOut?: boolean };
  };
};

/**
 * A drawing round's answer (electron/drawingRound.cjs). `svg` is the cleaned
 * picture, null when there is none to show; `note` says how it was scored.
 */
export type PromptDrawing = { svg: string | null; note: string };

/**
 * One contestant's drawing as a show recorded it (ListTestResult.drawings):
 * the picture, the question it answered, and its score, absent when nothing
 * marked it.
 */
export type ShowDrawing = { drawing: PromptDrawing; prompt: string; score?: number };

export type BenchmarkResult = {
  model: string;
  baseUrl: string;
  questionCount: number;
  completedAt: string;
  elapsedMs: number;
  avgLatencyMs?: number;
  avgFirstTokenMs?: number;
  avgTokensPerSecond?: number;
  prompts: BenchmarkPromptResult[];
  scores: {
    speed: number;
    sobriety: number;
    stability: number;
    fit: number;
    total: number;
    grade: string;
  };
  /** What Fit was read from: Ollama's report of the loaded model, an estimate from its size, or its name. */
  fitBasis?: 'measured' | 'estimated' | 'name';
  /** Set when the run was on an attached engine: 'basalt', 'strata', 'llama.cpp' or 'openai-server'. */
  engine?: string;
  engineLabel?: string;
  /** Whether the engine reported its own writing time or RigMatch timed it by the clock. */
  speedSource?: 'server' | 'clock';
  /** Average share of drafted tokens the model kept, 0 to 1, when the engine reports it. */
  draftAccepted?: number;
  /** Share of the loaded model on the graphics card (0 to 1), when Ollama reported it. */
  gpuShare?: number;
  /**
   * 'model': asked with each model's own settings (electron/modelSettings.cjs),
   * with the sampling values it set in modelSettings ({} for Ollama's
   * defaults). Absent: RigMatch's fixed settings, temperature 0.
   */
  sampling?: 'model';
  modelSettings?: Record<string, number> | null;
  /**
   * Answers a judge was asked to mark and could not, left out of answer
   * quality because the judges marked none of this run's answers to stand in
   * for them (electron/benchmarkTotals.cjs). Absent when there were none.
   */
  judgeMissed?: number;
};

/** What a score was measured on, stamped at scoring time. */
export type ScoreRigStamp = {
  /**
   * GPU model string, e.g. "NVIDIA GeForce RTX 4070".
   *
   * Absent when the benchmark ran on another computer. RigMatch can reach a
   * remote Ollama and score a model there, and it has no way to ask that
   * machine what card it has — so the honest stamp names no card at all rather
   * than this one's, which is what it used to do.
   */
  gpu?: string;
  vramGb?: number;
  /** The machine that ran it, when that was not this one. */
  host?: string;
  driverVersion?: string;
  appVersion: string;
  /** Content digest of the exact weights tested, when the provider reports one. */
  modelDigest?: string;
  quantization?: string;
};

export type TestedModelScore = {
  model: string;
  total: number;
  grade: string;
  speed: number;
  sobriety: number;
  stability?: number;
  fit: number;
  completedAt: string;
  suiteName?: string;
  preciseTotal?: number;
  scoreSchemaVersion?: number;
  /**
   * The setup this score was measured on. Scores are only meaningful relative
   * to a rig, and both sides of the measurement can drift underneath a saved
   * number: hardware and drivers change, and Ollama tags mutate so the same
   * name can point at different weights. Absent on scores saved before the
   * stamp existed — those can't claim drift either way.
   */
  rig?: ScoreRigStamp;
  /**
   * Measured generation throughput, carried over from the run's
   * `avgTokensPerSecond`. Kept alongside the `speed` sub-score because `speed`
   * saturates: it maps 100 tok/s to 100 and clamps, so on capable hardware most
   * models tie at 100 and the sub-score can no longer be read back as a rate.
   * Optional -- scores saved before this field existed will not have it.
   */
  tokensPerSecond?: number;
  /**
   * What this model was good at, per kind of question, measured on this rig.
   * Absent for runs recorded before question types were kept.
   */
  taskScores?: TaskScores;
  /**
   * Where the Balance fader stood when this run started, 0 (speed) to 100
   * (accuracy). The headline can be re-weighted later; this is what the person
   * asked for going in. Absent on runs from before the fader.
   */
  balance?: number;
  /**
   * 'model' when the run asked with the model's own settings rather than
   * RigMatch's temperature 0 (electron/modelSettings.cjs). Such a score is not
   * like-for-like with the rest, so it is labelled wherever it is ranked.
   * Absent for the usual settings.
   */
  sampling?: 'model';
  /** The run's judgeMissed: answers left out because no judge could mark them. */
  judgeMissed?: number;
};

export type BenchmarkProgressUpdate = {
  id: string;
  model: string;
  phase: 'started' | 'prompt-start' | 'prompt-run' | 'prompt-token' | 'judging' | 'prompt-complete' | 'complete' | 'failed';
  promptIndex: number;
  promptTotal: number;
  runIndex?: number;
  runTotal?: number;
  promptId?: string;
  promptLabel?: string;
  /**
   * What the question tests. The run log already recorded this; the progress
   * updates dropped it, so the UI was left inferring the category from the
   * label — and captioned a live Tiananmen Square question "Everyday
   * questions". See lib/roundLabels.ts.
   */
  promptType?: BenchmarkQuestionType;
  prompt?: string;
  elapsedMs?: number;
  tokensPerSecond?: number;
  sobrietyScore?: number;
  /** The model marking the answer, while phase is 'judging'. */
  judge?: string;
  /** A drawing question's picture, on prompt-complete. */
  drawing?: PromptDrawing;
  message?: string;
};

export type PullProgressUpdate = {
  id: string;
  model: string;
  baseUrl?: string;
  phase: 'queued' | 'started' | 'pulling' | 'paused' | 'complete' | 'failed';
  status: string;
  percent: number | null;
  completedBytes?: number | null;
  totalBytes?: number | null;
  speedBps?: number | null;
  digest?: string | null;
  error?: string | null;
  updatedAt: string;
};

export type ChatResponse = {
  model: string;
  message: string;
  completedAt: string;
  /** The message was too long and only its start was sent. */
  truncated?: boolean;
};

/** A turn of the conversation so far, as the chat dock sends it. */
export type ChatTurn = { role: 'user' | 'assistant'; content: string };

/**
 * Something the user attached to a chat message. Audio and images travel the
 * same way to Ollama — both go in the `images` array — but they preview
 * differently and only some models can accept each.
 */
export type ChatAttachment = {
  dataUrl: string;
  kind: 'image' | 'audio';
  name: string;
};

/** A single message in a local-model chat transcript. */
export type ChatMessage = {
  id: string;
  role: 'user' | 'agent';
  content: string;
  /** Attachments, base64 or data URLs. Audio rides here too — that is how
      Ollama accepts a recording. */
  images?: string[];
  /** What those attachments are, so the transcript renders them correctly. */
  attachmentKind?: 'image' | 'audio';
  /**
   * Something the app can do that the model cannot, offered in the transcript.
   *
   * Only ever set by RigMatch, never by a model: this is the app's own voice
   * offering a capability it actually has, which is the whole point of it being
   * a button rather than a sentence a model might invent.
   */
  action?: ChatAction;
};

export type ChatAction = {
  /**
   * 'stop-image' rides the same channel as the offer because it appears in the
   * same place — on the message, in the transcript — and a Stop that lives
   * somewhere else is a Stop nobody finds while watching a spinner.
   */
  kind: 'generate-image' | 'stop-image';
  /** What to draw — the user's own words, not a rewritten prompt. */
  prompt: string;
  label: string;
};

/** Progress of a background skill-test run (App Builder / image / recognition). */
export type SkillRunStatus = {
  phase: 'idle' | 'running' | 'complete' | 'failed';
  label: string;
  completed: number;
  total: number;
  /** With `failed`: the person pressed Stop, nothing went wrong. */
  stopped?: boolean;
};

export type AdvancedGenerateRequest = {
  /** Route through /api/chat, which is the only endpoint that understands audio. */
  chat?: boolean;
  /** Ollama's thinking toggle. False for tasks with nothing to reason about. */
  think?: boolean;
  model: string;
  baseUrl?: string;
  prompt: string;
  keep_alive?: string;
  timeoutMs?: number;
  options?: Record<string, unknown>;
  width?: number;
  height?: number;
  steps?: number;
  /** Image(s) for a vision/OCR model to read (data URLs or bare base64). */
  images?: string[];
  /** When true (with a streamId), tokens are emitted via onAdvancedGenerateProgress. */
  stream?: boolean;
  streamId?: string;
};

export type AdvancedGenerateProgress = {
  streamId: string;
  model?: string;
  text: string;
  delta?: string;
  done: boolean;
  error?: string;
};

export type AdvancedGenerateResponse = {
  response?: string;
  image?: string;
  images?: string[];
  done_reason?: string;
  error?: string;
};

export type PullModelResponse = {
  model: string;
  status: string;
  completedAt: string;
  baseUrl: string;
};

export type DeleteModelResponse = {
  model: string;
  status: string;
  completedAt: string;
  baseUrl: string;
};

export type AppLogLevel = 'info' | 'warn' | 'error';

export type AppLogEntry = {
  id: string;
  timestamp: string;
  level: AppLogLevel;
  source: string;
  message: string;
  details?: unknown;
};

export type AppLogResponse = {
  entries: AppLogEntry[];
  logPath: string;
};

export type UpdateChannel = 'release' | 'nightly';

export type AutoUpdateStatus = {
  phase: 'idle' | 'checking' | 'available' | 'not-available' | 'downloading' | 'downloaded' | 'error';
  version?: string;
  percent?: number;
  error?: string;
};

export type UpdateCheckResponse = {
  channel: UpdateChannel;
  currentVersion: string;
  checkedAt: string;
  latestVersion: string | null;
  latestName: string | null;
  latestDate: string | null;
  releaseUrl: string | null;
  downloadUrl: string | null;
  downloadName: string | null;
  downloadKind: 'installer' | 'release-page';
  releaseNotes: string | null;
  hasUpdate: boolean;
  status: 'current' | 'available' | 'unknown';
  error: string | null;
};

export type OllamaInstallProgress =
  | { phase: 'idle' }
  | { phase: 'downloading'; percent: number; receivedBytes: number; totalBytes: number }
  | { phase: 'ready'; installerPath: string }
  | { phase: 'script'; command: string }
  | { phase: 'error'; error: string };

export type BenchmarkStatus = {
  running: boolean;
  progressId?: string | null;
  model?: string;
  snapshot?: BenchmarkProgressUpdate | null;
};

/**
 * How busy the graphics card was just before a run.
 *
 * `unknown` means RigMatch could not check — deliberately distinct from `clear`,
 * which means it checked and the GPU was quiet. Collapsing the two would state a
 * fact the app does not have.
 *
 * `apps` only ever contains programs from a known-heavy allowlist; the GPU
 * driver's own process list is unusable for this on Windows, where it reports
 * the desktop shell as a GPU consumer with no per-process memory figures.
 */
export type GpuContentionLevel = 'clear' | 'busy' | 'heavy' | 'unknown';

export type GpuContention = {
  level: GpuContentionLevel;
  /** Plain-language fragments, e.g. "the graphics card is 62% busy". */
  reasons: string[];
  /** Named programs worth closing. Never the shell, never Ollama or RigMatch. */
  apps: string[];
  utilizationPercent: number | null;
  vramUsedPercent: number | null;
  /** The full sentence to show the user. Empty when there is nothing to say. */
  message: string;
  /** Which tool produced the reading: nvidia-smi, windows-counters, amdgpu-sysfs, ioreg, systeminformation. */
  source: string | null;
  /** Why the card could not be read, when level is 'unknown'. */
  reason?: string;
  /** One pool of shared memory (a Mac, a Jetson): it has a GPU, not a graphics card, and the words say so. */
  shared?: true;
};

/** What ComfyUI reports about itself, or why it could not be reached. */
export type ComfyStatus = {
  reachable: boolean;
  stats?: unknown;
  /**
   * Running, but too busy to answer within the poll's time. The lists below
   * are then absent: they were not read, and are not empty.
   */
  busy?: boolean;
  /** Filenames from /models/checkpoints. Empty is meaningful: running, no models. */
  checkpoints?: string[];
  /** T5 encoders from /models/text_encoders. An LTX graph cannot run without one. */
  textEncoders?: string[];
  /**
   * Every folder a model loads from, by ComfyUI's own folder name. A video
   * lineup model is installed only when each of its files is listed in the
   * folder its loader reads: a Wan model sitting in checkpoints/ loads nowhere.
   */
  folders?: Partial<Record<'checkpoints' | 'text_encoders' | 'diffusion_models' | 'vae' | 'loras', string[]>>;
  /** /prompt's reply, carrying queue_remaining — how busy this instance is. */
  execInfo?: unknown;
};

/** The credentials electron/secretStore.cjs will keep. */
export type SecretName = 'openrouter-key' | 'hf-token';

export type SecretBridge = {
  /** `error` is a call that failed on a computer that does have encryption; `available: false` is one that has none. */
  get: (name: SecretName) => Promise<{ available: boolean; value: string; error?: boolean }>;
  set: (name: SecretName, value: string) => Promise<{ available: boolean; error?: boolean }>;
};

export type AgentArcadeApi = {
  /**
   * `checkForUpdates` permits the one outbound call on this path — asking NVIDIA
   * for the newest CUDA toolkit version. Pass it only for a user-initiated rig
   * check; automatic refreshes must stay local.
   */
  getSystemProfile: (options?: { checkForUpdates?: boolean }) => Promise<SystemProfile>;
  /** Credentials kept encrypted by the system; available is false where it has no encryption. */
  secrets?: SecretBridge;
  /**
   * Hand a built preview document to the main process and get back a URL on a
   * scheme that does not inherit the app's CSP. Returns null in the browser
   * preview, which has no main process and therefore cannot run App Builder
   * output at all.
   */
  publishAppPreview: (html: string) => Promise<string | null>;
  getGpuContention: () => Promise<GpuContention>;
  getOllamaStatus: (baseUrl?: string) => Promise<OllamaStatus>;
  getLmStudioStatus: (baseUrl?: string) => Promise<OllamaStatus>;
  getEngineServers: (ports?: number[]) => Promise<EngineServer[]>;
  getOllamaCatalog: (options?: { force?: boolean }) => Promise<CatalogResponse>;
  openOllamaDownload: () => Promise<void>;
  scanLan: () => Promise<ScanResponse>;
  addHostByAddress: (address: string) => Promise<NetworkHost>;
  pullModel: (request: { model: string; baseUrl?: string; progressId?: string }) => Promise<PullModelResponse>;
  abortPull: (progressId?: string, reason?: 'pause' | 'cancel') => Promise<void>;
  deleteModel: (request: { model: string; baseUrl?: string }) => Promise<DeleteModelResponse>;
  runAdvancedGenerate: (request: AdvancedGenerateRequest) => Promise<AdvancedGenerateResponse>;
  /**
   * ComfyUI, which is where image generation actually happens — Ollama hosts no
   * image models and its runtime refuses the ones that exist. Optional because
   * an older preload will not have them, and the Image Lab has to tell the user
   * ComfyUI is unavailable rather than throwing.
   */
  getComfyStatus?: (baseUrl?: string) => Promise<ComfyStatus>;
  comfySubmit?: (baseUrl: string | undefined, graph: Record<string, unknown>, clientId?: string) => Promise<{ promptId: string }>;
  comfyHistory?: (baseUrl: string | undefined, promptId: string) => Promise<unknown>;
  comfyImage?: (baseUrl: string | undefined, ref: { filename: string; subfolder: string; type: string }) => Promise<string>;
  comfyInterrupt?: (baseUrl: string | undefined, promptId: string) => Promise<unknown>;
  /** Unload models and evict cached outputs before a timed run. */
  comfyFree?: (baseUrl?: string) => Promise<unknown>;
  /**
   * Generation models do not come from Ollama, so they cannot be pulled — they
   * are files that must land in a folder ComfyUI reads, and ComfyUI does not
   * say where that is. Hence a picker, a verification step, and a downloader.
   */
  comfyPickFolder?: () => Promise<{ canceled: boolean; folder?: string }>;
  /** Launchers found beside the verified ComfyUI folder, in preference order. */
  comfyFindLaunchers?: (folder: string) => Promise<{ launchers: { path: string; label: string; file: string }[] }>;
  /** Spawns one. Started means the process began, never that ComfyUI is ready. */
  comfyLaunch?: (folder: string, launcherPath?: string) => Promise<{ started: boolean; launcher: string }>;
  /**
   * Where ComfyUI is, worked out from the process serving its port. The result
   * has already been verified against the running server, so a hit is safe to
   * offer; a miss falls back to the folder picker.
   */
  /** serverCheckpoints is null when ComfyUI is stopped or busy: nothing to check against. */
  comfyLocateFolder?: (baseUrl: string, serverCheckpoints: string[] | null) => Promise<{
    found: boolean; folder?: string; roots?: string[]; source: string;
    verdict?: { ok: boolean; reason?: string };
  }>;
  /** checked is false when serverCheckpoints was null and the folder was taken unchecked. */
  comfyVerifyFolder?: (folder: string, serverCheckpoints: string[] | null) =>
    Promise<{ ok: boolean; root?: string; reason?: string; warning?: string | null; checked?: boolean }>;
  comfyDownloadModel?: (request: {
    root: string; folder: string; filename: string; url: string;
    expectedBytes?: number; progressId?: string;
    /** Checked before the file is renamed into place; absent where none is published. */
    sha256?: string;
    /** Sent only to huggingface.co, and only for a gated repository. */
    token?: string;
    /** The bytes of the model's files after this one, checked for space with it. */
    laterBytes?: number;
  }) => Promise<{ path: string; alreadyPresent: boolean; bytes: number }>;
  comfyAbortDownload?: (progressId: string) => Promise<boolean>;
  onComfyDownloadProgress?: (
    // bytesPerSecond is measured in the main process, which is the only side
    // that sees the stream's timing; the renderer's status line needs it or a
    // moving download reads as "-- MB/s · waiting for bytes".
    callback: (progress: {
      id: string;
      received: number;
      total: number;
      percent: number | null;
      bytesPerSecond?: number | null;
    }) => void,
  ) => () => void;
  // Cloud judge bridge (strictly opt-in): one OpenRouter completion using the
  // user's own key, routed through the main process. Only used for judging.
  openRouterGenerate?: (request: { apiKey: string; model: string; prompt: string; maxTokens?: number }) => Promise<{ response: string; error: string | null }>;
  // Stop-button support: abort an in-flight streamed generation by streamId, and
  // cancel a running benchmark at its next question/run boundary by progressId.
  abortAdvancedGenerate?: (streamId: string) => Promise<void>;
  cancelBenchmark?: (progressId: string) => Promise<void>;
  onAdvancedGenerateProgress?: (callback: (payload: AdvancedGenerateProgress) => void) => () => void;
  runBenchmark: (request: {
    model: string;
    baseUrl?: string;
    provider?: LocalModelProvider;
    questionCount?: number;
    questions?: Array<{ id: string; label: string; type: string; prompt: string }>;
    progressId?: string;
    // Opt-in LLM-as-judge quality scoring. 'judge' grades answers with judgeModel —
    // a local Ollama model, or an OpenRouter model when judgeProvider is
    // 'openrouter' (requires judgeApiKey). Anything else uses the heuristic scorer.
    qualityMode?: 'heuristic' | 'judge';
    judgeModel?: string;
    judgeProvider?: 'local' | 'openrouter';
    judgeApiKey?: string;
    /**
     * A local model used to mark only the answers the heuristic cannot — chat
     * and writing, which have no shape to match and would otherwise be scored
     * by length. Applies when qualityMode is 'heuristic'; `judge` still means
     * judge everything. Always local: auto-engaging a paid, off-machine judge
     * would break both the wallet and the local-only promise. Sent as an
     * ordered list so the main process can skip the model under test — a model
     * grading its own answers marks itself generously.
     */
    autoJudgeModels?: string[];
    /** Where each local judge model runs, so one in LM Studio can mark an Ollama contestant and the reverse. */
    /** weights: every identity of the model (modelIdentities), so a copy under another name is still itself. */
    judgeEndpoints?: Record<string, { provider: LocalModelProvider; baseUrl?: string; weights?: string[] }>;
    /** 'model': ask with each model's own settings instead of temperature 0 (Ollama only). */
    sampling?: 'fixed' | 'model';
  }) => Promise<BenchmarkResult>;
  /**
   * Ask one answer the PC broke again, with the run's settings, and get the run
   * back scored again with it (electron/benchmarkRetest.cjs). The main process
   * refuses any other answer. Absent in the browser preview, which has no models.
   */
  retestBenchmarkPrompt?: (request: {
    previous: BenchmarkResult;
    promptId: string;
    progressId?: string;
    settings: Omit<Parameters<AgentArcadeApi['runBenchmark']>[0], 'model' | 'questions' | 'questionCount' | 'progressId'>;
  }) => Promise<BenchmarkResult>;
  onBenchmarkProgress?: (callback: (update: BenchmarkProgressUpdate) => void) => () => void;
  /** A drawing to draw as a PNG for a judge that can see; answered with reportDrawingPicture. */
  onDrawingPictureRequest?: (callback: (request: { id: string; svg: string }) => void) => () => void;
  reportDrawingPicture?: (result: { id: string; png: string | null }) => Promise<{ ok: boolean }>;
  getActiveBenchmark: () => Promise<BenchmarkStatus>;
  onBenchmarkStatus?: (callback: (status: BenchmarkStatus) => void) => () => void;
  /** RigScore's speed test, one tier at a time (electron/rigScoreRunner.cjs). */
  runRigScore?: (request: RigRunRequest) => Promise<RigRunReply>;
  cancelRigScore?: (progressId: string) => Promise<void>;
  /** Whether this copy can share to the scoreboard (electron/scoreboard.cjs), and where its public board is. */
  getScoreboardInfo?: () => Promise<ScoreboardInfo>;
  /** Sends one result the person chose to share. */
  shareRigScore?: (submission: RigSubmission) => Promise<RigShareReply>;
  /** One tier's board from the scoreboard, for the Speed score screen. */
  getScoreboard?: (tier: RigTierId) => Promise<RigBoardReply>;
  onRigScoreProgress?: (callback: (update: RigProgress) => void) => () => void;
  /** Context endurance, one model at a time; stopped with cancelRigScore, which shares its slot. */
  runEndurance?: (request: EnduranceRunRequest) => Promise<EnduranceRunReply>;
  onEnduranceProgress?: (callback: (update: EnduranceProgress) => void) => () => void;
  /** The pal check, one model at a time; stopped with cancelRigScore too. */
  runPalCheck?: (request: PalRunRequest) => Promise<PalRunReply>;
  onPalProgress?: (callback: (update: PalProgress) => void) => () => void;
  /** The coding-agent check, one model at a time; stopped with cancelRigScore too. */
  runCodingCheck?: (request: CodingRunRequest) => Promise<CodingRunReply>;
  onCodingProgress?: (callback: (update: CodingProgress) => void) => () => void;
  /** The draft decoding check, one model at a time; stopped with cancelRigScore too. */
  runDraftCheck?: (request: DraftRunRequest) => Promise<DraftRunReply>;
  onDraftProgress?: (callback: (update: DraftProgress) => void) => () => void;
  onPullProgress?: (callback: (update: PullProgressUpdate) => void) => () => void;
  sendChat: (request: { model: string; message: string; baseUrl?: string; provider?: LocalModelProvider; images?: string[]; history?: ChatTurn[] }) => Promise<ChatResponse>;
  getLogs: (limit?: number) => Promise<AppLogResponse>;
  appendLog: (entry: Partial<AppLogEntry>) => Promise<AppLogEntry>;
  clearLogs: () => Promise<AppLogResponse>;
  openLogsFolder: () => Promise<{ logPath: string }>;
  checkForUpdates: (channel?: UpdateChannel) => Promise<UpdateCheckResponse>;
  openUpdatePage: (channel?: UpdateChannel, url?: string | null) => Promise<{ url: string }>;
  closeApp: () => Promise<{ ok: boolean }>;
  cancelCloseApp: () => Promise<{ ok: boolean }>;
  onAppCloseRequest?: (callback: () => void) => () => void;
  syncScores: (scores: Record<string, unknown>) => Promise<void>;
  openChatApp: () => Promise<{ ok: boolean; reason?: string; libraries?: string[]; packages?: string[] }>;
  checkAutoUpdate: () => Promise<void>;
  downloadUpdate: () => Promise<void>;
  installUpdate: () => Promise<void>;
  onUpdaterStatus?: (callback: (status: AutoUpdateStatus) => void) => () => void;
  /** RigMatch Chat asking for a picture, a clip or a sound, relayed by the loopback bridge. */
  onBridgeGenerateRequest?: (callback: (request: {
    id: string;
    prompt: string;
    kind?: 'image' | 'video' | 'audio';
    /** Which maker to use, as a key out of the list RigMatch sent Chat. */
    model?: string;
  }) => void) => () => void;
  reportBridgeGenerateResult?: (result: { id: string; dataUrl?: string; error?: string; stopped?: boolean }) => Promise<{ ok: boolean }>;
  /** RigMatch Chat asking RigMatch to test a model, rather than use it. */
  onBridgeTestRequest?: (callback: (request: {
    id: string;
    /**
     * Everything RigMatch measures, in the words Chat asks for it. Kept in
     * step with `testRequest` in electron/bridgeMedia.cjs: while this said
     * four and the validator accepted eight, the handler's branch for the
     * other four narrowed to `never` and tsc checked it vacuously.
     */
    kind: 'chat' | 'image' | 'video' | 'audio' | 'reading' | 'listening' | 'code' | 'app';
    model: string;
  }) => void) => () => void;
  reportBridgeTestResult?: (result: { id: string; started: boolean; message?: string; error?: string }) => Promise<{ ok: boolean }>;
  /** RigMatch Chat asking to stop something it started. */
  onBridgeGenerateStop?: (callback: (request: { id: string }) => void) => () => void;
  startOllamaInstall: () => Promise<void>;
  /** Stop the installer download; the progress goes back to idle. */
  cancelOllamaInstall: () => Promise<void>;
  launchOllamaInstaller: (installerPath: string) => Promise<void>;
  onOllamaInstallProgress?: (callback: (progress: OllamaInstallProgress) => void) => () => void;
  /** The computer's regional format ("de-DE"), for dates and numbers. See lib/formatLocale.ts. */
  formatLocale?: string;
};

export type ModelRow = CatalogModel & {
  displayName: string;
  installed: boolean;
  ready: boolean;
  installedModel?: OllamaModel;
  installLabel: string;
  localProvider?: LocalModelProvider;
  localProviderLabel?: string;
  localBaseUrl?: string;
  canDownload?: boolean;
  /**
   * The fit to show instead of sizing this row against VRAM. Set for video
   * models, which ComfyUI offloads into system memory: VRAM alone called
   * models too big that run fine.
   */
  fitOverride?: HardwareFit;
};

/**
 * Which kind of run the run sheet is about to start.
 *
 * Lives here rather than in App.tsx so RunSheet can be its own file:
 * a component that only needs two type names should not have to import from
 * the 12,000-line module it was extracted from.
 */
export type PendingRunMode = 'single' | 'speed-date';

/** Everything the run composer's optional skill tests can be set to. */
export type SkillTestSelection = {
  appBuilder: boolean;
  appPromptId: string;
  appCustomPrompt: string;
  image: boolean;
  imagePrompt: string;
  video: boolean;
  recognize: boolean;
  recognizeImage: string;
  listen: boolean;
  code: boolean;
  codeLanguage: string;
  codeTaskId: string;
  codeCustomTask: string;
  skipQuestions: boolean;
};

/**
 * A benchmark run in flight, as the UI sees it.
 *
 * Lives here because five components render it — the panels, the spotlight,
 * the transcript, the activity list — and each needs the shape without needing
 * App.tsx.
 */
export type RunProgress = {
  progressId?: string;
  mode: PendingRunMode;
  phase: 'running' | 'complete' | 'failed';
  label: string;
  currentModel: string;
  completed: number;
  total: number;
  percent: number;
  message: string;
  lastResult?: {
    model: string;
    total: number;
    /** The one-decimal score the grade is read from (formatMatchScore). */
    scoreLabel?: string;
    grade: string;
}
  questionIndex?: number;
  questionTotal?: number;
  questionLabel?: string;
  /** The question's own category, so no screen has to guess it from the label. */
  questionType?: BenchmarkQuestionType;
  questionPrompt?: string;
  questionPhase?: BenchmarkProgressUpdate['phase'];
  /** Who is marking the current answer, while questionPhase is 'judging'. */
  questionJudge?: string;
  questionRunIndex?: number;
  questionRunTotal?: number;
  completedQuestions?: number;
  questionScores?: Record<string, number>;
  /**
   * Contestants that could not finish, with why in plain words. A show goes on
   * without them rather than stopping, so the screens have to be able to say
   * who dropped out.
   */
  failedModels?: RunFailure[];
  /** Why a failed show stopped, so the screen can offer the right way on. */
  failureKind?: RunFailureKind;
};

export type RunFailureKind = 'too-few' | 'stopped' | 'unreachable' | 'crashed' | 'timeout' | 'no-answers' | 'other';
export type RunFailure = { model: string; kind: RunFailureKind; reason: string };

/** How the Speed Dating transcript is grouped. */
export type TranscriptViewMode = 'by-model' | 'by-question';


/** The two nav panels that share the utility surface. */
export type UtilityPanelId = Extract<NavId, 'history' | 'settings'>;


/** The Advanced rail's destinations. Here rather than in SideMenu so that
 * types.ts never has to import from a component. */
export type NavId = 'lan' | 'models' | 'whatsNew' | 'speedDate' | 'agent' | 'history' | 'activity' | 'settings';

/** Which scores a confirmation dialog is about to clear. Shared: App holds it
 * as state, ClearScoresModal renders it. */
export type PendingScoreClear = { mode: 'single'; model: string } | { mode: 'all' };
