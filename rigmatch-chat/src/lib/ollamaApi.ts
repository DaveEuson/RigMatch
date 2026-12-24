// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
import { invoke, Channel } from "@tauri-apps/api/core";
import { readTokenCounts, type ModelContextInfo, type VramInfo } from "./contextWindow";
import { readReplySpeed } from "./replyStats";
import { cutAtTurnMarker, safeToShow } from "./turnMarkers";

export type OllamaModel = {
  name: string;
  size: number;
  modified_at: string;
  /** The weights' digest. Two tags with the same one are the same model. */
  digest?: string;
};

export type ChatMessage = {
  role: "user" | "assistant" | "system";
  content: string;
  /**
   * Attachments, base64 without the data-URL prefix.
   *
   * Ollama takes pictures and recordings in this one field despite the name —
   * a model reporting the `audio` capability transcribes a WAV sent this way.
   */
  images?: string[];
};

// Valid model name: alphanumeric + limited punctuation, no path traversal
const VALID_MODEL_NAME = /^[a-z0-9][a-z0-9._:/-]{0,199}$/i;

export function isValidModelName(name: string): boolean {
  return VALID_MODEL_NAME.test(name) &&
    !name.includes("..") &&
    !name.includes("//") &&
    !/^[a-z][a-z0-9+.-]*:\/\//i.test(name);
}

export function assertLocalhostUrl(url: string): void {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`Invalid Ollama URL: ${url}`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Ollama URL must use http or https");
  }
  const host = parsed.hostname.toLowerCase();
  if (host !== "localhost" && host !== "127.0.0.1" && host !== "::1") {
    throw new Error("Ollama URL must point to localhost");
  }
}

// All HTTP requests go through the Rust backend to avoid CORS issues —
// Tauri's WebView origin (tauri://localhost) is rejected by Ollama's CORS policy.

export async function getVersion(baseUrl: string): Promise<string | null> {
  try {
    return await invoke<string | null>("get_ollama_version", { baseUrl });
  } catch {
    return null;
  }
}

export async function listModels(baseUrl: string): Promise<OllamaModel[]> {
  const models = await invoke<OllamaModel[]>("list_ollama_models", { baseUrl });
  return models.filter((m) => isValidModelName(m.name));
}

/**
 * What the machine has to work with, or null when it cannot be determined — no
 * NVIDIA tools and not a Mac. The caller keeps its fixed budget rather than
 * sizing a KV cache against a guess.
 */
export async function getVramInfo(): Promise<VramInfo | null> {
  try {
    return await invoke<VramInfo | null>("get_vram_info");
  } catch {
    return null;
  }
}

/** Whether Ollama has the model in memory now; null when it cannot say. */
export async function isModelLoaded(baseUrl: string, model: string): Promise<boolean | null> {
  try {
    return await invoke<boolean | null>("ollama_model_loaded", { baseUrl, model });
  } catch {
    return null;
  }
}

/** Conversation history, read from the app data directory. */
export async function readConversationsFile(): Promise<string | null> {
  return await invoke<string | null>("read_conversations");
}

export async function writeConversationsFile(contents: string): Promise<void> {
  await invoke<void>("write_conversations", { contents });
}

/** Copy an unreadable history file aside before anything is saved over it. Resolves to the copy's path. */
export async function backUpConversationsFile(): Promise<string> {
  return await invoke<string>("back_up_conversations");
}

/** Standing memory, kept beside conversations rather than inside them. */
export async function readMemoriesFile(): Promise<string | null> {
  return await invoke<string | null>("read_memories");
}

export async function writeMemoriesFile(contents: string): Promise<void> {
  await invoke<void>("write_memories", { contents });
}

export async function backUpMemoriesFile(): Promise<string> {
  return await invoke<string>("back_up_memories");
}

export async function getModelContextInfo(
  baseUrl: string,
  model: string,
): Promise<ModelContextInfo | null> {
  try {
    return await invoke<ModelContextInfo | null>("get_model_context_info", { baseUrl, model });
  } catch {
    // An older Ollama, or a model whose metadata does not carry these fields.
    // The caller falls back to Ollama's own default rather than failing a chat.
    return null;
  }
}

/** Emitted by the Rust side: content as it arrives, then one final tally. */
type StreamEvent =
  | { type: "token"; value: string }
  | { type: "thinking" }
  | { type: "done"; promptTokens: number; evalTokens: number; evalNanos: number };

export async function streamChat(
  baseUrl: string,
  model: string,
  messages: ChatMessage[],
  onToken: (token: string) => void,
  signal?: AbortSignal,
  options?: {
    numCtx?: number;
    /** Whether the model thinks first. Left out, Ollama decides. */
    think?: boolean;
    /** The model is thinking, in words the answer does not include. Called for each piece. */
    onThinking?: () => void;
    /**
     * Ollama's own count of the prompt tokens it evaluated. The only exact
     * measure of how much of the conversation the model actually saw — if it
     * comes back far below what was sent, the middle was silently dropped.
     */
    onDone?: (stats: { promptTokens: number; evalTokens: number; tokensPerSecond: number | null }) => void;
  },
): Promise<void> {
  assertLocalhostUrl(baseUrl);
  if (!isValidModelName(model)) throw new Error("Invalid model name");

  const channel = new Channel<StreamEvent>();
  // Identifies this generation to the backend so it can be stopped. Aborting
  // used to only stop tokens being *delivered* — Ollama carried on generating
  // the whole reply, holding the GPU for output nobody would ever see.
  const streamId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  let active = true;
  signal?.addEventListener("abort", () => {
    active = false;
    void invoke("cancel_chat", { streamId }).catch(() => undefined);
  });
  // A model with a bare template prints its end-of-turn marker as text and
  // carries on into a turn of its own (turnMarkers.ts). The reply is cut at the
  // marker and the generation stopped; a tail that could be the start of one
  // waits for the next token before it is shown.
  let received = "";
  let shown = 0;
  let ended = false;
  const show = (upTo: number) => {
    if (upTo > shown) onToken(received.slice(shown, upTo));
    shown = Math.max(shown, upTo);
  };
  channel.onmessage = (event) => {
    if (!active) return;
    if (event.type === "token") {
      if (ended) return;
      received += event.value;
      const cut = cutAtTurnMarker(received);
      if (cut.ended) {
        ended = true;
        received = cut.text;
        show(received.length);
        void invoke("cancel_chat", { streamId }).catch(() => undefined);
        return;
      }
      show(safeToShow(received));
      return;
    }
    if (event.type === "thinking") {
      options?.onThinking?.();
      return;
    }
    show(received.length);
    const counts = readTokenCounts(event);
    if (counts) options?.onDone?.({ ...counts, tokensPerSecond: readReplySpeed(event) });
  };

  const invokePromise = invoke<void>("stream_chat", {
    baseUrl,
    model,
    messages,
    numCtx: options?.numCtx ?? null,
    think: options?.think ?? null,
    streamId,
    onToken: channel,
  });

  if (!signal) {
    await invokePromise;
    return;
  }

  // Race the invoke against the abort signal so the caller gets AbortError immediately
  const abortPromise = new Promise<never>((_, reject) => {
    if (signal.aborted) {
      reject(Object.assign(new Error("Aborted"), { name: "AbortError" }));
      return;
    }
    signal.addEventListener("abort", () =>
      reject(Object.assign(new Error("Aborted"), { name: "AbortError" })),
    );
  });

  await Promise.race([invokePromise, abortPromise]);
}
