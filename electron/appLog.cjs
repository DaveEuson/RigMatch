// RigMatch — Copyright (c) 2026 Dave Euson. All Rights Reserved. See LICENSE.
'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');

const LOG_MAX_BYTES = 10 * 1024 * 1024; // 10 MB — rotate when exceeded

async function rotateLogIfNeeded(filePath) {
  try {
    const stat = await fs.stat(filePath);
    if (stat.size < LOG_MAX_BYTES) return;
    const rotated = `${filePath}.1`;
    try { await fs.unlink(rotated); } catch { /* no previous backup */ }
    await fs.rename(filePath, rotated);
  } catch { /* file doesn't exist yet, nothing to rotate */ }
}

let lastWarnedCode = null;

/**
 * Appends one JSON line to the log. Never throws, and returns whether the
 * line was written.
 *
 * The log describes actions; it must not decide them. Callers await it in
 * catch blocks, after a model delete and before every show, so a full system
 * drive or a read-only profile turned "deleted" into "Model delete failed:
 * ENOSPC" (the model was gone, the row stayed) and failed every show before
 * its first question (bug scan 2026-12-15, finding 11). A failed write is
 * reported once per error code to the console instead.
 */
async function appendLogLine(filePath, entry) {
  try {
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await rotateLogIfNeeded(filePath);
    await fs.appendFile(filePath, `${JSON.stringify(entry)}\n`, 'utf8');
    lastWarnedCode = null;
    return true;
  } catch (error) {
    const code = error?.code ?? 'unknown';
    if (code !== lastWarnedCode) {
      lastWarnedCode = code;
      console.warn(`[log] could not write ${filePath}: ${error?.message ?? error}`);
    }
    return false;
  }
}

module.exports = { LOG_MAX_BYTES, appendLogLine };
