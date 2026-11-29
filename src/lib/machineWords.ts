// RigMatch — Copyright (c) 2026 Dave Euson. All Rights Reserved. See LICENSE.
/**
 * Words that change with the kind of computer. A PC has a graphics card with its
 * own memory and system memory beside it; a Mac (Apple Silicon) or a Jetson has
 * one pool of shared memory, where a model that does not run on the GPU runs on
 * the processor. "Graphics card" on a Mac reads as a mistake.
 */

/** "GPU" on a computer with shared memory, "graphics card" on a PC. */
export const gpuWord = (shared = false) => (shared ? 'GPU' : 'graphics card');

/** The memory a model must fit in: "shared memory" or "graphics memory". */
export const memoryWord = (shared = false) => (shared ? 'shared memory' : 'graphics memory');

/** Where the part of a model that did not fit ends up. */
export const spillWord = (shared = false) => (shared ? 'ran on the processor' : 'spilled into system memory');
