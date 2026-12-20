// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
/**
 * Ollama's pull stream, one JSON line at a time, read into what the download
 * bar shows: the phase, the percent of the whole model, bytes and speed.
 */
const { smoothRate } = require('./downloadRate.cjs');

function createPullProgressTracker() {
  return {
    lastDigest: null,
    lastCompletedBytes: null,
    lastTotalBytes: null,
    /** Bytes done and size, by layer: the bar and "complete" count the whole model. */
    layers: new Map(),
    lastSampleBytes: null,
    lastSampleAt: 0,
    lastSpeedBps: null,
  };
}

function normalizePullProgressLine(line, tracker) {
  const trimmed = String(line || '').trim();
  if (!trimmed) return null;

  let chunk;
  try {
    chunk = JSON.parse(trimmed);
  } catch {
    return null;
  }

  const status = String(chunk.status || 'Downloading');
  const statusLower = status.toLowerCase();
  const completedBytes = normalizeByteCount(chunk.completed);
  const totalBytes = normalizeByteCount(chunk.total);
  const digest = chunk.digest || tracker.lastDigest || null;
  const now = Date.now();

  if (digest !== tracker.lastDigest || (completedBytes !== null && tracker.lastSampleBytes !== null && completedBytes < tracker.lastSampleBytes)) {
    // A new layer restarts the byte count, not the connection: the speed so
    // far still describes it, so it carries over instead of starting blank.
    tracker.lastDigest = digest;
    tracker.lastSampleBytes = completedBytes;
    tracker.lastSampleAt = now;
  } else if (completedBytes !== null && tracker.lastSampleBytes !== null && tracker.lastSampleAt > 0) {
    const elapsedMs = Math.max(1, now - tracker.lastSampleAt);
    const deltaBytes = Math.max(0, completedBytes - tracker.lastSampleBytes);
    // Smoothed: lines arrive milliseconds apart and Ollama's parallel parts
    // land in bursts, so the raw reading swung tenfold (see downloadRate.cjs).
    tracker.lastSpeedBps = smoothRate(tracker.lastSpeedBps, (deltaBytes / elapsedMs) * 1000, elapsedMs);
    tracker.lastSampleBytes = completedBytes;
    tracker.lastSampleAt = now;
  } else if (completedBytes !== null) {
    tracker.lastSampleBytes = completedBytes;
    tracker.lastSampleAt = now;
  }

  // Ollama reports each layer on its own, from 0 again. Read as the whole
  // model, the bar fell from 99% to 0% at every layer and "complete" gave the
  // last layer's size. The sums over the layers seen so far are the model.
  if (chunk.digest && totalBytes !== null) {
    tracker.layers.set(chunk.digest, { completed: completedBytes ?? 0, total: totalBytes });
  }
  const layers = [...tracker.layers.values()];
  const sumCompleted = layers.length > 0 ? layers.reduce((sum, layer) => sum + Math.min(layer.completed, layer.total), 0) : completedBytes;
  const sumTotal = layers.length > 0 ? layers.reduce((sum, layer) => sum + layer.total, 0) : totalBytes;
  if (sumCompleted !== null) tracker.lastCompletedBytes = sumCompleted;
  if (sumTotal !== null) tracker.lastTotalBytes = sumTotal;

  const percent = statusLower === 'success'
    ? 100
    : sumCompleted !== null && sumTotal !== null && sumTotal > 0
      ? Math.min(99, Math.round((sumCompleted / sumTotal) * 100))
      : null;

  return {
    phase: statusLower === 'success' ? 'complete' : 'pulling',
    status: statusLower === 'success' ? 'Download complete' : status,
    percent,
    completedBytes: sumCompleted,
    totalBytes: sumTotal,
    speedBps: tracker.lastSpeedBps,
    digest,
    error: chunk.error ? String(chunk.error) : null,
  };
}

function normalizeByteCount(value) {
  const numberValue = Number(value);
  return Number.isFinite(numberValue) && numberValue >= 0 ? numberValue : null;
}

module.exports = { createPullProgressTracker, normalizeByteCount, normalizePullProgressLine };
