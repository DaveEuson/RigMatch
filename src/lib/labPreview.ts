// RigMatch — Copyright (c) 2026 Dave Euson. All Rights Reserved. See LICENSE.
/**
 * Helpers for the Advanced Lab's sandboxed App Builder preview.
 *
 * Safety model: model-generated code is never executed automatically. The
 * user sees the raw output first and must explicitly click Play It; the code
 * then runs inside an <iframe sandbox="allow-scripts"> with a CSP injected
 * that blocks network requests, external resources, and navigation. The
 * frame is a unique opaque origin, so it cannot touch RigMatch state,
 * RigMatch's localStorage, or the desktop bridge.
 */

const PREVIEW_CSP_META =
  '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; img-src data: blob:; media-src data: blob:; font-src data:;">';

/**
 * Runs before the model's code (bug scan 2026-12-15, findings 20 and 57).
 *
 * WebRTC is the one way out the CSP cannot close: a preview sent UDP to a
 * STUN address. Its constructors are removed here, in the preview's own
 * frame; main.cjs also stops every frame sending UDP outside a proxy, which
 * covers a frame the preview nests (what is still open is in main.cjs).
 *
 * The sandbox gives the frame no storage and no dialogs, so a working game
 * died on its first line reading its high score, and "Play again?" answered
 * Cancel at once. The frame gets storage that lasts as long as the preview,
 * and the dialogs show their text in the page: confirm answers OK, prompt
 * answers its default.
 */
const PREVIEW_SHIM = `<script>(() => {
  for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel', 'RTCIceCandidate', 'RTCSessionDescription']) {
    try { delete window[name]; } catch { /* already gone */ }
  }
  const memoryStorage = () => {
    const items = new Map();
    const api = {
      get length() { return items.size; },
      key: (index) => [...items.keys()][index] ?? null,
      getItem: (key) => (items.has(String(key)) ? items.get(String(key)) : null),
      setItem: (key, value) => { items.set(String(key), String(value)); },
      removeItem: (key) => { items.delete(String(key)); },
      clear: () => { items.clear(); },
    };
    return new Proxy(api, {
      get: (target, key) => (key in target ? target[key] : typeof key === 'string' && items.has(key) ? items.get(key) : undefined),
      set: (target, key, value) => { if (!(key in target)) items.set(String(key), String(value)); return true; },
      deleteProperty: (_target, key) => { items.delete(String(key)); return true; },
      has: (target, key) => key in target || items.has(key),
      ownKeys: () => [...items.keys()],
      getOwnPropertyDescriptor: (_target, key) => (items.has(key) ? { value: items.get(key), enumerable: true, configurable: true, writable: true } : undefined),
    });
  };
  for (const name of ['localStorage', 'sessionStorage']) {
    try { Object.defineProperty(window, name, { value: memoryStorage(), configurable: true }); } catch { /* left as the sandbox has it */ }
  }
  const show = (text) => {
    const box = document.createElement('div');
    box.textContent = String(text ?? '');
    box.setAttribute('style', 'position:fixed;left:50%;top:12px;transform:translateX(-50%);max-width:80%;padding:10px 14px;background:#1f1f1f;color:#fff;font:14px/1.4 system-ui,sans-serif;border-radius:6px;box-shadow:0 2px 10px rgba(0,0,0,.4);z-index:2147483647;white-space:pre-wrap;cursor:pointer');
    box.onclick = () => box.remove();
    (document.body || document.documentElement).appendChild(box);
    setTimeout(() => box.remove(), 4000);
  };
  window.alert = (message) => { show(message); };
  window.confirm = (message) => { show(message); return true; };
  window.prompt = (message, fallback) => { show(message); return fallback == null ? '' : String(fallback); };
})();</script>`;

/**
 * Pull a runnable single-file HTML document out of a model response.
 * Prefers fenced code blocks, then a bare <!doctype>/<html> document.
 * Returns null when the answer has no scriptable HTML worth previewing.
 */
export function extractHtmlDocument(response: string): string | null {
  const text = response.trim();
  if (!text) return null;

  const candidates: string[] = [];
  const fencePattern = /```(?:html)?\s*\n?([\s\S]*?)```/gi;
  for (let match = fencePattern.exec(text); match; match = fencePattern.exec(text)) {
    candidates.push(match[1].trim());
  }

  const docStart = text.search(/<!doctype\s+html|<html[\s>]/i);
  if (docStart !== -1) {
    const docEnd = text.toLowerCase().lastIndexOf('</html>');
    candidates.push(docEnd > docStart ? text.slice(docStart, docEnd + '</html>'.length) : text.slice(docStart));
  }

  candidates.push(text);

  for (const candidate of candidates) {
    if (!candidate) continue;
    const looksLikeMarkup = /<!doctype\s+html|<html[\s>]|<body[\s>]|<canvas[\s>]/i.test(candidate);
    const hasScript = /<script[\s>]/i.test(candidate);
    if (looksLikeMarkup && hasScript) return candidate;
  }

  return null;
}

/** Wrap extracted HTML so the preview CSP is the first thing the frame parses. */
export function buildSandboxedPreviewHtml(html: string): string {
  // Always wrap the model's markup in our own shell so the CSP is the first meta
  // the parser sees, inside a real <head>. Locating the model's own <head> was
  // unsafe: a "<head" appearing in a comment or string literal shifted the CSP
  // into an inert position, silently dropping the network-block guarantee. The
  // model's document (even a full <!doctype> one) becomes body content — its
  // scripts still run, but its markup can't place a CSP ahead of ours, and
  // multiple CSP metas only ever combine more restrictively.
  return `<!doctype html><html><head><meta charset="utf-8">${PREVIEW_CSP_META}${PREVIEW_SHIM}</head><body>${html}</body></html>`;
}
