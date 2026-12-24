// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
import { CONTEXT_STEPS } from "./contextWindow.ts";

const SETTINGS_KEY = "rigmatch-chat-settings";

/**
 * The stage colors, the same five RigMatch offers. Only the surfaces, the lines
 * and the accent change; gold never does. Light mode is separate (theme).
 */
export const STAGES = [
  { id: "plum", label: "Stage Plum" },
  { id: "avocado", label: "Avocado" },
  { id: "mustard", label: "Mustard" },
  { id: "teal", label: "Teal" },
  { id: "chocolate", label: "Chocolate" },
] as const;

export type StageId = (typeof STAGES)[number]["id"];

export type AppSettings = {
  ollamaUrl: string;
  userName: string;
  systemPrompt: string;
  activePersonalityId: string;
  personalityProfiles: PersonalityProfile[];
  theme: "dark" | "light";
  stage: StageId;
  muted: boolean;
  hiddenModels: string[];
  showSystemMonitor: boolean;
  /**
   * How much conversation each model is asked to hold. "auto" sizes it from the
   * model's own declared limit against a KV-cache budget; a number pins it.
   * Larger windows cost VRAM and slow prompt processing, so this is a real
   * choice rather than something to max out.
   */
  contextSize: "auto" | number;
  /** Thinking turned on or off, by model. One that is not here follows Ollama's default for it. */
  thinkingByModel: Record<string, boolean>;
};

export type PersonalityProfile = {
  id: string;
  name: string;
  instructions: string;
  avatarDataUrl?: string;
  builtIn?: boolean;
};

export const DEFAULT_PERSONALITY_ID = "default";

/**
 * The longest personality instructions kept. They ride in the system message of
 * every request; 4,000 characters is about 1,000 tokens, a quarter of the
 * smallest window Chat asks for. The instructions box stops here too, so what
 * the box shows is what is saved: only the save used to cut, so the open
 * session used the whole text and the end was gone after a restart.
 */
export const PERSONALITY_INSTRUCTIONS_MAX_CHARS = 4000;

export const DEFAULT_PERSONALITY_PROFILES: PersonalityProfile[] = [
  {
    id: DEFAULT_PERSONALITY_ID,
    name: "RigMatch Buddy",
    instructions: "Be helpful, practical, and clear. Keep answers grounded in what the selected local model can actually do.",
    builtIn: true,
  },
  {
    id: "direct-helper",
    name: "Direct Helper",
    instructions: "Be concise and direct. Prioritize concrete steps, short answers, and practical tradeoffs.",
    builtIn: true,
  },
  {
    id: "creative-copilot",
    name: "Creative Copilot",
    instructions: "Be imaginative and collaborative while staying useful. Offer options, examples, and creative angles when they help.",
    builtIn: true,
  },
];

const DEFAULTS: AppSettings = {
  ollamaUrl: "http://localhost:11434",
  userName: "You",
  systemPrompt: "",
  activePersonalityId: DEFAULT_PERSONALITY_ID,
  personalityProfiles: DEFAULT_PERSONALITY_PROFILES,
  theme: "dark",
  stage: "plum",
  muted: false,
  hiddenModels: [],
  showSystemMonitor: true,
  contextSize: "auto",
  thinkingByModel: {},
};

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULTS };
    return normalizeSettings({ ...DEFAULTS, ...(JSON.parse(raw) as Partial<AppSettings>) });
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveSettings(settings: AppSettings): void {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(normalizeSettings(settings)));
}

function normalizeSettings(settings: AppSettings): AppSettings {
  const profileMap = new Map<string, PersonalityProfile>();
  for (const profile of DEFAULT_PERSONALITY_PROFILES) {
    profileMap.set(profile.id, profile);
  }
  for (const profile of settings.personalityProfiles ?? []) {
    const id = String(profile.id || "").trim();
    const name = String(profile.name || "").trim();
    if (!id || !name) continue;
    profileMap.set(id, {
      id,
      name: name.slice(0, 40),
      instructions: String(profile.instructions || "").slice(0, PERSONALITY_INSTRUCTIONS_MAX_CHARS),
      avatarDataUrl: typeof profile.avatarDataUrl === "string" ? profile.avatarDataUrl : undefined,
      builtIn: profile.builtIn === true || DEFAULT_PERSONALITY_PROFILES.some((p) => p.id === id),
    });
  }

  const personalityProfiles = Array.from(profileMap.values());
  const activePersonalityId = personalityProfiles.some((profile) => profile.id === settings.activePersonalityId)
    ? settings.activePersonalityId
    : DEFAULT_PERSONALITY_ID;

  // A stored value from a hand-edited or older settings blob must not become a
  // num_ctx the model cannot honor, so anything unrecognized falls back to auto.
  const contextSize = settings.contextSize === "auto"
    || (typeof settings.contextSize === "number" && CONTEXT_STEPS.includes(settings.contextSize as never))
    ? settings.contextSize
    : "auto";

  const stage = STAGES.some((entry) => entry.id === settings.stage) ? settings.stage : "plum";

  const thinkingByModel = Object.fromEntries(
    Object.entries(settings.thinkingByModel ?? {}).filter(([, on]) => typeof on === "boolean"),
  );

  return {
    ...settings,
    thinkingByModel,
    activePersonalityId,
    personalityProfiles,
    contextSize,
    stage,
  };
}
