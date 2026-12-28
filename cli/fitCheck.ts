// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
/**
 * The command-line fit check, minus everything that touches the machine.
 *
 * Which models, graded how, printed how: rigmatch-fit.ts detects the hardware
 * and asks Ollama what is installed, then hands both to these. Kept apart so
 * the tests can feed in a 12 GB card and read the table back without a GPU.
 *
 * The models are the catalog snapshot the app ships for when it is offline
 * (electron/ollamaCapabilities.json, taken at release time), and every grade
 * comes from src/lib/modelGrade.ts, the module the Models list uses. An
 * installed model is graded on what Ollama reports for it, as the app does
 * (mergeModelRows), so the two agree about the models you have.
 */

import { isIP } from 'node:net';
import snapshot from '../electron/ollamaCapabilities.json' with { type: 'json' };
import ollamaCatalog from '../electron/ollamaCatalog.cjs';
import { cardSplit, gradeModel, mixtureSpillFit, pullCommand, unifiedMemoryFit, type FitGrade, type GradeRow, type KvCacheType } from '../src/lib/modelGrade.ts';
import { kvCacheSteps } from '../src/lib/kvCacheTip.ts';
import { canGenerateText, isEmbeddingModel } from '../src/lib/modelCatalog.ts';
import { isSpecialistModel } from '../src/lib/chooseLineup.ts';
import { NON_CHAT_NOTE, NON_CHAT_TAG, nonChatKind, type NonChatKind } from '../src/lib/modelKind.ts';
import { gpuDriverMessage, type GpuDriverProblem } from '../src/lib/gpuDriver.ts';

export type Provider = 'ollama' | 'lm-studio';

export type FitHardware = {
  gpu: string;
  vramGb: number;
  unifiedMemory: boolean;
  ramGb: number;
  platform: string;
  arch: string;
  /** 'detected', or 'flag' when --vram replaced the card. */
  source: 'detected' | 'flag';
  /** --vram 0: there is no graphics card, as opposed to one nobody could read. */
  noGpu?: boolean;
  driverProblem?: GpuDriverProblem | null;
  /** Two or more cards that split models (pooledCards in systemProfile.cjs); vramGb is what they hold together. */
  cards?: Array<{ model: string; vramGb: number }>;
  /** The KV cache the local Ollama runs (ollamaSettings.cjs), which sets how long a chat fits. */
  kvCache?: KvCacheType;
};

/** What Ollama's /api/tags lists: sizes in GiB, as the app reads them. */
export type InstalledModel = {
  name: string; sizeGb: number; params?: string;
  /** Ollama's quantization_level ("Q4_K_M", "Q2_0"): below 4 bits the grade counts it as a smaller model. */
  quantization?: string;
  /** One of Ollama's cloud models: listed here, but it runs on Ollama's servers, not on this computer. */
  remote?: boolean;
  /** Built on an encoder (BERT, RoBERTa), so it only embeds text: paraphrase-multilingual says so nowhere in its name. */
  embedding?: boolean;
};

/**
 * A cloud model: Ollama lists it like any other, but it runs on Ollama's
 * servers. Ollama marks one with a remote host in /api/tags; a name ending in
 * -cloud or :cloud is the same thing before it has been pulled.
 */
export const CLOUD_TAG = /[:-]cloud$/i;
export const isCloudModel = (model: { name: string; remote?: boolean }) => Boolean(model.remote) || CLOUD_TAG.test(model.name);

/**
 * Where Ollama listens, read from OLLAMA_HOST the way Ollama's own client
 * reads it (envconfig.Host): with no scheme the port defaults to 11434, with
 * http:// to 80 and with https:// to 443, and a path is kept, so a proxy at
 * https://example.com/ollama works. "0.0.0.0" means this machine.
 */
export function ollamaUrl(raw = process.env.OLLAMA_HOST): string {
  // Ollama's client trims the quotes a shell leaves around the value, and
  // `set OLLAMA_HOST="127.0.0.1:11434"` in Windows cmd keeps them.
  const value = raw?.trim().replace(/^["']+|["']+$/g, '').trim() || '127.0.0.1:11434';
  const notAnAddress = (why: string) => new Error(`OLLAMA_HOST is "${value}", which is not an address: ${why}`);
  const scheme = value.match(/^(https?):\/\//i)?.[1].toLowerCase();
  const rest = scheme ? value.slice(scheme.length + 3) : value;
  const slash = rest.indexOf('/');
  const hostPort = slash < 0 ? rest : rest.slice(0, slash);
  const path = slash < 0 ? '' : rest.slice(slash).replace(/\/+$/, '');
  // "::1" with no brackets and no port: Ollama's client takes it as the host, on its default port.
  const bareIpv6 = isIP(hostPort) === 6;
  const withPort = bareIpv6 ? null : hostPort.match(/^(\[[^\]]+\]|[^:]*):(\d+)$/);
  const host = bareIpv6 ? `[${hostPort}]` : withPort ? withPort[1] : hostPort;
  const port = withPort ? withPort[2] : scheme === 'https' ? '443' : scheme === 'http' ? '80' : '11434';
  // A server address that means "every interface" (":11434", 0.0.0.0, ::) is this computer to a client.
  const local = !host || ['0.0.0.0', '::', '[::]'].includes(host);
  // A port that is not a number left the colon in the host: "not_a_host:xx"
  // came out as http://not_a_host:xx:11434.
  if (!local && !withPort && !bareIpv6 && hostPort.includes(':') && !/^\[[^\]]+\]$/.test(hostPort)) {
    throw notAnAddress('the part after the colon should be a port number, as in 127.0.0.1:11434.');
  }
  // Port 0 and 99999 are digits, but no server listens on them: said here, not as "did not answer".
  if (Number(port) < 1 || Number(port) > 65535) throw notAnAddress('a port is a number from 1 to 65535, as in 127.0.0.1:11434.');
  // Only a space is refused here. "evil@localhost" and "127.0.0.1#@evil.com" are left to the
  // URL parser, which reads where they point, and assertLocalOllama then judges that.
  if (!local && (host.startsWith('[') ? isIP(host.slice(1, -1)) !== 6 : /\s/.test(host))) {
    throw notAnAddress(host.startsWith('[') ? 'what is in the brackets is not an IPv6 address.' : 'it has a space in it.');
  }
  const url = `${scheme ?? 'http'}://${local ? '127.0.0.1' : host}:${port}${path}`;
  try {
    new URL(url);
  } catch {
    throw notAnAddress('it cannot be read as a web address.');
  }
  return url;
}

/** More memory than any graphics card or Mac has: a typo, not a computer. */
const VRAM_FLAG_MAX_GB = 1024;

/**
 * --vram's number. "" was read as 0, so `--vram ""` graded for no graphics
 * card without a word, and 99999 was taken as a card.
 */
export function parseVramFlag(vramFlag: string): number {
  // Digits and one point only: Number() read 0x10 as 16 and 1e2 as 100.
  const vramGb = /^(?:\d+\.?\d*|\.\d+)$/.test(vramFlag.trim()) ? Number(vramFlag) : Number.NaN;
  if (!Number.isFinite(vramGb) || vramGb < 0 || vramGb > VRAM_FLAG_MAX_GB) {
    throw new Error(`--vram takes a number of GB from 0 to ${VRAM_FLAG_MAX_GB}, such as --vram 12, not "${vramFlag}".`);
  }
  return vramGb;
}

/**
 * `--vram -1` reads as "--vram with no value, then an option called -1" to
 * Node's parser, which says the argument is ambiguous. Joined as --vram=-1 it
 * reaches parseVramFlag, which says what a size is.
 */
export function joinNegativeVram(args: readonly string[]): string[] {
  const joined: string[] = [];
  for (let at = 0; at < args.length; at += 1) {
    if (args[at] === '--vram' && /^-[\d.]/.test(args[at + 1] ?? '')) {
      joined.push(`--vram=${args[at + 1]}`);
      at += 1;
    } else joined.push(args[at]);
  }
  return joined;
}

/**
 * The computer --vram describes. On shared memory (a Mac, a Jetson) it is this
 * chip with that much memory: as "A 16 GB graphics card", a 16 GB Mac was
 * graded about 4.7 times faster than the same Mac detected. 0 means no
 * graphics card at all, which is graded as such: a model too big for the
 * processor is an F.
 */
export function flaggedHardware(vramGb: number, detected: FitHardware | null, common: Pick<FitHardware, 'platform' | 'arch'>, ramGb: number): FitHardware {
  if (vramGb === 0) return { ...common, gpu: 'No graphics card', vramGb: 0, unifiedMemory: false, ramGb, source: 'flag', noGpu: true };
  if (detected?.unifiedMemory) return { ...detected, vramGb, ramGb: vramGb, source: 'flag', driverProblem: null };
  return { ...common, gpu: `${anOrA(vramGb)} ${vramGb} GB graphics card`, vramGb, unifiedMemory: false, ramGb, source: 'flag' };
}

/** "An 8 GB", "An 11 GB", "An 18 GB", "An 80 GB", but "A 12 GB": the number is read aloud. */
const anOrA = (gb: number) => (/^(8|11$|11\.|18$|18\.)/.test(String(gb)) ? 'An' : 'A');

/** A catalog size, with the other names Ollama lists it under. */
export type CatalogRow = GradeRow & { aliases?: string[] };

export type RankedModel = {
  row: CatalogRow;
  grade: FitGrade;
  installed: boolean;
  /** `ollama run` for a model you have, under the name Ollama lists it by; a download command otherwise. */
  command: string;
  /** Set for a model that does not chat (a decision model): it is listed, but not graded as one. */
  kind: NonChatKind | null;
};

/** `appleSizeGb`: what an Apple chip downloads for this tag, where that is not `sizeGb` (the MLX build). */
type SnapshotSize = { inputs?: string[]; sizeGb?: number; appleSizeGb?: number; cloudOnly?: boolean };
type SnapshotFamily = { badges: string[]; description?: string; sizes: Record<string, SnapshotSize> };

/** The catalog's own reading of a family page (electron/ollamaCatalog.cjs), typed for this file. */
const capabilitiesFor = ollamaCatalog.ollamaCapabilitiesFor as (facts: {
  name: string; tag: string; inputs?: string[]; badges?: string[]; description?: string;
}) => string[] | null;

/** A plain size: "8b", "0.6b", "135m", "e4b", "8x7b", "35b-a3b" — not a quantization, a cloud tag or an MLX build. */
const SIZE_TAG = /^(?:\d+(?:\.\d+)?[mb]|\d+(?:\.\d+)?b-a\d+(?:\.\d+)?b|e\d+(?:\.\d+)?b|\d+x\d+(?:\.\d+)?b)$/i;

/** The snapshot holds ollama.com's decimal GB; graded in GiB, as the app's catalog is. */
const toGiB = ollamaCatalog.decimalGbToGiB as (decimalGb: number) => number;

/**
 * One row per downloadable size in the snapshot.
 *
 * `latest` is kept only where no plain size weighs the same, since it is
 * usually one of them under another name; that size then answers to
 * family:latest as well, which is what Ollama lists after `ollama pull gemma3`.
 * Embedding models, image makers and speech models are left out: the question
 * here is which model to chat with. Decision models (kev, d3) stay in, marked,
 * for --all and --installed: they are real models, just not chat ones.
 *
 * `apple` sizes each row as an Apple chip downloads it (see catalogFor).
 */
export function catalogRows(
  families: Record<string, SnapshotFamily> = snapshot.families as Record<string, SnapshotFamily>,
  { apple = false }: { apple?: boolean } = {},
): CatalogRow[] {
  const rows: CatalogRow[] = [];
  for (const [family, facts] of Object.entries(families)) {
    const sizes = Object.entries(facts.sizes ?? {}).filter(([, size]) => !size.cloudOnly && (size.sizeGb ?? 0) > 0);
    // "26b" and "26b-a4b" of the same weight are one download under two names; the plain one stays.
    const plain = sizes.filter(([tag, size]) => SIZE_TAG.test(tag)
      && !sizes.some(([other, { sizeGb }]) => tag.startsWith(`${other}-a`) && sizeGb === size.sizeGb));
    const latest = sizes.find(([tag]) => tag === 'latest');
    const twin = latest && plain.find(([, size]) => size.sizeGb === latest[1].sizeGb);
    const kept = latest && !twin ? [...plain, latest] : plain;
    for (const [tag, size] of kept) {
      const name = `${family}:${tag}`;
      const capabilities = capabilitiesFor({
        name: family, tag, inputs: size.inputs, badges: facts.badges, description: facts.description,
      }) ?? undefined;
      // "Latest" and "Unknown" are labels, not sizes; the grade reads the download instead.
      const params = ollamaCatalog.inferParamsFromTag(tag, size.sizeGb);
      const listedGb = (apple && size.appleSizeGb) || size.sizeGb || 0;
      const row: CatalogRow = {
        name, displayName: name, params: /^\d/.test(params) ? params : '', sizeGb: toGiB(listedGb), capabilities,
        description: facts.description, ...(twin && twin[0] === tag ? { aliases: [`${family}:latest`] } : {}),
      };
      if (isListed(row)) rows.push(row);
    }
  }
  return rows;
}

/**
 * The catalog as this computer downloads it. A tag can hold two builds:
 * Ollama gives an Apple chip the MLX one, which is not the size the other
 * build is (gemma4:e4b is 6.6 GB on a PC and 9.5 GB on a Mac).
 */
export function catalogFor(hardware: Pick<FitHardware, 'platform' | 'arch'>): CatalogRow[] {
  return catalogRows(undefined, { apple: hardware.platform === 'darwin' && hardware.arch === 'arm64' });
}

/** Worth a row in the list: a chat model, or a decision model shown as what it is. */
function isListed(row: GradeRow): boolean {
  const kind = nonChatKind(row);
  if (kind) return kind === 'decision';
  return canGenerateText(row) && !isEmbeddingModel(row.name);
}

/**
 * Grade every model, best first: by points, then the bigger model, then the
 * name. An installed model is graded on Ollama's own size and parameter count
 * for it, and installed models the snapshot does not know (a Hugging Face
 * import, a custom build) are graded too. A mixture of experts too big for
 * graphics memory gets the app's "RAM assist" fit where it would still run at
 * a usable speed (mixtureSpillFit).
 */
export function rankModels(
  catalog: CatalogRow[],
  machine: Pick<FitHardware, 'vramGb' | 'unifiedMemory'> & Partial<Pick<FitHardware, 'gpu' | 'ramGb' | 'noGpu' | 'cards' | 'kvCache'>>,
  { installed = null, provider = 'ollama' }: { installed?: InstalledModel[] | null; provider?: Provider } = {},
): RankedModel[] {
  const hardware = { ...machine, ...cardSplit(machine.cards) };
  // A cloud model runs on Ollama's servers, so this computer has nothing to grade for it.
  const local = (installed ?? []).filter((model) => !isCloudModel(model));
  const byName = new Map(local.map((model) => [model.name, model]));
  const known = new Set(catalog.flatMap((row) => [row.name, ...(row.aliases ?? [])]));
  const extra: CatalogRow[] = local
    .filter((model) => !known.has(model.name) && !model.embedding)
    .map((model) => ({ name: model.name, displayName: model.name, params: model.params ?? '', sizeGb: model.sizeGb || null, quantization: model.quantization }))
    .filter(isListed);
  return [...catalog, ...extra]
    .map((listed) => {
      const have = [listed.name, ...(listed.aliases ?? [])].map((name) => byName.get(name)).find(Boolean);
      const merged: CatalogRow = have
        ? { ...listed, sizeGb: have.sizeGb || listed.sizeGb, params: have.params || listed.params, quantization: have.quantization }
        : listed;
      const spill = mixtureSpillFit(merged, hardware) ?? unifiedMemoryFit(merged, hardware);
      const row = spill ? { ...merged, fitOverride: spill } : merged;
      return {
        row,
        grade: gradeModel(row, hardware),
        installed: Boolean(have),
        command: have && provider === 'ollama' ? `ollama run ${have.name}` : pullCommand(row.name, provider),
        kind: nonChatKind(row),
      };
    })
    // Models that do not chat go after the ones that do: their points are the
    // fit alone, and a 600M decision model would otherwise outrank a chat model.
    .sort((a, b) => Number(Boolean(a.kind)) - Number(Boolean(b.kind))
      || (b.grade.points ?? -1) - (a.grade.points ?? -1)
      || (b.row.sizeGb ?? 0) - (a.row.sizeGb ?? 0)
      || a.row.name.localeCompare(b.row.name));
}

/**
 * Families built for one job rather than for talking to: code completion and
 * coding agents, SQL, maths, function calling, classification and decision
 * models, document reading and extraction, fact-checking, medicine and
 * translation. Read from the family name, or from its page's description
 * where the name does not say ("fast classification"). The safety classifiers
 * and OCR models Simple Mode leaves out are caught by isSpecialistModel, and
 * the models that do not chat at all (decision, speech) by nonChatKind, the
 * definition the app shares.
 */
const NICHE_FAMILY = /code|coder|devstral|sql|math|nexusraven|firefunction|tool-use|medllama|medgemma|meditron|translategemma/i;
const NICHE_DESCRIPTION = new RegExp([
  'code completion', 'text-to-sql', 'function calling', String.raw`\bfor (?:agentic )?coding\b`, 'agentic software engineer',
  'classification', 'document understanding', 'information extraction',
  'fact-checking', 'to markdown', 'semantic search', 'detect risks', 'safety reasoning',
].join('|'), 'i');

/** A model for conversation in general, as opposed to one job (NICHE_FAMILY) or none at all (nonChatKind). */
export function isGeneralModel(row: GradeRow): boolean {
  const name = row.displayName ?? row.name;
  return !nonChatKind(row) && !isSpecialistModel(name) && !NICHE_FAMILY.test(name.split(':')[0]) && !NICHE_DESCRIPTION.test(row.description ?? '');
}

/**
 * The models the default list draws from: general ones that run here. The
 * question it answers is "which model should I chat with"; --all has the
 * rest. Without this the top of a 12 GB card's list was codegeex4, yi-coder
 * and nexusraven, and with no GPU it was starcoder2 and duckdb-nsql.
 */
export function inDefaultList(model: RankedModel): boolean {
  return model.grade.letter !== 'F' && model.grade.letter !== '?' && isGeneralModel(model.row);
}

const pad = (text: string, width: number) => text + ' '.repeat(Math.max(0, width - text.length));
const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`;
const gb = (value: number) => `${Math.round(value * 10) / 10} GB`;

/** "Sweet spot", not "Good fit · 9.3 GB": the size has its own column. */
const fitLabel = (grade: FitGrade) => grade.fit.label.replace(/\s*·.*$/, '');

/** Words to lines no wider than the terminal. Unlimited when it is not a terminal. */
export function wrap(text: string, columns: number | undefined): string[] {
  if (!columns || text.length <= columns) return [text];
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(' ')) {
    if (line && line.length + 1 + word.length > columns) {
      lines.push(line);
      line = word;
    } else {
      line = line ? `${line} ${word}` : word;
    }
  }
  return [...lines, line];
}

/**
 * The show's sign, bulbs and all, for people reading in a terminal. Plain
 * ASCII like everything else here, and 41 columns wide.
 */
export const MARQUEE_BORDER = `${'o-*-'.repeat(10)}o`;

/** The sign with a show's name and its question: "fit check", or the speed test's. */
export function marquee(title: string, question: string): string[] {
  return [
    MARQUEE_BORDER,
    ...[`R I G M A T C H     ${title}`, question].map((text) => `|   ${pad(text, MARQUEE_BORDER.length - 5)}|`),
    MARQUEE_BORDER,
  ];
}

const MARQUEE = marquee('fit check', 'Who will your PC go home with?');

/**
 * The card line, in plain ASCII. Windows PowerShell 5.1 reads a captured
 * program's output in the console's code page, and the "·" these used turned
 * into "┬╖" there.
 */
export function describeHardware(hardware: FitHardware): string {
  if (hardware.cards && hardware.cards.length > 1) {
    const models = [...new Set(hardware.cards.map((card) => card.model))];
    const named = models.length === 1 ? `${hardware.cards.length} x ${models[0]}` : hardware.cards.map((card) => card.model).join(' + ');
    return [named, `${gb(hardware.vramGb)} graphics memory across ${hardware.cards.length} cards`, `${gb(hardware.ramGb)} system memory`].join(', ');
  }
  const memory = hardware.unifiedMemory
    ? `${gb(hardware.vramGb)} shared memory`
    : hardware.vramGb > 0 ? `${gb(hardware.vramGb)} graphics memory` : hardware.noGpu ? null : 'no graphics memory found';
  return [hardware.gpu, memory, `${gb(hardware.ramGb)} system memory`].filter(Boolean).join(', ');
}

/**
 * The table people read: ASCII only, and no wider than the terminal. When it
 * would wrap, the command column goes first (it repeats the model's name)
 * with one line saying how to get any of them, then the Fit column.
 *
 * `show` adds the game-show dressing, the marquee and a closing Top Match
 * line, for a terminal. Output piped to a file or a script stays plain.
 */
export function formatTable(
  models: RankedModel[],
  hardware: FitHardware,
  { provider = 'ollama', ollamaReachable = false, all = false, installedOnly = false, limit = 20, columns, show = false }: {
    provider?: Provider; ollamaReachable?: boolean; all?: boolean; installedOnly?: boolean; limit?: number; columns?: number; show?: boolean;
  } = {},
): string {
  const running = models.filter(inDefaultList);
  const installed = models.filter((model) => model.installed);
  const shown = installedOnly ? installed : all ? models : running.slice(0, limit);
  const markedHere = shown.filter((model) => model.installed).length;
  // A terminal too narrow for the sign gets the plain title.
  const marquee = show && (!columns || columns >= MARQUEE_BORDER.length);
  const prose: string[] = [describeHardware(hardware)];
  if (hardware.source === 'flag') prose.push(`Graded for the ${hardware.unifiedMemory ? 'shared' : 'graphics'} memory you gave with --vram, not this computer's.`);
  if (hardware.driverProblem) prose.push(gpuDriverMessage(hardware.driverProblem));
  if (provider === 'lm-studio') {
    prose.push('LM Studio names models its own way, so each command is a search: lms get shows what it found before downloading.');
  } else {
    // Installed models are often not among the best 20 for this PC, so the
    // line says how many of them the list actually shows.
    const count = installed.length;
    prose.push(!ollamaReachable
      ? `Ollama is not running here, so ${installedOnly ? 'there is no telling what is installed' : 'installed models are not marked'}.`
      : count === 0 ? 'Ollama is running, with none of these installed yet.'
        : installedOnly ? `Ollama is running: your ${plural(count, 'installed model')}, best first.`
          : markedHere === count ? `Ollama is running: ${count} of these ${count === 1 ? 'is' : 'are'} installed, marked *.`
            : markedHere === 0 ? `Ollama is running with ${plural(count, 'model')} installed, none of them in this list. --installed lists them.`
              : `Ollama is running with ${plural(count, 'model')} installed: ${markedHere} in this list, marked *. --installed lists all ${count}.`);
  }
  const lines = [...(marquee ? MARQUEE : ['RigMatch fit check']), ...prose.flatMap((text) => wrap(text, columns))];
  lines.push('');

  const header = ['Grade', 'Model', 'Size', 'Speed', 'Fit', provider === 'lm-studio' ? 'Search in LM Studio' : 'Command'];
  // A model that does not chat has no letter: its grade would only be its fit.
  const cells = shown.map((model) => [
    model.kind ? '-' : model.grade.letter,
    `${model.row.name}${model.installed ? ' *' : ''}`,
    model.row.sizeGb ? gb(model.row.sizeGb) : '?',
    model.grade.tokensPerSecond ? `~${Math.round(model.grade.tokensPerSecond)} tok/s` : '-',
    model.kind ? `${NON_CHAT_TAG[model.kind]} (${fitLabel(model.grade)})` : fitLabel(model.grade),
    model.command,
  ]);
  const widthOf = (keep: number[]) => keep.reduce((sum, column) => sum + Math.max(header[column].length, ...cells.map((row) => row[column].length)), 0)
    + 2 * (keep.length - 1);
  const fits = (keep: number[]) => !columns || widthOf(keep) <= columns;
  const keep = [[0, 1, 2, 3, 4, 5], [0, 1, 2, 3, 4], [0, 1, 2, 3]].find(fits) ?? [0, 1, 2, 3];
  const widths = keep.map((column) => Math.max(header[column].length, ...cells.map((row) => row[column].length)));
  const render = (row: string[]) => keep.map((column, at) => (at === keep.length - 1 ? row[column] : pad(row[column], widths[at]))).join('  ').trimEnd();
  if (shown.length > 0) lines.push(render(header), ...cells.map(render));
  else lines.push(installedOnly ? 'No installed models to list.' : 'Nothing in the catalog runs on this computer.');

  const footer: string[] = [];
  if (shown.length > 0 && !keep.includes(5)) {
    footer.push(provider === 'lm-studio' ? 'Get one with: lms get <model>' : 'Get one with: ollama pull <model>. Run one you have with: ollama run <model>');
  }
  footer.push(installedOnly || all
    ? `${installedOnly ? plural(shown.length, 'installed model') : `All ${models.length} models`}. Fit grade A is the best pick for this computer, F will not fit.`
    : `The best ${shown.length} of ${running.length} models that run here. --all lists every model, --json prints them for scripts.`);
  // One line per kind shown, in the app's own words.
  for (const kind of new Set(shown.flatMap((model) => (model.kind ? [model.kind] : [])))) {
    footer.push(`${NON_CHAT_NOTE[kind]} It has no Fit grade; the Fit column is whether it fits.`);
  }
  footer.push('Speeds are estimates from the size and the card. RigMatch measures the real ones: https://github.com/DaveEuson/RigMatch');
  lines.push('', ...footer.flatMap((text) => wrap(text, columns)));
  // Where chat room is short on Ollama's default cache: the one setting that
  // about doubles it. The command keeps its own line, unwrapped, to copy whole.
  if (provider === 'ollama' && shown.some((model) => !model.kind && model.grade.chatWords8bit)) {
    const steps = kvCacheSteps(hardware.platform);
    lines.push('', ...wrap(`Short on chat room? Ollama's 8-bit cache about doubles it, usually with no noticeable difference to answers. Run this, ${steps.then}:`, columns), steps.command);
  }
  // The best model that runs here, whichever list is showing.
  const top = running[0];
  if (show && top) {
    const speed = top.grade.tokensPerSecond ? `, ~${Math.round(top.grade.tokensPerSecond)} tok/s` : '';
    const hello = provider === 'lm-studio' ? `Find it with: ${pullCommand(top.row.name, provider)}` : `Say hi: ollama run ${top.row.name}`;
    lines.push('', ...wrap(`Tonight's Top Match: ${top.row.name} (${top.grade.letter}${speed}). ${hello}`, columns));
  }
  return lines.join('\n');
}

/** What --json prints: the models, graded, best first, in ASCII like the table. */
export function toJson(
  models: RankedModel[],
  hardware: FitHardware,
  { provider = 'ollama', ollamaReachable = false, version = '0.0.0' }: { provider?: Provider; ollamaReachable?: boolean; version?: string } = {},
) {
  return {
    tool: 'rigmatch-fit',
    version,
    hardware: {
      gpu: hardware.gpu,
      vramGb: hardware.vramGb,
      unifiedMemory: hardware.unifiedMemory,
      ramGb: hardware.ramGb,
      platform: hardware.platform,
      arch: hardware.arch,
      source: hardware.source,
      ...(hardware.driverProblem ? { driverProblem: hardware.driverProblem } : {}),
      ...(hardware.cards && hardware.cards.length > 1 ? { cards: hardware.cards } : {}),
      ...(hardware.kvCache ? { kvCache: hardware.kvCache } : {}),
    },
    provider,
    ollamaReachable: provider === 'ollama' ? ollamaReachable : null,
    models: models.map(({ row, grade, installed, command, kind }) => ({
      model: row.name,
      grade: kind ? null : grade.letter,
      points: kind ? null : grade.points,
      verdict: grade.verdict,
      fit: fitLabel(grade),
      sizeGb: row.sizeGb,
      params: row.params || null,
      spareGb: grade.spareGb,
      tokensPerSecond: grade.tokensPerSecond,
      speedSource: grade.speedSource,
      installed,
      command,
      why: kind ? NON_CHAT_NOTE[kind] : grade.reasons.join('; '),
      // "chat", or the kind of model that does not (decision): it has a fit but no grade or points.
      kind: kind ?? 'chat',
    })),
  };
}
