// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
/**
 * What a first-time user should download, given what they want and what their
 * card can hold.
 *
 * Data and rules, no rendering — so the wizard presenting it lives in its own
 * component file, and so these picks can be checked without mounting anything.
 */

import type { UiIconName } from '../components/icons/uiIconArt';

export type FirstModelUseCase = 'chat' | 'code' | 'writing' | 'reasoning' | 'speed';

/**
 * Each choice carries one of RigMatch's own icons. They were emoji, which a
 * Linux machine without an emoji font draws as empty boxes.
 */
export const USE_CASES: Array<{ id: FirstModelUseCase; icon: UiIconName; label: string; description: string }> = [
  { id: 'chat',      icon: 'chat',   label: 'Chat & Daily Help',   description: 'Ask questions, get summaries, brainstorm ideas' },
  { id: 'code',      icon: 'cpu',    label: 'Coding',              description: 'Write code, debug, explain errors' },
  { id: 'writing',   icon: 'send',   label: 'Writing',            description: 'Drafts, emails, creative content' },
  { id: 'reasoning', icon: 'search', label: 'Research & Analysis', description: 'Deep thinking, comparisons, long documents' },
  { id: 'speed',     icon: 'bolt',   label: 'Just the Fastest',    description: 'Quick answers, low-latency, lightweight' },
];

/** size is the download in GiB, as the Models list shows it (ollama.com's decimal GB converted). */
export type FirstModelPick = { id: string; name: string; size: string; why: string; vramNote: string };

export function getFirstModelPicks(useCase: FirstModelUseCase, vramGb: number): FirstModelPick[] {
  const tier = vramGb >= 16 ? 'large' : vramGb >= 10 ? 'medium' : vramGb >= 6 ? 'small' : 'tiny';

  // Current generations only, checked against the catalog by
  // tests/beginnerPicks.test.mjs. The last list was typed once and aged into
  // Llama 3.1, Mistral 7B and Phi-3.
  const picks: Record<FirstModelUseCase, Record<string, FirstModelPick[]>> = {
    chat: {
      large: [
        { id: 'gemma4:12b', name: 'Gemma 4 12B', size: '7.5 GB', why: 'Google\'s current open model, in the largest size that leaves room for a long chat', vramNote: 'Runs fully in VRAM' },
        { id: 'ministral-3:14b', name: 'Ministral 3 14B', size: '8.5 GB', why: 'Mistral\'s current small model, a second opinion from another maker', vramNote: 'Runs fully in VRAM' },
      ],
      medium: [
        { id: 'gemma4:e4b', name: 'Gemma 4 E4B', size: '6.1 GB', why: 'Google\'s current open model: everyday questions, summaries and ideas', vramNote: 'Runs fully in VRAM' },
        { id: 'ministral-3:8b', name: 'Ministral 3 8B', size: '5.6 GB', why: 'Mistral\'s current small model, a second opinion from another maker', vramNote: 'Runs fully in VRAM' },
      ],
      small: [
        { id: 'gemma4:e2b', name: 'Gemma 4 E2B', size: '4.3 GB', why: 'The small size of Google\'s current open model', vramNote: 'Runs fully in VRAM' },
        { id: 'ministral-3:3b', name: 'Ministral 3 3B', size: '2.8 GB', why: 'Mistral\'s smallest current model, a quicker download', vramNote: 'Runs fully in VRAM' },
      ],
      tiny: [
        { id: 'llama3.2:3b', name: 'Llama 3.2 3B', size: '1.9 GB', why: 'A small chat model from Meta that runs without a big graphics card', vramNote: 'Runs on CPU too' },
        { id: 'llama3.2:1b', name: 'Llama 3.2 1B', size: '1.2 GB', why: 'The lightest of these: a quick download that runs anywhere', vramNote: 'Runs on CPU too' },
      ],
    },
    code: {
      large: [
        { id: 'qwen3.5:9b', name: 'Qwen 3.5 9B', size: '6.1 GB', why: 'Alibaba\'s current general model, listed for coding and for using tools', vramNote: 'Runs fully in VRAM' },
        { id: 'qwen2.5-coder:7b', name: 'Qwen 2.5 Coder 7B', size: '4.4 GB', why: 'Made for code: completions, explanations and debugging', vramNote: 'Runs fully in VRAM' },
      ],
      medium: [
        { id: 'qwen3.5:9b', name: 'Qwen 3.5 9B', size: '6.1 GB', why: 'Alibaba\'s current general model, listed for coding and for using tools', vramNote: 'Runs fully in VRAM' },
        { id: 'qwen2.5-coder:7b', name: 'Qwen 2.5 Coder 7B', size: '4.4 GB', why: 'Made for code: completions, explanations and debugging', vramNote: 'Runs fully in VRAM' },
      ],
      small: [
        { id: 'qwen3.5:4b', name: 'Qwen 3.5 4B', size: '3.1 GB', why: 'The small size of Alibaba\'s current general model', vramNote: 'Runs fully in VRAM' },
        { id: 'qwen2.5-coder:3b', name: 'Qwen 2.5 Coder 3B', size: '1.8 GB', why: 'Made for code, and small enough to leave room for a long file', vramNote: 'Runs fully in VRAM' },
      ],
      tiny: [
        { id: 'qwen2.5-coder:3b', name: 'Qwen 2.5 Coder 3B', size: '1.8 GB', why: 'Made for code, and small enough to run without a big graphics card', vramNote: 'Runs on CPU too' },
        { id: 'qwen2.5-coder:1.5b', name: 'Qwen 2.5 Coder 1.5B', size: '0.9 GB', why: 'The smallest coding model here, for short snippets and error messages', vramNote: 'Runs on CPU too' },
      ],
    },
    writing: {
      large: [
        { id: 'gemma4:12b', name: 'Gemma 4 12B', size: '7.5 GB', why: 'Drafts, emails and summaries, with room for a long document', vramNote: 'Runs fully in VRAM' },
        { id: 'ministral-3:14b', name: 'Ministral 3 14B', size: '8.5 GB', why: 'A different writing style to compare', vramNote: 'Runs fully in VRAM' },
      ],
      medium: [
        { id: 'gemma4:e4b', name: 'Gemma 4 E4B', size: '6.1 GB', why: 'Drafts, emails and summaries', vramNote: 'Runs fully in VRAM' },
        { id: 'ministral-3:8b', name: 'Ministral 3 8B', size: '5.6 GB', why: 'A different writing style to compare', vramNote: 'Runs fully in VRAM' },
      ],
      small: [
        { id: 'gemma4:e2b', name: 'Gemma 4 E2B', size: '4.3 GB', why: 'Emails, summaries and short drafts', vramNote: 'Runs fully in VRAM' },
        { id: 'ministral-3:3b', name: 'Ministral 3 3B', size: '2.8 GB', why: 'A different writing style to compare, and a quicker download', vramNote: 'Runs fully in VRAM' },
      ],
      tiny: [
        { id: 'llama3.2:3b', name: 'Llama 3.2 3B', size: '1.9 GB', why: 'Short drafts and emails on a modest PC', vramNote: 'Runs on CPU too' },
        { id: 'llama3.2:1b', name: 'Llama 3.2 1B', size: '1.2 GB', why: 'Quick, simple drafts. Expect to edit them', vramNote: 'Runs on CPU too' },
      ],
    },
    reasoning: {
      large: [
        { id: 'qwen3.5:9b', name: 'Qwen 3.5 9B', size: '6.1 GB', why: 'Works through a problem before it answers', vramNote: 'Runs fully in VRAM' },
        { id: 'gemma4:12b', name: 'Gemma 4 12B', size: '7.5 GB', why: 'Long documents and comparisons', vramNote: 'Runs fully in VRAM' },
      ],
      medium: [
        { id: 'qwen3.5:9b', name: 'Qwen 3.5 9B', size: '6.1 GB', why: 'Works through a problem before it answers', vramNote: 'Runs fully in VRAM' },
        { id: 'gemma4:e4b', name: 'Gemma 4 E4B', size: '6.1 GB', why: 'Long documents and comparisons', vramNote: 'Runs fully in VRAM' },
      ],
      small: [
        { id: 'qwen3.5:4b', name: 'Qwen 3.5 4B', size: '3.1 GB', why: 'Works through a problem before it answers', vramNote: 'Runs fully in VRAM' },
        { id: 'gemma4:e2b', name: 'Gemma 4 E2B', size: '4.3 GB', why: 'Summaries and comparisons', vramNote: 'Runs fully in VRAM' },
      ],
      tiny: [
        { id: 'qwen3.5:2b', name: 'Qwen 3.5 2B', size: '2.5 GB', why: 'Works through a problem before it answers, in a small size', vramNote: 'Runs on CPU too' },
        { id: 'llama3.2:3b', name: 'Llama 3.2 3B', size: '1.9 GB', why: 'Simple questions and comparisons on a modest PC', vramNote: 'Runs on CPU too' },
      ],
    },
    speed: {
      large: [
        { id: 'llama3.2:3b', name: 'Llama 3.2 3B', size: '1.9 GB', why: 'A small model on a capable card: answers start almost at once', vramNote: 'Runs fully in VRAM' },
        { id: 'gemma3:1b', name: 'Gemma 3 1B', size: '0.7 GB', why: 'Google\'s smallest chat model here, for very short jobs', vramNote: 'Runs fully in VRAM' },
      ],
      medium: [
        { id: 'llama3.2:3b', name: 'Llama 3.2 3B', size: '1.9 GB', why: 'Small enough to answer almost at once', vramNote: 'Runs fully in VRAM' },
        { id: 'qwen3.5:2b', name: 'Qwen 3.5 2B', size: '2.5 GB', why: 'Close to it in size, from another maker', vramNote: 'Runs fully in VRAM' },
      ],
      small: [
        { id: 'llama3.2:1b', name: 'Llama 3.2 1B', size: '1.2 GB', why: 'Among the quickest here on any hardware', vramNote: 'Runs fully in VRAM' },
        { id: 'gemma3:1b', name: 'Gemma 3 1B', size: '0.7 GB', why: 'Google\'s smallest chat model here, for very short jobs', vramNote: 'Runs fully in VRAM' },
      ],
      tiny: [
        { id: 'llama3.2:1b', name: 'Llama 3.2 1B', size: '1.2 GB', why: 'Downloads fast and answers fast', vramNote: 'Runs on CPU too' },
        { id: 'gemma3:1b', name: 'Gemma 3 1B', size: '0.7 GB', why: 'The smallest download here, good for seeing it work', vramNote: 'Runs on CPU too' },
      ],
    },
  };

  return picks[useCase][tier] ?? picks[useCase].small ?? [];
}
