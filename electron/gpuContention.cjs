// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
/**
 * GPU contention detection: is something else already using the GPU hard enough
 * to distort a benchmark?
 *
 * Why this is not simply "list what is using the GPU":
 *
 * On Windows (WDDM), `nvidia-smi --query-compute-apps` reports ~39 processes on
 * a completely idle desktop — explorer.exe, SearchHost, StartMenuExperienceHost,
 * ShellExperienceHost, NVIDIA Overlay — and `used_memory` is `[N/A]` for every
 * one of them. `nvidia-smi pmon` returns `-` for per-process utilization too.
 * Naming processes from that list would tell users to close Windows Explorer to
 * improve a benchmark score.
 *
 * So this module separates two very different confidence levels:
 *
 *   1. AGGREGATE load (VRAM used, GPU utilization) — accurate and trustworthy.
 *      This decides whether to warn at all.
 *   2. NAMED apps — only ever drawn from an allowlist of programs genuinely
 *      worth closing. An allowlist of things worth mentioning, never a denylist
 *      of things to hide, so the shell can never be suggested.
 *
 * `unknown` is a first-class result. A probe that cannot answer must say so
 * rather than report `clear`, because "we could not check" and "the GPU is
 * quiet" lead to different, and differently honest, messages.
 *
 * Verification status, per path (gpuProbe.cjs runs them):
 *   - NVIDIA (nvidia-smi): real output captured from an RTX 4070 on Windows.
 *   - Windows, any other card: the GPU performance counters, read through WMI.
 *     Microsoft documents no counter names or instance format, so the shape is
 *     the real output of a Windows 11 PC with three adapters (an NVIDIA card, an
 *     AMD integrated GPU and the software renderer). A discrete AMD or Intel card
 *     has NOT been run.
 *   - Linux AMD: the amdgpu driver's sysfs files, whose names and units are in
 *     the kernel documentation (docs.kernel.org/gpu/amdgpu). Not run on AMD
 *     hardware.
 *   - Apple Silicon (ioreg): real output captured from an M4.
 *   - Intel on Linux, and any other card: not read. Intel documents no tool
 *     that works without special privileges on the desktop cards, so the answer
 *     there is `unknown`, with the reason.
 * Every parser returns null on anything unexpected, which reads as `unknown`
 * rather than as a wrong reading.
 */

/**
 * Programs worth naming when the GPU is busy: heavyweight, user-closable, and
 * unambiguous. Deliberately excludes browsers, shells, and compositors — they
 * always touch the GPU, and "close your browser" is not advice a benchmark tool
 * should be giving.
 *
 * Matched case-insensitively against the executable's base name.
 */
const KNOWN_GPU_HEAVY_APPS = [
  // Other local-model runtimes — the most likely and most costly conflict.
  // Not LM Studio: RigMatch tests its models, so like Ollama it is supposed to
  // be running, and naming it warned every LM Studio user before every show.
  // A model either one holds still shows up in the memory reading.
  { match: 'jan.exe', label: 'Jan' },
  { match: 'gpt4all', label: 'GPT4All' },
  { match: 'koboldcpp', label: 'KoboldCpp' },
  { match: 'text-generation-webui', label: 'Text Generation WebUI' },
  { match: 'llama-server', label: 'a llama.cpp server' },
  // Image generation — heavy, long-running VRAM consumers.
  { match: 'comfyui', label: 'ComfyUI' },
  { match: 'invokeai', label: 'InvokeAI' },
  { match: 'stable-diffusion', label: 'Stable Diffusion' },
  // Creative and streaming tools.
  { match: 'obs64', label: 'OBS Studio' },
  { match: 'obs.exe', label: 'OBS Studio' },
  { match: 'blender', label: 'Blender' },
  // Exact: "resolve" is also inside systemd-resolved, which every Ubuntu-based
  // desktop runs, and that used to name DaVinci Resolve on a machine without it.
  { match: 'resolve', label: 'DaVinci Resolve', exact: true },
  { match: 'premiere', label: 'Adobe Premiere' },
  { match: 'aftereffects', label: 'After Effects' },
  { match: 'handbrake', label: 'HandBrake' },
  // Game platforms: the running game is what matters, but these are a good
  // proxy that a game may be open, and they are unambiguous to name.
  { match: 'steamwebhelper', label: 'Steam' },
  { match: 'javaw', label: 'a Java game (e.g. Minecraft)' },
];

/**
 * GPUs that share one memory pool with the CPU rather than having their own.
 *
 * This matters for contention because on a unified system "GPU memory in use"
 * includes ordinary system RAM. A machine with 70 GB of its 128 GB committed to
 * normal work is not a busy GPU, but a VRAM-share threshold tuned on a discrete
 * card reads it as one. On unified hardware the memory criterion is skipped and
 * only utilization is used.
 *
 * Detection is by known part name plus Apple Silicon. It is a heuristic and
 * will not name every unified part; an unrecognized one simply keeps the
 * discrete behavior, which is the pre-existing state rather than a regression.
 */
const UNIFIED_MEMORY_GPU_PATTERNS = [
  /apple\s+m\d/i,          // Apple M1/M2/M3/M4…
  /apple\s+silicon/i,
  /\bgb10\b/i,             // NVIDIA GB10 Grace-Blackwell — DGX Spark
  /\bgh200\b/i,            // Grace Hopper
  /\bgb200\b/i,            // Grace Blackwell
  /\bgrace\b/i,            // Grace superchips generally
  /\bthor\b/i,             // Jetson Thor
  /\borin\b/i,             // Jetson Orin
  /\bxavier\b/i,           // Jetson Xavier
  /\btegra\b/i,
  // AMD Strix Halo (Ryzen AI Max): "AMD Radeon(TM) 8060S Graphics" on Windows,
  // "Strix Halo [Radeon Graphics / Radeon 8050S / 8060S Graphics]" from lspci.
  /\bstrix\s+halo\b/i,
  /\bradeon(?:\(tm\))?\s+80[56]0s\b/i,
  /\bryzen\s+ai\s+max\b/i,
];

/**
 * Whether this GPU shares memory with the CPU.
 *
 * `platform`/`arch` cover Apple Silicon, where the GPU model string is often
 * empty; the patterns cover NVIDIA's Grace-based and Jetson parts, which run
 * Linux on aarch64 and were previously treated as having discrete VRAM.
 */
function isUnifiedMemoryGpu({ model = '', platform = '', arch = '' } = {}) {
  if (platform === 'darwin' && arch === 'arm64') return true;
  const name = String(model || '');
  return UNIFIED_MEMORY_GPU_PATTERNS.some((pattern) => pattern.test(name));
}

/**
 * Utilization thresholds, set from measurement rather than intuition.
 *
 * Ten samples of an ordinary Windows desktop (browser and editor open, nothing
 * heavy) ranged 12–44% with a median near 30%. A threshold of 25% would fire on
 * most runs, and a warning that always fires is one users learn to dismiss — the
 * same trap as a status badge that contradicts its own panel.
 *
 * 45% therefore sits above normal desktop noise, and a real workload — a game,
 * a diffusion run, another model loaded — sustains far higher than that.
 * Callers should pass a MEDIAN of several samples: a single reading catches
 * spikes that no benchmark would actually notice.
 */
const HEAVY_UTILIZATION_PERCENT = 70;
const BUSY_UTILIZATION_PERCENT = 45;
/**
 * VRAM already committed before the model loads, as a share of total. A desktop
 * baseline on Windows is ~2.5GB of 12GB (~20%), so this sits well above that.
 */
const BUSY_VRAM_SHARE = 0.35;
const HEAVY_VRAM_SHARE = 0.55;

/**
 * Parse `nvidia-smi --query-gpu=... --format=csv,noheader,nounits`.
 *
 * Real captured output (RTX 4070, Windows):
 *   "0, NVIDIA GeForce RTX 4070, 2521, 12282, 31"
 *
 * Also tolerates the unit-bearing form, since `nounits` is not honored by every
 * driver version:
 *   "2521 MiB, 12282 MiB, 31 %"
 */
function parseNvidiaGpuQuery(output) {
  // One line per card. The first is GPU 0, but RigMatch sizes models for the
  // biggest card, so with two cards the load check and the speed test's watch
  // read one card while the models were sized for the other. Read every line
  // and keep the biggest card, as the AMD reader does.
  const readings = String(output ?? '')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'))
    .map(parseNvidiaLine)
    .filter(Boolean);
  return readings.reduce((best, reading) => (!best || reading.vramTotalMb > best.vramTotalMb ? reading : best), null);
}

function parseNvidiaLine(line) {
  const cells = line.split(',').map((c) => c.trim());
  // Each cell becomes a number or null, keeping its POSITION. Filtering the bad
  // ones out instead would let a malformed value shift the columns — "-5" for
  // used memory would drop out and the GPU index would slide into its place,
  // silently reporting 0 MB in use.
  const parsed = cells.map((c) => {
    const m = c.match(/^(\d+(?:\.\d+)?)\s*(MiB|MB|GiB|%)?$/i);
    if (!m) return null;
    const value = Number(m[1]);
    return /GiB/i.test(m[2] ?? '') ? value * 1024 : value;
  });

  // The name column is non-numeric, so the three values we want are always the
  // last three cells — with or without the leading index column.
  if (parsed.length < 3) return null;
  const [vramUsedMb, vramTotalMb, utilizationPercent] = parsed.slice(-3);
  if (vramUsedMb === null || vramTotalMb === null || utilizationPercent === null) return null;
  if (!Number.isFinite(vramTotalMb) || vramTotalMb <= 0) return null;
  if (!Number.isFinite(vramUsedMb) || vramUsedMb < 0) return null;
  if (!Number.isFinite(utilizationPercent) || utilizationPercent < 0 || utilizationPercent > 100) return null;

  return { vramUsedMb, vramTotalMb, utilizationPercent, source: 'nvidia-smi' };
}

/**
 * Parse `ioreg -r -d 1 -w 0 -c AGXAccelerator` (Apple Silicon).
 *
 * systeminformation reports no GPU utilization at all on Apple Silicon — model
 * and vendor come through, but `utilizationGpu` and `vram` are both null — so
 * without this RigMatch would answer "could not check" on every Mac forever.
 * IOKit exposes the real figures and, unlike `powermetrics`, needs no sudo.
 *
 * Real captured output (M4, idle):
 *   "PerformanceStatistics" = {"In use system memory (driver)"=0,
 *   "Alloc system memory"=2629632000,"Tiler Utilization %"=0,"recoveryCount"=0,
 *   "lastRecoveryTime"=0,"Renderer Utilization %"=0,"TiledSceneBytes"=0,
 *   "Device Utilization %"=0,"SplitSceneCount"=0,"Allocated PB Size"=75628544,
 *   "In use system memory"=763723776}
 *
 * No total is reported — the pool is system RAM — so vramTotalMb stays null.
 * That is fine: Apple Silicon is unified memory, where the memory criterion is
 * skipped and utilization decides alone.
 */
function parseIoregGpuStats(output) {
  const text = String(output ?? '');
  if (!text.includes('PerformanceStatistics')) return null;

  const num = (pattern) => {
    const match = text.match(pattern);
    if (!match) return null;
    const value = Number(match[1]);
    return Number.isFinite(value) ? value : null;
  };

  // "Device Utilization %" is the overall figure. Renderer and Tiler are the
  // sub-units; take the highest of those only if the overall one is missing,
  // since a busy tiler with an idle renderer is still a busy GPU.
  const device = num(/"Device Utilization %"\s*=\s*(\d+)/);
  const renderer = num(/"Renderer Utilization %"\s*=\s*(\d+)/);
  const tiler = num(/"Tiler Utilization %"\s*=\s*(\d+)/);
  const utilizationPercent = device ?? (renderer === null && tiler === null
    ? null
    : Math.max(renderer ?? 0, tiler ?? 0));
  if (utilizationPercent === null || utilizationPercent < 0 || utilizationPercent > 100) return null;

  // The trailing quote before "=" is what separates this from the neighboring
  // "In use system memory (driver)" key, which is a different (and usually zero)
  // figure.
  const inUseBytes = num(/"In use system memory"\s*=\s*(\d+)/);

  return {
    vramUsedMb: inUseBytes === null ? null : Math.round(inUseBytes / (1024 * 1024)),
    vramTotalMb: null,
    utilizationPercent,
    source: 'ioreg',
  };
}

const MIB = 1024 * 1024;

/**
 * An integrated GPU's "dedicated" memory is a slice of system RAM set aside in
 * the BIOS (a few hundred MB to a few GB), not a card's own memory, and what the
 * GPU really uses comes out of the shared pool. A share of that slice says
 * nothing about contention, so under this size only utilization is judged. No
 * discrete card that can run a RigScore tier (4 GB and up) is this small.
 */
const SHARED_CARVEOUT_MAX_MB = 3072;

/** The Microsoft Basic Render Driver (software rendering): never a card to measure. */
const SOFTWARE_ADAPTER_VENDOR = '1414';

const normalizeGpuName = (name) => String(name ?? '').toLowerCase().replace(/\((?:tm|r)\)/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

/** An adapter LUID as counters name it ("luid_0x00000000_0x00017162") or the registry holds it (hex), as one comparable string. */
function luidKey(high, low) {
  try {
    return ((BigInt(`0x${high}`) << 32n) | BigInt(`0x${low}`)).toString(16);
  } catch {
    return null;
  }
}

/**
 * Which of the PC's graphics adapters is the card to read: the one whose name
 * is the card RigMatch detected, else the one with the most dedicated memory.
 * The software renderer is never picked. Returns null when there is none.
 */
function pickWindowsAdapter(adapters, gpuName = '') {
  const real = (Array.isArray(adapters) ? adapters : [])
    .filter((adapter) => adapter && typeof adapter.luid === 'string' && adapter.luid && String(adapter.vendor).toLowerCase() !== SOFTWARE_ADAPTER_VENDOR);
  if (!real.length) return null;
  const largest = (list) => [...list].sort((a, b) => (Number(b.bytes) || 0) - (Number(a.bytes) || 0))[0];
  const want = normalizeGpuName(gpuName);
  if (want) {
    const named = real.filter((adapter) => {
      const have = normalizeGpuName(adapter.name);
      return have && (have === want || have.includes(want) || want.includes(have));
    });
    if (named.length) return largest(named);
  }
  return largest(real);
}

/**
 * Parse what gpuProbe.cjs's PowerShell script prints on Windows: the adapters
 * from the DirectX registry key (name, vendor, dedicated memory, LUID), and per
 * sample the WMI GPU performance counters (Win32_PerfFormattedData_
 * GPUPerformanceCounters_GPUAdapterMemory and ..._GPUEngine). Any vendor, since
 * these are Windows counters and not a vendor tool.
 *
 * Real captured output (Windows 11, an RTX 4070, an AMD Radeon integrated GPU
 * and the Basic Render Driver; two of five samples, engines at zero left out by
 * the script):
 *   {"adapters":[{"luid":"187f0","vendor":"1414","name":"Microsoft Basic Render
 *   Driver","bytes":0},{"luid":"17162","vendor":"10de","name":"NVIDIA GeForce
 *   RTX 4070","bytes":12593397760},{"luid":"18823","vendor":"1002","name":"AMD
 *   Radeon(TM) Graphics","bytes":2119970816}],"samples":[{"mem":[{"n":"luid_0x
 *   00000000_0x00017162_phys_0","b":4338479104}],"eng":[{"n":"pid_11828_luid_0x
 *   00000000_0x00017162_phys_0_eng_0_engtype_3D","u":25}]}, ...]}
 *
 * A card's utilization is that of its busiest engine, as Task Manager shows it
 * (Microsoft: "the percentage utilization of the busiest engine as a
 * representative of the overall GPU usage"); each engine's figure is the sum of
 * the processes using it. A sample with no memory row for the card is skipped:
 * without it the counters did not answer for this card, and zero engines would
 * read as an idle one.
 *
 * Returns one reading per usable sample, or [] when nothing can be read.
 */
function parseWindowsGpuProbe(output, { gpuName = '' } = {}) {
  const text = String(output ?? '');
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return [];
  let data;
  try {
    data = JSON.parse(text.slice(start, end + 1));
  } catch {
    return [];
  }
  const adapters = (Array.isArray(data?.adapters) ? data.adapters : []).map((adapter) => ({
    ...adapter,
    luid: typeof adapter?.luid === 'string' && /^[0-9a-f]+$/i.test(adapter.luid) ? BigInt(`0x${adapter.luid}`).toString(16) : '',
  }));
  const adapter = pickWindowsAdapter(adapters, gpuName);
  if (!adapter || !Array.isArray(data?.samples)) return [];

  const totalMb = Number(adapter.bytes) > 0 ? Number(adapter.bytes) / MIB : null;
  const readings = [];
  for (const sample of data.samples) {
    const memory = (Array.isArray(sample?.mem) ? sample.mem : []).find((row) => {
      const m = String(row?.n ?? '').match(/^luid_0x([0-9a-f]+)_0x([0-9a-f]+)_phys_\d+$/i);
      return m && luidKey(m[1], m[2]) === adapter.luid;
    });
    const usedBytes = Number(memory?.b);
    if (!memory || !Number.isFinite(usedBytes) || usedBytes < 0) continue;

    // Sum the processes on each engine, then take the busiest engine.
    const engines = new Map();
    for (const row of Array.isArray(sample?.eng) ? sample.eng : []) {
      const m = String(row?.n ?? '').match(/^pid_\d+_luid_0x([0-9a-f]+)_0x([0-9a-f]+)_phys_(\d+)_eng_(\d+)_engtype_/i);
      const percent = Number(row?.u);
      if (!m || luidKey(m[1], m[2]) !== adapter.luid || !Number.isFinite(percent) || percent < 0) continue;
      const key = `${m[3]}:${m[4]}`;
      engines.set(key, (engines.get(key) ?? 0) + percent);
    }
    const utilizationPercent = Math.min(100, Math.max(0, ...engines.values()));
    readings.push({
      vramUsedMb: usedBytes / MIB,
      vramTotalMb: totalMb,
      utilizationPercent,
      memoryShared: totalMb !== null && totalMb < SHARED_CARVEOUT_MAX_MB,
      source: 'windows-counters',
    });
  }
  return readings;
}

/**
 * One amdgpu card's reading from its sysfs files (Linux). The kernel
 * documentation (docs.kernel.org/gpu/amdgpu/driver-misc.html and thermal.html)
 * gives them as:
 *   mem_info_vram_total  "returns the total amount of VRAM in bytes"
 *   mem_info_vram_used   "returns the total amount of currently used VRAM in bytes"
 *   gpu_busy_percent     "reading how busy the GPU is as a percentage"
 * Each file holds one decimal number and a newline. Returns null unless all
 * three parse, so a half-readable card is "not checked", not "idle".
 */
function parseAmdSysfs({ vramUsed, vramTotal, busyPercent } = {}) {
  const whole = (text) => (/^\s*\d+\s*$/.test(String(text ?? '')) ? Number(text) : null);
  const used = whole(vramUsed);
  const total = whole(vramTotal);
  const busy = whole(busyPercent);
  if (used === null || total === null || busy === null || total <= 0 || used > total || busy > 100) return null;
  const totalMb = total / MIB;
  return {
    vramUsedMb: used / MIB,
    vramTotalMb: totalMb,
    utilizationPercent: busy,
    memoryShared: totalMb < SHARED_CARVEOUT_MAX_MB,
    source: 'amdgpu-sysfs',
  };
}

/**
 * Why a card could not be read, in a plain sentence, for the "not checked"
 * message. Says what RigMatch lacks, not that the card is idle.
 */
function describeUnreadable({ platform = '', arch = '', gpuName = '' } = {}) {
  const name = String(gpuName ?? '');
  const vendor = /nvidia|geforce|quadro|\brtx\b|\bgtx\b/i.test(name) ? 'nvidia'
    : /\bamd\b|radeon|\bati\b/i.test(name) ? 'amd'
      : /intel|\barc\b|iris|\buhd\b/i.test(name) ? 'intel'
        : '';
  if (platform === 'linux') {
    if (vendor === 'intel') return "RigMatch has no way to read an Intel graphics card's load on Linux.";
    if (vendor === 'amd') return "The AMD driver did not report the card's load.";
    if (vendor === 'nvidia') return "nvidia-smi did not report the card's load.";
    return "RigMatch cannot read this graphics card's load on Linux.";
  }
  if (platform === 'win32') return "Windows did not report the graphics card's load.";
  if (platform === 'darwin') {
    return arch === 'arm64'
      ? "macOS did not report the GPU's load."
      : "RigMatch cannot read a Mac's GPU load unless it is Apple Silicon.";
  }
  return "RigMatch has no way to read this graphics card's load.";
}

/**
 * Match running process names against the known-heavy allowlist.
 *
 * Accepts a list of process names or full paths from any source (tasklist, ps,
 * nvidia-smi). Only allowlisted programs are ever returned, so a caller cannot
 * accidentally surface explorer.exe from nvidia-smi's process list.
 */
function matchKnownGpuApps(processNames, ownProcessNames = []) {
  const ignore = new Set(
    ['rigmatch', 'rigmatch.ai', 'ollama', 'ollama app', 'ollama_llama_server', ...ownProcessNames]
      .map((n) => n.toLowerCase()),
  );
  const found = new Map();

  for (const raw of processNames ?? []) {
    if (typeof raw !== 'string' || !raw.trim()) continue;
    // Base name, lowercased, from either a path or a bare name.
    const base = raw.trim().replace(/\\/g, '/').split('/').pop().toLowerCase();
    if (!base || base.startsWith('[')) continue; // "[Insufficient Permissions]"
    if (ignore.has(base) || ignore.has(base.replace(/\.exe$/, ''))) continue;

    for (const app of KNOWN_GPU_HEAVY_APPS) {
      if (app.exact ? base === app.match || base === `${app.match}.exe` : base.includes(app.match)) {
        found.set(app.label, true);
        break;
      }
    }
  }

  return [...found.keys()];
}

/**
 * Turn a reading into a contention level plus a plain-English reason.
 *
 * Returns `unknown` when there is no usable reading — never `clear`. The two
 * mean different things to a user deciding whether to trust a score.
 */
function assessGpuContention(reading, knownApps = [], options = {}) {
  // `options.reason`: why the card could not be read, kept on an unknown result.
  const unknown = () => ({
    level: 'unknown', reasons: [], apps: [], utilizationPercent: null, vramUsedPercent: null,
    ...(options.reason ? { reason: options.reason } : {}),
    ...(options.unifiedMemory ? { shared: true } : {}),
  });
  if (!reading || typeof reading !== 'object') return unknown();

  const utilization = Number.isFinite(reading.utilizationPercent) ? reading.utilizationPercent : null;
  const vramShare = Number.isFinite(reading.vramUsedPercent)
    ? reading.vramUsedPercent / 100
    : (Number.isFinite(reading.vramUsedMb) && Number.isFinite(reading.vramTotalMb) && reading.vramTotalMb > 0
      ? reading.vramUsedMb / reading.vramTotalMb
      : null);

  // On a shared pool the memory figure is ignored below, so a reading with
  // nothing else in it has told us nothing: not checked, rather than clear.
  const judgesMemory = vramShare !== null && !options.unifiedMemory && !reading.memoryShared;
  if (utilization === null && !judgesMemory) return unknown();

  // A computer with one pool of shared memory has a GPU, not a graphics card.
  const gpu = options.unifiedMemory ? 'GPU' : 'graphics card';
  const reasons = [];
  let level = 'clear';
  const raise = (next) => {
    const rank = { clear: 0, busy: 1, heavy: 2 };
    if (rank[next] > rank[level]) level = next;
  };

  if (utilization !== null) {
    if (utilization >= HEAVY_UTILIZATION_PERCENT) {
      raise('heavy');
      reasons.push(`the ${gpu} is already ${Math.round(utilization)}% busy`);
    } else if (utilization >= BUSY_UTILIZATION_PERCENT) {
      raise('busy');
      reasons.push(`the ${gpu} is ${Math.round(utilization)}% busy`);
    }
  }

  // On unified-memory hardware — Apple Silicon, NVIDIA Grace/GB10, Jetson — the
  // "GPU memory" figure is the pool the CPU also uses, so ordinary RAM pressure
  // would read as GPU contention. Utilization still means what it says, so that
  // criterion stands alone there.
  if (judgesMemory) {
    const percent = Math.round(vramShare * 100);
    if (vramShare >= HEAVY_VRAM_SHARE) {
      raise('heavy');
      reasons.push(`${percent}% of its memory is already in use`);
    } else if (vramShare >= BUSY_VRAM_SHARE) {
      raise('busy');
      reasons.push(`${percent}% of its memory is in use`);
    }
  }

  // A known-heavy app running is itself a reason to warn, even if this instant's
  // sample looks quiet — a game between frames can read low.
  const apps = Array.isArray(knownApps) ? knownApps.filter(Boolean) : [];
  if (apps.length) raise('busy');

  return {
    level,
    reasons,
    apps,
    utilizationPercent: utilization,
    vramUsedPercent: vramShare === null ? null : Math.round(vramShare * 100),
    ...(options.unifiedMemory ? { shared: true } : {}),
  };
}

/**
 * Mid-run: did something join the card while a speed test ran?
 *
 * Judging only; when and how the card is read is gpuProbe.createGpuWatch's,
 * which reads utilization only after the card has had time to go quiet
 * (nvidia-smi's utilization is "the past sample period", up to a second), so the
 * model's own work is not in it. What is left is another program's. Three
 * signals, each against a baseline:
 *   - utilization: at the "heavy" threshold or above, whenever it started (a
 *     card hammered between a test's requests is hammered for the test, and the
 *     next tier of the same test begins with the program already there); or at
 *     the "busy" threshold and at least this many points above the baseline, so
 *     a desktop that was already at 40% is not "joined" by a 48% reading.
 *   - memory: grown by this much since the model finished loading. The larger of
 *     an absolute step and a share of the card, so a browser tab's churn
 *     (hundreds of MB) is not a program joining. Not judged on a shared pool,
 *     where ordinary RAM use would count.
 *   - a known graphics-heavy program (the same allowlist) that was not running
 *     when the test began.
 * A program that joins and leaves between two checks is not seen.
 */
const MIDRUN_UTILIZATION_RISE = 20;
const MIDRUN_VRAM_GROWTH_MB = 1024;
const MIDRUN_VRAM_GROWTH_SHARE = 0.08;

function judgeMidRun({ baseline = null, reference = null, current = null, baselineApps = [], currentApps = [], ignoreApps = [], unifiedMemory = false } = {}) {
  const reasons = [];
  const finite = (value) => Number.isFinite(value);
  if (current) {
    if (finite(current.utilizationPercent)) {
      const busy = current.utilizationPercent;
      const was = finite(baseline?.utilizationPercent) ? baseline.utilizationPercent : 0;
      if (busy >= HEAVY_UTILIZATION_PERCENT || (busy >= BUSY_UTILIZATION_PERCENT && busy - was >= MIDRUN_UTILIZATION_RISE)) {
        reasons.push(`the ${unifiedMemory ? 'GPU' : 'graphics card'} was ${Math.round(busy)}% busy between the runs`);
      }
    }
    if (!unifiedMemory && !current.memoryShared && finite(current.vramUsedMb) && finite(reference?.vramUsedMb)) {
      const step = Math.max(MIDRUN_VRAM_GROWTH_MB, finite(current.vramTotalMb) ? MIDRUN_VRAM_GROWTH_SHARE * current.vramTotalMb : 0);
      const grew = current.vramUsedMb - reference.vramUsedMb;
      if (grew >= step) reasons.push(`about ${(grew / 1024).toFixed(1)} GB more graphics memory was in use than when the model had loaded`);
    }
  }
  const before = new Set([...baselineApps, ...ignoreApps]);
  const started = (Array.isArray(currentApps) ? currentApps : []).filter((app) => !before.has(app));
  if (started.length) reasons.push(`${started.join(' and ')} started while the test ran`);
  return { disturbed: reasons.length > 0, reasons };
}

/**
 * The one sentence shown to the user. Never instructs closing anything we are
 * not confident about, and says plainly when we could not check.
 */
function describeGpuContention(assessment) {
  if (!assessment || assessment.level === 'unknown') {
    // `reason` is why the card could not be read (describeUnreadable), when known.
    const why = assessment?.reason ? ` ${assessment.reason}` : '';
    return `RigMatch could not check whether other programs are using ${assessment?.shared ? 'the GPU' : 'your graphics card'}.${why} If something heavy is open, close it for the most accurate scores.`;
  }
  if (assessment.level === 'clear') return '';

  const reasons = assessment.reasons.length
    ? assessment.reasons.join(' and ')
    : `${assessment.shared ? 'the GPU' : 'your graphics card'} looks busy`;
  const named = assessment.apps.length
    ? ` ${assessment.apps.join(' and ')} ${assessment.apps.length === 1 ? 'is' : 'are'} running.`
    : '';
  const severity = assessment.level === 'heavy'
    ? 'Scores from this run will be noticeably lower than this computer can really do.'
    : 'Scores may come out a little lower than this computer can really do.';

  return `Before starting: ${reasons}.${named} ${severity} Closing other graphics-heavy programs gives the most accurate result.`;
}

/**
 * Median of a sample set, so one transient spike cannot trigger a warning. The
 * measured desktop baseline swings 12–44% second to second; the median of five
 * readings is stable where any single one is not.
 */
function medianOf(values) {
  const usable = (values ?? [])
    // Number(null) is 0 and Number('') is 0, so a failed sample would be counted
    // as 0% busy and drag the median down — under-reporting contention exactly
    // when a probe is misbehaving. Reject non-numbers before coercing.
    .filter((v) => typeof v === 'number' || (typeof v === 'string' && v.trim() !== ''))
    .map(Number)
    .filter((n) => Number.isFinite(n))
    .sort((a, b) => a - b);
  if (!usable.length) return null;
  const mid = Math.floor(usable.length / 2);
  return usable.length % 2 ? usable[mid] : (usable[mid - 1] + usable[mid]) / 2;
}

/** Collapse several readings into one by taking the median of each figure. */
function medianReading(readings) {
  const usable = (readings ?? []).filter(Boolean);
  if (!usable.length) return null;
  const pick = (key) => medianOf(usable.map((r) => r[key]));
  return {
    vramUsedMb: pick('vramUsedMb'),
    vramTotalMb: pick('vramTotalMb'),
    vramUsedPercent: pick('vramUsedPercent'),
    utilizationPercent: pick('utilizationPercent'),
    ...(usable[0].memoryShared ? { memoryShared: true } : {}),
    samples: usable.length,
    source: usable[0].source,
  };
}

module.exports = {
  KNOWN_GPU_HEAVY_APPS,
  UNIFIED_MEMORY_GPU_PATTERNS,
  isUnifiedMemoryGpu,
  medianOf,
  medianReading,
  BUSY_UTILIZATION_PERCENT,
  HEAVY_UTILIZATION_PERCENT,
  BUSY_VRAM_SHARE,
  HEAVY_VRAM_SHARE,
  parseNvidiaGpuQuery,
  parseIoregGpuStats,
  parseWindowsGpuProbe,
  pickWindowsAdapter,
  parseAmdSysfs,
  describeUnreadable,
  judgeMidRun,
  MIDRUN_UTILIZATION_RISE,
  MIDRUN_VRAM_GROWTH_MB,
  MIDRUN_VRAM_GROWTH_SHARE,
  SHARED_CARVEOUT_MAX_MB,
  matchKnownGpuApps,
  assessGpuContention,
  describeGpuContention,
};
