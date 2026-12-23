// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
// The one Ollama setting that about doubles how long a chat fits: its 8-bit
// KV cache (OLLAMA_KV_CACHE_TYPE=q8_0). Ollama's FAQ says it takes about half
// the memory of the default f16 and usually has no noticeable effect on
// answers. The model page and the command-line fit check both offer it,
// where chat room is short (gradeModel's chatWords8bit).

/** How to turn it on, per platform, as Ollama's FAQ sets server variables. */
export function kvCacheSteps(platform: string): { command: string; then: string } {
  if (platform === 'win32') {
    return { command: 'setx OLLAMA_KV_CACHE_TYPE q8_0', then: 'then quit Ollama from the taskbar tray and open it again' };
  }
  if (platform === 'darwin') {
    return { command: 'launchctl setenv OLLAMA_KV_CACHE_TYPE q8_0', then: 'then quit Ollama and open it again' };
  }
  // A drop-in beside the service, so nothing else in it changes.
  return {
    command: 'sudo mkdir -p /etc/systemd/system/ollama.service.d && printf \'[Service]\\nEnvironment="OLLAMA_KV_CACHE_TYPE=q8_0"\\n\' | sudo tee /etc/systemd/system/ollama.service.d/kv-cache.conf && sudo systemctl daemon-reload && sudo systemctl restart ollama',
    then: 'which restarts Ollama with it',
  };
}

/** A word count as people say it: to the nearest 500 from 2,000 up, else to the nearest 100. */
export function roundWords(words: number): number {
  return words >= 2000 ? Math.round(words / 500) * 500 : Math.max(100, Math.round(words / 100) * 100);
}
