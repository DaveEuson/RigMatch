// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { marked } from "marked";
import DOMPurify from "dompurify";
import { listModels, streamChat, getVersion, getModelContextInfo, getVramInfo, isModelLoaded, readConversationsFile, writeConversationsFile, backUpConversationsFile, readMemoriesFile, writeMemoriesFile, backUpMemoriesFile, assertLocalhostUrl, type OllamaModel, type ChatMessage } from "./lib/ollamaApi";
import { cutAtTurnMarker } from "./lib/turnMarkers";
import { createWriteScheduler } from "./lib/writeScheduler";
import { deduplicateModels } from "./lib/modelList";
import { externalLinkTarget } from "./lib/links";
import { mathsExtension } from "./lib/maths";
import { speedText } from "./lib/replyStats";
import { thinksNow, thinkToSend } from "./lib/thinking";
import { UI_ICON_ART, type UiIconName } from "./lib/uiIconArt";
import { classifyChatRequest, companionBeyondNote } from "./lib/chatCapabilityGuard";
import {
  KEEP_RECENT_MESSAGES,
  buildContextMessages,
  buildSummaryRequest,
  compactionSplit,
  continuationTitle,
  pickSummarizer,
  summaryContextSize,
  type SummarizerChoice,
} from "./lib/compaction";
import { buildSessionNote } from "./lib/sessionNote";
import {
  addMemory,
  buildMemoryNote,
  parseMemories,
  removeMemory,
  serializeMemories,
  setMemoryEnabled,
  updateMemory,
  type Memory,
} from "./lib/memory";
import {
  conversationsForModel,
  createConversation,
  deriveTitle,
  keepColumn,
  lostAttachment,
  migrateV1,
  parseStore,
  readStore,
  serializeStore,
  splitTurns,
  startSplit,
  streamKey,
  untilLastAsk,
  updateColumn,
  withMessages,
  type Conversation,
  type SplitColumn,
  type StoreRead,
} from "./lib/conversationStore";
import {
  DEFAULT_PERSONALITY_ID,
  PERSONALITY_INSTRUCTIONS_MAX_CHARS,
  STAGES,
  loadSettings,
  saveSettings,
  type AppSettings,
  type PersonalityProfile,
  type StageId,
} from "./lib/settings";
import {
  CONTEXT_STEPS,
  chooseContextSize,
  estimateTokens,
  formatContextSize,
  formatGib,
  getContextUsage,
  kvBudgetFromVram,
  kvCacheBytes,
  type ModelContextInfo,
  type VramInfo,
} from "./lib/contextWindow";

marked.use({ breaks: true, gfm: true }, mathsExtension);

const AVATAR_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);

/**
 * The image maker's stand-in model name.
 *
 * Pictures need somewhere to live, and every other transcript is keyed by the
 * Ollama model that produced it. This is not a model, so it gets a name no
 * model can have — which keeps its history in the same store, reachable by the
 * same lookup, without pretending it is a buddy you can talk to.
 */
const IMAGE_STUDIO = "__rigmatch_image_maker__";
/** The video and audio makers' stand-in names, for the same reason. */
const VIDEO_STUDIO = "__rigmatch_video_maker__";
const AUDIO_STUDIO = "__rigmatch_audio_maker__";

type MakeKind = "image" | "video" | "audio";

/**
 * What RigMatch can be asked to measure about a model.
 *
 * A maker is tested on what it makes. A chat model has five: the answers it
 * gives, the code it writes, an app it builds, a picture it reads and a
 * recording it hears. RigMatch refuses the ones this model cannot do — a model
 * with no eyes asked to read a picture would take an F for the question rather
 * than the answer — and says so in its own words.
 */
type TestKind = "chat" | MakeKind | "reading" | "listening" | "code" | "app";

/** The five, in the order the picker offers them. */
const CHAT_TESTS: Array<{ id: TestKind; label: string }> = [
  { id: "chat", label: "its answers" },
  { id: "code", label: "the code it writes" },
  { id: "app", label: "an app it builds" },
  { id: "reading", label: "a picture it reads" },
  { id: "listening", label: "a recording it hears" },
];

/** The line under each test in the More menu: what RigMatch will have it do. */
const TEST_NOTES: Record<TestKind, string> = {
  chat: "RigMatch's questions, scored",
  code: "A coding task, read by a judge",
  app: "Builds a small app you can open",
  reading: "Describes a picture",
  listening: "Writes down a short recording",
  image: "Makes a picture, timed and checked",
  video: "Makes a clip, timed",
  audio: "Makes a sound, timed",
};

/** What each maker is called, and what it asks for and says. */
const STUDIOS: Record<MakeKind, {
  id: string;
  title: string;
  verb: string;
  noun: string;
  plural: string;
  folder: string;
  /** "Describe … and press …", on an empty workspace. */
  blank: string;
  /** "Open it and describe … you want." */
  ask: string;
  placeholder: string;
  missing: string;
  notReady: string;
}> = {
  image: {
    id: IMAGE_STUDIO, title: "Image maker", verb: "Make image", noun: "picture", plural: "pictures", folder: "Pictures",
    blank: "a picture", ask: "the picture", placeholder: "A lighthouse in a storm...",
    missing: "No checkpoint that can draw",
    notReady: "ComfyUI has no still-image checkpoint loaded, so this cannot work yet. Load one in ComfyUI, or check RigMatch is running.",
  },
  video: {
    id: VIDEO_STUDIO, title: "Video maker", verb: "Make video", noun: "clip", plural: "clips", folder: "Videos",
    blank: "a clip", ask: "the clip", placeholder: "A lighthouse in a storm, waves breaking over the rocks...",
    missing: "No video model that runs here",
    notReady: "No video model that runs on this PC is installed, or ComfyUI is not running. RigMatch → Makes video lists them, with each one's size and time here.",
  },
  audio: {
    id: AUDIO_STUDIO, title: "Audio maker", verb: "Make audio", noun: "sound", plural: "sounds", folder: "Music",
    blank: "some music or a sound", ask: "the music or sound", placeholder: "Heavy rain on a tin roof, with distant thunder...",
    missing: "No audio model installed",
    notReady: "No audio model is installed, or ComfyUI is not running. RigMatch → Makes audio lists them, with their sizes.",
  },
};

const studioKind = (name: string | null): MakeKind | null =>
  name === IMAGE_STUDIO ? "image" : name === VIDEO_STUDIO ? "video" : name === AUDIO_STUDIO ? "audio" : null;

/**
 * One choice for each thing RigMatch tests. Writing, code, reading pictures and
 * listening are done by the models in the list; making a picture, a clip or a
 * sound opens a maker instead.
 */
type CapabilityFilter = "all" | "text" | "code" | "vision" | "audio" | "image" | "video" | "sound";

const MAKER_FOR: Partial<Record<CapabilityFilter, MakeKind>> = { image: "image", video: "video", sound: "audio" };

type PickUse = "chat" | "code" | "reading" | "listening";

/** Which of RigMatch's crowned models each choice opens on. */
const PICK_FOR: Partial<Record<CapabilityFilter, PickUse>> = { text: "chat", code: "code", vision: "reading", audio: "listening" };

const PICK_LABEL: Record<PickUse, string> = {
  chat: "RigMatch's Top Match",
  code: "Best at coding on this PC",
  reading: "Best at reading pictures on this PC",
  listening: "Best at listening on this PC",
};

/** One model a maker can use, as RigMatch ranked it: tested here first. */
type MakerChoice = {
  key: string;
  name: string;
  seconds: number | null;
  /** What RigMatch measured when it tested this model on this PC, or null. */
  tested: string | null;
  crowned: boolean;
};

type MakerState = { ready: boolean; model: string | null; seconds: number | null; choices: MakerChoice[] };

const CHOSEN_MAKERS_KEY = "rigmatch-chat:maker-models:v1";

/** The maker models you chose last time, if the browser still holds them. */
function readChosenMakers(): Partial<Record<MakeKind, string>> {
  try {
    const saved = JSON.parse(localStorage.getItem(CHOSEN_MAKERS_KEY) ?? "{}") as Record<string, unknown>;
    const chosen: Partial<Record<MakeKind, string>> = {};
    for (const kind of ["image", "video", "audio"] as MakeKind[]) {
      if (typeof saved[kind] === "string") chosen[kind] = saved[kind];
    }
    return chosen;
  } catch {
    return {};
  }
}

/** 42s, or 3m 05s. */
function formatElapsed(ms: number): string {
  const seconds = Math.round(ms / 1000);
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, "0")}s`;
}

/** "under a minute", or "about 3 min": an estimate should not read as a measurement. */
function aboutHowLong(seconds: number): string {
  return seconds < 60 ? "under a minute" : `about ${Math.round(seconds / 60)} min`;
}

function renderMarkdown(content: string): string {
  // Every code block gets its own Copy. The click is handled on the message
  // (copyCodeBlock), since this HTML is set as a string, not rendered by React.
  const html = (marked.parse(content) as string)
    .replace(/<pre>/g, '<div class="rm-code"><button type="button" class="rm-code-copy">Copy</button><pre>')
    .replace(/<\/pre>/g, "</pre></div>");
  return DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true, mathMl: true },
    // A page a model writes outside a code block styled Chat itself, and could
    // hide its close button. Inline styles stay (the maths needs them): the
    // message's own box holds them in (contain, in styles.css).
    FORBID_TAGS: ["style"],
    // Not on its MathML list. Without it a minus sign in front of a number is
    // spaced like a subtraction: "( − 1)".
    ADD_ATTR: (attribute, tag) => attribute === "form" && tag === "mo",
  });
}

/** Copy a code block's text when its Copy button, inside a rendered answer, is clicked. */
function copyCodeBlock(event: React.MouseEvent<HTMLElement>): void {
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>(".rm-code-copy");
  const code = button?.parentElement?.querySelector("pre");
  if (!button || !code) return;
  void navigator.clipboard.writeText(code.textContent ?? "").then(() => {
    button.textContent = "Copied";
    window.setTimeout(() => { button.textContent = "Copy"; }, 1500);
  }).catch(() => undefined);
}
import avatarLlama    from "../assets/model-avatar-llama.png";
import avatarGemma    from "../assets/model-avatar-gemma.png";
import avatarMistral  from "../assets/model-avatar-mistral.png";
import avatarPhi      from "../assets/model-avatar-phi.png";
import avatarQwen     from "../assets/model-avatar-qwen.png";
import avatarDeepseek from "../assets/model-avatar-deepseek.png";
import avatarGeneric  from "../assets/model-avatar-generic.png";

// ─── Types ────────────────────────────────────────────────────────────────────

type AvatarFamily = "llama" | "gemma" | "mistral" | "phi" | "qwen" | "deepseek" | "generic";

type Buddy = {
  modelName: string;
  displayName: string;
  avatarFamily: AvatarFamily;
  sizeGb: number;
};

/**
 * A generated picture, clip or sound in the transcript.
 *
 * The bytes are asked for once and remembered in memory for the session; the
 * conversation on disk holds only the path. That means a picture made last week
 * shows as its filename rather than as an image, which is the honest trade for
 * a history that does not grow by a quarter-megabyte per picture — and the file
 * is still there, where the caption says it is.
 */
function GeneratedImage({
  path,
  jobId,
  bytes,
  onLoaded,
}: {
  path: string;
  jobId?: string;
  bytes?: string;
  onLoaded: (jobId: string, dataUrl: string) => void;
}) {
  const [failed, setFailed] = useState(false);
  const isVideo = /\.(mp4|webm)$/i.test(path);
  const isAudio = /\.(mp3|wav|flac|ogg)$/i.test(path);

  useEffect(() => {
    if (!jobId || bytes || failed) return;
    void (async () => {
      try {
        // Pictures keep the route every RigMatch has. Clips and sounds come
        // from /media, which only a RigMatch that can make them has.
        const command = isVideo || isAudio ? "get_rig_generation_media" : "get_rig_generation_image";
        const result = await invoke<{ dataUrl?: string }>(command, { id: jobId });
        if (result?.dataUrl) onLoaded(jobId, result.dataUrl);
        else setFailed(true);
      } catch {
        setFailed(true);
      }
    })();
  }, [jobId, bytes, failed, onLoaded, isVideo, isAudio]);

  return (
    <div className="rm-generated-image">
      {bytes
        ? isVideo
          ? <video src={bytes} controls loop playsInline />
          : isAudio
            ? <audio src={bytes} controls />
            : <img src={bytes} alt={path} />
        : null}
      <span className="rm-generated-path" title={path}>
        {failed && !bytes ? "Saved to " : bytes ? "Saved to " : "Saving to "}
        {path}
      </span>
    </div>
  );
}

type AppMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  ts: number;
  /**
   * Where a generated picture, clip or sound was saved, never the file itself.
   *
   * Conversations are written to a file on every change; putting a
   * quarter-megabyte image in one would grow history without limit, and this
   * app has filled its storage once already. The bytes are fetched from
   * RigMatch when the message is shown and kept only in memory.
   */
  imagePath?: string;
  /** The job the picture came from, for asking RigMatch to hand the bytes over. */
  imageJobId?: string;
  /**
   * Attachment bytes, base64, for this session only.
   *
   * Dropped by serializeStore on the way to disk: a recording is close to a
   * megabyte once encoded and the store is rewritten on every change, which is
   * how this file grew unmanageable once before.
   */
  images?: string[];
  /** What was attached. Cheap enough to persist, so the turn still says so. */
  attachmentName?: string;
  /**
   * RigMatch speaking, not the model.
   *
   * Rendered differently and never sent back as context — the app's own
   * commentary fed into the conversation would have the model answer it.
   */
  fromRigMatch?: boolean;
  /** How fast this reply was written, as Ollama timed it. */
  tokensPerSecond?: number;
};

/** What a side of a chat is waiting on before the first word of its answer. */
type Waiting = "loading" | "thinking";

type ConnectionStatus = "connected" | "disconnected" | "checking";
type ModelScore = { speed: number; sobriety: number; stability: number; fit: number; total: number; grade: string };
type SystemStats = { cpuPercent: number; ramUsedGb: number; ramTotalGb: number };
type PersonalityDraft = {
  id: string | null;
  name: string;
  instructions: string;
  avatarDataUrl?: string;
  builtIn?: boolean;
};

// ─── Persistence ─────────────────────────────────────────────────────────────

/** Stable empty list, so "no conversation open" does not remount the transcript. */
const EMPTY_MESSAGES: AppMessage[] = [];

const CONVERSATIONS_KEY = "rigmatch-chat:conversations:v1";
const RIG_SCORES_KEY = "rigmatch-chat:rig-scores:v1";

type BridgePayload = { scores: Record<string, ModelScore>; chosen: string | null };

/**
 * Read history from the app data directory, importing anything still in
 * localStorage the first time.
 *
 * The old key is only cleared once the file has been written successfully — if
 * the write fails, the history stays where it was rather than being deleted
 * from one place before it exists in the other.
 *
 * A file that is there but cannot be read comes back "unreadable", and the
 * legacy store is left alone too: migrating it would write over that file.
 */
async function loadConversations(): Promise<StoreRead<Conversation[]>> {
  const options = {
    makeId: (index: number) => `${Date.now().toString(36)}-migrated-${index}`,
    now: Date.now(),
    defaultPersonalityId: DEFAULT_PERSONALITY_ID,
  };

  // Handles both the v1 map and the v2 list, so a file written by any
  // previous build is carried forward rather than replaced.
  const fromFile = await readStore(readConversationsFile, (raw) => parseStore(raw, options));
  if (fromFile.status !== "missing") return fromFile;

  // Older still: the original localStorage map, from before history moved to
  // a file at all.
  let migrated: Conversation[];
  try {
    const legacyRaw = localStorage.getItem(CONVERSATIONS_KEY);
    if (!legacyRaw) return { status: "missing" };
    migrated = migrateV1(JSON.parse(legacyRaw) as Record<string, unknown>, options.makeId, options.now, DEFAULT_PERSONALITY_ID);
  } catch {
    return { status: "missing" };
  }
  if (migrated.length === 0) return { status: "missing" };

  try {
    await writeConversationsFile(serializeStore(migrated));
    localStorage.removeItem(CONVERSATIONS_KEY);
  } catch {
    // Keep the legacy copy and try again next launch.
  }
  return { status: "ok", value: migrated };
}

function loadCachedBridge(): BridgePayload {
  try {
    const raw = localStorage.getItem(RIG_SCORES_KEY);
    return raw ? (JSON.parse(raw) as BridgePayload) : { scores: {}, chosen: null };
  } catch {
    return { scores: {}, chosen: null };
  }
}

function saveCachedBridge(payload: BridgePayload): void {
  localStorage.setItem(RIG_SCORES_KEY, JSON.stringify(payload));
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function getAvatarFamily(modelName: string): AvatarFamily {
  const n = modelName.toLowerCase();
  if (n.includes("llama") || n.includes("tinyllama")) return "llama";
  if (n.includes("gemma")) return "gemma";
  if (n.includes("mistral") || n.includes("ministral")) return "mistral";
  if (n.includes("phi")) return "phi";
  if (n.includes("qwen") || n.includes("starcoder") || n.includes("codestral") || n.includes("coder")) return "qwen";
  if (n.includes("deepseek")) return "deepseek";
  return "generic";
}

function isEmbeddingModel(name: string): boolean {
  const n = name.toLowerCase();
  return n.includes("embed") || n.includes("nomic") || n.includes("bge") || n.includes("all-minilm") || n.includes("mxbai");
}

function speedToToks(speed: number): string {
  if (speed >= 90) return "~20 tok/s";
  if (speed >= 75) return "~10 tok/s";
  if (speed >= 55) return "~5 tok/s";
  if (speed >= 35) return "~2 tok/s";
  return "<2 tok/s";
}

function getDisplayName(raw: string): string {
  const [base, tag] = raw.split(":");
  const formatted = (base ?? raw)
    .replace(/([a-z])(\d)/g, "$1 $2")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .split(/[-_]/)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
  if (tag && tag !== "latest") return `${formatted} ${tag.toUpperCase()}`;
  return formatted;
}

function modelToBuddy(model: OllamaModel): Buddy {
  return {
    modelName: model.name,
    displayName: getDisplayName(model.name),
    avatarFamily: getAvatarFamily(model.name),
    sizeGb: Math.round((model.size / 1e9) * 10) / 10,
  };
}

function genId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

/** Relative for anything recent, then a date — how you look for an old thread. */
function formatWhen(ts: number): string {
  const minutes = Math.floor((Date.now() - ts) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(ts).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function getResponseLabel(score: ModelScore | undefined, sizeGb: number): string {
  if (score != null) {
    const s = score.speed;
    if (s >= 90) return "~1s · very fast";
    if (s >= 75) return "~3s · fast";
    if (s >= 55) return "~8s";
    if (s >= 35) return "~20s · slow";
    return "slow";
  }
  if (sizeGb < 1.5) return "~1s est.";
  if (sizeGb < 3) return "~3s est.";
  if (sizeGb < 6) return "~8s est.";
  if (sizeGb < 12) return "~20s est.";
  return "30s+ est.";
}

function playDing(muted: boolean): void {
  if (muted) return;
  try {
    const ctx = new AudioContext();
    const notes: Array<[number, number]> = [
      [880, 0],
      [1174.66, 0.12],
    ];
    for (const [freq, delay] of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.type = "sine";
      osc.frequency.value = freq;
      const t = ctx.currentTime + delay;
      gain.gain.setValueAtTime(0.15, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
      osc.start(t);
      osc.stop(t + 0.4);
    }
  } catch {
    // audio not available
  }
}

// ─── Avatar component ─────────────────────────────────────────────────────────

const FAMILY_AVATAR: Record<AvatarFamily, string> = {
  llama:    avatarLlama,
  gemma:    avatarGemma,
  mistral:  avatarMistral,
  phi:      avatarPhi,
  qwen:     avatarQwen,
  deepseek: avatarDeepseek,
  generic:  avatarGeneric,
};

function BuddyAvatar({
  family,
  customSrc,
  alt,
  size = "normal",
  isTyping = false,
}: {
  family: AvatarFamily;
  customSrc?: string;
  alt?: string;
  size?: "sm" | "normal" | "lg";
  isTyping?: boolean;
}) {
  const sizeClass =
    size === "lg" ? "rm-avatar rm-avatar-lg" : size === "sm" ? "rm-avatar rm-avatar-sm" : "rm-avatar";
  return (
    <img
      src={customSrc || FAMILY_AVATAR[family]}
      alt={alt || family}
      className={`${sizeClass}${isTyping ? " rm-avatar-typing" : ""}`}
    />
  );
}

/**
 * How much of this model's memory the conversation is using.
 *
 * Without this the app gave no sign that anything was wrong: past the limit
 * Ollama keeps the system prompt and the newest tokens, drops everything
 * between, and answers as though the earlier turns were never said — while the
 * transcript above still shows them all.
 */
/** One of the redesign's interface icons, the same art RigMatch draws. Decorative. */
function Icon({ name, size = 18 }: { name: UiIconName; size?: number }) {
  const art = UI_ICON_ART[name];
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={art.strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: art.body }}
    />
  );
}

function ContextMeter({ usage, info, limit }: {
  usage: ReturnType<typeof getContextUsage>;
  info: ModelContextInfo | null;
  limit: number;
}) {
  const state = usage.willTruncate ? "full" : usage.nearLimit ? "near" : "ok";
  const cost = info ? kvCacheBytes(info, limit) : 0;
  const title = [
    `Using about ${usage.used.toLocaleString()} of ${limit.toLocaleString()} tokens.`,
    info ? `This model supports up to ${info.maxContext.toLocaleString()}.` : null,
    cost > 0 ? `A ${formatContextSize(limit)} window costs roughly ${formatGib(cost)} of video memory.` : null,
    usage.willTruncate
      ? "The oldest messages will drop out of the model's memory on the next reply."
      : null,
  ].filter(Boolean).join(" ");

  return (
    <div className={`rm-context-meter rm-context-${state}`} title={title}>
      <span className="rm-context-label">
        {usage.willTruncate ? "Memory full" : "Memory"} <b>{formatContextSize(usage.used)} / {formatContextSize(limit)}</b>
      </span>
      <span className="rm-context-track" aria-hidden="true">
        <span className="rm-context-fill" style={{ width: `${Math.round(usage.fraction * 100)}%` }} />
      </span>
    </div>
  );
}

/**
 * The line in the transcript where the model's memory begins.
 *
 * Everything above it was said, is still on screen, and is no longer in front
 * of the model — these notes stand in for it. Marking the boundary is the whole
 * difference between compacting and what Ollama was doing silently.
 */
function SummaryMarker({ conversation }: { conversation: Conversation }) {
  const [open, setOpen] = useState(false);
  const count = conversation.summarizedCount ?? 0;
  return (
    <div className="rm-summary-marker">
      <button type="button" className="rm-summary-toggle" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        <span className="rm-summary-rule" aria-hidden="true" />
        <span className="rm-summary-label">
          {count > 0
            ? `${count} earlier message${count === 1 ? "" : "s"} summarized`
            : "Continued from an earlier chat"}
          {conversation.summaryBy ? ` · by ${getDisplayName(conversation.summaryBy)}` : ""}
          {open ? " ▴" : " ▾"}
        </span>
        <span className="rm-summary-rule" aria-hidden="true" />
      </button>
      {open && <div className="rm-summary-body">{conversation.summary}</div>}
    </div>
  );
}

// ─── Main App ─────────────────────────────────────────────────────────────────

export default function App() {
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [buddies, setBuddies] = useState<Buddy[]>([]);
  const [activeBuddy, setActiveBuddy] = useState<string | null>(null);
  // Starts empty and fills in from disk. `historyLoaded` gates every write —
  // without it the first save would fire with the empty initial state and
  // overwrite the file before the load that was about to populate it landed.
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  /** Models whose thread list is unfolded in the sidebar. */
  const [expandedModels, setExpandedModels] = useState<Set<string>>(() => new Set());
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<Conversation | null>(null);
  // Standing memory: facts the user asked to be carried across conversations.
  const [memories, setMemories] = useState<Memory[]>([]);
  // The thread header's More menu, the memory panel beside the thread, and the
  // sidebar as an overlay on a narrow window.
  const [moreOpen, setMoreOpen] = useState(false);
  const [memoryOpen, setMemoryOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const moreRef = useRef<HTMLDivElement>(null);
  const [memoriesLoaded, setMemoriesLoaded] = useState(false);
  const [memoryDraft, setMemoryDraft] = useState("");
  const [compacting, setCompacting] = useState(false);
  const [compactError, setCompactError] = useState<string | null>(null);
  // A summary waiting to be accepted. Held rather than applied, because a bad
  // summary quietly poisons every later reply and only the user can tell.
  const [compactPlan, setCompactPlan] = useState<{
    conversationId: string;
    upTo: number;
    summary: string;
    by: SummarizerChoice;
  } | null>(null);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [persistError, setPersistError] = useState<string | null>(null);
  /** Why "Back to RigMatch" could not open it: it used to fail without a word. */
  const [backNote, setBackNote] = useState<string | null>(null);
  /**
   * A history or memory file that is there but could not be read, and where a
   * copy of it was put (null when copying failed too). While one is set its
   * `…Loaded` flag stays false, so nothing is saved over that file.
   */
  const [unreadableStores, setUnreadableStores] = useState<
    Partial<Record<"conversations" | "memories", { reason: string; copy: string | null }>>
  >({});
  /**
   * The model answering on each side right now: the chat's only side, or
   * either of two when it asks two. Each side streams, stops and fails on its
   * own, so a slow model never holds up the other one's answer.
   */
  //
  // Keyed by chat as well as side (streamKey): two chats asking two can each
  // have a second side answering, and Stop in one must never reach the other.
  const [streaming, setStreaming] = useState<Record<string, string>>({});
  /** Anything answering in any chat, for the ding when the last one lands. */
  const busy = Object.keys(streaming).length > 0;
  /** A side whose model Ollama is loading for the reply being waited on, until its first word arrives. */
  const [waiting, setWaiting] = useState<Record<string, Waiting>>({});
  /** Choosing the second model for a chat that asks two, and the one chosen so far. */
  const [pickingSecond, setPickingSecond] = useState(false);
  const [secondChoice, setSecondChoice] = useState("");
  /** "May take turns" notes put away this session, by model pair. */
  const [dismissedFitNotes, setDismissedFitNotes] = useState<Set<string>>(() => new Set());
  /** The message whose text was just copied, for a moment of "Copied". */
  const [copiedId, setCopiedId] = useState<string | null>(null);
  // Each model's declared memory, read once per model from /api/show.
  const [contextInfo, setContextInfo] = useState<Record<string, ModelContextInfo | null>>({});
  // What the machine has, read once. Null when it cannot be determined, which
  // keeps the fixed budget rather than sizing against a guess.
  const [vram, setVram] = useState<VramInfo | null>(null);
  // Ollama's own token counts from the last completed reply in each
  // conversation — what the model actually saw, as opposed to what we sent it.
  // `messageCount` records how much of the transcript those counts covered, so
  // anything added afterwards can be estimated on top rather than double-counted.
  const [tokenMarkByKey, setTokenMarkByKey] = useState<
    Record<string, { promptTokens: number; evalTokens: number; messageCount: number }>
  >({});
  const [draft, setDraft] = useState("");
  const [ollamaVersion, setOllamaVersion] = useState<string | null>(null);
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>("checking");
  const [settingsOpen, setSettingsOpen] = useState(false);
  /** "Want to go deeper?": what Odysseus is, and whether it is already running here. */
  const [deeperOpen, setDeeperOpen] = useState(false);
  const [odysseusUp, setOdysseusUp] = useState(false);
  const deeperActionRef = useRef<HTMLButtonElement>(null);
  const [draftSettings, setDraftSettings] = useState<AppSettings>(settings);
  const [rigScores, setRigScores] = useState<Record<string, ModelScore>>(() => loadCachedBridge().scores);
  /** What is being made for this window, and RigMatch's job for it once there is one, so Stop can reach it. */
  const [making, setMaking] = useState<{ kind: MakeKind; jobId: string | null } | null>(null);
  const generatingImage = making !== null;

  /**
   * A picture or recording waiting to be sent with the next message.
   *
   * Held in memory and never written to the conversation file — the store is
   * rewritten on every change, and a base64 WAV is close to a megabyte. What
   * persists is the name.
   */
  const [attachment, setAttachment] = useState<{ base64: string; name: string; kind: "image" | "audio" } | null>(null);
  const attachFileRef = useRef<HTMLInputElement | null>(null);


  const [rigCapabilities, setRigCapabilities] = useState<Record<string, string[]>>({});
  /** What RigMatch would actually make a picture with, if asked right now. */
  const [imageMaker, setImageMaker] = useState<{ ready: boolean; checkpoint: string | null }>(
    { ready: false, checkpoint: null },
  );
  /** What RigMatch would make a clip with, and roughly how long one takes on this PC. */
  const [videoMaker, setVideoMaker] = useState<MakerState>({ ready: false, model: null, seconds: null, choices: [] });
  /** What RigMatch would make music or a sound with. */
  const [audioMaker, setAudioMaker] = useState<MakerState>({ ready: false, model: null, seconds: null, choices: [] });
  /**
   * The model you chose for a maker, kept between sessions.
   *
   * RigMatch ranks what can run here, tested first, and the first is used
   * unless you say otherwise. Choosing is what this is for: the fastest model
   * installed is not always the one you want a clip from.
   */
  const [makerModel, setMakerModel] = useState<Partial<Record<MakeKind, string>>>(readChosenMakers);
  /** What RigMatch said about the last test asked for here; cleared after a while. */
  const [testNote, setTestNote] = useState<string | null>(null);
  useEffect(() => {
    if (!testNote) return undefined;
    const id = setTimeout(() => setTestNote(null), 12_000);
    return () => clearTimeout(id);
  }, [testNote]);
  /** The model RigMatch's own tests crowned for each thing this window does with a chat model. */
  const [picks, setPicks] = useState<Partial<Record<PickUse, string>>>({});

  /**
   * The thread on screen: the one explicitly chosen, otherwise the model's most
   * recent.
   *
   * Derived rather than assigned by an effect, because two things arrive
   * independently — the model comes from the refresh (top pick, or best score)
   * and the history comes from disk — so neither could select a thread on its
   * own without a round of cascading renders. The fallback also covers deleting
   * the open thread: the id stops matching and the next one down takes over,
   * with nothing left holding a reference to something that no longer exists.
   */
  const activeConversation = useMemo(() => {
    const chosen = conversations.find((c) => c.id === activeConversationId);
    // Only while it belongs to the model in front of us. Several paths change
    // the model alone (hiding it in Settings, picking another from a profile),
    // and the next message then went to the new model in the old one's thread.
    if (chosen && chosen.modelName === activeBuddy) return chosen;
    return activeBuddy ? conversationsForModel(conversations, activeBuddy)[0] ?? null : null;
  }, [conversations, activeConversationId, activeBuddy]);
  /** The second model, when the open chat asks two. */
  const secondModel = activeConversation?.split?.modelName ?? null;
  /** The model answering on one side of the open chat right now, or null. Never another chat's. */
  const answeringHere = (column: SplitColumn): string | null =>
    (activeConversation ? streaming[streamKey(activeConversation.id, column)] : undefined) ?? null;
  const waitingHere = (column: SplitColumn): Waiting | null =>
    (activeConversation ? waiting[streamKey(activeConversation.id, column)] : undefined) ?? null;
  const typingModel = answeringHere("main");
  /** Something is answering in the open chat. Another chat's answer does not hold this one up. */
  const busyHere = typingModel !== null || answeringHere("split") !== null;

  // The second-model picker belongs to the chat it was opened in. Left open, it
  // came back in the next chat to show one and took the focus there. Closed
  // during render when the open chat changes, as React suggests over an effect.
  const openChatKey = activeConversation?.id ?? `new:${activeBuddy ?? ""}`;
  const [pickerChatKey, setPickerChatKey] = useState(openChatKey);
  if (pickerChatKey !== openChatKey) {
    setPickerChatKey(openChatKey);
    setPickingSecond(false);
  }

  /**
   * What the active model can actually be handed.
   *
   * Driven by the capabilities RigMatch publishes over the bridge — the same
   * data behind the sees and hears chips — so the offer and the label match
   * what the model reports. No capability, no button: an attach control that
   * produces "Failed to load image or audio file" is worse than none. A chat
   * asking two offers only what both can read: the same message goes to each.
   */
  const ableToRead = useMemo(() => {
    const able = activeBuddy ? rigCapabilities[activeBuddy] ?? [] : [];
    return secondModel ? able.filter((ability) => (rigCapabilities[secondModel] ?? []).includes(ability)) : able;
  }, [activeBuddy, secondModel, rigCapabilities]);
  const attachCapability = useMemo(() => {
    const sees = ableToRead.includes("vision");
    const hears = ableToRead.includes("audio");
    const who = secondModel ? "Both models" : "This model";
    if (sees && hears) {
      return { accept: "image/*,audio/*", label: "Attach picture or recording", title: `${who} can read pictures and listen to recordings` };
    }
    if (sees) return { accept: "image/*", label: "Attach a picture", title: `${who} can read pictures` };
    if (hears) return { accept: "audio/*", label: "Attach a recording", title: `${who} can listen to recordings` };
    return null;
  }, [ableToRead, secondModel]);

  /**
   * Read a chosen file into base64, refusing what would not survive the trip.
   *
   * The size cap is not arbitrary: the bytes travel through the Tauri command
   * boundary and into a request body, and a long recording base64s to several
   * times its own size. Better to say so at the point of choosing than to fail
   * somewhere further in where the reason is invisible.
   */

  /**
   * The attachment, but only if the model in front of us can actually read it.
   *
   * Held for the composer rather than for a conversation, so switching buddies
   * used to carry it along: a recording chosen for a listening model followed
   * the user to a code model and was sent there, where Ollama refused it and
   * the chat said "Something went wrong. Is Ollama still running?" Ollama was
   * fine. The app had handed a WAV to starcoder.
   *
   * Derived rather than corrected in an effect, so there is no window in which
   * the wrong thing could be sent — an unusable attachment is simply not an
   * attachment. The dock has behaved this way since 0.5; the companion could
   * not, because until today it took no attachments at all.
   */
  const usableAttachment = useMemo(() => {
    if (!attachment) return null;
    const readable = attachment.kind === "audio" ? ableToRead.includes("audio") : ableToRead.includes("vision");
    return readable ? attachment : null;
  }, [attachment, ableToRead]);

  const takeAttachment = useCallback(async (file: File | undefined) => {
    if (!file) return;
    const kind: "image" | "audio" = file.type.startsWith("audio/") ? "audio" : "image";
    const MAX_BYTES = 20 * 1024 * 1024;
    if (file.size > MAX_BYTES) {
      setAttachment(null);
      window.alert(`That file is ${Math.round(file.size / 1024 / 1024)} MB. Attachments are limited to 20 MB — a shorter recording or a smaller picture will work.`);
      return;
    }
    const dataUrl: string = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error("unreadable"));
      reader.readAsDataURL(file);
    }).catch(() => "");
    if (!dataUrl) {
      window.alert("That file could not be read.");
      return;
    }
    const comma = dataUrl.indexOf(",");
    setAttachment({ base64: comma === -1 ? dataUrl : dataUrl.slice(comma + 1), name: file.name, kind });
  }, []);
  /** Narrow the list to one ability. 'all' is the resting state. */
  const [capabilityFilter, setCapabilityFilter] = useState<CapabilityFilter>("all");
  /** Fetched bytes, keyed by job — memory only, never written to history. */
  const [imageBytes, setImageBytes] = useState<Record<string, string>>({});
  const [chosenModel, setChosenModel] = useState<string | null>(() => loadCachedBridge().chosen);
  const [profileModal, setProfileModal] = useState<Buddy | null>(null);
  const [personalityEditor, setPersonalityEditor] = useState<PersonalityDraft | null>(null);
  const [sysStats, setSysStats] = useState<SystemStats | null>(null);
  const [vramUsedGb, setVramUsedGb] = useState<number | null>(null);
  const abortRefs = useRef<Record<string, AbortController>>({});
  const composeRef = useRef<HTMLTextAreaElement>(null);
  const transcriptRef = useRef<HTMLDivElement>(null);
  const avatarFileRef = useRef<HTMLInputElement>(null);
  const prevBusyRef = useRef(false);

  // ── Derived ───────────────────────────────────────────────────────────────

  // Standard competition ranking: rank = 1 + count of models with strictly higher score
  const modelRankings = useMemo(() => {
    const entries = Object.entries(rigScores);
    const map = new Map<string, number>();
    for (const [model, score] of entries) {
      const rank = 1 + entries.filter(([, s]) => s.total > score.total).length;
      if (rank <= 3) map.set(model, rank);
    }
    return map;
  }, [rigScores]);

  /**
   * The model RigMatch's own tests crowned for the choice in view, which the
   * list opens on: the Top Match for anything and writing, the Code winner for
   * code, the best reader and the best listener. Null where nothing has won.
   */
  const pickUse = PICK_FOR[capabilityFilter];
  const pickedModel = capabilityFilter === "all"
    ? chosenModel
    : pickUse ? picks[pickUse] ?? (pickUse === "chat" ? chosenModel : null) : null;

  // Sort: RigMatch's pick for the choice first, then top-3 by rank, then the rest alphabetically
  const visibleBuddies = useMemo(() => {
    const filtered = buddies
      .filter((b) => !settings.hiddenModels.includes(b.modelName))
      // Narrowed by ability, when asked. Hiding a model the user chose to keep
      // visible is only acceptable while a filter is plainly switched on, which
      // is why the control sits directly above the list rather than in Settings.
      // Making a picture, a clip or a sound is not something any model here
      // does, so those choices empty the list on purpose and a maker card takes
      // its place. Code is written by the models that write.
      .filter((b) => {
        if (MAKER_FOR[capabilityFilter]) return false;
        if (capabilityFilter === "all") return true;
        const need = capabilityFilter === "code" ? "text" : capabilityFilter;
        return (rigCapabilities[b.modelName] ?? []).includes(need);
      });
    return [...filtered].sort((a, b) => {
      const aPicked = a.modelName === pickedModel ? 0 : 1;
      const bPicked = b.modelName === pickedModel ? 0 : 1;
      if (aPicked !== bPicked) return aPicked - bPicked;
      const rankA = modelRankings.get(a.modelName) ?? 999;
      const rankB = modelRankings.get(b.modelName) ?? 999;
      return rankA - rankB;
    });
  }, [buddies, settings.hiddenModels, modelRankings, pickedModel, capabilityFilter, rigCapabilities]);

  /** Every model a maker could use, as RigMatch ranked them. */
  const makerChoices = useCallback((kind: MakeKind): MakerChoice[] => (
    kind === "video" ? videoMaker.choices : kind === "audio" ? audioMaker.choices : []
  ), [videoMaker.choices, audioMaker.choices]);
  /** The one it will use: yours, while it is still offered, else the one RigMatch put first. */
  const chosenMaker = useCallback((kind: MakeKind): MakerChoice | null => {
    const choices = makerChoices(kind);
    return choices.find((choice) => choice.key === makerModel[kind]) ?? choices[0] ?? null;
  }, [makerChoices, makerModel]);
  /**
   * Asking RigMatch to test a model, from wherever Chat is showing one.
   *
   * Every choice here names a model RigMatch has an opinion about, and earning
   * that opinion used to mean finding the model in RigMatch and starting its
   * test there. RigMatch runs its own test — the same one its own screens run —
   * and this says whether it began. The run is watched in RigMatch, which
   * already shows it in the status bar.
   */
  const testModel = useCallback(async (kind: TestKind, model: string, label = model) => {
    setTestNote(`Asking RigMatch to test ${label}…`);
    try {
      const answer = await invoke<{ message?: string | null }>("test_rig_model", { kind, model });
      setTestNote(answer?.message ?? `RigMatch is testing ${model}. Watch it there.`);
    } catch (error) {
      setTestNote(String(error));
    }
  }, []);

  const chooseMaker = (kind: MakeKind, key: string) => {
    setMakerModel((current) => {
      const next = { ...current, [kind]: key };
      // A browser that forgets is not an error: the choice still holds for now.
      try { localStorage.setItem(CHOSEN_MAKERS_KEY, JSON.stringify(next)); } catch { /* ignored */ }
      return next;
    });
  };
  /** A model in one line: what it is, what RigMatch measured, or what it should take. */
  const describeChoice = (choice: MakerChoice): string => {
    const note = choice.tested
      ? `tested here: ${choice.tested}`
      : choice.seconds
        ? `about ${aboutHowLong(choice.seconds)}, never tested here`
        : "never tested here";
    return `${choice.name}${choice.crowned ? " · winner" : ""} · ${note}`;
  };
  /** Whether each maker can work now, and the model it would use. */
  const makerStatus = useCallback((kind: MakeKind): { ready: boolean; model: string | null; seconds: number | null } => {
    if (kind === "image") {
      return {
        ready: imageMaker.ready,
        model: imageMaker.checkpoint?.replace(/\.(safetensors|ckpt|sft)$/i, "") ?? null,
        seconds: null,
      };
    }
    const state = kind === "video" ? videoMaker : audioMaker;
    const chosen = chosenMaker(kind);
    return { ready: state.ready, model: chosen?.name ?? state.model, seconds: chosen?.seconds ?? state.seconds };
  }, [imageMaker, videoMaker, audioMaker, chosenMaker]);
  /** The maker the choice above the list opens, if it opens one. */
  const makerKind = MAKER_FOR[capabilityFilter] ?? null;
  /** The maker whose workspace is open, if one is. */
  const openStudio = studioKind(activeBuddy);

  const activeBuddyObj = visibleBuddies.find((b) => b.modelName === activeBuddy) ?? null;
  // The open thread's own personality wins, falling back to the app default for
  // a model with nothing open yet. A thread started as Creative Copilot stays
  // that way when you come back to it a week later.
  const conversationPersonalityId = activeConversation?.personalityId;
  const activePersonality = useMemo(
    () =>
      settings.personalityProfiles.find((profile) => profile.id === (conversationPersonalityId ?? settings.activePersonalityId))
      ?? settings.personalityProfiles.find((profile) => profile.id === DEFAULT_PERSONALITY_ID)
      ?? settings.personalityProfiles[0],
    [conversationPersonalityId, settings.activePersonalityId, settings.personalityProfiles],
  );
  const activeConversationKey = activeConversation?.id ?? null;
  const activeMessages = activeConversation?.messages ?? EMPTY_MESSAGES;
  const secondMessages = activeConversation?.split?.messages ?? EMPTY_MESSAGES;

  /**
   * A maker's workspace keeps its newest result in view. A clip's player is
   * tall, so the next one's progress landed below the fold, where Making… and
   * Stopped were said to nobody. A player or picture only takes its height
   * once it has loaded, after the scroll that made room for it, so that is
   * followed too. Scrolled up to an older one, you are left there.
   */
  const studioBodyRef = useRef<HTMLDivElement | null>(null);
  const studioAtEndRef = useRef(true);
  // Opening a maker starts at its newest result.
  useEffect(() => {
    studioAtEndRef.current = true;
  }, [openStudio]);
  useEffect(() => {
    const body = studioBodyRef.current;
    if (!openStudio || !body) return undefined;
    const follow = () => {
      if (studioAtEndRef.current) body.scrollTop = body.scrollHeight;
    };
    const onScroll = () => {
      studioAtEndRef.current = body.scrollHeight - body.scrollTop - body.clientHeight < 48;
    };
    follow();
    body.addEventListener("scroll", onScroll, { passive: true });
    // Load events do not bubble, but an ancestor hears them on the way down.
    body.addEventListener("loadedmetadata", follow, true);
    body.addEventListener("load", follow, true);
    return () => {
      body.removeEventListener("scroll", onScroll);
      body.removeEventListener("loadedmetadata", follow, true);
      body.removeEventListener("load", follow, true);
    };
  }, [openStudio, activeMessages, imageBytes]);
  // How much memory a model is actually being given. "auto" sizes it from the
  // model's own limit against a KV budget; a pinned number is still clamped to
  // what the model declares, since asking beyond that does nothing. Worked out
  // the same way for either side of a chat asking two, so moving a model
  // between one and two columns never changes its size and forces a reload.
  const activeContextInfo = activeBuddy ? contextInfo[activeBuddy] ?? null : null;
  /** The models of the open chat that think before they answer. One switch covers both. */
  const thinkers = [activeBuddy, secondModel].flatMap((model) => {
    const info = model ? contextInfo[model]?.thinking : null;
    return model && info ? [{ model, info }] : [];
  });
  const thinkingOn = thinkers.some(({ model, info }) => thinksNow(info, settings.thinkingByModel[model]));
  const thinkingTitle = [
    thinkers.some(({ info }) => !info.canStop)
      ? "This model always thinks before it answers. Less makes that shorter."
      : "Thinking first can make answers better, and it makes them take longer.",
    "Always off for a chat with a picture or recording.",
  ].join(" ");
  const contextLimitFor = useCallback((model: string) => {
    const info = contextInfo[model] ?? null;
    if (settings.contextSize === "auto") {
      // The weights share the pool with the KV cache, so a 7B leaves far less
      // room for context than a 3B on the same card. `sizeGb` is the download
      // size, which is what gets loaded.
      const sizeGb = buddies.find((b) => b.modelName === model)?.sizeGb ?? 0;
      return chooseContextSize(info, kvBudgetFromVram(vram, sizeGb * 1e9));
    }
    if (!info) return settings.contextSize;
    return Math.min(settings.contextSize, info.maxContext);
  }, [contextInfo, settings.contextSize, buddies, vram]);
  const activeContextLimit = useMemo(() => contextLimitFor(activeBuddy ?? ""), [contextLimitFor, activeBuddy]);
  /** What is left for the active model's context, for Settings to explain the choice. */
  const activeKvBudget = useMemo(
    () => kvBudgetFromVram(vram, (activeBuddyObj?.sizeGb ?? 0) * 1e9),
    [vram, activeBuddyObj?.sizeGb],
  );

  /**
   * Said when the two models of a chat asking two will not both fit in the
   * graphics card. Ollama then swaps them in and out, so answers come slower —
   * worth knowing, and no reason to stop anyone trying. Null when they fit, or
   * when this PC's graphics memory is unknown.
   */
  const splitFitNote = useMemo(() => {
    if (!activeBuddy || !secondModel || !vram) return null;
    // Each model's weights plus the memory it holds this chat in, at the size
    // it will be asked for — the same estimate the memory meter shows. One
    // model on both sides is loaded once.
    const bytes = [...new Set([activeBuddy, secondModel])].reduce((sum, model) => {
      const info = contextInfo[model];
      const weights = (buddies.find((b) => b.modelName === model)?.sizeGb ?? 0) * 1e9;
      return sum + weights + (info ? kvCacheBytes(info, contextLimitFor(model)) : 0);
    }, 0);
    if (kvBudgetFromVram(vram, bytes) !== 0) return null;
    // Measured against what models can use here, the share the memory meter
    // budgets with, not the card's whole size: "need 10 GB, this PC has 12 GB,
    // they may take turns" read as a contradiction.
    const usable = kvBudgetFromVram(vram, 0) ?? 0;
    const key = `${activeBuddy}|${secondModel}`;
    if (dismissedFitNotes.has(key)) return null;
    return {
      key,
      text: `${getDisplayName(activeBuddy)} and ${getDisplayName(secondModel)} need about ${formatGib(bytes)} together, `
        + `more than the ${formatGib(usable)} of ${vram.unified ? "memory" : "graphics memory"} models can use on this PC. `
        + "They may take turns, so answers can be slower.",
    };
  }, [activeBuddy, secondModel, buddies, vram, contextInfo, contextLimitFor, dismissedFitNotes]);

  // Exact where Ollama has told us, estimated only for what it has not seen yet.
  //
  // A completed turn gives both halves: prompt_eval_count covers the system
  // prompt and every message up to that point, eval_count covers the reply. So
  // the only guesswork is whatever has been typed or added since — which is why
  // the mark is recorded against the message count it was measured at.
  /** What memory contributes to every request, or null when there is nothing. */
  const memoryNote = useMemo(() => buildMemoryNote(memories), [memories]);

  const contextUsage = useMemo(() => {
    const measured = activeConversationKey ? tokenMarkByKey[activeConversationKey] : undefined;
    const estimateFrom = (index: number) => activeMessages
      .slice(index)
      .reduce((sum, message) => sum + estimateTokens(message.content), 0);

    // Only what is actually sent counts. On a compacted thread that is the
    // summary plus the turns it does not cover, not the whole transcript —
    // which is the point of compacting, and has to show in the gauge or the
    // warning would never go away.
    const summarized = activeConversation?.summarizedCount ?? 0;
    const summaryTokens = estimateTokens(activeConversation?.summary ?? "");

    const used = measured
      ? measured.promptTokens + measured.evalTokens + estimateFrom(measured.messageCount)
      // Before the first measured reply, memory is part of what will be sent
      // and would otherwise be invisible in the gauge. Ollama's own count
      // covers it once there is one.
      : summaryTokens + (memoryNote?.tokens ?? 0) + estimateFrom(summarized);

    return getContextUsage(used + estimateTokens(draft), activeContextLimit);
  }, [activeConversationKey, tokenMarkByKey, activeMessages, activeConversation, draft, activeContextLimit, memoryNote]);

  /** Enough conversation to be worth summarizing, and not already done. */
  const canCompact = activeConversation !== null
    && compactionSplit(activeConversation.messages, activeConversation.summarizedCount ?? 0) !== null;

  const assistantDisplayName = activePersonality?.name || activeBuddyObj?.displayName || "RigMatch Buddy";
  const assistantAvatarSrc = activePersonality?.avatarDataUrl;
  const normalizeHiddenModels = useCallback(
    (hiddenModels: string[]) => {
      const knownModels = new Set(buddies.map((b) => b.modelName));
      return Array.from(new Set(hiddenModels)).filter((model) => knownModels.has(model));
    },
    [buddies],
  );

  // ── Apply the look ─────────────────────────────────────────────────────────
  // On the document as well as the app root, so the page behind it (and any
  // overscroll) is the same color.
  useEffect(() => {
    document.documentElement.setAttribute("data-stage", settings.stage);
    if (settings.theme === "light") document.documentElement.setAttribute("data-chat-light", "");
    else document.documentElement.removeAttribute("data-chat-light");
  }, [settings.stage, settings.theme]);

  // Escape closes whatever is open on top. Only the More menu and "Want to go
  // deeper?" listened before: Settings, the personality editor, a model's
  // profile, Delete and the narrow-window chat list all ignored it.
  useEffect(() => {
    if (!confirmDelete && !compactPlan && !personalityEditor && !profileModal && !settingsOpen && !sidebarOpen && !pickingSecond) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || moreOpen) return;
      if (confirmDelete) setConfirmDelete(null);
      else if (compactPlan) setCompactPlan(null);
      else if (personalityEditor) setPersonalityEditor(null);
      else if (profileModal) setProfileModal(null);
      else if (settingsOpen) setSettingsOpen(false);
      else if (sidebarOpen) setSidebarOpen(false);
      else { setPickingSecond(false); composeRef.current?.focus(); }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [confirmDelete, compactPlan, personalityEditor, profileModal, settingsOpen, sidebarOpen, moreOpen, pickingSecond]);

  // A link in an answer opens in the system's browser. Followed here it
  // replaced Chat with the page, in a window with no Back to return by. Chat
  // draws no links of its own, so every one is a model's.
  useEffect(() => {
    const onLinkClick = (event: MouseEvent) => {
      // Middle-click opens too; right-click is left to its menu.
      if (event.type === "auxclick" && event.button !== 1) return;
      const link = (event.target as Element | null)?.closest?.("a[href]");
      if (!(link instanceof HTMLAnchorElement)) return;
      event.preventDefault();
      const target = externalLinkTarget(link.href, window.location.href);
      if (target) void invoke("open_link", { url: target }).catch(() => undefined);
    };
    document.addEventListener("click", onLinkClick, true);
    document.addEventListener("auxclick", onLinkClick, true);
    return () => {
      document.removeEventListener("click", onLinkClick, true);
      document.removeEventListener("auxclick", onLinkClick, true);
    };
  }, []);

  // The More menu closes on Escape and on a click anywhere else.
  useEffect(() => {
    if (!moreOpen) return undefined;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setMoreOpen(false); };
    const onDown = (event: MouseEvent) => {
      if (moreRef.current && !moreRef.current.contains(event.target as Node)) setMoreOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onDown);
    };
  }, [moreOpen]);

  // ── Fetch models ──────────────────────────────────────────────────────────

  const refresh = useCallback(async () => {
    setConnectionStatus("checking");
    try {
      const [models, version] = await Promise.all([
        listModels(settings.ollamaUrl),
        getVersion(settings.ollamaUrl),
      ]);
      const chatModels = deduplicateModels(models.filter((m) => !isEmbeddingModel(m.name)));
      setBuddies(chatModels.map(modelToBuddy));
      setOllamaVersion(version);
      setConnectionStatus("connected");
      if (chatModels.length > 0 && activeBuddy === null) {
        const bridge = loadCachedBridge();
        const modelNames = chatModels.map((m) => m.name);
        const topFromScores = Object.entries(bridge.scores).reduce<string | null>(
          (best, [model, score]) =>
            modelNames.includes(model) && (!best || score.total > (bridge.scores[best]?.total ?? 0))
              ? model
              : best,
          null,
        );
        const preferred = [bridge.chosen, topFromScores].find(
          (m): m is string => !!m && modelNames.includes(m),
        );
        const opening = preferred ?? chatModels[0].name;
        setActiveBuddy(opening);
        // Unfold it so the thread being shown is visible in the list. Done here
        // rather than in an effect: this is already a callback, so it costs no
        // extra render.
        setExpandedModels((prev) => (prev.has(opening) ? prev : new Set(prev).add(opening)));
      }
    } catch {
      setBuddies([]);
      setOllamaVersion(null);
      setConnectionStatus("disconnected");
    }
  }, [settings.ollamaUrl, activeBuddy]);

  useEffect(() => {
    const id = window.setTimeout(() => void refresh(), 0);
    return () => window.clearTimeout(id);
  }, [refresh]);

  useEffect(() => {
    if (connectionStatus !== "disconnected") return;
    const id = setInterval(() => void refresh(), 10_000);
    return () => clearInterval(id);
  }, [connectionStatus, refresh]);

  // ── RigMatch scores bridge ──────────────────────────────────────────────

  useEffect(() => {
    const fetchScores = async () => {
      try {
        const raw = await invoke<Record<string, unknown>>("get_rig_scores");
        const payload: BridgePayload = (raw.scores && typeof raw.scores === "object")
          ? { scores: raw.scores as Record<string, ModelScore>, chosen: (raw.chosen as string | null) ?? null }
          : { scores: raw as Record<string, ModelScore>, chosen: null };
        setRigScores(payload.scores);
        setChosenModel(payload.chosen);
        // What each model can do, as RigMatch read it from Ollama. Absent on an
        // older RigMatch, which the chips below simply do not render.
        setRigCapabilities((raw.capabilities as Record<string, string[]> | undefined) ?? {});
        const maker = raw.imageMaker as { ready?: boolean; checkpoint?: string | null } | undefined;
        setImageMaker({ ready: maker?.ready === true, checkpoint: maker?.checkpoint ?? null });
        // What a clip or a sound would be made with. Absent from a RigMatch that
        // cannot make them, which leaves both makers not ready.
        // Every model each maker could use, tested first, as RigMatch ranked
        // them. An older RigMatch sends no list, which leaves the one model it
        // named as the only choice.
        const asMaker = (raw: unknown): MakerState => {
          const maker = (raw ?? {}) as { ready?: boolean; model?: string | null; seconds?: number | null; choices?: unknown };
          const seconds = typeof maker.seconds === "number" ? maker.seconds : null;
          const choices = (Array.isArray(maker.choices) ? maker.choices : [])
            .filter((choice): choice is MakerChoice => Boolean(choice) && typeof (choice as MakerChoice).key === "string");
          return { ready: maker.ready === true, model: maker.model ?? null, seconds, choices };
        };
        setVideoMaker(asMaker(raw.videoMaker));
        setAudioMaker(asMaker(raw.audioMaker));
        setPicks((raw.picks as Partial<Record<PickUse, string>> | undefined) ?? {});
        saveCachedBridge(payload);
      } catch {
        // RigMatch not running — use cached scores from last session
      }
    };
    void fetchScores();
    const id = setInterval(() => void fetchScores(), 15_000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (!settings.showSystemMonitor) {
      const id = window.setTimeout(() => {
        setSysStats(null);
        setVramUsedGb(null);
      }, 0);
      return () => window.clearTimeout(id);
    }
    const poll = async () => {
      try {
        const stats = await invoke<SystemStats>("get_system_stats");
        setSysStats(stats);
      } catch { /* ignore */ }
      try {
        const gb = await invoke<number | null>("get_ollama_vram", { baseUrl: settings.ollamaUrl });
        setVramUsedGb(gb ?? null);
      } catch { /* ignore */ }
    };
    void poll();
    const id = setInterval(() => void poll(), 2000);
    return () => clearInterval(id);
  }, [settings.showSystemMonitor, settings.ollamaUrl]);

  // ── Model memory ─────────────────────────────────────────────────────────

  // Read each model's declared context once, when it is first opened. Cached by
  // model name because it cannot change without the model itself changing, and
  // a null result is cached too so a model whose metadata lacks these fields is
  // not re-fetched on every switch.
  useEffect(() => {
    void getVramInfo().then(setVram);
  }, []);


  useEffect(() => {
    const missing = [activeBuddy, secondModel].filter((model): model is string => !!model && !(model in contextInfo));
    if (missing.length === 0) return;
    let canceled = false;
    for (const model of missing) {
      void getModelContextInfo(settings.ollamaUrl, model).then((info) => {
        if (!canceled) setContextInfo((prev) => ({ ...prev, [model]: info }));
      });
    }
    return () => { canceled = true; };
  }, [activeBuddy, secondModel, contextInfo, settings.ollamaUrl]);

  // ── Persist conversations ────────────────────────────────────────────────

  useEffect(() => {
    let canceled = false;
    void loadConversations().then(async (loaded) => {
      if (canceled) return;
      if (loaded.status === "unreadable") {
        // Kept as it is: not marked loaded, so the save effect never writes an
        // empty list over it. The copy is what makes "Start a new history" safe.
        const copy = await backUpConversationsFile().catch(() => null);
        if (!canceled) setUnreadableStores((prev) => ({ ...prev, conversations: { reason: loaded.reason, copy } }));
        return;
      }
      setConversations(loaded.status === "ok" ? loaded.value : []);
      setHistoryLoaded(true);
    });
    return () => { canceled = true; };
  }, []);

  // One writer for the life of the app. Updates arrive once per streamed token;
  // this turns a burst of them into an occasional write, and keeps a failure
  // from reaching React — an unguarded write here used to trip the error
  // boundary on mount once localStorage was full, on every launch.
  const writerRef = useRef<ReturnType<typeof createWriteScheduler<Conversation[]>> | null>(null);
  if (writerRef.current == null) {
    writerRef.current = createWriteScheduler<Conversation[]>({
      write: async (value) => {
        await writeConversationsFile(serializeStore(value));
        setPersistError(null);
      },
      onError: (error) => setPersistError(String((error as Error)?.message ?? error)),
    });
  }

  useEffect(() => {
    if (!historyLoaded) return;
    writerRef.current?.schedule(conversations);
  }, [conversations, historyLoaded]);

  // Memory is loaded and written separately from conversations, so clearing
  // chat history does not silently take it with it.
  useEffect(() => {
    let canceled = false;
    void readStore(readMemoriesFile, parseMemories).then(async (loaded) => {
      if (canceled) return;
      if (loaded.status === "unreadable") {
        const copy = await backUpMemoriesFile().catch(() => null);
        if (!canceled) setUnreadableStores((prev) => ({ ...prev, memories: { reason: loaded.reason, copy } }));
        return;
      }
      setMemories(loaded.status === "ok" ? loaded.value : []);
      setMemoriesLoaded(true);
    });
    return () => { canceled = true; };
  }, []);

  /**
   * Give up on an unreadable file and save from now on. Offered only once a copy
   * of it exists; what was said this session is kept and saved.
   */
  const startFresh = (store: "conversations" | "memories") => {
    setUnreadableStores(({ [store]: _done, ...rest }) => rest);
    if (store === "conversations") setHistoryLoaded(true);
    else setMemoriesLoaded(true);
  };

  const memoryWriterRef = useRef<ReturnType<typeof createWriteScheduler<Memory[]>> | null>(null);
  if (memoryWriterRef.current == null) {
    memoryWriterRef.current = createWriteScheduler<Memory[]>({
      write: async (value) => { await writeMemoriesFile(serializeMemories(value)); },
      onError: (error) => setPersistError(String((error as Error)?.message ?? error)),
      // A handful of edits, not a token stream — no reason to sit on them.
      delayMs: 200,
      maxDelayMs: 1000,
    });
  }

  useEffect(() => {
    // Gated the same way as conversations: an ungated first write would save
    // the empty initial state over the file the load is about to fill.
    if (!memoriesLoaded) return;
    memoryWriterRef.current?.schedule(memories);
  }, [memories, memoriesLoaded]);

  // The last few hundred milliseconds of a reply would otherwise be lost if the
  // window closed inside the coalescing window.
  useEffect(() => {
    const flush = () => {
      void writerRef.current?.flush();
      void memoryWriterRef.current?.flush();
    };
    window.addEventListener("beforeunload", flush);
    return () => {
      window.removeEventListener("beforeunload", flush);
      flush();
    };
  }, []);

  // ── Scroll transcript ─────────────────────────────────────────────────────

  useEffect(() => {
    const el = transcriptRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [activeMessages, secondMessages, streaming]);

  // ── Ding on message received ──────────────────────────────────────────────

  // Once, when the last answer still coming in has arrived: a chat asking two
  // rings when both have, not twice.
  useEffect(() => {
    const prev = prevBusyRef.current;
    prevBusyRef.current = busy;
    if (prev && !busy) {
      playDing(settings.muted);
    }
  }, [busy, settings.muted]);

  // ── Send message ──────────────────────────────────────────────────────────

  /**
   * Make a picture, a clip or a sound from what is in the box.
   *
   * Deliberately a button rather than something inferred from the words. This
   * window is a tool for making them, so asking for one should be an act, not
   * a guess that occasionally fires on "draw me a diagram in text".
   *
   * RigMatch does the making. It owns ComfyUI, the graphs and the models; the
   * companion asks over the same loopback bridge it already reads scores from,
   * and would have to be a second implementation otherwise.
   */
  const makeWithRigMatch = useCallback(async (kind: MakeKind) => {
    const prompt = draft.trim();
    if (!prompt || making) return;
    const studio = STUDIOS[kind];

    const target = activeConversation ?? createConversation({
      id: genId(),
      modelName: activeBuddy ?? "",
      personalityId: activePersonality?.id ?? DEFAULT_PERSONALITY_ID,
      now: Date.now(),
    });
    const conversationId = target.id;
    const askId = genId();
    const replyId = genId();

    // The first reply adds the thread if it is new. Later ones only update it:
    // a chat deleted while its picture was being made stays deleted, rather
    // than coming back with the next progress line.
    let placed = false;
    const withReply = (content: string, extra: Partial<AppMessage> = {}) => {
      const first = !placed;
      placed = true;
      setConversations((prev) => {
        const now = Date.now();
        const present = prev.some((c) => c.id === conversationId);
        if (!present && !first) return prev;
        const list = present ? prev : [...prev, target];
        return list.map((c) => {
          if (c.id !== conversationId) return c;
          const seen = c.messages.some((m) => m.id === replyId);
          // RigMatch speaking, as the first line says: the chat model is not
          // involved, so none of this is sent back to it as its own words.
          const reply: AppMessage = { id: replyId, role: "assistant", content, ts: Date.now(), fromRigMatch: true, ...extra };
          const messages = seen
            ? c.messages.map((m) => (m.id === replyId ? reply : m))
            : [...c.messages, { id: askId, role: "user" as const, content: prompt, ts: Date.now() }, reply];
          return withMessages(c, messages, now);
        });
      });
    };

    setActiveConversationId(conversationId);
    setDraft("");
    setAttachment(null);
    setMaking({ kind, jobId: null });
    // Asking for another brings the workspace back to the newest, to watch it.
    studioAtEndRef.current = true;
    // Names the thing that will actually do it. The button sits under a
    // composer that says "using qwen2.5:7b", and no Ollama model here makes
    // pictures — leaving that implication standing is the same untruth the
    // main app spends its time refusing.
    withReply(`Asking RigMatch to make this ${studio.noun} with ComfyUI. The chat model is not involved.`);

    try {
      // The model you picked, out of the list RigMatch sent. Nothing picked
      // leaves it to RigMatch, which uses the one it ranked first.
      const model = chosenMaker(kind)?.key ?? null;
      const started = await invoke<{ id: string }>("start_rig_generation", { prompt, kind, model });
      setMaking({ kind, jobId: started.id });
      const startedAt = Date.now();
      // How long to keep asking. A picture takes seconds and a sound under a
      // minute, but a clip can take an hour on a slow model; RigMatch has its
      // own limit for each, and this only has to outlast it.
      const giveUpAfterMs = kind === "video" ? 4 * 3600_000 : kind === "audio" ? 15 * 60_000 : 5 * 60_000;
      const expected = makerStatus(kind).seconds;
      const usually = kind === "video" && expected ? ` · usually ${aboutHowLong(expected)} here` : "";
      // Elapsed time, not a bar: ComfyUI reports nothing between starting and
      // finishing, so a percentage would be invented.
      while (Date.now() - startedAt < giveUpAfterMs) {
        await new Promise((r) => setTimeout(r, 1500));
        const job = await invoke<{ status: string; file?: string; error?: string; stopped?: boolean }>(
          "get_rig_generation", { id: started.id },
        );
        if (job.status === "done" && job.file) {
          withReply(prompt, { imagePath: job.file, imageJobId: started.id });
          return;
        }
        if (job.status === "failed") {
          withReply(job.stopped
            ? "Stopped. Nothing was saved."
            : `That ${studio.noun} could not be made: ${job.error ?? "RigMatch did not say why."}`);
          return;
        }
        withReply(`Making "${prompt}"... ${formatElapsed(Date.now() - startedAt)}${usually}`);
      }
      withReply(`RigMatch is still working on that ${studio.noun}. It will be in your ${studio.folder} folder when it lands.`);
    } catch (error) {
      // RigMatch's own words where it gave any: it knows whether ComfyUI is
      // missing, busy, or simply has nothing installed that can make it.
      withReply(String(error));
    } finally {
      setMaking(null);
    }
  }, [draft, making, activeConversation, activeBuddy, activePersonality, chosenMaker, makerStatus]);

  const generateImage = useCallback(() => makeWithRigMatch("image"), [makeWithRigMatch]);

  /** Stop what this window asked RigMatch to make. */
  const stopMaking = useCallback(() => {
    if (making?.jobId) void invoke("stop_rig_generation", { id: making.jobId }).catch(() => undefined);
  }, [making]);

  /**
   * Ask one model for the next answer on one side of the open chat: a normal
   * chat's only side, or either side of a chat asking two.
   *
   * `asked` is that side's thread up to and including the question, so the
   * same call sends a new message and asks a question again. Each side has its
   * own stream, its own Stop and its own failure, which is what keeps a slow or
   * broken model from holding up the other one.
   */
  const answerInColumn = useCallback(async ({ target, column, model, asked }: {
    target: Conversation;
    column: SplitColumn;
    model: string;
    asked: AppMessage[];
  }) => {
    const conversationId = target.id;

    // Said before the model answers, not after.
    //
    // Asked to draw a dog, a text model does not refuse — it describes one at
    // length, or announces it has made one. Both read as success. The note goes
    // in ahead of the reply so the description arrives already framed as words,
    // and points at the maker in this same window rather than "somewhere else".
    const beyond = classifyChatRequest(asked[asked.length - 1]?.content ?? "");
    const able = rigCapabilities[model] ?? [];
    const guardNote = companionBeyondNote(beyond, model, {
      canSee: able.includes("vision"),
      canHear: able.includes("audio"),
      makerReady: imageMaker.ready,
      checkpoint: imageMaker.checkpoint?.replace(/\.(safetensors|ckpt|sft)$/i, ""),
      videoModel: videoMaker.ready ? videoMaker.model : null,
      audioModel: audioMaker.ready ? audioMaker.model : null,
    });

    // Carried in the transcript but NOT in what the model is sent: it is
    // RigMatch talking to the user, and feeding the app's own commentary back
    // as context would have the model answer it.
    const noteMsg: AppMessage | null = guardNote
      ? { id: genId(), role: "assistant", content: guardNote, ts: Date.now(), fromRigMatch: true }
      : null;

    // Asking again replaces what followed the question; a new message simply
    // ends with it. Either way this is the whole side from here.
    const visibleHistory = noteMsg ? [...asked, noteMsg] : asked;
    setConversations((prev) => {
      const now = Date.now();
      const existing = prev.some((c) => c.id === conversationId);
      const next = existing ? prev : [...prev, target];
      // The title and the time in the list follow the first model's side.
      return next.map((c) => (c.id !== conversationId
        ? c
        : column === "main" ? withMessages(c, visibleHistory, now) : updateColumn(c, column, () => visibleHistory)));
    });

    const profilePrompt = [
      settings.systemPrompt.trim(),
      activePersonality?.instructions.trim()
        ? `Personality profile: ${activePersonality.name}\n${activePersonality.instructions.trim()}`
        : "",
      `You are currently powered by the local Ollama model "${model}". Do not claim to be a different model.`,
      // Questions like "how many chats have we had?" are about the app, not the
      // conversation. Without these facts the model has no way to know and
      // invents an answer — it claimed to be in its first chat while sitting in
      // the second of two. Told rather than intercepted, so a genuine question
      // that merely mentions chats is still answered by the model.
      // Standing memory rides ahead of the session facts: it is about the user,
      // not about this conversation. Budgeted inside buildMemoryNote so it
      // cannot quietly eat the window it sits next to.
      memoryNote?.text ?? "",
      buildSessionNote({
        // A thread being started by this very message is not in `conversations`
        // yet — that update is queued above — so it counts itself, once. The
        // second model of a chat asking two counts it too: it is in this one.
        threadCount: conversationsForModel(conversations, model).filter((c) => c.id !== conversationId).length + 1,
        startedAt: target.createdAt,
        now: Date.now(),
      }),
    ].filter(Boolean).join("\n\n");
    const ollamaHistory: ChatMessage[] = [
      ...(profilePrompt
        ? [{ role: "system" as const, content: profilePrompt }]
        : []),
      // Compacted threads send their summary in place of the turns it covers.
      // The transcript above still shows all of them. The second model of a
      // chat asking two is sent what came before it joined, then its own side.
      ...buildContextMessages(
        column === "split" && target.split
          ? [...target.messages.slice(0, target.split.from), ...visibleHistory]
          : visibleHistory,
        target.summary,
        target.summarizedCount ?? 0,
      ),
    ];
    const assistantId = genId();
    let accumulated = "";

    // This chat's side, not every chat's: another chat asking the same model
    // has its own stream, and stopping or replacing this one must not touch it.
    const key = streamKey(conversationId, column);
    abortRefs.current[key]?.abort();
    const ctrl = new AbortController();
    abortRefs.current[key] = ctrl;
    setStreaming((prev) => ({ ...prev, [key]: model }));
    // Still this side's own stream: a Stop and then Regenerate starts another,
    // which nothing from this one may end.
    const current = () => abortRefs.current[key] === ctrl;
    const doneWaiting = () => setWaiting(({ [key]: _done, ...rest }) => rest);

    // Said while Ollama loads the model, which off a slow drive takes minutes
    // and otherwise looks like a hang behind "typing…". Asked alongside the
    // send rather than before it, so a loaded model is not held up by the check.
    let answered = false;
    let thinking = false;
    void isModelLoaded(settings.ollamaUrl, model).then((loaded) => {
      if (loaded === false && !answered && !thinking && current()) setWaiting((prev) => ({ ...prev, [key]: "loading" }));
    });

    try {
      await streamChat(
        settings.ollamaUrl,
        model,
        ollamaHistory,
        (token) => {
          if (!answered) {
            answered = true;
            doneWaiting();
          }
          accumulated += token;
          // Not withMessages: the title is already settled by the user's
          // message, and updatedAt would reshuffle the sidebar on every token.
          setConversations((prev) => prev.map((c) => (c.id !== conversationId ? c : updateColumn(c, column, (messages) => {
            const last = messages[messages.length - 1];
            return last?.id === assistantId
              ? [...messages.slice(0, -1), { ...last, content: accumulated }]
              : [...messages, { id: assistantId, role: "assistant" as const, content: accumulated, ts: Date.now() }];
          }))));
        },
        ctrl.signal,
        {
          numCtx: contextLimitFor(model),
          think: thinkToSend(contextInfo[model]?.thinking, settings.thinkingByModel[model]),
          onThinking: () => {
            if (thinking || answered || !current()) return;
            thinking = true;
            setWaiting((prev) => ({ ...prev, [key]: "thinking" }));
          },
          onDone: ({ promptTokens, evalTokens, tokensPerSecond }) => {
            if (tokensPerSecond !== null) {
              setConversations((prev) => prev.map((c) => (c.id !== conversationId ? c : updateColumn(c, column, (messages) =>
                messages.map((m) => (m.id === assistantId ? { ...m, tokensPerSecond } : m))))));
            }
            // The gauge is for a chat with one model. One asking two has
            // none, and these counts would describe only one of its sides.
            if (promptTokens <= 0 || target.split) return;
            setTokenMarkByKey((prev) => ({
              ...prev,
              [conversationId]: {
                promptTokens,
                evalTokens,
                // Counted over the transcript as shown, RigMatch's note
                // included, because that is the list estimateFrom slices. The
                // assistant message only exists if something was streamed.
                messageCount: visibleHistory.length + (accumulated ? 1 : 0),
              },
            }));
          },
        },
      );
    } catch (err) {
      if ((err as Error)?.name !== "AbortError") {
        // What actually went wrong, in Ollama's words where it gave any. The
        // old fixed "Is Ollama still running?" was said just as often with
        // Ollama running fine and refusing the model for lack of memory.
        const reason = typeof err === "string" ? err : (err as Error)?.message;
        setConversations((prev) => prev.map((c) => (c.id !== conversationId ? c : updateColumn(c, column, (messages) => [
          ...messages,
          {
            id: genId(),
            role: "assistant" as const,
            content: reason || "Something went wrong. Is Ollama still running?",
            ts: Date.now(),
            // RigMatch speaking: kept out of what the model is sent, or it
            // would read the error back as its own last reply.
            fromRigMatch: true,
          },
        ]))));
      }
    } finally {
      answered = true;
      if (current()) {
        delete abortRefs.current[key];
        setStreaming(({ [key]: _done, ...rest }) => rest);
        doneWaiting();
      }
      // A finished reply is the natural point to be durable. The coalescing
      // window is only there to survive the stream itself, and Tauri's own
      // close button does not reliably raise beforeunload.
      void writerRef.current?.flush();
    }
  }, [
    contextLimitFor,
    contextInfo,
    settings.thinkingByModel,
    activePersonality,
    // The guard reads all three. Stale capabilities would warn about a model
    // that can hear, or point at a maker that is no longer ready.
    rigCapabilities,
    imageMaker.ready,
    imageMaker.checkpoint,
    videoMaker.ready,
    videoMaker.model,
    audioMaker.ready,
    audioMaker.model,
    conversations,
    memoryNote,
    settings.ollamaUrl,
    settings.systemPrompt,
  ]);

  const sendMessage = useCallback(async () => {
    if (!activeBuddy || !draft.trim() || busyHere) return;

    // Typing into a model that has no thread open starts one, rather than
    // refusing — the empty state is a chat waiting to happen, not an error.
    const target = activeConversation
      ?? createConversation({
        id: genId(),
        modelName: activeBuddy,
        personalityId: activePersonality?.id ?? DEFAULT_PERSONALITY_ID,
        now: Date.now(),
      });
    const userMsg: AppMessage = {
      id: genId(),
      role: "user",
      content: draft.trim(),
      ts: Date.now(),
      ...(usableAttachment ? { images: [usableAttachment.base64], attachmentName: usableAttachment.name } : {}),
    };
    setActiveConversationId(target.id);
    // A first message makes the chat it was typed in; a picker open there is
    // still in the same chat, so it stays open.
    if (!activeConversation) setPickerChatKey(target.id);
    setDraft("");
    // Sent once, with this turn. Left in place it rode along with every later
    // message too, the same picture or recording over and over. One set aside
    // for a model that cannot read it was not sent, so it stays for the next.
    if (usableAttachment) setAttachment(null);
    // A chat asking two sends the same message to both, each on its own side
    // with its own history. The question keeps one id on both sides, which is
    // how the two answers are put side by side.
    await Promise.all([
      answerInColumn({ target, column: "main", model: activeBuddy, asked: [...target.messages, userMsg] }),
      ...(target.split
        ? [answerInColumn({ target, column: "split", model: target.split.modelName, asked: [...target.split.messages, userMsg] })]
        : []),
    ]);
  }, [
    activeBuddy,
    activeConversation,
    activePersonality,
    // Without this the send closes over the attachment as it was when the
    // callback was last built, so a file chosen after that would be dropped —
    // or worse, a previous one sent again.
    usableAttachment,
    answerInColumn,
    busyHere,
    draft,
  ]);

  /**
   * Stop the replies in progress in one chat: one side's, or both. The abort
   * reaches Ollama now, so the GPU is actually released rather than carrying on
   * with a reply nobody will read. Whatever has already been streamed stays —
   * it is a real partial answer, and often the reason for stopping is that it
   * was already enough.
   */
  const stopColumns = useCallback((conversationId: string, columns: SplitColumn[]) => {
    const keys = columns.map((column) => streamKey(conversationId, column));
    for (const key of keys) {
      abortRefs.current[key]?.abort();
      delete abortRefs.current[key];
    }
    const without = <T,>(prev: Record<string, T>) => {
      const next = { ...prev };
      for (const key of keys) delete next[key];
      return next;
    };
    setStreaming(without);
    setWaiting(without);
    void writerRef.current?.flush();
  }, []);
  const stopGenerating = useCallback(() => {
    if (activeConversation) stopColumns(activeConversation.id, ["main", "split"]);
  }, [activeConversation, stopColumns]);

  /**
   * Ask again, on one side of a chat asking two or on both. That side's last
   * answer is replaced; the other side's is left as it is, and so is anything
   * from before the second model joined.
   */
  const regenerate = useCallback((columns: SplitColumn[]) => {
    const target = activeConversation;
    if (!target?.split) return;
    for (const column of columns) {
      if (streaming[streamKey(target.id, column)]) continue;
      const asked = untilLastAsk(column === "main" ? target.messages : target.split.messages);
      if (!asked || (column === "main" && asked.length <= target.split.from)) continue;
      // Its picture or recording is gone after a restart (only the name is
      // saved), and asking without it got an answer about nothing.
      if (lostAttachment(asked[asked.length - 1])) continue;
      void answerInColumn({ target, column, model: column === "main" ? target.modelName : target.split.modelName, asked });
    }
  }, [activeConversation, streaming, answerInColumn]);

  /** Start asking a second model too, in the open chat or, with none open, a new one. */
  const askSecondModel = useCallback((model: string) => {
    if (!activeBuddy || !model || busyHere) return;
    const base = activeConversation ?? createConversation({
      id: genId(),
      modelName: activeBuddy,
      personalityId: activePersonality?.id ?? DEFAULT_PERSONALITY_ID,
      now: Date.now(),
    });
    const split = startSplit(base, model);
    setConversations((prev) => (prev.some((c) => c.id === split.id)
      ? prev.map((c) => (c.id === split.id ? split : c))
      : [...prev, split]));
    setActiveConversationId(split.id);
    setPickingSecond(false);
    // The picker goes away with the choice; the message box is what comes next.
    composeRef.current?.focus();
    void writerRef.current?.flush();
  }, [activeBuddy, activeConversation, activePersonality, busyHere]);

  /**
   * Back to one model, carrying on with the side that was kept. The other
   * side's answers are not thrown away: they become a chat of their own with
   * that model, which can be deleted like any other.
   */
  const keepOne = useCallback((column: SplitColumn) => {
    const target = activeConversation;
    if (!target?.split || busyHere) return;
    const now = Date.now();
    const kept = keepColumn(target, column, now);
    const other: SplitColumn = column === "main" ? "split" : "main";
    const otherOwn = other === "main" ? target.messages.slice(target.split.from) : target.split.messages;
    const leftOver = otherOwn.some((m) => m.role === "assistant" && !m.fromRigMatch)
      ? { ...keepColumn(target, other, now), id: genId() }
      : null;
    setConversations((prev) => [...prev.map((c) => (c.id === target.id ? kept : c)), ...(leftOver ? [leftOver] : [])]);
    setTokenMarkByKey(({ [target.id]: _stale, ...rest }) => rest);
    if (kept.modelName !== activeBuddy) {
      setActiveBuddy(kept.modelName);
      setExpandedModels((prev) => new Set(prev).add(kept.modelName));
      // The list has to be showing the model for its chat to open.
      if (!visibleBuddies.some((b) => b.modelName === kept.modelName)) setCapabilityFilter("all");
    }
    setActiveConversationId(kept.id);
    // The button pressed goes away with the columns; focus lands in the
    // message box rather than on the page.
    composeRef.current?.focus();
    void writerRef.current?.flush();
  }, [activeConversation, activeBuddy, busyHere, visibleBuddies]);

  /**
   * Models that can be the second one: every model Chat lists, RigMatch's
   * best on this PC first, so a show's winner and runner-up are at the top.
   */
  const secondChoices = useMemo(() => buddies
    .filter((b) => b.modelName !== activeBuddy && !settings.hiddenModels.includes(b.modelName))
    .sort((a, b) => (rigScores[b.modelName]?.total ?? -1) - (rigScores[a.modelName]?.total ?? -1)
      || a.displayName.localeCompare(b.displayName)), [buddies, activeBuddy, settings.hiddenModels, rigScores]);
  /** The model the picker would add: the one chosen, while it is still offered, else the top one. */
  const chosenSecond = secondChoices.find((b) => b.modelName === secondChoice)?.modelName ?? secondChoices[0]?.modelName ?? "";

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void sendMessage();
    }
  };

  // ── Settings ──────────────────────────────────────────────────────────────

  const openSettings = () => {
    setDraftSettings(settings);
    setSettingsOpen(true);
  };

  /** The model to suggest in Odysseus: RigMatch's Top Match, else the one open here. */
  const deeperModel = chosenModel ?? activeBuddy;
  const openDeeper = () => {
    setOdysseusUp(false);
    setDeeperOpen(true);
    void invoke<boolean>("odysseus_running").then((up) => setOdysseusUp(up === true)).catch(() => undefined);
  };
  useEffect(() => {
    if (deeperOpen) deeperActionRef.current?.focus();
  }, [deeperOpen]);

  const applySettings = () => {
    const rawUrl = draftSettings.ollamaUrl.trim() || "http://localhost:11434";
    try {
      assertLocalhostUrl(rawUrl);
    } catch (err) {
      alert(`Invalid Ollama URL: ${(err as Error).message}`);
      return;
    }
    const hiddenModels = normalizeHiddenModels(draftSettings.hiddenModels);
    const next: AppSettings = {
      ollamaUrl: rawUrl,
      userName: draftSettings.userName.trim() || "You",
      systemPrompt: draftSettings.systemPrompt,
      activePersonalityId: draftSettings.activePersonalityId,
      personalityProfiles: draftSettings.personalityProfiles,
      theme: draftSettings.theme,
      stage: draftSettings.stage,
      muted: draftSettings.muted,
      hiddenModels,
      showSystemMonitor: draftSettings.showSystemMonitor,
      contextSize: draftSettings.contextSize,
      // Chosen beside the message box, not here.
      thinkingByModel: settings.thinkingByModel,
    };
    saveSettings(next);
    setSettings(next);
    if (activeBuddy && hiddenModels.includes(activeBuddy)) {
      setActiveBuddy(buddies.find((b) => !hiddenModels.includes(b.modelName))?.modelName ?? null);
    }
    setSettingsOpen(false);
    void refresh();
  };

  const toggleHideModel = (modelName: string) => {
    setDraftSettings((s) => ({
      ...s,
      hiddenModels: s.hiddenModels.includes(modelName)
        ? s.hiddenModels.filter((m) => m !== modelName)
        : Array.from(new Set([...s.hiddenModels, modelName])),
    }));
  };

  const showAllModels = () => {
    setDraftSettings((s) => ({ ...s, hiddenModels: [] }));
  };

  const clearAllHistory = () => {
    // Asked for in so many words, so an unreadable file is no longer kept.
    startFresh("conversations");
    // Every answer still coming in goes too. Left running, they held the
    // graphics card for chats that no longer exist, with no Stop to press.
    for (const controller of Object.values(abortRefs.current)) controller.abort();
    abortRefs.current = {};
    setStreaming({});
    setWaiting({});
    setConversations([]);
    setActiveConversationId(null);
    setTokenMarkByKey({});
    // Straight to disk rather than through the coalescing window: "clear my
    // history" should not still be on disk if the app closes a moment later.
    writerRef.current?.schedule([]);
    void writerRef.current?.flush();
  };

  /**
   * Open a model: unfold its threads and show the most recent one.
   *
   * Clicking the model a second time folds it away again, so a long model list
   * stays scannable. Selecting a model with no history at all leaves nothing
   * active — the empty state invites the first message, and sendMessage creates
   * the thread then.
   */
  const openModel = useCallback((modelName: string) => {
    setActiveBuddy(modelName);
    setExpandedModels((prev) => {
      const next = new Set(prev);
      if (next.has(modelName) && modelName === activeBuddy) next.delete(modelName);
      else next.add(modelName);
      return next;
    });
    setActiveConversationId((current) => {
      const threads = conversationsForModel(conversations, modelName);
      // Keep the current thread if it belongs to this model, so re-clicking to
      // fold does not also jump you somewhere else.
      if (threads.some((c) => c.id === current)) return current;
      return threads[0]?.id ?? null;
    });
  }, [conversations, activeBuddy]);

  /** An answer to the clipboard as written, Markdown and all, the way other chat apps copy. */
  const copyAnswer = useCallback((msg: AppMessage) => {
    void navigator.clipboard.writeText(cutAtTurnMarker(msg.content).text).then(() => {
      setCopiedId(msg.id);
      window.setTimeout(() => setCopiedId((current) => (current === msg.id ? null : current)), 1500);
    }).catch(() => undefined);
  }, []);

  const rememberText = useCallback((text: string) => {
    setMemories((prev) => addMemory(prev, text, { id: genId(), now: Date.now() }));
    void memoryWriterRef.current?.flush();
  }, []);

  /** Start a thread on a model. The sidebar unfolds so it is visible. */
  const startNewConversation = useCallback((modelName: string) => {
    // Reuse an empty thread on this model rather than stacking up identical
    // "New chat" rows for someone who clicks it twice. Not one branched off
    // another chat: it has no messages, but it carries that chat's summary. Nor
    // an empty one asking two, which would open asking two.
    const spare = conversations.find((c) => c.modelName === modelName && c.messages.length === 0 && !c.summary && !c.split);
    const conversation = spare ?? createConversation({
      id: genId(),
      modelName,
      personalityId: settings.activePersonalityId,
      now: Date.now(),
    });
    if (!spare) setConversations((prev) => [...prev, conversation]);
    setActiveBuddy(modelName);
    setActiveConversationId(conversation.id);
    setExpandedModels((prev) => new Set(prev).add(modelName));
    setDraft("");
  }, [conversations, settings.activePersonalityId]);

  const deleteConversation = useCallback((id: string) => {
    // Its answers stop with it. Once the chat was gone so was its Stop button,
    // and Ollama kept generating for nobody until it finished.
    stopColumns(id, ["main", "split"]);
    setConversations((prev) => prev.filter((c) => c.id !== id));
    setTokenMarkByKey(({ [id]: _removed, ...rest }) => rest);
    // Land it immediately: a deletion still sitting in the coalescing window
    // when the app closes would come back on the next launch.
    setActiveConversationId((current) => (current === id ? null : current));
    void writerRef.current?.flush();
  }, [stopColumns]);

  /**
   * Summarize the older turns of the open thread.
   *
   * Nothing is applied here — the summary is shown first, because a bad one
   * quietly poisons every later reply and the user is the only one who can
   * tell. `compactPlan` holds it until Compact or Continue is pressed.
   */
  const runCompaction = useCallback(async () => {
    if (!activeConversation || !activeBuddy || compacting) return;
    const upTo = compactionSplit(activeConversation.messages, activeConversation.summarizedCount ?? 0);
    if (upTo === null) return;

    const summarizer = pickSummarizer(
      activeBuddy,
      buddies.map((b) => b.modelName),
      rigScores,
    );

    setCompacting(true);
    setCompactPlan(null);
    try {
      let text = "";
      const request = buildSummaryRequest(
        activeConversation.messages,
        upTo,
        activeConversation.summary,
        activeConversation.summarizedCount ?? 0,
      );
      await streamChat(
        settings.ollamaUrl,
        summarizer.model,
        request,
        (token) => { text += token; },
        undefined,
        // Summarizing is the one call that must not be truncated: it is reading
        // the history that no longer fits, so the window is sized to hold it.
        {
          numCtx: summaryContextSize(request, activeContextLimit, contextInfo[summarizer.model]?.maxContext),
          think: thinkToSend(contextInfo[summarizer.model]?.thinking, settings.thinkingByModel[summarizer.model]),
        },
      );
      const summary = text.trim();
      if (!summary) throw new Error("The model returned an empty summary.");
      setCompactPlan({ conversationId: activeConversation.id, upTo, summary, by: summarizer });
    } catch (error) {
      setCompactError(String((error as Error)?.message ?? error));
    } finally {
      setCompacting(false);
    }
  }, [activeConversation, activeBuddy, buddies, rigScores, settings.ollamaUrl, settings.thinkingByModel, activeContextLimit, contextInfo, compacting]);

  /** Fold the summary into the open thread and carry on in it. */
  const applyCompaction = useCallback(() => {
    if (!compactPlan) return;
    setConversations((prev) => prev.map((c) => (c.id === compactPlan.conversationId
      ? { ...c, summary: compactPlan.summary, summarizedCount: compactPlan.upTo, summaryBy: compactPlan.by.model, updatedAt: Date.now() }
      : c)));
    // The prompt is a different length now, so the measured token count no
    // longer describes what will be sent.
    setTokenMarkByKey(({ [compactPlan.conversationId]: _stale, ...rest }) => rest);
    setCompactPlan(null);
    void writerRef.current?.flush();
  }, [compactPlan]);

  /**
   * Start a fresh thread carrying the summary, leaving this one as it stands.
   *
   * The difference from Compact: the original keeps its full history and its
   * own memory, and the new thread starts nearly empty. Better when the subject
   * has moved on; Compact is better when it has not.
   */
  const branchFromCompaction = useCallback(() => {
    // The chat the summary was written from, not whichever is open now:
    // switching chats while it was shown used to branch the other one, with
    // this one's summary and that one's title and model.
    const source = compactPlan ? conversations.find((c) => c.id === compactPlan.conversationId) : undefined;
    if (!compactPlan || !source) return;
    const branched: Conversation = {
      ...createConversation({
        id: genId(),
        modelName: source.modelName,
        personalityId: source.personalityId,
        now: Date.now(),
      }),
      title: continuationTitle(source.title),
      titleIsAuto: false,
      summary: compactPlan.summary,
      // Nothing of its own yet, so the summary stands in for all of it.
      summarizedCount: 0,
      summaryBy: compactPlan.by.model,
    };
    setConversations((prev) => [...prev, branched]);
    setActiveBuddy(source.modelName);
    setActiveConversationId(branched.id);
    setExpandedModels((prev) => new Set(prev).add(source.modelName));
    setCompactPlan(null);
    void writerRef.current?.flush();
  }, [compactPlan, conversations]);

  const renameConversation = useCallback((id: string, title: string) => {
    const trimmed = title.trim();
    setConversations((prev) => prev.map((c) => (c.id === id
      // An empty box means "go back to naming it automatically", rather than
      // leaving a blank row in the sidebar.
      ? trimmed
        ? { ...c, title: trimmed, titleIsAuto: false }
        : { ...c, title: deriveTitle(c.messages), titleIsAuto: true }
      : c)));
    setRenamingId(null);
  }, []);

  // Hide a model immediately (outside settings flow — from profile popup)
  const hideModelNow = (modelName: string) => {
    const next = { ...settings, hiddenModels: normalizeHiddenModels([...settings.hiddenModels, modelName]) };
    saveSettings(next);
    setSettings(next);
    setDraftSettings(next);
    if (activeBuddy === modelName) setActiveBuddy(null);
    setProfileModal(null);
  };

  /** The controls outside Settings: applied and saved at once, no Save button. */
  const updateNow = (patch: Partial<Pick<AppSettings, "theme" | "stage" | "thinkingByModel">>) => {
    const next = { ...settings, ...patch };
    saveSettings(next);
    setSettings(next);
    setDraftSettings((draft) => ({ ...draft, ...patch }));
  };

  const applyPersonalitySettings = (nextSettings: AppSettings) => {
    saveSettings(nextSettings);
    setSettings(nextSettings);
    setDraftSettings(nextSettings);
  };

  /**
   * The personality belongs to the conversation, not to the app.
   *
   * It used to be half of the storage key, so changing the dropdown swapped you
   * to a different — usually empty — thread and your conversation looked
   * deleted. Nothing on screen said so. Now it changes the open thread's
   * personality in place and becomes the default for new ones.
   */
  const selectPersonality = (id: string) => {
    applyPersonalitySettings({ ...settings, activePersonalityId: id });
    // The chat on screen, which may be the fallback: right after launch no id is set.
    const openId = activeConversation?.id;
    if (openId) {
      setConversations((prev) => prev.map((c) => (c.id === openId
        ? { ...c, personalityId: id }
        : c)));
    }
  };

  const openNewPersonality = () => {
    setPersonalityEditor({
      id: null,
      name: "Custom Buddy",
      instructions: "Answer in a helpful, clear style.",
    });
  };

  const openEditPersonality = (profile: PersonalityProfile) => {
    setPersonalityEditor({
      id: profile.id,
      name: profile.name,
      instructions: profile.instructions,
      avatarDataUrl: profile.avatarDataUrl,
      builtIn: profile.builtIn,
    });
  };

  const savePersonality = () => {
    if (!personalityEditor) return;
    const name = personalityEditor.name.trim() || "Custom Buddy";
    const id = personalityEditor.id ?? `custom-${Date.now().toString(36)}`;
    const nextProfile: PersonalityProfile = {
      id,
      name: name.slice(0, 40),
      instructions: personalityEditor.instructions.trim(),
      avatarDataUrl: personalityEditor.avatarDataUrl,
      builtIn: personalityEditor.builtIn,
    };
    const profiles = settings.personalityProfiles.some((profile) => profile.id === id)
      ? settings.personalityProfiles.map((profile) => (profile.id === id ? nextProfile : profile))
      : [...settings.personalityProfiles, nextProfile];
    const next = {
      ...settings,
      activePersonalityId: id,
      personalityProfiles: profiles,
    };
    applyPersonalitySettings(next);
    setPersonalityEditor(null);
  };

  const deletePersonality = (id: string) => {
    const profile = settings.personalityProfiles.find((item) => item.id === id);
    if (!profile || profile.builtIn) return;
    if (!window.confirm(`Delete personality profile "${profile.name}"?`)) return;
    const profiles = settings.personalityProfiles.filter((item) => item.id !== id);
    const next = {
      ...settings,
      activePersonalityId: settings.activePersonalityId === id ? DEFAULT_PERSONALITY_ID : settings.activePersonalityId,
      personalityProfiles: profiles,
    };
    applyPersonalitySettings(next);
    setPersonalityEditor(null);
  };

  const handleAvatarUpload = (file: File | undefined) => {
    if (!file) return;
    if (!AVATAR_IMAGE_TYPES.has(file.type)) {
      alert("Use a PNG, JPEG, WebP, or GIF avatar image.");
      return;
    }
    if (file.size > 700_000) {
      alert("Avatar image is too large. Use an image under 700 KB.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : undefined;
      if (result) {
        setPersonalityEditor((draftProfile) =>
          draftProfile ? { ...draftProfile, avatarDataUrl: result } : draftProfile,
        );
      }
    };
    reader.readAsDataURL(file);
  };

  // ── Render ────────────────────────────────────────────────────────────────

  const cpuClass = sysStats
    ? sysStats.cpuPercent > 85 ? "hot" : sysStats.cpuPercent > 60 ? "warm" : ""
    : "";
  const ramPct = sysStats ? sysStats.ramUsedGb / sysStats.ramTotalGb : 0;
  const ramClass = ramPct > 0.88 ? "hot" : ramPct > 0.70 ? "warm" : "";

  /** The open chat laid out side by side, when it asks two models. */
  const splitView = activeConversation?.split ? splitTurns(activeConversation) : null;

  /**
   * What Delete removes. A chat asking two holds the second model's answers
   * too; its questions are the first side's, so they are counted once.
   */
  const deleteCount = confirmDelete
    ? confirmDelete.messages.length + (confirmDelete.split?.messages.filter((m) => m.role !== "user").length ?? 0)
    : 0;

  /**
   * Who an answer is from. A chat with one model shows the personality; one
   * asking two shows the models, since which model said it is the point.
   */
  const faceFor = (model: string): { name: string; family: AvatarFamily; src?: string } => (secondModel
    ? { name: getDisplayName(model), family: getAvatarFamily(model) }
    : { name: assistantDisplayName, family: getAvatarFamily(model), src: assistantAvatarSrc });

  const renderMessage = (msg: AppMessage, face: ReturnType<typeof faceFor>, folded = false) => (
    <div key={msg.id} className={`rm-message rm-message-${msg.role}${folded ? " rm-message-folded" : ""}`}>
      {msg.role === "assistant" && (
        <div className="rm-message-avatar">
          <BuddyAvatar family={face.family} customSrc={face.src} alt={face.name} size="sm" />
        </div>
      )}
      <div className={msg.fromRigMatch ? "rm-message-bubble rm-from-rigmatch" : "rm-message-bubble"}>
        <div className="rm-message-sender">
          {/* Attributed to RigMatch, not to the model. A note in the
              model's voice would be the app putting words in its
              mouth — the opposite of what this feature is for. */}
          {msg.fromRigMatch
            ? "RigMatch"
            : msg.role === "user" ? settings.userName : face.name}
        </div>
        {msg.role === "assistant" ? (
          <div
            className="rm-message-text rm-message-md"
            onClick={copyCodeBlock}
            // Replies saved before the stream was cut at turn markers.
            dangerouslySetInnerHTML={{ __html: renderMarkdown(cutAtTurnMarker(msg.content).text) }}
          />
        ) : (
          <div className="rm-message-text">{msg.content}</div>
        )}
        {/* What was sent with this turn. The bytes are gone after a
            restart by design, so the name is what remains. */}
        {msg.attachmentName && (
          <div className="rm-attach-sent">
            {msg.images?.length ? "Sent" : "Sent earlier"}: {msg.attachmentName}
          </div>
        )}
        {msg.imagePath && (
          <GeneratedImage
            path={msg.imagePath}
            jobId={msg.imageJobId}
            bytes={msg.imageJobId ? imageBytes[msg.imageJobId] : undefined}
            onLoaded={(id, dataUrl) => setImageBytes((prev) => ({ ...prev, [id]: dataUrl }))}
          />
        )}
        <div className="rm-message-time">
          {new Date(msg.ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
          {msg.role === "assistant" && speedText(msg.tokensPerSecond) && (
            <span title="How fast this reply was written, as timed by Ollama. Loading the model and reading your message are not counted.">
              {speedText(msg.tokensPerSecond)}
            </span>
          )}
          {/* Always shown, not on hover: drag-selecting an answer
              picked up the names and times around it. */}
          {msg.role === "assistant" && !msg.fromRigMatch && (
            <button type="button" className="rm-copy-btn" onClick={() => copyAnswer(msg)}>
              {copiedId === msg.id ? "Copied" : "Copy"}
            </button>
          )}
          {/* Nothing is remembered unless it is asked for. Shown on
              hover so it does not clutter every message. */}
          <button
            type="button"
            className="rm-remember-btn"
            title="Remember this across all conversations"
            onClick={() => rememberText(msg.content)}
          >
            Remember
          </button>
        </div>
      </div>
    </div>
  );

  /** An answer on its way. While the model is still loading or thinking, it says so. */
  const renderTyping = (face: ReturnType<typeof faceFor>, waitingOn: Waiting | null) => (
    <div className="rm-message rm-message-assistant">
      <div className="rm-message-avatar">
        <BuddyAvatar family={face.family} customSrc={face.src} alt={face.name} isTyping size="sm" />
      </div>
      <div className="rm-message-bubble">
        {waitingOn && (
          <p className="rm-loading-note" role="status">
            {waitingOn === "loading"
              ? <>Loading {secondModel ? face.name : activeBuddyObj?.displayName}… the first answer takes longer.</>
              : <>{secondModel ? face.name : activeBuddyObj?.displayName} is thinking. The answer comes after.</>}
          </p>
        )}
        <div className="rm-typing-dots">
          <span />
          <span />
          <span />
        </div>
      </div>
    </div>
  );

  return (
    <div className="rm-app" data-stage={settings.stage} data-chat-light={settings.theme === "light" ? "" : undefined}>

      {/* ── Header ─────────────────────────────────────────────────────
          The window is frameless, so this is also the title bar: drag it to
          move the window, and the last two buttons minimize and close. */}
      <header className="rm-header" data-tauri-drag-region>
        <span className="rm-header-title" data-tauri-drag-region>RigMatch Chat</span>
        {settings.showSystemMonitor && sysStats && (
          <span className="rm-header-stats" data-tauri-drag-region>
            <span className={cpuClass}>CPU {Math.round(sysStats.cpuPercent)}%</span>
            {" · "}
            <span className={ramClass}>RAM {sysStats.ramUsedGb.toFixed(1)} / {Math.round(sysStats.ramTotalGb)} GB</span>
            {vramUsedGb !== null && <>{" · "}<span title="Video memory used by loaded Ollama models">VRAM {vramUsedGb.toFixed(1)} GB</span></>}
          </span>
        )}
        <span className="rm-header-spacer" data-tauri-drag-region />
        <label className="rm-header-stage">
          <span className="rm-sr-only">Stage colors</span>
          <select value={settings.stage} onChange={(event) => updateNow({ stage: event.target.value as StageId })}>
            {STAGES.map((stage) => <option key={stage.id} value={stage.id}>{stage.label}</option>)}
          </select>
        </label>
        <button
          type="button"
          className="rm-btn rm-btn-line rm-btn-sm"
          aria-pressed={settings.theme === "light"}
          onClick={() => updateNow({ theme: settings.theme === "light" ? "dark" : "light" })}
        >
          {settings.theme === "light" ? "Dark mode" : "Light mode"}
        </button>
        <button
          type="button"
          className="rm-btn rm-btn-line rm-btn-sm"
          onClick={() => {
            setBackNote(null);
            void invoke("open_rigmatch_ai").catch((error) => setBackNote(String(error)));
          }}
        >
          Back to RigMatch
        </button>
        <span className="rm-window-controls">
          <button
            type="button"
            className="rm-window-btn"
            onClick={() => getCurrentWindow().minimize()}
            aria-label="Minimize"
          >−</button>
          <button
            type="button"
            className="rm-window-btn close"
            // Land anything still inside the coalescing window before the
            // webview goes away — memory too, or an edit made just before
            // closing was lost.
            onClick={() => {
              void Promise.all([writerRef.current?.flush(), memoryWriterRef.current?.flush()])
                .finally(() => getCurrentWindow().close());
            }}
            aria-label="Close"
          >×</button>
        </span>
      </header>
      <div className="rm-stripe" aria-hidden="true" />

      {/* The summary is shown before it is used. A poor one quietly degrades
          every later reply, and the person who had the conversation is the only
          one who can judge it. */}
      {compactPlan && (
        <div className="rm-modal-backdrop" role="presentation" onClick={() => setCompactPlan(null)}>
          <div
            className="rm-modal rm-modal-wide"
            role="dialog"
            aria-modal="true"
            aria-label="Free up room"
            onClick={(e) => e.stopPropagation()}
          >
            <strong>Here is what it kept</strong>
            <p>
              The first {compactPlan.upTo} message{compactPlan.upTo === 1 ? "" : "s"} summarized into these notes
              {compactPlan.by.borrowed
                ? ` by ${getDisplayName(compactPlan.by.model)}, which scores higher on your rig than the model you are chatting with`
                : ""}
              . The last {KEEP_RECENT_MESSAGES} stay exactly as they are, and nothing is deleted — the whole
              conversation stays on screen either way.
            </p>
            <textarea
              className="rm-compact-summary"
              value={compactPlan.summary}
              onChange={(e) => setCompactPlan((plan) => (plan ? { ...plan, summary: e.target.value } : plan))}
              rows={9}
            />
            <div className="rm-modal-actions">
              <button type="button" className="rm-btn-sm" onClick={() => setCompactPlan(null)}>Cancel</button>
              <button type="button" className="rm-btn-sm" onClick={branchFromCompaction}>
                Continue in a new chat
              </button>
              <button type="button" className="rm-btn-sm rm-btn-primary" onClick={applyCompaction}>
                Compact this chat
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Where to go when chatting is not enough: Odysseus, a separate
          open-source workspace that can use the same Ollama. Described and
          linked, never bundled or copied; it is AGPL and a server you install. */}
      {deeperOpen && (
        <div
          className="rm-modal-backdrop"
          role="presentation"
          onClick={() => setDeeperOpen(false)}
          onKeyDown={(e) => { if (e.key === "Escape") setDeeperOpen(false); }}
        >
          <div
            className="rm-modal rm-modal-wide rm-deeper"
            role="dialog"
            aria-modal="true"
            aria-labelledby="rm-deeper-title"
            onClick={(e) => e.stopPropagation()}
          >
            <strong id="rm-deeper-title">Want to go deeper?</strong>
            <p>
              RigMatch Chat is for talking to your models. <b>Odysseus</b> is a free, open-source AI workspace
              that does much more with the same ones:
            </p>
            <ul className="rm-deeper-list">
              <li>Agents that use tools: your files, the shell, web search</li>
              <li>Research across the web, written up with its sources</li>
              <li>A document editor with AI edits</li>
              <li>Email, notes, tasks and a calendar it can help with</li>
              <li>Side-by-side model comparisons</li>
            </ul>
            <p>
              It runs on your own computer and can use the models you already have in Ollama
              {deeperModel ? <>, including <b>{getDisplayName(deeperModel)}</b></> : null}. Setting it up takes
              Docker or Python, so it is a bigger step than RigMatch.
            </p>
            {odysseusUp ? (
              <p className="rm-deeper-found">
                Odysseus is running on this PC. If {deeperModel ? getDisplayName(deeperModel) : "your model"} is not
                in its model list yet, add your Ollama in its Settings: <code>http://localhost:11434/v1</code>
              </p>
            ) : (
              <ol className="rm-deeper-steps">
                <li>Install Odysseus with the setup guide on its site.</li>
                <li>
                  In Odysseus's Settings, add your Ollama: <code>http://localhost:11434/v1</code>
                  {" "}(a Docker install uses a different address; the guide has it).
                </li>
                <li>Pick {deeperModel ? getDisplayName(deeperModel) : "a model"} and start a chat.</li>
              </ol>
            )}
            <p className="rm-deeper-note">Odysseus is a separate project. RigMatch is not affiliated with it.</p>
            <div className="rm-modal-actions">
              <button type="button" className="rm-btn-sm" onClick={() => setDeeperOpen(false)}>Close</button>
              <button
                ref={deeperActionRef}
                type="button"
                className="rm-btn-sm rm-btn-primary"
                onClick={() => void invoke("open_odysseus", { local: odysseusUp }).catch(() => undefined)}
              >
                {odysseusUp ? "Open Odysseus" : "Visit Odysseus"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Deleting a conversation cannot be undone and there is no bin to
          recover it from, so it gets asked about by name. */}
      {confirmDelete && (
        <div className="rm-modal-backdrop" role="presentation" onClick={() => setConfirmDelete(null)}>
          <div
            className="rm-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Delete conversation"
            onClick={(e) => e.stopPropagation()}
          >
            <strong>Delete “{confirmDelete.title}”?</strong>
            <p>
              {deleteCount} message{deleteCount === 1 ? "" : "s"} with {getDisplayName(confirmDelete.modelName)}
              {confirmDelete.split ? ` and ${getDisplayName(confirmDelete.split.modelName)}` : ""}. This cannot be undone.
            </p>
            <div className="rm-modal-actions">
              <button type="button" className="rm-btn-sm" onClick={() => setConfirmDelete(null)}>Cancel</button>
              <button
                type="button"
                className="rm-btn-sm rm-btn-danger"
                onClick={() => { deleteConversation(confirmDelete.id); setConfirmDelete(null); }}
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Saving failing is worth saying out loud — the alternative is a chat
          that looks fine and is gone at the next launch. It used to crash the
          app instead, which at least you noticed. */}
      {backNote && (
        <div className="rm-persist-warning" role="status">
          {backNote}{" "}
          <button type="button" className="rm-btn rm-btn-link" onClick={() => setBackNote(null)}>Dismiss</button>
        </div>
      )}
      {persistError && (
        <div className="rm-persist-warning" role="status">
          Your conversations are not being saved right now — {persistError}. Everything on screen is
          still here until you close the app.
        </div>
      )}
      {/* A file that is there but could not be read is left exactly as it is,
          and nothing is saved over it until the user says to. It used to be
          read as empty, and the first save replaced it. */}
      {(["conversations", "memories"] as const).map((store) => {
        const unreadable = unreadableStores[store];
        if (!unreadable) return null;
        const what = store === "conversations" ? "conversations" : "memory";
        return (
          <div key={store} className="rm-persist-warning" role="status">
            Your saved {what} could not be opened: {unreadable.reason}. The file is left as it is
            {unreadable.copy ? `, with a copy at ${unreadable.copy}` : ""}, and nothing new is saved over it.
            {unreadable.copy && (
              <>
                {" "}
                <button type="button" className="rm-btn-sm" onClick={() => startFresh(store)}>
                  {store === "conversations" ? "Start a new history" : "Start a new memory"}
                </button>
              </>
            )}
          </div>
        );
      })}

      <div className="rm-content">
      {/* ── Buddy List ─────────────────────────────────────────────── */}
      {sidebarOpen && <div className="rm-sidebar-scrim" role="presentation" onClick={() => setSidebarOpen(false)} />}
      <aside className={sidebarOpen ? "rm-buddy-panel open" : "rm-buddy-panel"}>
        <div className="rm-buddy-panel-header">
          <h2>Chats</h2>
          <button
            type="button"
            className="rm-btn rm-btn-line rm-btn-sm"
            onClick={() => {
              const target = activeBuddyObj?.modelName ?? visibleBuddies[0]?.modelName;
              if (target) { startNewConversation(target); setSidebarOpen(false); }
            }}
            disabled={!activeBuddyObj && visibleBuddies.length === 0}
          >
            New chat
          </button>
        </div>

        {connectionStatus !== "connected" && (
          <div className="rm-status-bar" role="status">
            <span>{connectionStatus === "checking" ? "Connecting to Ollama…" : "Ollama isn't answering. Start it, then reconnect."}</span>
            {connectionStatus === "disconnected" && (
              <button type="button" className="rm-btn rm-btn-link" onClick={() => void refresh()}>Reconnect</button>
            )}
          </div>
        )}

        {/*
          Someone opening this window and wanting a picture had no way to learn
          that no model in the list below can make one — the only clue was a
          tooltip on a button by the message box, and a tooltip nobody hovers
          teaches nobody. Making pictures is ComfyUI's job, reached through
          RigMatch; the models here write, and some of them look and listen.
          Said once, in the open, rather than left to be discovered.
        */}
        {/*
          A question with buttons, not a paragraph.

          This started as a written explanation of what the chat could do, which
          was accurate, ignored, and — in the words of the person who asked for
          it — super ugly. Nobody reads a wall of text in a sidebar; they arrive
          wanting to do a thing. So the capabilities became the filter, and the
          filter asks the question directly.

          "Make a picture" is the reason this exists. It is the one answer that
          is not an Ollama model, and the list below says so in its own words
          rather than leaving the absence to be puzzled over.
        */}
        <div className="rm-doing">
          <p id="rm-doing-label">What do you want to do?</p>
          <div className="rm-doing-chips" role="group" aria-labelledby="rm-doing-label">
            {([
              ["all", "Anything"],
              ["text", "Write"],
              ["code", "Code"],
              ["vision", "Read a picture"],
              ["audio", "Listen to audio"],
              ["image", "Make a picture"],
              ["video", "Make a video"],
              ["sound", "Make audio"],
            ] as const).map(([id, label]) => (
              <button
                key={id}
                type="button"
                aria-pressed={capabilityFilter === id}
                className="rm-chip"
                onClick={() => setCapabilityFilter(id)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        {connectionStatus === "connected" && !makerKind && (
          <p className="rm-buddy-count" title={ollamaVersion ? `Through Ollama ${ollamaVersion}` : undefined}>
            {capabilityFilter === "all" ? "Every model you can chat with" : "Models that can do this"}
            {" · "}{visibleBuddies.length} model{visibleBuddies.length === 1 ? "" : "s"}
          </p>
        )}
        <div className="rm-buddy-list">
          {/*
            The picture-maker, listed where someone looks for it.

            It is not an Ollama model and cannot be chatted with, so it is not a
            buddy — but "not a buddy" was being expressed by simply not being
            anywhere, and a person with SDXL Turbo installed read that absence as
            the app failing to see it. Twice. It belongs in the list, saying what
            it is.
          */}
          {makerKind && (
            <button
              type="button"
              className={[
                "rm-maker",
                makerStatus(makerKind).ready ? "ready" : "",
                activeBuddy === STUDIOS[makerKind].id ? "active" : "",
              ].filter(Boolean).join(" ")}
              // Telling someone the maker is ready and giving them nowhere to
              // use it is the same shape of failure as not listing it at all.
              // Selecting it opens a workspace, the way selecting a buddy opens
              // a conversation.
              onClick={() => { setActiveBuddy(STUDIOS[makerKind].id); setActiveConversationId(null); }}
              aria-pressed={activeBuddy === STUDIOS[makerKind].id}
            >
              <span className="rm-maker-head">
                <span className="rm-maker-kind">{STUDIOS[makerKind].title}</span>
                <span className={makerStatus(makerKind).ready ? "rm-maker-state on" : "rm-maker-state off"}>
                  {makerStatus(makerKind).ready ? "Ready" : "Not ready"}
                </span>
              </span>
              <strong>
                {makerStatus(makerKind).ready && makerStatus(makerKind).model
                  ? makerStatus(makerKind).model
                  : STUDIOS[makerKind].missing}
              </strong>
              <span className="rm-maker-note">
                {makerStatus(makerKind).ready
                  ? `Not a chat model. Open it and describe ${STUDIOS[makerKind].ask} you want.`
                    + (makerKind === "video" && makerStatus("video").seconds ? ` A clip takes ${aboutHowLong(makerStatus("video").seconds!)} on this PC.` : "")
                    + (makerKind === "audio" ? " Each one is 30 seconds long." : "")
                  : STUDIOS[makerKind].notReady}
              </span>
            </button>
          )}
          {!makerKind && visibleBuddies.length === 0 && connectionStatus === "connected" && (
            <div className="rm-buddy-empty">
              {/*
                Three different reasons the list can be empty, and they used to
                share one message. Filtering to "Read a picture" in the first
                seconds after opening showed "No models visible — check Settings
                to unhide models, or download one", while three models that
                could read pictures sat installed and unhidden. RigMatch simply
                had not sent the capability list yet. Confidently wrong, and
                about the one thing the filter exists to answer.
              */}
              {capabilityFilter !== "all" && Object.keys(rigCapabilities).length === 0 ? (
                <>
                  <p>Waiting for RigMatch.</p>
                  <p>
                    It says what each model can do, and has not answered yet. If <strong>RigMatch</strong> is
                    not running, start it — or choose <strong>Anything</strong> to see every model meanwhile.
                  </p>
                </>
              ) : capabilityFilter !== "all" ? (
                <>
                  <p>No model here can do that.</p>
                  <p>
                    None of your installed models {capabilityFilter === "vision"
                      ? "can read pictures"
                      : capabilityFilter === "audio"
                        ? "can listen to audio"
                        : "can write"}. Open <strong>RigMatch</strong> to find one that can.
                  </p>
                </>
              ) : (
                <>
                  <p>No models visible.</p>
                  <p>Check Settings to unhide models, or open <strong>RigMatch</strong> to download one.</p>
                </>
              )}
            </div>
          )}
          {visibleBuddies.map((buddy) => {
            const threads = conversationsForModel(conversations, buddy.modelName);
            const isActive = buddy.modelName === activeBuddy;
            const isTyping = Object.values(streaming).includes(buddy.modelName);
            const score = rigScores[buddy.modelName];
            const isChosen = buddy.modelName === chosenModel;
            const isExpanded = expandedModels.has(buddy.modelName);
            return (
              <div key={buddy.modelName} className="rm-buddy-group">
              <button
                type="button"
                className={`rm-buddy-item${isActive ? " active" : ""}`}
                aria-expanded={isExpanded}
                onClick={() => { openModel(buddy.modelName); setSidebarOpen(false); }}
                onDoubleClick={() => setProfileModal(buddy)}
              >
                <div className="rm-buddy-avatar-wrap">
                  <BuddyAvatar family={buddy.avatarFamily} isTyping={isTyping} />
                </div>
                <div className="rm-buddy-info">
                  <span className="rm-buddy-name">{buddy.displayName}</span>
                  {/* The Match from RigMatch when it has one, otherwise the size
                      and that it has not been scored. Words, not medals. */}
                  <span className="rm-buddy-score-line">
                    {score && score.grade != null
                      ? <>Match <b>{score.total}</b> · {score.grade}</>
                      : <>{buddy.sizeGb} GB · not scored yet</>}
                    {score && score.fit < 40 ? <span className="rm-out-of-league" title="Low hardware fit score from RigMatch"> · may be slow here</span> : null}
                    {(rigCapabilities[buddy.modelName] ?? []).includes("vision") && <span title="Can look at pictures you send it"> · reads pictures</span>}
                    {(rigCapabilities[buddy.modelName] ?? []).includes("audio") && <span title="Can listen to a recording you send it"> · listens</span>}
                  </span>
                  {pickUse && buddy.modelName === pickedModel && (
                    <span className="rm-pick-line">{PICK_LABEL[pickUse]}</span>
                  )}
                  {isTyping && <span className="rm-buddy-last">typing…</span>}
                </div>
                {isChosen && <span className="rm-top-match" title="Your Top Match from RigMatch">Top Match</span>}
              </button>

              {/* The subjects under this model. Folded away until the model is
                  opened, so a long list of models stays scannable. */}
              {isExpanded && (
                <div className="rm-thread-list">
                  {threads.map((thread) => (
                    <div
                      key={thread.id}
                      className={`rm-thread-item${thread.id === activeConversation?.id ? " active" : ""}`}
                    >
                      {renamingId === thread.id ? (
                        <input
                          className="rm-thread-rename"
                          defaultValue={thread.title}
                          autoFocus
                          onBlur={(e) => renameConversation(thread.id, e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") renameConversation(thread.id, e.currentTarget.value);
                            // Cancels the rename only, not the chat list around it.
                            if (e.key === "Escape") { e.stopPropagation(); setRenamingId(null); }
                          }}
                        />
                      ) : (
                        <>
                          <button
                            type="button"
                            className="rm-thread-open"
                            onClick={() => { setActiveBuddy(buddy.modelName); setActiveConversationId(thread.id); setSidebarOpen(false); }}
                            onDoubleClick={() => setRenamingId(thread.id)}
                            title={`${thread.title} — double-click to rename`}
                          >
                            <span className="rm-thread-title">{thread.title}</span>
                            <span className="rm-thread-meta">
                              {formatWhen(thread.updatedAt)}
                              {thread.split ? ` · with ${getDisplayName(thread.split.modelName)}` : ""}
                            </span>
                          </button>
                          <button
                            type="button"
                            className="rm-thread-delete"
                            title="Delete this conversation"
                            aria-label={`Delete conversation ${thread.title}`}
                            onClick={() => setConfirmDelete(thread)}
                          >Delete</button>
                        </>
                      )}
                    </div>
                  ))}
                  <button
                    type="button"
                    className="rm-thread-new"
                    onClick={() => startNewConversation(buddy.modelName)}
                  >
                    New chat
                  </button>
                </div>
              )}
              </div>
            );
          })}
        </div>

        <div className="rm-buddy-panel-footer">
          <p>Everything stays on this computer.</p>
          <div className="rm-footer-links">
            <button type="button" className="rm-btn rm-btn-link" onClick={openSettings}>Settings</button>
            <button type="button" className="rm-btn rm-btn-link rm-deeper-btn" onClick={openDeeper}>Want to go deeper?</button>
            <button
              type="button"
              className="rm-btn rm-btn-link"
              title="RigMatch is donationware: every feature is free"
              // window.open has no handler in Chat's window, so it did nothing.
              onClick={() => void invoke("open_link", { url: "https://buymeacoffee.com/daveeuson" }).catch(() => undefined)}
            >
              Donate
            </button>
          </div>
        </div>
      </aside>

      {/* ── Chat Panel ─────────────────────────────────────────────── */}
      <main className="rm-chat-panel">
        {activeBuddyObj ? (
          <>
            <div className="rm-chat-header">
              {/* The sidebar is an overlay on a narrow window. */}
              <button type="button" className="rm-btn rm-btn-line rm-btn-sm rm-chats-btn" onClick={() => setSidebarOpen(true)}>
                Chats
              </button>
              <BuddyAvatar
                family={activeBuddyObj.avatarFamily}
                customSrc={assistantAvatarSrc}
                alt={assistantDisplayName}
                isTyping={typingModel === activeBuddy}
                size="sm"
              />
              <div className="rm-chat-header-info">
                <h1>{activeConversation && activeConversation.messages.length > 0 ? activeConversation.title : "New chat"}</h1>
                <span className="rm-chat-header-sub">
                  <span title={`${secondModel ? `${activeBuddyObj.modelName} and ${secondModel}` : activeBuddyObj.modelName} through Ollama`}>
                    {secondModel
                      ? `${activeBuddyObj.displayName} and ${getDisplayName(secondModel)}${connectionStatus !== "connected" ? " · offline" : ""}`
                      : typingModel === activeBuddy
                        ? waitingHere("main") === "loading" ? `Loading ${activeBuddyObj.displayName}…` : `${activeBuddyObj.displayName} is ${waitingHere("main") ?? "typing"}…`
                        : connectionStatus !== "connected" ? `${activeBuddyObj.displayName} · offline` : activeBuddyObj.displayName}
                  </span>
                  {" · "}
                  <label className="rm-personality-select-wrap">
                    personality
                    <select
                      className="rm-personality-select"
                      value={activePersonality?.id ?? settings.activePersonalityId}
                      onChange={(event) => selectPersonality(event.target.value)}
                    >
                      {settings.personalityProfiles.map((profile) => (
                        <option key={profile.id} value={profile.id}>{profile.name}</option>
                      ))}
                    </select>
                  </label>
                </span>
              </div>
              {/* For a chat with one model. Two models each hold their own
                  memory of a chat asking two, and one gauge cannot show both. */}
              {!secondModel && <ContextMeter usage={contextUsage} info={activeContextInfo} limit={activeContextLimit} />}
              <div className="rm-more" ref={moreRef}>
                <button
                  type="button"
                  className="rm-btn rm-btn-line rm-btn-sm"
                  aria-haspopup="menu"
                  aria-expanded={moreOpen}
                  onClick={() => setMoreOpen((open) => !open)}
                >
                  <Icon name="more" size={16} />
                  More
                </button>
                {moreOpen && (
                  <div className="rm-more-menu" role="menu">
                    {!secondModel && (
                      <button
                        type="button"
                        role="menuitem"
                        disabled={busyHere || secondChoices.length === 0}
                        onClick={() => { setMoreOpen(false); setSecondChoice(""); setPickingSecond(true); }}
                      >
                        <strong>Ask a second model too</strong>
                        <span>{secondChoices.length === 0 ? "No other model installed" : "Each message goes to both, answers side by side"}</span>
                      </button>
                    )}
                    {/* Tests this model can take: reading and listening only
                        for a model that reports it can see or hear. */}
                    {CHAT_TESTS
                      .filter((test) => (test.id !== "reading" || (rigCapabilities[activeBuddyObj.modelName] ?? []).includes("vision"))
                        && (test.id !== "listening" || (rigCapabilities[activeBuddyObj.modelName] ?? []).includes("audio")))
                      .map((test) => (
                        <button
                          key={test.id}
                          type="button"
                          role="menuitem"
                          disabled={typingModel === activeBuddy}
                          onClick={() => { setMoreOpen(false); void testModel(test.id, activeBuddyObj.modelName); }}
                        >
                          <strong>Test {test.label}</strong>
                          <span>{TEST_NOTES[test.id]}</span>
                        </button>
                      ))}
                    <button type="button" role="menuitem" onClick={() => { setMoreOpen(false); setMemoryOpen(true); }}>
                      <strong>What it remembers</strong>
                      <span>{memories.length} saved</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => { setMoreOpen(false); if (activePersonality) openEditPersonality(activePersonality); }}
                    >
                      <strong>Edit this personality</strong>
                      <span>{activePersonality?.name ?? "RigMatch Buddy"}</span>
                    </button>
                    <button type="button" role="menuitem" onClick={() => { setMoreOpen(false); openNewPersonality(); }}>
                      <strong>New personality</strong>
                      <span>Name, picture and how it talks</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="danger"
                      disabled={!activeConversation}
                      onClick={() => { setMoreOpen(false); if (activeConversation) setConfirmDelete(activeConversation); }}
                    >
                      <strong>Delete this chat</strong>
                      <span>{activeConversation ? activeConversation.title : "Nothing to delete"}</span>
                    </button>
                  </div>
                )}
              </div>
            </div>

            {testNote && <p className="rm-test-note">{testNote}</p>}

            {/* Choosing the second model. The models RigMatch scored best on
                this PC come first, so a show's winner and runner-up are the
                first two to pick from. Nothing happens until Add: an arrow key
                in the list changes the choice, it does not commit to it. */}
            {pickingSecond && !secondModel && (
              <div className="rm-split-pick">
                <label>
                  Also ask
                  <select
                    value={chosenSecond}
                    autoFocus
                    onChange={(event) => setSecondChoice(event.target.value)}
                  >
                    {secondChoices.map((buddy) => (
                      <option key={buddy.modelName} value={buddy.modelName}>
                        {buddy.displayName} · {rigScores[buddy.modelName] ? `Match ${rigScores[buddy.modelName].total}` : `${buddy.sizeGb} GB`}
                      </option>
                    ))}
                  </select>
                </label>
                {/* A chat cannot gain a second side mid-answer. Add used to do
                    nothing then, with no word why. */}
                {busyHere && <span id="rm-split-wait" className="rm-split-wait">Once this answer finishes</span>}
                <button
                  type="button"
                  className="rm-btn-sm"
                  onClick={() => askSecondModel(chosenSecond)}
                  disabled={busyHere}
                  aria-describedby={busyHere ? "rm-split-wait" : undefined}
                >
                  Add
                </button>
                <button
                  type="button"
                  className="rm-btn-sm"
                  onClick={() => { setPickingSecond(false); composeRef.current?.focus(); }}
                >
                  Cancel
                </button>
              </div>
            )}
            {/* Said once and put away: on a short window it took a third of
                the height for as long as the chat was open. */}
            {splitFitNote && (
              <div className="rm-compact-bar" role="note">
                <span>{splitFitNote.text}</span>
                <button
                  type="button"
                  className="rm-btn-sm"
                  onClick={() => setDismissedFitNotes((prev) => new Set(prev).add(splitFitNote.key))}
                >
                  Dismiss
                </button>
              </div>
            )}

            {/* Offered before the limit, not after: past it Ollama has already
                started dropping the oldest turns on its own. Not in a chat
                asking two: summarizing one side would leave the other as it is. */}
            {contextUsage.nearLimit && canCompact && !compactPlan && !secondModel && (
              <div className={`rm-compact-bar${contextUsage.willTruncate ? " urgent" : ""}`}>
                <span>
                  {contextUsage.willTruncate
                    ? "This chat has outgrown what the model can hold. The oldest messages are being left out of its memory."
                    : "This chat is filling up the model's memory."}
                </span>
                <button type="button" className="rm-btn-sm" onClick={() => void runCompaction()} disabled={compacting}>
                  {compacting ? "Summarizing…" : "Free up room"}
                </button>
              </div>
            )}
            {compactError && (
              <div className="rm-compact-bar urgent">
                <span>Could not summarize: {compactError}</span>
                <button type="button" className="rm-btn-sm" onClick={() => setCompactError(null)}>Dismiss</button>
              </div>
            )}

            <div className="rm-transcript" ref={transcriptRef}>
              {activeMessages.length === 0 && !secondModel && (
                <div className="rm-transcript-empty">
                  <BuddyAvatar
                    family={activeBuddyObj.avatarFamily}
                    customSrc={assistantAvatarSrc}
                    alt={assistantDisplayName}
                    size="lg"
                  />
                  <p className="rm-transcript-hello">Say hello. I’m told it’s the hardest part.</p>
                  <p className="rm-transcript-hint">
                    {activePersonality?.name ?? "RigMatch Buddy"} on {activeBuddyObj.displayName}. Change the personality
                    above. Nothing leaves this computer.
                  </p>
                </div>
              )}
              {/* A branched thread starts with everything it knows in the
                  summary and nothing above the line. */}
              {activeConversation?.summary && (activeConversation.summarizedCount ?? 0) === 0 && (
                <SummaryMarker conversation={activeConversation} />
              )}
              {(splitView ? splitView.shared : activeMessages).map((msg, index) => (
                <Fragment key={msg.id}>
                  {/* Where the model's memory actually begins. Without this the
                      transcript shows turns the model cannot see and gives no
                      sign of it — the original complaint, in a milder form. */}
                  {activeConversation?.summary && index === activeConversation.summarizedCount && (
                    <SummaryMarker conversation={activeConversation} />
                  )}
                  {renderMessage(msg, faceFor(activeBuddyObj.modelName), Boolean(activeConversation?.summary) && index < (activeConversation?.summarizedCount ?? 0))}
                </Fragment>
              ))}
              {!splitView && typingModel === activeBuddy && renderTyping(faceFor(activeBuddyObj.modelName), waitingHere("main"))}

              {/* A chat asking two: each question once, then both answers
                  side by side, or one above the other in a narrow window.
                  Stop, Regenerate and Keep sit under the newest answers,
                  where the decision is made. */}
              {splitView && secondModel && (
                <>
                  {splitView.shared.length > 0 && (
                    <p className="rm-split-start" role="note">
                      <span className="rm-summary-rule" aria-hidden="true" />
                      <span>From here, {getDisplayName(secondModel)} answers too</span>
                      <span className="rm-summary-rule" aria-hidden="true" />
                    </p>
                  )}
                  {splitView.turns.length === 0 && (
                    <div className="rm-transcript-empty">
                      <p className="rm-transcript-hello">
                        Ask {activeBuddyObj.displayName} and {getDisplayName(secondModel)} at once.
                      </p>
                      <p className="rm-transcript-hint">
                        Each message goes to both, and their answers sit side by side. Keep the one you like
                        to carry on with it alone.
                      </p>
                      <button type="button" className="rm-btn rm-btn-line rm-btn-sm" onClick={() => keepOne("main")}>
                        Just {activeBuddyObj.displayName}
                      </button>
                    </div>
                  )}
                  {splitView.turns.map((turn, turnIndex) => {
                    const newest = turnIndex === splitView.turns.length - 1;
                    // The newest question's file, when only its name survived a restart.
                    const missing = newest ? lostAttachment(turn.ask) : null;
                    return (
                      <Fragment key={turn.ask?.id ?? `turn-${turnIndex}`}>
                        {turn.ask && renderMessage(turn.ask, faceFor(activeBuddyObj.modelName))}
                        <div className="rm-split-row">
                          {(["main", "split"] as const).map((column) => {
                            const model = column === "main" ? activeBuddyObj.modelName : secondModel;
                            const other = column === "main" ? secondModel : activeBuddyObj.modelName;
                            const replies = turn[column];
                            // This chat's own stream on this side, never another
                            // chat's that happens to use the same model.
                            const answering = newest && answeringHere(column) !== null;
                            return (
                              <section key={column} className="rm-split-cell" aria-label={`${getDisplayName(model)}'s answer`}>
                                {replies.map((msg) => renderMessage(msg, faceFor(model)))}
                                {answering && !replies.some((m) => m.role === "assistant" && !m.fromRigMatch)
                                  && renderTyping(faceFor(model), waitingHere(column))}
                                {newest && (
                                  <div className="rm-split-actions">
                                    {/* One button that is Stop while answering and
                                        Regenerate after, so focus stays on it
                                        through both, rather than falling to the page. */}
                                    <button
                                      type="button"
                                      onClick={() => {
                                        if (!answering) regenerate([column]);
                                        else if (activeConversation) stopColumns(activeConversation.id, [column]);
                                      }}
                                      title={answering ? `Stop ${getDisplayName(model)} and free the graphics card` : undefined}
                                      disabled={!answering && Boolean(missing)}
                                      aria-describedby={!answering && missing ? `rm-lost-${turn.ask?.id}` : undefined}
                                    >
                                      {answering ? "Stop" : "Regenerate"}
                                    </button>
                                    {!answering && (
                                      <button
                                        type="button"
                                        onClick={() => keepOne(column)}
                                        disabled={busyHere}
                                        title={`Carry on with ${getDisplayName(model)} alone. ${getDisplayName(other)}'s answers are saved as a chat of their own.`}
                                      >
                                        Keep this one
                                      </button>
                                    )}
                                  </div>
                                )}
                              </section>
                            );
                          })}
                        </div>
                        {missing && (
                          <p id={`rm-lost-${turn.ask?.id}`} className="rm-split-note">
                            {missing} is not kept once Chat closes, so this question cannot be asked again as it was.
                            Attach it again and send the question to ask both.
                          </p>
                        )}
                      </Fragment>
                    );
                  })}
                </>
              )}
            </div>

            {/*
              What this model can be handed, decided by what it reports rather
              than by what the file dialog happens to allow. RigMatch already
              publishes each model's capabilities over the bridge — the same
              data behind the sees and hears chips — so the button appears only
              for a model that can genuinely use an attachment, and offers only
              the kinds it can read.
            */}
            {(attachCapability || thinkers.length > 0) && (
              <div className="rm-attach-row">
                {attachCapability && (
                  <>
                    <input
                      ref={attachFileRef}
                      type="file"
                      accept={attachCapability.accept}
                      hidden
                      onChange={(event) => { void takeAttachment(event.target.files?.[0]); event.target.value = ""; }}
                    />
                    {attachment && !usableAttachment && (
                      <span className="rm-attach-dropped">
                        {attachment.name} is set aside — {secondModel ? "one of the two models" : activeBuddy} cannot read it. Pick a model that can, or choose another file.
                      </span>
                    )}
                    {usableAttachment ? (
                      <span className="rm-attach-chip">
                        {usableAttachment.kind === "audio" ? "Recording" : "Picture"}: {usableAttachment.name}
                        <button type="button" onClick={() => setAttachment(null)} aria-label="Remove attachment">×</button>
                      </span>
                    ) : (
                      <button
                        type="button"
                        className="rm-attach-btn"
                        onClick={() => attachFileRef.current?.click()}
                        title={attachCapability.title}
                      >
                        {attachCapability.label}
                      </button>
                    )}
                  </>
                )}
                {/* Here and not in the header, where the longer line shown
                    while a model thinks pushed it onto a row of its own. */}
                {thinkers.length > 0 && (
                  <label className="rm-thinking-switch" title={thinkingTitle}>
                    Thinking
                    <select
                      className="rm-personality-select"
                      value={thinkingOn ? "on" : "off"}
                      onChange={(event) => updateNow({
                        thinkingByModel: {
                          ...settings.thinkingByModel,
                          ...Object.fromEntries(thinkers.map(({ model }) => [model, event.target.value === "on"])),
                        },
                      })}
                    >
                      <option value="on">On</option>
                      <option value="off">{thinkers.every(({ info }) => !info.canStop) ? "Less" : "Off"}</option>
                    </select>
                  </label>
                )}
              </div>
            )}
            <div className="rm-compose">
              <textarea
                ref={composeRef}
                className="rm-compose-input"
                placeholder={secondModel ? `Message ${activeBuddyObj.displayName} and ${getDisplayName(secondModel)}` : `Message ${assistantDisplayName}`}
                aria-label={secondModel ? `Message ${activeBuddyObj.displayName} and ${getDisplayName(secondModel)}` : `Message ${assistantDisplayName}`}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={handleKeyDown}
                rows={1}
                /* Not disabled while a reply streams — there is no reason you
                   cannot write the next message while waiting for this one. */
              />
              {/* Only this chat's answers: another chat still answering
                  neither blocks sending here nor is stopped from here. */}
              {busyHere ? (
                <button
                  type="button"
                  className="rm-btn rm-btn-danger rm-stop-btn"
                  onClick={() => { stopGenerating(); composeRef.current?.focus(); }}
                  title={secondModel ? "Stop both answers and free the graphics card" : "Stop this reply and free the graphics card"}
                >
                  Stop
                </button>
              ) : (
                <>
                  {/* A chat asking two has no picture maker: a picture is not
                      something to ask two models for. Asking both again takes
                      its place. */}
                  {secondModel ? (
                    (splitView?.turns.length ?? 0) > 0 && (
                      <button
                        type="button"
                        className="rm-btn rm-btn-line"
                        // Stop takes this button's place, so focus moves to the box.
                        onClick={() => { regenerate(["main", "split"]); composeRef.current?.focus(); }}
                        // Said under the newest answers when its file is gone.
                        disabled={Boolean(lostAttachment(splitView?.turns[splitView.turns.length - 1]?.ask))}
                      >
                        Regenerate both
                      </button>
                    )
                  ) : (
                    <button
                      type="button"
                      className="rm-btn rm-btn-line rm-image-btn"
                      onClick={() => void generateImage()}
                      disabled={!draft.trim() || generatingImage}
                      title="Sends this to ComfyUI through RigMatch — not to the model above, which cannot make pictures"
                    >
                      <Icon name="picture" />
                      {generatingImage ? "Making…" : "Make a picture"}
                    </button>
                  )}
                  <button
                    type="button"
                    className="rm-btn rm-btn-gold rm-send-btn"
                    onClick={() => void sendMessage()}
                    disabled={!draft.trim()}
                  >
                    <Icon name="send" />
                    Send
                  </button>
                </>
              )}
            </div>
          </>
        ) : openStudio ? (
          /*
            A maker's workspace: pictures, clips or sounds.

            Deliberately not a chat. There is no model on the other side, so
            there is no reply to wait for and nothing to converse with — what
            you get back is a picture, a clip or a sound, or a reason there
            isn't one. Giving it a Send button and a message bubble would dress
            a one-way tool up as a conversation, which is the impersonation this
            app keeps refusing.
          */
          <>
            <div className="rm-studio-head">
              <div>
                <strong>{STUDIOS[openStudio].title}</strong>
                <em>
                  {makerStatus(openStudio).model
                    ? `${makerStatus(openStudio).model} through ComfyUI`
                    : STUDIOS[openStudio].missing}
                </em>
              </div>
              {/* The picture studio has no list to choose from — RigMatch picks the
                  checkpoint — so a button gated on a chosen model never appeared
                  there, and the one maker you cannot test from Chat was the one
                  most people try first. Falls back to the model this studio says
                  it is set to. */}
              {makerStatus(openStudio).ready && (chosenMaker(openStudio) || makerStatus(openStudio).model) && (
                <button
                  type="button"
                  className="rm-test-btn"
                  onClick={() => {
                    const chosen = chosenMaker(openStudio);
                    const model = chosen?.key ?? makerStatus(openStudio).model ?? "";
                    void testModel(openStudio, model, chosen?.name ?? model);
                  }}
                  disabled={Boolean(making)}
                  title="RigMatch times this model and scores what it makes"
                >
                  Test this model
                </button>
              )}
              {makerChoices(openStudio).length > 1 && (
                <label className="rm-maker-pick">
                  <span>Model</span>
                  <select
                    value={chosenMaker(openStudio)?.key ?? ""}
                    onChange={(event) => chooseMaker(openStudio, event.target.value)}
                    disabled={Boolean(making)}
                  >
                    {makerChoices(openStudio).map((choice) => (
                      <option key={choice.key} value={choice.key}>{describeChoice(choice)}</option>
                    ))}
                  </select>
                </label>
              )}
              <span className={makerStatus(openStudio).ready ? "rm-maker-state on" : "rm-maker-state off"}>
                {makerStatus(openStudio).ready ? "Ready" : "Not ready"}
              </span>
            </div>

            {testNote && <p className="rm-test-note">{testNote}</p>}

            <div className="rm-studio-body" ref={studioBodyRef}>
              {activeMessages.length === 0 && (
                <div className="rm-studio-blank">
                  <p>Describe {STUDIOS[openStudio].blank} and press <strong>{STUDIOS[openStudio].verb}</strong>.</p>
                  <p className="rm-studio-hint">
                    RigMatch makes it with ComfyUI on this computer. Nothing is uploaded, and
                    finished {STUDIOS[openStudio].plural} are saved to your {STUDIOS[openStudio].folder} folder.
                    {openStudio === "video" && makerStatus("video").seconds ? ` A clip takes ${aboutHowLong(makerStatus("video").seconds!)} here.` : ""}
                  </p>
                </div>
              )}
              {activeMessages.map((msg) => (
                <div key={msg.id} className={msg.role === "user" ? "rm-studio-ask" : "rm-studio-out"}>
                  {msg.role === "user" ? (
                    <span>{msg.content}</span>
                  ) : msg.imagePath ? (
                    <GeneratedImage
                      path={msg.imagePath}
                      jobId={msg.imageJobId}
                      bytes={msg.imageJobId ? imageBytes[msg.imageJobId] : undefined}
                      onLoaded={(id, dataUrl) => setImageBytes((prev) => ({ ...prev, [id]: dataUrl }))}
                    />
                  ) : (
                    <span className="rm-studio-status">{msg.content}</span>
                  )}
                </div>
              ))}
            </div>

            <div className="rm-compose">
              <textarea
                className="rm-compose-input"
                placeholder={makerStatus(openStudio).ready ? STUDIOS[openStudio].placeholder : `${STUDIOS[openStudio].missing}...`}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void makeWithRigMatch(openStudio); }
                }}
                rows={1}
              />
              {making?.kind === openStudio && making.jobId ? (
                <button
                  type="button"
                  className="rm-btn rm-btn-danger rm-stop-btn"
                  onClick={stopMaking}
                  title={`Stop this ${STUDIOS[openStudio].noun} and free the graphics card`}
                >
                  Stop
                </button>
              ) : (
                <button
                  type="button"
                  className="rm-btn rm-btn-gold rm-send-btn"
                  onClick={() => void makeWithRigMatch(openStudio)}
                  disabled={!draft.trim() || making !== null || !makerStatus(openStudio).ready}
                  title={makerStatus(openStudio).ready
                    ? "Runs through ComfyUI on this computer"
                    : STUDIOS[openStudio].notReady}
                >
                  {making?.kind === openStudio ? "Making…" : STUDIOS[openStudio].verb}
                </button>
              )}
            </div>
          </>
        ) : (
          <div className="rm-chat-empty">
            <div className="rm-chat-empty-inner">
              <button type="button" className="rm-btn rm-btn-line rm-btn-sm rm-chats-btn" onClick={() => setSidebarOpen(true)}>
                Chats
              </button>
              <strong>RigMatch Chat</strong>
              {connectionStatus === "disconnected" ? (
                <p>Ollama isn't running. Start it, then press Reconnect in the sidebar.</p>
              ) : connectionStatus === "checking" ? (
                <p>Connecting to Ollama…</p>
              ) : buddies.length === 0 ? (
                <p>
                  No models installed. Open <strong>RigMatch</strong> to download your first model.
                </p>
              ) : (
                <p>Pick a model on the left to start chatting.</p>
              )}
            </div>
          </div>
        )}
      </main>

      {/* What it remembers about you: sent at the start of every conversation,
          with every model, and only what you asked it to keep. */}
      {memoryOpen && (
        <aside className="rm-memory-panel" aria-labelledby="rm-memory-title">
          <div className="rm-memory-head">
            <h2 id="rm-memory-title">What it remembers</h2>
            <button type="button" className="rm-btn rm-btn-line rm-btn-sm" onClick={() => setMemoryOpen(false)}>Close</button>
          </div>
          <p className="rm-settings-hint">
            Sent at the start of every conversation, with every model. Nothing is added unless you ask: use
            Remember on any message, or write your own below.
            {memoryNote && memoryNote.omitted > 0 && (
              <> Only the {memoryNote.used} most recent fit; {memoryNote.omitted} are not being sent.</>
            )}
          </p>
          <div className="rm-memory-list">
            {memories.length === 0 && <p className="rm-memory-empty">Nothing yet.</p>}
            {memories.map((memory) => (
              <div key={memory.id} className={`rm-memory-row${memory.enabled ? "" : " off"}`}>
                <input
                  type="checkbox"
                  checked={memory.enabled}
                  aria-label={memory.enabled ? "Being sent. Uncheck to keep it without sending it." : "Kept, but not sent"}
                  onChange={(e) => setMemories((prev) => setMemoryEnabled(prev, memory.id, e.target.checked))}
                />
                <input
                  type="text"
                  className="rm-memory-text"
                  defaultValue={memory.text}
                  aria-label="What it remembers"
                  onBlur={(e) => setMemories((prev) => updateMemory(prev, memory.id, e.target.value))}
                />
                <button
                  type="button"
                  className="rm-btn rm-btn-link rm-memory-remove"
                  aria-label={`Forget: ${memory.text}`}
                  onClick={() => setMemories((prev) => removeMemory(prev, memory.id))}
                >Forget</button>
              </div>
            ))}
          </div>
          <div className="rm-memory-add">
            <input
              type="text"
              placeholder="Something it should always know about you…"
              aria-label="Something it should always know about you"
              value={memoryDraft}
              onChange={(e) => setMemoryDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== "Enter" || !memoryDraft.trim()) return;
                rememberText(memoryDraft);
                setMemoryDraft("");
              }}
            />
            <button
              type="button"
              className="rm-btn rm-btn-line rm-btn-sm"
              disabled={!memoryDraft.trim()}
              onClick={() => { rememberText(memoryDraft); setMemoryDraft(""); }}
            >Add</button>
          </div>
          {memories.length > 0 && (
            <button type="button" className="rm-btn rm-btn-link rm-memory-forget-all" onClick={() => setMemories([])}>
              Forget everything
            </button>
          )}
        </aside>
      )}
      </div>

      {/* ── Buddy Profile Modal ─────────────────────────────────────── */}
      {profileModal && (() => {
        const pb = profileModal;
        const score = rigScores[pb.modelName];
        const rank = modelRankings.get(pb.modelName);
        const isChosen = pb.modelName === chosenModel;
        return (
          <div className="rm-modal-backdrop" onClick={() => setProfileModal(null)}>
            <div className="rm-profile-modal" onClick={(e) => e.stopPropagation()}>
              <div className="rm-profile-header">
                <span className="rm-profile-aim-bar">
                  <span className="rm-profile-aim-dot" />
                  <span className="rm-profile-aim-dot" />
                  <span className="rm-profile-aim-dot" />
                  buddy info
                </span>
                <button type="button" className="rm-settings-close" onClick={() => setProfileModal(null)}>✕</button>
              </div>
              <div className="rm-profile-body">
                <BuddyAvatar family={pb.avatarFamily} size="lg" />
                <div className="rm-profile-name-row">
                  <strong className="rm-profile-name">{pb.displayName}</strong>
                  {isChosen && <span className="rm-top-match">Top Match</span>}
                  {rank !== undefined && !isChosen && <span className="rm-profile-rank">Ranked #{rank} here</span>}
                </div>
                <div className="rm-profile-model-id">{pb.modelName}</div>
                <div className="rm-profile-stats">
                  {score ? (
                    <>
                      <div className="rm-profile-stat">
                        <span>Match Score</span>
                        <strong className={`rm-score-inline rm-score-${String(score.grade ?? '').replace('+','plus').replace('-','minus')}`}>{score.total} · {score.grade}</strong>
                      </div>
                      <div className="rm-profile-stat">
                        <span>Speed</span>
                        <strong>{speedToToks(score.speed)}</strong>
                      </div>
                      <div className="rm-profile-stat">
                        <span>Sobriety</span>
                        <strong>{score.sobriety}</strong>
                      </div>
                      <div className="rm-profile-stat">
                        <span>Fit</span>
                        <strong>{score.fit}</strong>
                      </div>
                    </>
                  ) : (
                    <div className="rm-profile-stat rm-profile-untested">Not tested yet in RigMatch</div>
                  )}
                  <div className="rm-profile-stat">
                    <span>Response Time</span>
                    <strong>{getResponseLabel(score, pb.sizeGb)}</strong>
                  </div>
                  <div className="rm-profile-stat">
                    <span>Size</span>
                    <strong>{pb.sizeGb > 0 ? `${pb.sizeGb} GB` : "—"}</strong>
                  </div>
                </div>
                <div className="rm-profile-actions">
                  <button
                    type="button"
                    className="rm-btn-primary"
                    onClick={() => { setActiveBuddy(pb.modelName); setProfileModal(null); }}
                  >
                    Chat now
                  </button>
                  <button
                    type="button"
                    className="rm-btn-danger rm-btn-sm"
                    onClick={() => hideModelNow(pb.modelName)}
                  >
                    Hide from list
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ── Personality Editor Modal ──────────────────────────────── */}
      {personalityEditor && (
        <div className="rm-modal-backdrop" onClick={() => setPersonalityEditor(null)}>
          <div className="rm-personality-modal" onClick={(e) => e.stopPropagation()}>
            <div className="rm-settings-header">
              <strong>{personalityEditor.id ? "Edit Personality" : "New Personality"}</strong>
              <button type="button" className="rm-settings-close" onClick={() => setPersonalityEditor(null)}>
                x
              </button>
            </div>

            <div className="rm-personality-body">
              <div className="rm-personality-preview">
                <BuddyAvatar
                  family={activeBuddyObj?.avatarFamily ?? "generic"}
                  customSrc={personalityEditor.avatarDataUrl}
                  alt={personalityEditor.name}
                  size="lg"
                />
                <div>
                  <strong>{personalityEditor.name || "Custom Buddy"}</strong>
                  <span>
                    Uses actual model: <b>{activeBuddyObj?.modelName ?? "selected Ollama model"}</b>
                  </span>
                </div>
              </div>

              <label className="rm-settings-field">
                <span>Profile name</span>
                <input
                  type="text"
                  value={personalityEditor.name}
                  onChange={(event) =>
                    setPersonalityEditor((profile) =>
                      profile ? { ...profile, name: event.target.value } : profile,
                    )
                  }
                  placeholder="Helpful Coder"
                />
              </label>

              <label className="rm-settings-field">
                <span>Personality instructions</span>
                <textarea
                  className="rm-settings-textarea"
                  value={personalityEditor.instructions}
                  onChange={(event) =>
                    setPersonalityEditor((profile) =>
                      profile ? { ...profile, instructions: event.target.value } : profile,
                    )
                  }
                  placeholder="Describe tone, role, formatting preferences, and boundaries for this chat personality."
                  rows={5}
                  maxLength={PERSONALITY_INSTRUCTIONS_MAX_CHARS}
                />
                {personalityEditor.instructions.length >= PERSONALITY_INSTRUCTIONS_MAX_CHARS && (
                  <em>This is the limit: {PERSONALITY_INSTRUCTIONS_MAX_CHARS.toLocaleString()} characters. Anything past it is left out.</em>
                )}
                <em>These instructions are sent as a system message before the chat history.</em>
              </label>

              <div className="rm-avatar-tools">
                <input
                  ref={avatarFileRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  hidden
                  onChange={(event) => {
                    handleAvatarUpload(event.target.files?.[0]);
                    event.target.value = "";
                  }}
                />
                <button
                  type="button"
                  className="rm-btn-secondary"
                  onClick={() => avatarFileRef.current?.click()}
                >
                  Upload avatar
                </button>
                <button
                  type="button"
                  className="rm-btn-secondary"
                  disabled={!personalityEditor.avatarDataUrl}
                  onClick={() =>
                    setPersonalityEditor((profile) =>
                      profile ? { ...profile, avatarDataUrl: undefined } : profile,
                    )
                  }
                >
                  Clear avatar
                </button>
              </div>

              <div className="rm-model-truth-card">
                <strong>Model stays visible</strong>
                <span>
                  This profile changes name, avatar, and behavior only. Responses still come from the selected
                  local Ollama model shown in the chat header.
                </span>
              </div>
            </div>

            <div className="rm-settings-footer">
              {personalityEditor.id && !personalityEditor.builtIn && (
                <button
                  type="button"
                  className="rm-btn-danger"
                  onClick={() => personalityEditor.id && deletePersonality(personalityEditor.id)}
                >
                  Delete
                </button>
              )}
              <button type="button" className="rm-btn-secondary" onClick={() => setPersonalityEditor(null)}>
                Cancel
              </button>
              <button type="button" className="rm-btn-primary" onClick={savePersonality}>
                Save
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Settings Modal ──────────────────────────────────────────── */}
      {settingsOpen && (
        <div className="rm-modal-backdrop" onClick={() => setSettingsOpen(false)}>
          <div className="rm-settings-modal" onClick={(e) => e.stopPropagation()}>
            <div className="rm-settings-header">
              <strong>RigMatch Chat Settings</strong>
              <button type="button" className="rm-settings-close" onClick={() => setSettingsOpen(false)}>
                ✕
              </button>
            </div>

            <div className="rm-settings-body">

              {/* ── Appearance ── */}
              <div className="rm-settings-section-label">Appearance</div>
              <div className="rm-settings-row">
                <button
                  type="button"
                  className={`rm-theme-btn${draftSettings.theme === "dark" ? " active" : ""}`}
                  aria-pressed={draftSettings.theme === "dark"}
                  onClick={() => setDraftSettings((s) => ({ ...s, theme: "dark" }))}
                >
                  Dark
                </button>
                <button
                  type="button"
                  className={`rm-theme-btn${draftSettings.theme === "light" ? " active" : ""}`}
                  aria-pressed={draftSettings.theme === "light"}
                  onClick={() => setDraftSettings((s) => ({ ...s, theme: "light" }))}
                >
                  Light
                </button>
              </div>
              <label className="rm-settings-field">
                <span>Stage colors</span>
                <select value={draftSettings.stage} onChange={(e) => setDraftSettings((s) => ({ ...s, stage: e.target.value as StageId }))}>
                  {STAGES.map((stage) => <option key={stage.id} value={stage.id}>{stage.label}</option>)}
                </select>
              </label>

              {/* ── Sound ── */}
              <div className="rm-settings-section-label">Sound</div>
              <label className="rm-settings-toggle">
                <input
                  type="checkbox"
                  checked={draftSettings.muted}
                  onChange={(e) => setDraftSettings((s) => ({ ...s, muted: e.target.checked }))}
                />
                <span>Mute all sounds</span>
              </label>

              {/* ── What it remembers about you ── */}
              <div className="rm-settings-section-label">What it remembers about you</div>
              <p className="rm-settings-hint">
                {memories.length} saved. Open a chat, then More › What it remembers, to see, change or forget them.
              </p>

              {/* ── Memory ── */}
              <div className="rm-settings-section-label">Conversation memory</div>
              <label className="rm-settings-field">
                <span>How much each chat can remember</span>
                <select
                  value={String(draftSettings.contextSize)}
                  onChange={(e) => setDraftSettings((s) => ({
                    ...s,
                    contextSize: e.target.value === "auto" ? "auto" : Number(e.target.value),
                  }))}
                >
                  <option value="auto">
                    Auto — as much as fits comfortably{activeContextInfo ? ` (${formatContextSize(chooseContextSize(activeContextInfo, activeKvBudget))} for ${activeBuddyObj?.displayName ?? "this model"})` : ""}
                  </option>
                  {CONTEXT_STEPS.map((size) => {
                    const cost = activeContextInfo ? kvCacheBytes(activeContextInfo, size) : 0;
                    const overModel = !!activeContextInfo && size > activeContextInfo.maxContext;
                    // Beyond what the card can hold, Ollama moves layers onto
                    // the CPU — it still works, just slowly, so say so rather
                    // than hiding the option.
                    const overCard = activeKvBudget !== null && cost > activeKvBudget;
                    return (
                      <option key={size} value={size}>
                        {formatContextSize(size)} tokens
                        {cost > 0 ? ` — about ${formatGib(cost)} of video memory` : ""}
                        {overModel ? " (beyond this model's limit)" : overCard ? " (too big for your card — would run on the CPU)" : ""}
                      </option>
                    );
                  })}
                </select>
              </label>
              <p className="rm-settings-hint">
                A bigger window remembers more of the conversation but reserves more video memory and
                makes each reply take longer to start. Past the limit the oldest messages drop out of
                the model's memory, even though they stay on screen.
                {vram
                  ? ` Auto is sizing against the ${formatGib(vram.totalBytes)} ${vram.unified ? "of shared memory" : "of video memory"} it found on this machine.`
                  : " Auto is using a conservative default — no graphics card could be read on this machine."}
              </p>

              {/* ── System Monitor ── */}
              <div className="rm-settings-section-label">System</div>
              <label className="rm-settings-toggle">
                <input
                  type="checkbox"
                  checked={draftSettings.showSystemMonitor}
                  onChange={(e) => setDraftSettings((s) => ({ ...s, showSystemMonitor: e.target.checked }))}
                />
                <span>Show CPU &amp; RAM monitor bar</span>
              </label>

              {/* ── Profile ── */}
              <div className="rm-settings-section-label">Profile</div>
              <label className="rm-settings-field">
                <span>Your name</span>
                <input
                  type="text"
                  value={draftSettings.userName}
                  onChange={(e) => setDraftSettings((s) => ({ ...s, userName: e.target.value }))}
                  placeholder="You"
                />
              </label>

              {/* ── Connection ── */}
              <div className="rm-settings-section-label">Connection</div>
              <label className="rm-settings-field">
                <span>Ollama URL</span>
                <input
                  type="text"
                  value={draftSettings.ollamaUrl}
                  onChange={(e) => setDraftSettings((s) => ({ ...s, ollamaUrl: e.target.value }))}
                  placeholder="http://localhost:11434"
                />
                <em>Default: http://localhost:11434</em>
              </label>

              {/* ── System Prompt ── */}
              <div className="rm-settings-section-label">Default System Prompt</div>
              <label className="rm-settings-field">
                <span>
                  Sent at the start of every conversation. Paste context from another AI that already knows you to
                  personalize every chat.
                </span>
                <textarea
                  className="rm-settings-textarea"
                  value={draftSettings.systemPrompt}
                  onChange={(e) => setDraftSettings((s) => ({ ...s, systemPrompt: e.target.value }))}
                  placeholder="e.g. You are a helpful assistant. Keep responses concise and practical…"
                  rows={4}
                />
              </label>

              {/* ── Hidden Models ── */}
              {buddies.length > 0 && (
                <>
                  <div className="rm-settings-section-label">Visible Models</div>
                  <div className="rm-visible-models-tools">
                    <span>{buddies.length - normalizeHiddenModels(draftSettings.hiddenModels).length} of {buddies.length} shown</span>
                    <button type="button" className="rm-settings-mini-btn" onClick={showAllModels} disabled={draftSettings.hiddenModels.length === 0}>
                      Show all
                    </button>
                  </div>
                  <p className="rm-settings-help">Click a buddy to show or hide it. Save applies the visible roster immediately.</p>
                  <div className="rm-hide-model-list">
                    {buddies.map((b) => {
                      const isVisible = !draftSettings.hiddenModels.includes(b.modelName);
                      return (
                        <div
                          key={b.modelName}
                          role="switch"
                          aria-checked={isVisible}
                          className={`rm-hide-model-item${isVisible ? " rm-model-visible" : " rm-model-hidden"}`}
                          onClick={() => toggleHideModel(b.modelName)}
                          onKeyDown={(e) => { if (e.key === " " || e.key === "Enter") toggleHideModel(b.modelName); }}
                          tabIndex={0}
                        >
                          <span className="rm-model-toggle" aria-hidden="true">{isVisible ? "✓" : ""}</span>
                          <span className="rm-hide-model-name">
                            {b.displayName}
                          </span>
                          <em className="rm-hide-model-size">{b.sizeGb > 0 ? `${b.sizeGb} GB` : ""}</em>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}

              {/* ── Danger Zone ── */}
              <div className="rm-settings-section-label rm-settings-danger-label">Data</div>
              <button
                type="button"
                className="rm-btn-danger"
                onClick={() => {
                  if (window.confirm("Delete all chat history? This cannot be undone.")) {
                    clearAllHistory();
                    setSettingsOpen(false);
                  }
                }}
              >
                Delete all chat history
              </button>
            </div>

            <div className="rm-settings-footer">
              <button type="button" className="rm-btn-secondary" onClick={() => setSettingsOpen(false)}>
                Cancel
              </button>
              <button type="button" className="rm-btn-primary" onClick={applySettings}>
                Save
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
