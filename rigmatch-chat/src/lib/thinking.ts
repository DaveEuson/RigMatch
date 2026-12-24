// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.

/** How a model that thinks before it answers can be told to. From Ollama, through the Rust side. */
export type ThinkingInfo = {
  /** What Ollama does when it is not told either way. */
  onByDefault: boolean;
  /** False for models like gpt-oss: asked not to think, they think less. */
  canStop: boolean;
};

/** Whether a model will think: what was chosen for it here, or else its default. */
export function thinksNow(info: ThinkingInfo, choice: boolean | undefined): boolean {
  return choice ?? info.onByDefault;
}

/**
 * What to send Ollama as `think`. Nothing until someone chooses, so a model
 * keeps its own default, and nothing to a model that does not think: older
 * versions of Ollama refuse that request.
 */
export function thinkToSend(info: ThinkingInfo | null | undefined, choice: boolean | undefined): boolean | undefined {
  return info ? choice : undefined;
}
