// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
import { isDesktopRuntime } from '../api';
import type { BenchmarkQuestionCount } from '../benchmarkSuite';
import { formatGb, formatModelGb, formatPullCount } from '../lib/format';
/**
 * The date a model arrived, as a date.
 *
 * "3 days ago" was the first attempt, and it needs a clock — which makes it
 * impure in render. The lint rule was right, and chasing it into a useMemo or
 * an effect was solving a problem this column did not need to have: the ask
 * was a date, and a date does not change between renders.
 *
 * Locale-formatted, because the reader is looking for "did I get this before
 * or after that one", not for an ISO string.
 */
function formatInstalledDate(iso: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return 'Unknown';
  return at.toLocaleDateString(formatLocale(), { year: 'numeric', month: 'short', day: 'numeric' });
}
import type { ListTestResult, ModelQuickFilterId, ModelSortKey, ModelTaskFilterId, SortDirection } from '../lib/modelCatalog';
import { CAPABILITY_ONLY_FILTERS, GENERATION_FILTERS, TASK_FILTER_CHIPS, downloadBlockedLabel, getBenchmarkForModel, getDiskGuard, getFriendlyModelName, getHardwareFit, getModelGoodForTags, getModelProfile, getModelQuickFilters, getModelScore, getModelSearchText, getModelSortLabel, getModelStatusLabel, getParamSortValue, getPlatformFit, getQueueChipModelName, getSizeRisk, isCloudModel, isEmbeddingModel, isUncensoredModel, isVisiblePullProgress, lacksChatFormat, noChatFormatReason, modelMatchesQuickFilter, modelMatchesTask, sortModelRows } from '../lib/modelCatalog';
import { downloadCloseAction } from '../lib/downloadStatus';
import { cardSplit, gradeRow, measuredBandwidth, pullCommand, type KvCacheType } from '../lib/modelGrade';
import { buildQuickFacetGroups, buildSearchSuggestions, splitTaskFilters } from '../lib/modelFacets';
import type { SearchSuggestion } from '../lib/modelFacets';
import { familiesToAutoExpand, groupRowsByFamily } from '../lib/modelGroups';
import { describeModelTag } from '../lib/modelVariants';
import { readComfySettings } from '../lib/comfySettings';
import { getModelNewsId } from '../lib/modelNews';
import { rowSkillTest } from '../lib/rowTests';
import type { WorkbenchId } from '../lib/workbench';
import { getCountryCode, getDeveloperFilterOptions, getDisplayCountry, getModelOrigin, getRowDeveloper } from '../lib/modelOrigins';
import type { RunDelta } from '../lib/runHistory';
import type { BenchmarkResult, ModelRow, PullProgressUpdate, RunProgress, TestedModelScore } from '../types';
import { AvatarBust } from './Avatars';
import { ComfyStartButton } from './ComfyStartButton';
import { DiskGuard } from './DiskGuard';
import { DownloadProgressInline } from './DownloadProgressInline';
import { FirstModelWizard } from './FirstModelWizard';
import { CopyCommandButton, FitGradeChip } from './FitGrade';
import { NON_CHAT_NOTE, NON_CHAT_TAG, nonChatKind } from '../lib/modelKind';
import { GenerationTestPanel, type GenerationTestContext } from './GenerationTestPanel';
import { AudioTestPanel } from './AudioTestPanel';
import { SkillTestPanel, type SkillTestContext } from './SkillTestPanel';
import { ModelScorePill, ModelStatusPill, PopularityMeter, ScoreLegend } from './ScoreVisuals';
import { ModelCompareCard } from './ModelCompareCard';
import { SelectedContestantCard } from './SelectedContestantCard';
import { ModelDemoChips } from './SkillDemoViewers';
import { SortableModelHeader } from './SortableModelHeader';
import { Check, ChevronRight, Download, Eraser, Gauge, MessageSquare, Pause, RefreshCw, Search, Settings, ShieldCheck, SlidersHorizontal, Trash2, X } from 'lucide-react';
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { formatLocale } from '../lib/formatLocale';
import { ACTIONS_MIN_WIDTH, ADDED_COLUMN_WIDTH, MODEL_COLUMN_WIDTHS, columnsThatYield, type ModelColumn } from '../lib/modelColumns';

const MODEL_COLUMNS = Object.keys(MODEL_COLUMN_WIDTHS) as ModelColumn[];

/**
 * One row of the filter rail: name, tick, and the count it would leave you with.
 *
 * The tick is a tick and not a radio dot even though only one option per group
 * can be on at a time, because what the reader needs from it is "is this on",
 * and clicking an on one turns it off — which is checkbox behavior, not radio
 * behavior. The count is the point of the whole rail: it is the answer to
 * "what does this cost me" before you spend the click.
 */
function FacetButton({ label, count, active, onToggle }: {
  label: string;
  count: number;
  active: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      className={active ? 'model-facet active' : 'model-facet'}
      onClick={onToggle}
      aria-pressed={active}
      // A zero-count facet stays clickable when it is the active one, or there
      // would be no way to turn off the filter that emptied the table.
      disabled={count === 0 && !active}
    >
      <span className="model-facet-box" aria-hidden="true">
        {active && <Check />}
      </span>
      <span className="model-facet-label">{label}</span>
      <span className="model-facet-count">{count}</span>
    </button>
  );
}

export function ModelCabinet({
  active,
  rows,
  comfyFolderSet,
  onOpenComfyHelp,
  generationTest,
  skillTest,
  channel,
  renderingModelId = null,
  goalLens,
  selectedModel,
  reveal = null,
  installedModelNames,
  shortlistIds,
  queuedModelIds,
  pullProgressByModel,
  modelScores,
  benchmarkByModel,
  diskGuard,
  vramGb,
  unifiedMemory = false,
  gpuModel,
  gpuCards,
  kvCache,
  platform,
  arch,
  queuedCount,
  isBenchmarking,
  isPulling,
  isPullCancelRequested,
  isPullPauseRequested,
  isPullPaused,
  isDeletingModel,
  pullingModel,
  shortlistedCount,
  onSelect,
  onScoreModel,
  onDeleteModel,
  onClearScore,
  onQueueModel,
  onPullQueued,
  onPauseQueue,
  onCancelQueue,
  onDismissDownload,
  canPause,
  onToggleShortlist,
  onOpenSpeedDate,
  onOpenTopPick,
  onRefresh,
  onChooseModel,
  onOpenModelChat,
  modelNotes,
  onSaveModelNote,
  scoreTrend,
  scoreDeltas,
  newModelIds,
  onQuickCheck,
}: {
  /** Whether a verified ComfyUI models folder exists, so downloads can land. */
  comfyFolderSet: boolean;
  onOpenComfyHelp: () => void;
  /** What a picture or video model's own Test needs: ComfyUI, the judge, the fader. */
  generationTest: GenerationTestContext;
  /** What a listening or picture-reading test from a model's own row needs. */
  skillTest: SkillTestContext;
  /** The channel Advanced Mode is on, which decides what a row's Test runs. */
  channel: WorkbenchId;
  /**
   * The catalog id of a model being tested on its own right now. Its Test
   * says so even with its panel closed, which is where people look for it.
   */
  renderingModelId?: string | null;
  /** The task filter implied by the user's primary goal, if any. Applied when
      it changes and freely clearable after — a lens, never a lock. */
  goalLens?: ModelTaskFilterId;
  active: boolean;
  rows: ModelRow[];
  selectedModel: string;
  /** A model opened from another screen, and when: the list brings it into view. */
  reveal?: { model: string; at: number } | null;
  installedModelNames: Set<string>;
  shortlistIds: Set<string>;
  queuedModelIds: Set<string>;
  pullProgressByModel: Record<string, PullProgressUpdate>;
  modelScores: Record<string, TestedModelScore>;
  benchmarkByModel: Record<string, BenchmarkResult>;
  diskGuard: ReturnType<typeof getDiskGuard>;
  vramGb: number;
  /** Apple Silicon or a Jetson: the Fit grade says "shared memory" and leaves the system its share. */
  unifiedMemory?: boolean;
  /** The chip's name, which sets a Mac's memory speed in the Fit grade. */
  gpuModel?: string;
  /** Two or more cards that split models (SystemProfile gpu.cards): the Fit grade says so. */
  gpuCards?: ReadonlyArray<{ model: string; vramGb: number }>;
  /** The KV cache the local Ollama runs, which sets how long a chat fits. */
  kvCache?: KvCacheType;
  platform: string;
  /** arm64 or x64: an Intel Mac cannot run MLX builds. */
  arch?: string;
  queuedCount: number;
  isBenchmarking: boolean;
  isListTesting: boolean;
  isPulling: boolean;
  isPullCancelRequested: boolean;
  isPullPauseRequested: boolean;
  isPullPaused: boolean;
  isDeletingModel: boolean;
  pullingModel: string | null;
  listTestResult: ListTestResult | null;
  runProgress: RunProgress | null;
  questionCount: BenchmarkQuestionCount;
  shortlistedCount: number;
  onSelect: (model: string) => void;
  onScoreModel: (row: ModelRow) => void;
  onDeleteModel: (row: ModelRow) => void;
  onClearScore: (model: string) => void;
  onQueueModel: (row: ModelRow) => void;
  onPullQueued: () => void;
  onPauseQueue: () => void;
  onCancelQueue: () => void;
  /** Clears a download's message (a failure) without touching the queue. */
  onDismissDownload: (model: string) => void;
  /** Whether Pause can do anything for the running download (see canPauseDownload). */
  canPause: boolean;
  onToggleShortlist: (row: ModelRow) => void;
  onOpenSuiteEditor: () => void;
  onOpenSpeedDate: () => void;
  onOpenTopPick: () => void;
  onRefresh: () => void;
  onChooseModel: (model: string) => void;
  onOpenModelChat: (model: string) => void;
  modelNotes: Record<string, string>;
  onSaveModelNote: (model: string, note: string) => void;
  scoreTrend: Record<string, number[]>;
  scoreDeltas: Record<string, RunDelta>;
  newModelIds: Set<string>;
  onQuickCheck: (row: ModelRow) => void;
}) {
  const [modelQuery, setModelQuery] = useState('');
  const [quickFilter, setQuickFilter] = useState<ModelQuickFilterId>('fits-vram');
  const [taskFilter, setTaskFilter] = useState<ModelTaskFilterId | null>(goalLens ?? null);
  // Re-applied only when the goal itself changes (splash or a future goal
  // editor) — clearing the filter afterwards sticks, so the goal steers
  // without gripping. Adjusted during render rather than in an effect: the
  // rerender happens before children paint, where an effect would flash the
  // unfiltered list first.
  const [appliedLens, setAppliedLens] = useState(goalLens);
  if (goalLens !== appliedLens) {
    setAppliedLens(goalLens);
    if (goalLens) setTaskFilter(goalLens);
  }
  const [developerFilter, setDeveloperFilter] = useState('all');
  /**
   * The filter rail, open by default on any window wide enough to hold it.
   *
   * Read once, not subscribed to resize: a rail that shuts itself because the
   * window was nudged would undo a deliberate choice. The media query in the
   * stylesheet still hides it below 1240px, so a narrow window never has the
   * rail eating the table — it just gets it back when it widens again.
   */
  const [railOpen, setRailOpen] = useState(() =>
    typeof window === 'undefined' || window.matchMedia('(min-width: 1240px)').matches);
  /**
   * Newness is its own axis, not one of the eight single-select quick filters.
   * "The ones that just appeared" is a question you ask alongside "the ones
   * that fit", not instead of it.
   */
  const [newOnly, setNewOnly] = useState(false);
  /**
   * Families the reader has opened. Collapsed is the default because the
   * problem being solved is thirty-five near-identical Gemma 4 rows; a table
   * that opens everything by default has not collapsed anything.
   */
  // A model being tested on its own opens with its family, so "Show its row"
  // from the status bar lands on a row that says Testing, not a closed family.
  const [expandedFamilies, setExpandedFamilies] = useState<Set<string>>(() => {
    const rendering = renderingModelId ? rows.find((row) => row.generationId === renderingModelId) : undefined;
    return rendering ? new Set([getFriendlyModelName(rendering.displayName)]) : new Set();
  });
  /** The second model in the side-by-side, when one has been picked. */
  const [compareWith, setCompareWith] = useState<string | null>(null);
  /** The picture or video model whose Test is open under its row. */
  const [testingId, setTestingId] = useState<string | null>(null);
  /** Country of origin, as its own axis — it cuts across maker and use case. */
  const [countryFilter, setCountryFilter] = useState<string | null>(null);
  const [showAllTasks, setShowAllTasks] = useState(false);
  const [showAllDevelopers, setShowAllDevelopers] = useState(false);
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [suggestIndex, setSuggestIndex] = useState(-1);
  const searchWrapRef = useRef<HTMLDivElement>(null);
  const [sortKey, setSortKey] = useState<ModelSortKey>('status');
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc');
  // Column widths: Model, Size, Good For, Origin, Status, Match, Popularity (Actions fills remainder)
  // Size fits "Sweet spot", Status fits "Not Installed" (its pill needs ~81px +
  // cell padding), Match fits its header — the previous 62/80/66 defaults
  // ellipsized all three.
  // Eight now: "Made In" sits after "By". Narrow, because it holds two letters.
  const [colWidths, setColWidths] = useState(() => Object.values(MODEL_COLUMN_WIDTHS));
  // ollama.com removed public pull counts from its library pages (July 2026), so
  // live scrapes now return pulls: null for every model. When no row has pull
  // data, the Popularity column would be a wall of "No pull data" — repurpose it
  // as a measured-speed column instead. If Ollama ever restores the stats, the
  // column flips back to Popularity automatically.
  const hasAnyPullData = useMemo(() => rows.some((row) => row.pulls != null), [rows]);
  /**
   * "Added" shows only while the Installed filter is on.
   *
   * The date comes from Ollama's modified_at, which only installed models have.
   * Across the whole catalog that is 16 rows of 322 — a column that is blank
   * 95% of the time, and sortable into a wall of nothing. Under the Installed
   * filter every row has one, which is the only place it is worth the width.
   */
  const showAdded = quickFilter === 'installed';
  // The least useful columns step aside so the row buttons keep their room.
  // Handled in JS because the <col> track would keep its width even if the
  // cells were hidden with CSS.
  const tableWrapRef = useRef<HTMLDivElement | null>(null);
  const [tableWidth, setTableWidth] = useState(0);
  useLayoutEffect(() => {
    const wrap = tableWrapRef.current;
    if (!wrap) return;
    const measure = () => setTableWidth(wrap.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(wrap);
    return () => observer.disconnect();
  }, []);
  const hiddenColumns = useMemo(() => columnsThatYield(tableWidth, { added: showAdded }), [tableWidth, showAdded]);
  const hidePopularity = hiddenColumns.has('popularity');
  const hideFrom = hiddenColumns.has('from');
  const hideMaker = hiddenColumns.has('maker');
  const hideGoodFor = hiddenColumns.has('goodFor');
  const columnShown = MODEL_COLUMNS.map((name) => !hiddenColumns.has(name));
  // Below this the table scrolls sideways: a narrow window with the filters
  // open, or columns dragged wide.
  const tableMinWidth = colWidths.reduce((sum, width, i) => sum + (columnShown[i] ? width : 0), ACTIONS_MIN_WIDTH)
    + (showAdded ? ADDED_COLUMN_WIDTH : 0);
  /** Every column, for a row that spans the table: a family, an open Test, the empty state. */
  const columnCount = columnShown.filter(Boolean).length + 1 + (showAdded ? 1 : 0);
  const colWidthsRef = useRef(colWidths);
  useEffect(() => {
    colWidthsRef.current = colWidths;
  }, [colWidths]);
  const handleColResizeStart = useCallback((colIndex: number, e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = colWidthsRef.current[colIndex];
    const onMouseMove = (ev: MouseEvent) => {
      const newWidth = Math.max(40, startWidth + ev.clientX - startX);
      setColWidths(prev => { const next = [...prev]; next[colIndex] = newWidth; return next; });
    };
    const onMouseUp = () => {
      document.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseup', onMouseUp);
    };
    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseup', onMouseUp);
  }, []);
  const selectedRow = rows.find((row) => row.displayName === selectedModel || row.id === selectedModel);
  const selectedProfile = getModelProfile(selectedRow?.displayName ?? selectedModel);
  const selectedScore = selectedRow ? getModelScore(selectedRow, modelScores) : modelScores[selectedModel];
  const selectedQueued = selectedRow ? queuedModelIds.has(selectedRow.displayName) : false;
  const selectedShortlisted = selectedRow ? shortlistIds.has(selectedRow.displayName) : false;
  const selectedInstalled = selectedRow ? installedModelNames.has(selectedRow.displayName) || selectedRow.installed : false;
  const selectedPullProgress = selectedRow ? pullProgressByModel[selectedRow.displayName] : undefined;
  const selectedPulling = Boolean(selectedRow && pullingModel === selectedRow.displayName);
  // One test on this PC turns every row's speed estimate into a calibrated one.
  const rigGbps = useMemo(
    () => measuredBandwidth(rows, modelScores, { vramGb, unifiedMemory, gpu: gpuModel, ...cardSplit(gpuCards), kvCache }),
    [rows, modelScores, vramGb, unifiedMemory, gpuModel, gpuCards, kvCache],
  );
  const query = modelQuery.trim().toLowerCase();
  /**
   * Faceted counts: every chip counts the rows that pass the OTHER active
   * filters, so its number is exactly what clicking it will show.
   *
   * These used to count across the whole catalog regardless of what else was
   * on, which produced chips that promised results and delivered an empty
   * table — "Makes images 3" while the Good fit filter was active, when all three image
   * models were in the too-big-for-this-VRAM bucket.
   */
  const passesQuery = useCallback(
    (row: ModelRow) => !query
      || getModelSearchText(row, queuedModelIds.has(row.displayName), getModelScore(row, modelScores)).includes(query),
    [query, queuedModelIds, modelScores],
  );
  const passesDeveloper = useCallback(
    (row: ModelRow) => developerFilter === 'all' || getRowDeveloper(row).id === developerFilter,
    [developerFilter],
  );
  const passesQuick = useCallback(
    (row: ModelRow) => modelMatchesQuickFilter(row, quickFilter, getModelScore(row, modelScores), vramGb),
    [quickFilter, modelScores, vramGb],
  );
  /**
   * A model that cannot run on this machine is not a choice, it is noise.
   *
   * The -mlx builds need macOS on Apple Silicon. On a Windows box they were
   * still listed, badged "MACOS ONLY", and counted — a 4070 reporting 147
   * models that fit was counting builds it can never load, and every Gemma 4
   * family carried two of them.
   *
   * Filtered rather than badged because the badge was already there and did
   * not help: the row still took its place in the table, still appeared in
   * every facet count, and still had to be read and dismissed.
   */
  const passesCountry = useCallback(
    (row: ModelRow) => !countryFilter || getDisplayCountry(row.displayName, row.publisher) === countryFilter,
    [countryFilter],
  );
  const passesPlatform = useCallback(
    (row: ModelRow) => getPlatformFit(row.displayName, platform, arch).compatible,
    [platform, arch],
  );
  const passesNew = useCallback(
    (row: ModelRow) => !newOnly || newModelIds.has(getModelNewsId(row)),
    [newOnly, newModelIds],
  );
  const passesTask = useCallback(
    (row: ModelRow) => !taskFilter || modelMatchesTask(row, taskFilter),
    [taskFilter],
  );

  const quickFilters = useMemo(
    () => getModelQuickFilters(rows.filter((row) => passesQuery(row) && passesDeveloper(row) && passesTask(row) && passesNew(row) && passesPlatform(row) && passesCountry(row)), modelScores, vramGb),
    [rows, modelScores, vramGb, passesQuery, passesDeveloper, passesTask, passesNew, passesPlatform, passesCountry],
  );
  // Headline "N models look realistic for your VRAM" is about the rig, not the
  // current filter selection, so it stays a whole-catalog figure.
  const vramSafeCount = useMemo(
    () => getModelQuickFilters(rows.filter(passesPlatform), modelScores, vramGb).find((filter) => filter.id === 'fits-vram')?.count ?? 0,
    [rows, modelScores, vramGb, passesPlatform],
  );
  const taskFilterCounts = useMemo(() => {
    const base = rows.filter((row) => passesQuery(row) && passesDeveloper(row) && passesQuick(row) && passesNew(row) && passesPlatform(row) && passesCountry(row));
    return Object.fromEntries(TASK_FILTER_CHIPS.map((chip) => [chip.id, base.filter((row) => modelMatchesTask(row, chip.id)).length]));
  }, [rows, passesQuery, passesDeveloper, passesQuick, passesNew, passesPlatform, passesCountry]);
  /**
   * Only offer a use case something can actually satisfy.
   *
   * "Makes video" matched nothing at all — not one of the models installed
   * here, none of the 233 in Ollama's library, and nothing in the community
   * namespace. There is no video generation on Ollama to find, so the filter
   * promised a category it could never fill. Deciding this from the catalog
   * rather than deleting the chip means it comes back on its own the day a
   * video model appears.
   *
   * Counted over every row rather than the filtered ones, so chips do not
   * appear and vanish as a search is typed — and the active chip always stays,
   * or clearing it would be impossible.
   */
  const offerableTaskFilters = useMemo(
    () => TASK_FILTER_CHIPS.filter(
      (chip) => chip.id === taskFilter || rows.some((row) => modelMatchesTask(row, chip.id)),
    ),
    [rows, taskFilter],
  );

  const developerFilterOptions = useMemo(
    () => getDeveloperFilterOptions(rows.filter((row) => passesQuery(row) && passesQuick(row) && passesTask(row) && passesNew(row) && passesPlatform(row) && passesCountry(row))),
    [rows, passesQuery, passesQuick, passesTask, passesNew, passesPlatform, passesCountry],
  );
  const activeDeveloperFilter = developerFilterOptions.some((option) => option.id === developerFilter) ? developerFilter : 'all';
  const shortlistedRows = useMemo(
    () => rows.filter((row) => shortlistIds.has(row.displayName)).slice(0, 5),
    [rows, shortlistIds],
  );
  const speedDateLineupFull = shortlistedRows.length >= 5;
  const queuedRows = useMemo(
    () => rows.filter((row) => queuedModelIds.has(row.displayName)),
    [queuedModelIds, rows],
  );
  const queuedPreviewRows = queuedRows.filter((row) => row.displayName !== pullingModel);
  const queuePreviewLimit = isPulling ? 2 : 3;
  const visibleQueuePreview = queuedPreviewRows.slice(0, queuePreviewLimit);
  const hiddenQueueCount = Math.max(0, queuedPreviewRows.length - visibleQueuePreview.length);
  const queueStatusLabel = isPullCancelRequested
    ? 'Canceling download'
    : isPullPauseRequested
      ? 'Pausing download'
      : isPullPaused
        ? 'Paused'
        : isPulling
          ? 'Downloading now'
          : queuedCount > 0
            ? `${queuedCount} queued · ${formatGb(diskGuard.queuedGb)}`
            : 'No downloads queued';
  const queuePreviewText = visibleQueuePreview.map((row) => row.displayName).join(', ');
  const queueHelperText = isPullCancelRequested
    ? `Stopping ${pullingModel ?? 'the current Ollama pull'} and clearing the queue.`
    : isPullPauseRequested
      ? `Pausing ${pullingModel ?? 'the current model'} and keeping it queued.`
      : isPullPaused
        ? 'Paused downloads stay queued. Start Download resumes through Ollama cached layers when possible.'
        : isPulling
          ? `Pulling ${pullingModel ?? 'the current model'} through Ollama. Pause keeps it queued; Cancel clears the queue.`
          : queuedCount > 0
            ? `Ready to download ${queuePreviewText || 'queued models'}${hiddenQueueCount > 0 ? ` and ${hiddenQueueCount} more` : ''}.`
            : 'Use Get Model on a contestant to stage a download.';
  const visibleRows = useMemo(() => {
    // Same predicates the chip counts use, so a chip can never promise rows the
    // table does not then show.
    const filteredRows = rows.filter(
      (row) => passesQuery(row) && passesDeveloper(row) && passesQuick(row) && passesTask(row) && passesNew(row) && passesPlatform(row) && passesCountry(row),
    );

    return sortModelRows(filteredRows, sortKey, sortDirection, queuedModelIds, modelScores, benchmarkByModel);
  }, [benchmarkByModel, modelScores, passesQuery, passesDeveloper, passesQuick, passesTask, passesNew, passesPlatform, passesCountry, queuedModelIds, rows, sortDirection, sortKey]);
  /**
   * One row per family, in the order the chosen sort already put them.
   *
   * A variant is only a fair face for its family if it can run here: an -mlx
   * build on Windows would make an available family look unavailable.
   */
  const groupedRows = useMemo(
    () => groupRowsByFamily(visibleRows, {
      familyOf: (row) => getFriendlyModelName(row.displayName),
      isPreferred: (row) => getPlatformFit(row.displayName, platform, arch).compatible
        && (installedModelNames.has(row.displayName) || row.installed),
      // Capability decides, and a score only separates variants of the same
      // size. Ranking by score first would repeat the bug in another key: a
      // tested 0.5B would front a family whose untested 7B is the reason
      // anyone installed it. Brains are on a 0-1000ish scale in B, so the
      // multiplier keeps a 0-100 score strictly below one step of size.
      faceRank: (row) => {
        const brains = getParamSortValue(row.params);
        const capability = brains >= 0 ? brains : (row.sizeGb ?? 0);
        // A tag that decodes to nothing — ":latest" and friends — is the worst
        // face a family can wear: it names no size, so the collapsed row says
        // less than any of the rows it stands for. Deepseek-ocr:latest and
        // deepseek-ocr:3b are the same 3.3B model, tie on every other measure,
        // and used to swap places whenever the column was toggled. Half a point
        // sits below the integer score, so this separates exact ties and
        // nothing else.
        // .length, not truthiness: describeModelTag returns an array, and an
        // empty one is truthy, so the plain check would never have fired.
        const informative = describeModelTag(row.displayName).length > 0 ? 0 : 0.5;
        return capability * 1000 + (getModelScore(row, modelScores)?.total ?? 0) - informative;
      },
    }),
    [visibleRows, platform, arch, installedModelNames, modelScores],
  );
  /**
   * A model opened from somewhere else has to actually be on screen.
   *
   * What's New, Top Pick and the goal tiles all call onOpenModel, which selects
   * the model and switches to this screen. Three things could then hide it: the
   * default Good-fit filter (a cloud model or a 23GB one does not pass it), the
   * platform filter, and — added the same day as this fix — its family sitting
   * collapsed. The click worked, the side panel updated, and the row the reader
   * was sent to look at was nowhere.
   *
   * Adjusted during render rather than in an effect, following appliedLens
   * above: the rerender happens before children paint, where an effect would
   * show the list still hiding the model for a frame first. The lint rule that
   * forbids setState in an effect is pointing at the same thing.
   *
   * Only when the model is genuinely not visible, so clicking a row already on
   * screen never disturbs filters someone set deliberately.
   *
   * Driven by `reveal`, which carries the moment the model was opened rather
   * than the model's name. Opening a model the channel would hide switches the
   * channel, and that remounts this whole screen — a name compared with the
   * last name seen is equal again on the new mount, so the row was left
   * collapsed and off screen, which is what Open looked like it was doing:
   * nothing.
   */
  const [revealedAt, setRevealedAt] = useState(0);
  if (reveal && reveal.at !== revealedAt) {
    setRevealedAt(reveal.at);
    const target = rows.find((row) => row.displayName === reveal.model || row.id === reveal.model);
    if (target) {
      const family = getFriendlyModelName(target.displayName);
      setExpandedFamilies((current) => (current.has(family) ? current : new Set(current).add(family)));
      if (!visibleRows.some((row) => row.displayName === target.displayName)) {
        setQuickFilter('all');
        setDeveloperFilter('all');
        setTaskFilter(null);
        setNewOnly(false);
        setCountryFilter(null);
      }
    }
  }

  /**
   * And the row is scrolled to, which is the other half of being shown it.
   *
   * Clearing the filters and opening the family still left the reader at the
   * top of a list of 355 rows to find it themselves. Only when the row is off
   * screen: a row already in view must not shift under the cursor.
   */
  const tableRef = useRef<HTMLTableElement | null>(null);
  useEffect(() => {
    // Watched while the click is recent, rather than measured once. The list
    // settles in two passes: a fifth of a second after Open the model's row was
    // the only one rendered and sat in plain view, and a second later — the
    // rest of its family drawn, the rows reordered — the same row was 4,629
    // pixels below the bottom of the screen. Measured once, it had arrived.
    if (!reveal?.model || Date.now() - reveal.at > 5000) return undefined;
    const frame = requestAnimationFrame(() => {
      const row = tableRef.current?.querySelector(`tr[data-model="${CSS.escape(reveal.model)}"]`);
      if (!row) return;
      const box = row.getBoundingClientRect();
      // A row already in view must not shift under the cursor.
      if (box.top >= 0 && box.bottom <= window.innerHeight) return;
      row.scrollIntoView({ block: 'center' });
    });
    return () => cancelAnimationFrame(frame);
  }, [reveal?.model, reveal?.at, visibleRows]);

  /**
   * Searching opens what it found. Typing "e2b" and getting a shut "Gemma4"
   * row would hide the match behind the very control meant to reveal it.
   */
  const searchExpandedFamilies = useMemo(
    () => familiesToAutoExpand(groupedRows, query, (row) => getModelSearchText(
      row,
      queuedModelIds.has(row.displayName),
      getModelScore(row, modelScores),
    ).includes(query)),
    [groupedRows, query, queuedModelIds, modelScores],
  );
  const openFamilies = useMemo(
    () => new Set([...expandedFamilies, ...searchExpandedFamilies]),
    [expandedFamilies, searchExpandedFamilies],
  );
  // Say what each number counts — the catalog total, the installed count, and the
  // VRAM-fit count are different measures and read as contradictory when all three
  // are just "N models". The total leaves out what this computer can never run
  // (MLX builds off a Mac): the table never shows those, so counting them made
  // a total the three fit filters could not add up to.
  const catalogCount = useMemo(() => rows.filter(passesPlatform).length, [rows, passesPlatform]);
  const modelCountLabel = query || quickFilter !== 'all' || taskFilter || activeDeveloperFilter !== 'all' || newOnly || countryFilter
    ? `${visibleRows.length} of ${catalogCount} shown`
    : `${catalogCount} in catalog`;
  const vramLabel = vramGb > 0 ? `${formatGb(vramGb)} VRAM` : 'detected VRAM';
  const activeQuickFilter = quickFilters.find((filter) => filter.id === quickFilter);
  const activeDeveloperLabel = activeDeveloperFilter === 'all'
    ? null
    : developerFilterOptions.find((option) => option.id === activeDeveloperFilter)?.label ?? activeDeveloperFilter;
  const activeTaskLabel = taskFilter ? TASK_FILTER_CHIPS.find((chip) => chip.id === taskFilter)?.label ?? taskFilter : null;
  const activeFilterSummary = [
    quickFilter !== 'all' ? activeQuickFilter?.label : null,
    activeDeveloperLabel,
    activeTaskLabel,
    newOnly ? 'New' : null,
    countryFilter,
  ].filter(Boolean).join(' · ');
  const activeFilterCount = [
    quickFilter !== 'all',
    activeDeveloperFilter !== 'all',
    Boolean(taskFilter),
    newOnly,
    Boolean(countryFilter),
  ].filter(Boolean).length;

  const facetGroups = useMemo(
    () => buildQuickFacetGroups(quickFilters, vramGb > 0 ? formatGb(vramGb) : ''),
    [quickFilters, vramGb],
  );
  // Five is what fits without the rail needing a scroll on a 768-tall screen.
  // The rest are one click away, and an active chip is never among the hidden
  // ones or it could not be turned off.
  const FACET_PREVIEW = 5;
  // Uncensored is drawn under its own heading rather than as the fourth job in
  // a list of jobs. It is not something you want a model *for*.
  const { goodFor: goodForFilters, standalone: standaloneFilters } = splitTaskFilters(offerableTaskFilters);
  const visibleTaskFilters = showAllTasks ? goodForFilters : goodForFilters.slice(0, FACET_PREVIEW);
  const shownTaskFilters = taskFilter && !visibleTaskFilters.some((chip) => chip.id === taskFilter)
    ? [...visibleTaskFilters, ...goodForFilters.filter((chip) => chip.id === taskFilter)]
    : visibleTaskFilters;
  const hiddenTaskCount = goodForFilters.length - shownTaskFilters.length;
  /**
   * Countries, most-represented first, counted against the other active
   * filters — so the number beside one is what clicking it actually shows.
   * Only countries the app is sure of: a publisher nobody has checked has no
   * country, and gathering those under an "Unknown" bucket would invite
   * filtering by a fact the app does not have.
   */
  const countryOptions = useMemo(() => {
    const base = rows.filter((row) => passesQuery(row) && passesDeveloper(row)
      && passesQuick(row) && passesTask(row) && passesNew(row) && passesPlatform(row));
    const counts = new Map<string, number>();
    for (const row of base) {
      const country = getDisplayCountry(row.displayName, row.publisher);
      if (country && getCountryCode(country)) counts.set(country, (counts.get(country) ?? 0) + 1);
    }
    return [...counts.entries()]
      .map(([country, count]) => ({ country, code: getCountryCode(country)!, count }))
      .sort((left, right) => right.count - left.count || left.country.localeCompare(right.country));
  }, [rows, passesQuery, passesDeveloper, passesQuick, passesTask, passesNew, passesPlatform]);
  const newModelCount = useMemo(
    () => rows.filter((row) => newModelIds.has(getModelNewsId(row))).length,
    [rows, newModelIds],
  );
  const visibleDeveloperOptions = showAllDevelopers ? developerFilterOptions : developerFilterOptions.slice(0, FACET_PREVIEW);
  const shownDeveloperOptions = activeDeveloperFilter !== 'all' && !visibleDeveloperOptions.some((option) => option.id === activeDeveloperFilter)
    ? [...visibleDeveloperOptions, ...developerFilterOptions.filter((option) => option.id === activeDeveloperFilter)]
    : visibleDeveloperOptions;
  const hiddenDeveloperCount = developerFilterOptions.length - shownDeveloperOptions.length;

  const resetFilters = useCallback(() => {
    setQuickFilter('all');
    setDeveloperFilter('all');
    setTaskFilter(null);
    // Reset has to reach every filter, including the ones added after it was
    // written, or it half-works and the table stays narrowed for no visible
    // reason.
    setNewOnly(false);
    setCountryFilter(null);
  }, []);

  /**
   * Suggestions count against the whole catalog, not the filtered view.
   *
   * A suggestion is an offer to change what you are looking at, so counting it
   * inside the current selection would make it promise a number it will not
   * deliver the moment it is clicked.
   */
  const suggestionQuickFilters = useMemo(
    () => getModelQuickFilters(rows, modelScores, vramGb),
    [rows, modelScores, vramGb],
  );
  const suggestionTaskCounts = useMemo(
    () => Object.fromEntries(TASK_FILTER_CHIPS.map((chip) => [chip.id, rows.filter((row) => modelMatchesTask(row, chip.id)).length])),
    [rows],
  );
  const suggestionDeveloperOptions = useMemo(() => getDeveloperFilterOptions(rows), [rows]);
  const suggestions = useMemo(
    () => buildSearchSuggestions({
      query,
      rows,
      quickFilters: suggestionQuickFilters,
      taskFilters: TASK_FILTER_CHIPS,
      taskCounts: suggestionTaskCounts,
      developerOptions: suggestionDeveloperOptions,
    }),
    [query, rows, suggestionQuickFilters, suggestionTaskCounts, suggestionDeveloperOptions],
  );
  const showSuggestions = suggestOpen && suggestions.length > 0;

  /**
   * Picking a filter suggestion clears the box.
   *
   * Leaving "cod" in the search while the Coding filter goes on would AND the
   * two together, and the reader — who typed once and clicked once — would have
   * no way to tell which of the two cut the list down.
   */
  const applySuggestion = useCallback((suggestion: SearchSuggestion) => {
    setSuggestOpen(false);
    setSuggestIndex(-1);
    if (suggestion.kind === 'model') {
      setModelQuery(suggestion.label);
      onSelect(suggestion.id);
      return;
    }
    setModelQuery('');
    if (suggestion.kind === 'quick') setQuickFilter(suggestion.id);
    else if (suggestion.kind === 'task') setTaskFilter(suggestion.id);
    else setDeveloperFilter(suggestion.id);
  }, [onSelect]);

  // Clicking anywhere else puts the dropdown away. Without this it survives a
  // click on the table underneath it and covers the rows it was meant to find.
  useEffect(() => {
    if (!showSuggestions) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!searchWrapRef.current?.contains(event.target as Node)) {
        setSuggestOpen(false);
        setSuggestIndex(-1);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [showSuggestions]);

  const changeSort = (nextKey: ModelSortKey) => {
    if (nextKey === sortKey) {
      setSortDirection((current) => (current === 'asc' ? 'desc' : 'asc'));
      return;
    }

    setSortKey(nextKey);
    setSortDirection(nextKey === 'name' ? 'asc' : 'desc');
  };

  return (
    <section className={active ? 'panel model-panel panel-focused' : 'panel model-panel'}>
      {/* No stage light on a data surface. This header carried a photographic
          backdrop and a sentence restating the filter chip below it, and
          together they cost 90px above a table that had room for one row. */}
      <header className="model-hub-header" aria-label="Models">
        <div className="model-hub-header-copy">
          <h2>Models</h2>
        </div>
        <div className="model-hub-header-side">
          <span>{modelCountLabel}</span>
          <button type="button" className="btn btn-line btn-sm" onClick={onRefresh}>
            Refresh
          </button>
        </div>
      </header>
      <div className={railOpen ? 'cabinet-body rail-open' : 'cabinet-body'}>
      {railOpen && (
        <aside className="model-facets" id="model-facet-rail" aria-label="Model filters">
          <div className="model-facets-head">
            <span>Filters</span>
            <button type="button" onClick={resetFilters} disabled={activeFilterCount === 0}>
              Reset
            </button>
          </div>
          {facetGroups.map((group) => (
            <div className="model-facet-group" key={group.id}>
              <h3>{group.label}</h3>
              {group.items.map((item) => (
                <FacetButton
                  key={item.id}
                  label={item.label}
                  count={item.count}
                  active={quickFilter === item.id}
                  onToggle={() => setQuickFilter(quickFilter === item.id ? 'all' : item.id as ModelQuickFilterId)}
                />
              ))}
              {/* Under the fit filters, the first thing in the rail: at the
                  foot of the Match legend it sat 1,500 px down, past every
                  filter, where nobody looking at a "Fit B" would find it. */}
              {group.id === 'fit' && (
                <p className="fit-grade-note">
                  Each model's <b>Fit</b> letter says how well it should run here before any test: A is the best pick, F will not fit. Click one for the reasons.
                </p>
              )}
            </div>
          ))}
          <div className="model-facet-group">
            <h3>Good for</h3>
            {shownTaskFilters.map((chip) => (
              <FacetButton
                key={chip.id}
                label={chip.label}
                count={taskFilterCounts[chip.id] ?? 0}
                active={taskFilter === chip.id}
                onToggle={() => setTaskFilter(taskFilter === chip.id ? null : chip.id)}
              />
            ))}
            {hiddenTaskCount > 0 && (
              <button type="button" className="model-facet-more" onClick={() => setShowAllTasks(true)}>
                Show {hiddenTaskCount} more
              </button>
            )}
            {showAllTasks && goodForFilters.length > FACET_PREVIEW && (
              <button type="button" className="model-facet-more" onClick={() => setShowAllTasks(false)}>
                Show fewer
              </button>
            )}
          </div>
          {/* Its own group because it answers "what just appeared", which cuts
              across every other question here rather than competing with one.
              It is also the only facet that is not derived from the model
              itself — it is derived from when this machine first saw it. */}
          {newModelCount > 0 && (
            <div className="model-facet-group">
              <h3>Just added</h3>
              <FacetButton
                label="New since last check"
                count={newModelCount}
                active={newOnly}
                onToggle={() => setNewOnly((on) => !on)}
              />
            </div>
          )}
          {countryOptions.length > 0 && (
            <div className="model-facet-group">
              <h3>Made in</h3>
              {countryOptions.map((option) => (
                <FacetButton
                  key={option.country}
                  label={`${option.country} (${option.code})`}
                  count={option.count}
                  active={countryFilter === option.country}
                  onToggle={() => setCountryFilter(countryFilter === option.country ? null : option.country)}
                />
              ))}
            </div>
          )}
          {standaloneFilters.length > 0 && (
            <div className="model-facet-group">
              <h3>Guardrails</h3>
              {standaloneFilters.map((chip) => (
                <FacetButton
                  key={chip.id}
                  label={chip.label}
                  count={taskFilterCounts[chip.id] ?? 0}
                  active={taskFilter === chip.id}
                  onToggle={() => setTaskFilter(taskFilter === chip.id ? null : chip.id)}
                />
              ))}
            </div>
          )}
          <div className="model-facet-group">
            <h3>Made by</h3>
            {shownDeveloperOptions.map((option) => (
              <FacetButton
                key={option.id}
                label={option.label}
                count={option.count}
                active={activeDeveloperFilter === option.id}
                onToggle={() => setDeveloperFilter(activeDeveloperFilter === option.id ? 'all' : option.id)}
              />
            ))}
            {hiddenDeveloperCount > 0 && (
              <button type="button" className="model-facet-more" onClick={() => setShowAllDevelopers(true)}>
                Show {hiddenDeveloperCount} more
              </button>
            )}
            {showAllDevelopers && developerFilterOptions.length > FACET_PREVIEW && (
              <button type="button" className="model-facet-more" onClick={() => setShowAllDevelopers(false)}>
                Show fewer
              </button>
            )}
          </div>
          {/* What the Match column means, beside the filters rather than in a
              strip above the table. It explained the score to someone who
              could not see a score yet, because the explanation was one of
              four blocks between the screen's title and its first row. */}
          <ScoreLegend />
        </aside>
      )}
      <div className="cabinet-main">
      {installedModelNames.size === 0 && isDesktopRuntime && (
        <FirstModelWizard vramGb={vramGb} onQueueModel={(modelId) => {
          const row = rows.find((r) => r.id === modelId || r.displayName === modelId);
          if (row) onQueueModel(row);
        }} />
      )}
      <div className="model-tools">
        <div className="model-search-wrap" ref={searchWrapRef}>
          <label className="model-search">
            <Search aria-hidden="true" />
            <span className="sr-only">Search models</span>
            <input
              type="search"
              value={modelQuery}
              onChange={(event) => {
                setModelQuery(event.target.value);
                setSuggestOpen(true);
                setSuggestIndex(-1);
              }}
              onFocus={() => setSuggestOpen(true)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  if (showSuggestions) {
                    setSuggestOpen(false);
                    setSuggestIndex(-1);
                  } else {
                    setModelQuery('');
                  }
                  return;
                }
                if (!showSuggestions) return;
                if (event.key === 'ArrowDown') {
                  event.preventDefault();
                  setSuggestIndex((current) => (current + 1) % suggestions.length);
                } else if (event.key === 'ArrowUp') {
                  event.preventDefault();
                  setSuggestIndex((current) => (current <= 0 ? suggestions.length : current) - 1);
                } else if (event.key === 'Enter' && suggestIndex >= 0) {
                  event.preventDefault();
                  applySuggestion(suggestions[suggestIndex]);
                }
              }}
              placeholder="Search models, or type what you want them for..."
              aria-label="Search models"
              role="combobox"
              aria-expanded={showSuggestions}
              aria-controls="model-search-suggestions"
              aria-autocomplete="list"
              aria-activedescendant={suggestIndex >= 0 ? `model-suggestion-${suggestIndex}` : undefined}
            />
            {modelQuery && (
              <button type="button" onClick={() => { setModelQuery(''); setSuggestOpen(false); }} aria-label="Clear model search">
                <X aria-hidden="true" />
              </button>
            )}
          </label>
          {showSuggestions && (
            <ul className="model-search-suggestions" id="model-search-suggestions" role="listbox" aria-label="Search suggestions">
              {suggestions.map((suggestion, index) => (
                <li key={`${suggestion.kind}-${suggestion.id}`}>
                  <button
                    type="button"
                    id={`model-suggestion-${index}`}
                    role="option"
                    aria-selected={index === suggestIndex}
                    className={index === suggestIndex ? 'active' : ''}
                    onMouseEnter={() => setSuggestIndex(index)}
                    onClick={() => applySuggestion(suggestion)}
                  >
                    <em>{suggestion.kind === 'model' ? 'Model' : suggestion.groupLabel}</em>
                    <span>{suggestion.label}</span>
                    <b>{suggestion.kind === 'model' ? formatGb(suggestion.count) : suggestion.count}</b>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <span className="model-sort-status advanced-only">
          Sort: {getModelSortLabel(sortKey)} / {sortDirection === 'asc' ? 'Asc' : 'Desc'}
        </span>
        <button
          type="button"
          className={railOpen ? 'model-filter-toggle active' : 'model-filter-toggle'}
          onClick={() => setRailOpen((open) => !open)}
          aria-pressed={railOpen}
          aria-controls="model-facet-rail"
        >
          <SlidersHorizontal aria-hidden="true" />
          <span>Filters</span>
          <em>{activeFilterSummary || 'None on'}</em>
        </button>
      </div>
      {/* The notes moved out of the filter tray they used to live in.
          Every one of them explains why the table below looks the way it does,
          and inside a panel that closed the moment you picked a filter they
          answered somewhere the eye was not. */}
            {quickFilter === 'fits-vram' && (
              <div className="model-filter-note">
                <ShieldCheck aria-hidden="true" />
                <span>Showing {vramSafeCount} models that fit {vramLabel}, including close fits. Models too big for your VRAM stay hidden unless you show all.</span>
                <button type="button" onClick={() => setQuickFilter('all')}>Show all</button>
              </div>
            )}
            {GENERATION_FILTERS.includes(taskFilter as string) && !comfyFolderSet && (
              <div className="model-filter-note">
                <ShieldCheck aria-hidden="true" />
                {/* Shown where the Download buttons are, not buried in
                    Settings: this is the moment someone finds out these models
                    need something they may not have. */}
                <span>
                  These run on ComfyUI, a separate free program RigMatch does not install.
                  Once it is running, point RigMatch at its folder in Settings and these become
                  one-click downloads.
                </span>
                <button type="button" onClick={() => void onOpenComfyHelp()}>What is ComfyUI?</button>
              </div>
            )}
            {GENERATION_FILTERS.includes(taskFilter as string) && comfyFolderSet && !generationTest.comfyReachable && (
              <div className="model-filter-note">
                <ShieldCheck aria-hidden="true" />
                {/* Until ComfyUI answers nothing can say which of these are on
                    disk, so every one reads as a download. Said where the
                    Download buttons are, with the way out beside it. */}
                <span>
                  ComfyUI is not running, so RigMatch cannot see which of these you already have.
                  They show as installed, with a Test button, once it answers.
                </span>
                <ComfyStartButton folder={readComfySettings().folder} variant="deck" onStarted={generationTest.onCheckComfy} />
              </div>
            )}
            {CAPABILITY_ONLY_FILTERS.includes(taskFilter as string) && (
              <div className="model-filter-note">
                <ShieldCheck aria-hidden="true" />
                {/* Now counts the library's own listing as well as installed
                    models, but that listing returns only its top twenty per
                    capability — /search does not paginate. So the number is
                    still a floor, just a far less misleading one than
                    "whatever I happen to have downloaded". */}
                <span>
                  Counts what your provider confirms plus what the Ollama library
                  lists, which is its top twenty for this skill. Others may have it
                  and not be listed — installing one always settles it.
                </span>
              </div>
            )}
      {/* A full lineup is said by the lineup dock and by each row's button,
          not by a banner above the table. */}
      <div className="table-wrap model-table" ref={tableWrapRef}>
        <table ref={tableRef} style={{ minWidth: tableMinWidth }}>
          <colgroup>
            {colWidths.map((w, i) => (!columnShown[i] ? null : <col key={i} style={{ width: w }} />))}
            {showAdded && <col style={{ width: ADDED_COLUMN_WIDTH }} />}
            <col />
          </colgroup>
          <thead>
            <tr>
              <SortableModelHeader label="Model" sortName="name" sortKey={sortKey} direction={sortDirection} onSort={changeSort} onResizeStart={(e) => handleColResizeStart(0, e)} />
              <SortableModelHeader label="Size" sortName="size" sortKey={sortKey} direction={sortDirection} onSort={changeSort} onResizeStart={(e) => handleColResizeStart(1, e)} />
              {!hideGoodFor && <SortableModelHeader label="Good for" sortName="skill" sortKey={sortKey} direction={sortDirection} onSort={changeSort} onResizeStart={(e) => handleColResizeStart(2, e)} />}
              {!hideMaker && <SortableModelHeader label="Maker" sortName="maker" sortKey={sortKey} direction={sortDirection} onSort={changeSort} onResizeStart={(e) => handleColResizeStart(3, e)} />}
              {!hideFrom && <SortableModelHeader label="From" sortName="origin" sortKey={sortKey} direction={sortDirection} onSort={changeSort} onResizeStart={(e) => handleColResizeStart(4, e)} />}
              <SortableModelHeader label="Status" sortName="status" sortKey={sortKey} direction={sortDirection} onSort={changeSort} onResizeStart={(e) => handleColResizeStart(5, e)} />
              <SortableModelHeader label="Match" sortName="score" sortKey={sortKey} direction={sortDirection} onSort={changeSort} onResizeStart={(e) => handleColResizeStart(6, e)} />
              {!hidePopularity && (
                <SortableModelHeader
                  label={hasAnyPullData ? 'Popularity' : 'Speed'}
                  sortName={hasAnyPullData ? 'pulls' : 'speed'}
                  sortKey={sortKey}
                  direction={sortDirection}
                  onSort={changeSort}
                  onResizeStart={(e) => handleColResizeStart(7, e)}
                />
              )}
              {showAdded && (
                <SortableModelHeader
                  label="Added"
                  sortName="added"
                  sortKey={sortKey}
                  direction={sortDirection}
                  onSort={changeSort}
                />
              )}
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {/* An IIFE so the 300-line row renderer can be reused for both a plain
                row and a group's children without moving it out of the table it
                belongs to. */}
            {(() => {
            const renderRow = (row: ModelRow) => {
              const selected = selectedModel === row.displayName || selectedModel === row.id;
              const installed = installedModelNames.has(row.displayName) || row.installed;
              const queued = queuedModelIds.has(row.displayName);
              const rowPullProgress = pullProgressByModel[row.displayName];
              const isPullingRow = pullingModel === row.displayName;
              const shortlisted = shortlistIds.has(row.displayName);
              const origin = getModelOrigin(row.displayName);
              const sizeRisk = getSizeRisk(row.sizeGb);
              const statusLabel = getModelStatusLabel(row, queued);
              const score = getModelScore(row, modelScores);
              // Look up with the normalized-key helper: benchmarkByModel is keyed
              // by normalizeModelKey, so a raw displayName misses on any non-lowercase name.
              const rowBenchmark = getBenchmarkForModel(benchmarkByModel, row.displayName, row);
              const isNewModel = newModelIds.has(getModelNewsId(row));
              const goodForTags = getModelGoodForTags(row);
              const hardwareFit = getHardwareFit(row, vramGb);
              const fitGrade = gradeRow(row, { vramGb, unifiedMemory, gpu: gpuModel, ...cardSplit(gpuCards), kvCache }, { score, benchmark: rowBenchmark, bandwidthGbps: rigGbps });
              const platformFit = getPlatformFit(row.displayName, platform, arch);
              const rowKind = nonChatKind(row);
              const blockedLabel = downloadBlockedLabel(hardwareFit);
              const speedDateLineupFullForRow = shortlistedCount >= 5;
              // A model with no chat format cannot be in a show at all; say so on
              // the button rather than refusing after the click.
              const noChat = lacksChatFormat(row);
              const canJoinSpeedDate = !noChat && platformFit.compatible && hardwareFit.recommend;
              const canChangeSpeedDateSlot = canJoinSpeedDate && (shortlisted || !speedDateLineupFullForRow);
              const speedDateSlotLabel = shortlisted
                ? 'Selected'
                : noChat
                  ? 'Not for shows'
                  : !platformFit.compatible
                  ? 'OS Only'
                  : !hardwareFit.recommend
                  // Unknown-size models aren't "too big" — we just can't verify the
                  // footprint yet. Say so instead of falsely calling them too big.
                  ? (hardwareFit.tone === 'unknown' ? 'Size unknown' : 'Too Big')
                  : speedDateLineupFullForRow
                    ? '+ Speed Date'
                    : 'Add to Speed Dating';
              const speedDateSlotTitle = noChat
                ? noChatFormatReason(row.displayName)
                : !platformFit.compatible
                ? platformFit.reason
                : !hardwareFit.recommend
                ? hardwareFit.detail
                : shortlisted
                  ? installed
                    ? `Remove ${row.displayName} from Speed Dating`
                    : `In lineup — download ${row.displayName} before running the test. Click to remove.`
                  : speedDateLineupFullForRow
                    ? 'Speed Dating lineup is full. Remove one contestant from the lineup first.'
                    : installed
                      ? `Add ${row.displayName} to Speed Dating`
                      : `Add ${row.displayName} to lineup — download it before starting the test`;
              const speedDateSlotAriaLabel = shortlisted
                ? `Remove ${row.displayName} from Speed Dating`
                : canJoinSpeedDate
                  ? `Add ${row.displayName} to Speed Dating`
                  : noChat
                    ? `${row.displayName} cannot be in a show: it has no chat format`
                    : !platformFit.compatible
                    ? `${row.displayName} is not available for Speed Dating on this operating system`
                    : `${row.displayName} is too large for Speed Dating on this computer`;
              const rowClassName = [
                selected ? 'selected' : '',
                hardwareFit.tone === 'out-of-league' ? 'out-of-league' : '',
              ].filter(Boolean).join(' ');
              const showDownloadProgress = !installed && (queued || isPullingRow || isVisiblePullProgress(rowPullProgress));
              // The test this channel is about, when the model can take it: the
              // listening test on Listens to audio, a test picture on Reads images.
              const skill = rowSkillTest(channel, row, installed);
              // Open under its own row. A picture or video test stays open if
              // ComfyUI stops mid-test, so it can say so instead of vanishing.
              const testing = testingId === row.id && (row.runtime === 'comfyui' || skill !== null);
              const renderingHere = Boolean(row.generationId) && row.generationId === renderingModelId;
              const testPanelId = `row-test-${row.generationId ?? row.id}`;
              const closeTest = () => {
                setTestingId(null);
                // Back to the button that opened it, or keyboard focus falls to
                // the top of the page with the panel gone.
                requestAnimationFrame(() => {
                  document.querySelector<HTMLButtonElement>(`[data-row-test="${CSS.escape(row.id)}"]`)?.focus();
                });
              };
              return (
                <Fragment key={row.id}>
                <tr
                  className={[rowClassName, testing ? 'testing' : ''].filter(Boolean).join(' ')}
                  // How a model opened from another screen is found again below.
                  data-model={row.displayName}
                  onDoubleClick={() => { onSelect(row.displayName); onOpenTopPick(); }}
                  title="Double-click to open profile"
                >
                  <td>
                    <button type="button" className="model-name-button" onClick={() => onSelect(row.displayName)}>
                      <AvatarBust generationKind={row.generationKind} model={row.displayName} size="tiny" />
                      <span>
                        {row.displayName}
                        {isNewModel && <em className="model-new-sub">New</em>}
                        {row.params && <em className="model-params-sub">{row.params}</em>}
                        {row.installedModel?.quantization && (
                          <em
                            className="model-quant-sub"
                            title={`Quantization ${row.installedModel.quantization}. A different quantization of the same model is a different contestant — different quality, VRAM and speed.`}
                          >
                            {row.installedModel.quantization}
                          </em>
                        )}
                        {row.runtime === 'comfyui'
                          ? <em className="model-provider-sub comfy">ComfyUI</em>
                          : row.localProviderLabel && <em className="model-provider-sub">{row.localProviderLabel}</em>}
                        {/* Only what the row cannot already say for itself.
                            The size is beside this already, the quantization
                            too, and there is an Uncensored badge further along
                            — repeating those would be three more chips saying
                            what is on screen. What is left is the part nothing
                            explained: that an "e2b" is an effective size, which
                            is why the number next to it reads 5.1B and not 2B. */}
                        {describeModelTag(row.displayName)
                          .filter((fact) => fact.kind === 'effective' || fact.kind === 'tuning')
                          .map((fact) => (
                            <em key={fact.kind} className="model-variant-sub" title={fact.plain}>{fact.label}</em>
                          ))}
                        {/* Only when the Popularity column is not on screen.
                            This line and that column carried the same number on
                            the same row — twice per row, and then thirty-five
                            times over for a family, since Ollama counts pulls
                            per family rather than per tag. Narrow windows drop
                            the column, and there this is the only place it
                            appears. */}
                        {hidePopularity && row.pulls != null && (
                          <em className="model-pulls-sub" title={`${row.pulls.toLocaleString(formatLocale())} pulls on Ollama`}>{formatPullCount(row.pulls)} pulls</em>
                        )}
                      </span>
                    </button>
                    {isCloudModel(row.displayName) && (
                      <span className="model-warning-tag" title="This model runs on remote servers — prompts leave your computer">Cloud</span>
                    )}
                    {isEmbeddingModel(row.displayName) && (
                      <span className="model-warning-tag" title="Embedding model — not for chat or text generation">Embed only</span>
                    )}
                    {lacksChatFormat(row) && (
                      <span className="model-warning-tag" title={noChatFormatReason(row.displayName)}>No chat format</span>
                    )}
                    {rowKind && (
                      <span className="model-warning-tag" title={NON_CHAT_NOTE[rowKind]}>{NON_CHAT_TAG[rowKind]}</span>
                    )}
                    {!platformFit.compatible && (
                      <span className="platform-tag" title={platformFit.reason}>macOS only</span>
                    )}
                  </td>
                  <td title={platformFit.compatible ? `${sizeRisk.message} ${hardwareFit.detail}` : platformFit.reason}>
                    <div className="size-fit-cell">
                      <span className="size-grade-line">
                        {/* A decision or audio model has a fit but no grade: the letter says "best pick to chat with". */}
                        {platformFit.compatible && !rowKind && <FitGradeChip grade={fitGrade} model={row.displayName} />}
                        <span className={`size-pill ${sizeRisk.tone}`}>
                          {row.sizeGb ? formatModelGb(row.sizeGb) : '?'}
                        </span>
                      </span>
                      {platformFit.compatible
                        // Strip the "· X GB" suffix — the size pill above already
                        // shows it, and the duplicate forced an ellipsis.
                        ? <span className={`fit-pill ${hardwareFit.tone}`}>{hardwareFit.label.replace(/\s*·.*$/, '')}</span>
                        : <span className="fit-pill out-of-league">macOS Only</span>
                      }
                    </div>
                  </td>
                  {!hideGoodFor && (
                    <td className="good-for-cell" title={goodForTags.join(', ')}>
                      <div className="good-for-tags">
                        {goodForTags.map((tag) => (
                          <span key={tag} className="good-for-chip">{tag}</span>
                        ))}
                      </div>
                      {isUncensoredModel(row.displayName) && (
                        <span className="uncensored-badge" title="Uncensored / unrestricted model">unrestricted</span>
                      )}
                    </td>
                  )}
                  {!hideMaker && (
                    <td title={`${row.publisher ?? origin.organization} · ${origin.country}`}>
                      <span className={`origin-pill origin-${origin.family}`}>{row.publisher ?? origin.organization}</span>
                      {/* Where it was made. Two letters rather than a flag emoji:
                          Chromium on Windows has no flag glyphs and renders one as
                          the two regional-indicator letters it is built from, so
                          this is the same information drawn on purpose. */}
                    </td>
                  )}
                  {!hideFrom && (
                    <td className="made-in-cell">
                      {(() => {
                        const country = getDisplayCountry(row.displayName, row.publisher);
                        const code = country ? getCountryCode(country) : null;
                        // No badge rather than a guess. Several of these are
                        // politically sensitive and a blank is the honest answer
                        // for a publisher nobody has checked.
                        return code
                          ? <span className="origin-country" title={country!}>{code}</span>
                          : <span className="made-in-unknown" title="Country of origin not recorded for this publisher">—</span>;
                      })()}
                    </td>
                  )}
                  <td>
                    <ModelStatusPill installed={installed} queued={queued} label={statusLabel} />
                  </td>
                  <td>
                    <ModelScorePill score={score} />
                  </td>
                  {!hidePopularity && (
                    <td className="speed-cell">
                      <div className="speed-pop-cell">
                        {rowBenchmark?.avgTokensPerSecond != null && (
                          <span className="speed-pill tested">{Math.round(rowBenchmark.avgTokensPerSecond)} tok/s</span>
                        )}
                        {hasAnyPullData ? (
                          <PopularityMeter pulls={row.pulls} />
                        ) : rowBenchmark?.avgTokensPerSecond == null && (
                          <span className="speed-untested" title="Run a test to measure this model's speed on this computer">Not tested</span>
                        )}
                      </div>
                    </td>
                  )}
                  {showAdded && (
                    <td className="added-cell">
                      {row.installedModel?.modifiedAt ? (
                        <span title={new Date(row.installedModel.modifiedAt).toLocaleString(formatLocale())}>
                          {formatInstalledDate(row.installedModel.modifiedAt)}
                        </span>
                      ) : (
                        // Reachable: a model installed through something other
                        // than Ollama, or an Ollama too old to report it.
                        <span className="speed-untested">Unknown</span>
                      )}
                    </td>
                  )}
                  <td className={showDownloadProgress ? 'action-cell has-download-progress' : 'action-cell'}>
                    <div className="row-actions">
                      {/* A checkpoint has no chat endpoint, no Ollama entry and
                          no Match score, so Chat, Speed Dating and "delete from
                          Ollama" cannot work on one. Its Test opens under the
                          row and runs exactly what the Lab runs. */}
                      {row.runtime === 'comfyui' ? (
                        <>
                          {row.installed ? (
                            <button
                              type="button"
                              className={renderingHere && !testing ? 'mini-button rendering' : 'mini-button'}
                              onClick={() => setTestingId(testing ? null : row.id)}
                              data-row-test={row.id}
                              aria-expanded={testing}
                              aria-controls={testing ? testPanelId : undefined}
                              title={testing
                                ? `Close the test of ${row.displayName}`
                                : renderingHere
                                  ? `${row.displayName} is being tested now. Open it to see how it is going, or to stop it.`
                                  : `Give ${row.displayName} a prompt and ${
                                    row.generationKind === 'video' ? 'render a clip'
                                      : row.generationKind === 'audio' ? 'make a clip of audio'
                                      : 'draw a picture'
                                  }, right here`}
                            >
                              <Gauge aria-hidden="true" />
                              <span>{testing ? 'Close' : renderingHere ? 'Testing' : 'Test'}</span>
                            </button>
                          ) : (
                            /* Without a ComfyUI folder there is nowhere to put
                               the file, so Download cannot work — and it used to
                               be offered anyway, queue silently, and sit at
                               "Queued" forever. Send people to the setting that
                               unblocks it instead of to a dead end. The existing
                               guidance about this lived only under the
                               imagegen/videogen filters, so anyone who found the
                               row by searching never saw it. */
                            !comfyFolderSet ? (
                              <button
                                type="button"
                                className="mini-button"
                                onClick={() => void onOpenComfyHelp()}
                                title={`${row.displayName} installs into ComfyUI. RigMatch needs to know where ComfyUI is before it can download anything.`}
                              >
                                <Settings aria-hidden="true" />
                                <span>Set up ComfyUI</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                className="mini-button"
                                onClick={() => onQueueModel(row)}
                                disabled={!queued && Boolean(blockedLabel)}
                                title={blockedLabel && !queued ? hardwareFit.detail : `Queue ${row.displayName} — ${row.sizeGb} GB into ComfyUI`}
                              >
                                <Download aria-hidden="true" />
                                <span>{queued ? 'Queued' : blockedLabel ?? 'Download'}</span>
                              </button>
                            )
                          )}
                        </>
                      ) : (
                        <>
                      <button
                        type="button"
                        className={shortlisted ? 'slot-button speed-date-row-button active' : 'slot-button speed-date-row-button'}
                        onClick={() => onToggleShortlist(row)}
                        disabled={!canChangeSpeedDateSlot}
                        title={speedDateSlotTitle}
                        aria-label={speedDateSlotAriaLabel}
                      >
                        <span>{speedDateSlotLabel}</span>
                      </button>
                      {installed ? (
                        <>
                          {/* "Pick as top model" lives in the detail panel, not on every
                              row — seven repeated bright buttons out-shouted the actual
                              primary actions while being the least-used one. */}
                          <button
                            type="button"
                            className={`mini-button score-row-button${!hardwareFit.recommend ? ' warn' : ''}`}
                            onClick={() => (skill ? setTestingId(testing ? null : row.id) : onScoreModel(row))}
                            disabled={isBenchmarking}
                            data-row-test={row.id}
                            aria-expanded={skill ? testing : undefined}
                            aria-controls={skill && testing ? testPanelId : undefined}
                            title={skill === 'listening'
                              ? `Play ${row.displayName} the listening test`
                              : skill === 'reading'
                                ? `Show ${row.displayName} a test picture to describe`
                                : hardwareFit.recommend ? `Test ${row.displayName} on this computer` : hardwareFit.tone === 'unknown' ? `Size unknown — RigMatch can't gauge fit yet, test anyway?` : `Too big for your VRAM — will be slow, test anyway?`}
                          >
                            <Gauge aria-hidden="true" />
                            {skill && testing ? 'Close' : 'Test'}
                          </button>
                          <button
                            type="button"
                            className="icon-action chat-model-button"
                            onClick={() => onOpenModelChat(row.displayName)}
                            title={`Chat with ${row.displayName}`}
                            aria-label={`Chat with ${row.displayName}`}
                          >
                            <MessageSquare aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            className="icon-action delete-model-button"
                            onClick={() => onDeleteModel(row)}
                            disabled={isBenchmarking || isDeletingModel || row.localProvider === 'lm-studio'}
                            title={row.localProvider === 'lm-studio' ? `Manage ${row.localProviderLabel ?? 'LM Studio'} models in ${row.localProviderLabel ?? 'LM Studio'}` : `Delete ${row.displayName} from Ollama`}
                            aria-label={row.localProvider === 'lm-studio' ? `${row.displayName} is managed in ${row.localProviderLabel ?? 'LM Studio'}` : `Delete ${row.displayName} from Ollama`}
                          >
                            <Trash2 aria-hidden="true" />
                          </button>
                          {score && (
                            <button
                              type="button"
                              className="icon-action score-clear-button"
                              onClick={() => onClearScore(row.displayName)}
                              title={`Clear ${row.displayName}'s saved score — the model stays installed`}
                              aria-label={`Clear ${row.displayName}'s saved score`}
                            >
                              <Eraser aria-hidden="true" />
                            </button>
                          )}
                          <ModelDemoChips model={row.displayName} label="" className="inline" />
                        </>
                      ) : (
                        <>
                        <button
                          type="button"
                          className={queued ? 'mini-button queued download-row-button' : `mini-button outline download-row-button${!hardwareFit.recommend ? ' warn' : ''}`}
                          onClick={() => onQueueModel(row)}
                          disabled={!queued && (!platformFit.compatible || Boolean(blockedLabel))}
                          title={!platformFit.compatible ? platformFit.reason : blockedLabel && !queued ? hardwareFit.detail : `${queued ? 'Remove from queue' : `Get ${row.displayName}`}: ${row.sizeGb ? formatGb(row.sizeGb) : 'unknown size'}`}
                          aria-label={!platformFit.compatible ? platformFit.reason : queued ? `Remove ${row.displayName} from the download queue` : blockedLabel ? `${row.displayName}: ${blockedLabel}` : `Get ${row.displayName}`}
                        >
                          <span>{!platformFit.compatible ? 'macOS Only' : queued ? 'Remove' : blockedLabel ?? `Get ${getQueueChipModelName(row.displayName)}`}</span>
                        </button>
                        {/* For getting it some other way: a terminal, a script,
                            another PC. Installed rows have it on the model page.
                            Not where Get is refused: copying would walk round
                            the same "too big" the button just said. */}
                        {!row.cloudOnly && platformFit.compatible && !blockedLabel && <CopyCommandButton command={pullCommand(row.displayName)} />}
                        </>
                      )}
                        </>
                      )}
                    </div>
                    {showDownloadProgress && (
                      <DownloadProgressInline
                        model={row.displayName}
                        queued={queued}
                        isActive={isPullingRow}
                        isStopping={isPullCancelRequested && isPullingRow}
                        progress={rowPullProgress}
                        onCancel={() => {
                          const action = downloadCloseAction(isPullingRow, queued);
                          if (action === 'stop') onCancelQueue();
                          else if (action === 'unqueue') onQueueModel(row);
                          else onDismissDownload(row.displayName);
                        }}
                      />
                    )}
                  </td>
                </tr>
                {testing && (
                  <tr className="generation-test-row">
                    <td colSpan={columnCount}>
                      {skill ? (
                        <SkillTestPanel
                          id={testPanelId}
                          kind={skill}
                          model={row.displayName}
                          context={skillTest}
                          provider={row.localProvider === 'lm-studio' && row.localBaseUrl
                            ? { label: row.localProviderLabel ?? 'LM Studio', baseUrl: row.localBaseUrl }
                            : undefined}
                          onClose={closeTest}
                        />
                      ) : row.generationKind === 'audio' ? (
                        <AudioTestPanel id={testPanelId} row={row} context={generationTest} onClose={closeTest} />
                      ) : (
                        <GenerationTestPanel id={testPanelId} row={row} context={generationTest} onClose={closeTest} />
                      )}
                    </td>
                  </tr>
                )}
                </Fragment>
              );
            };
            return groupedRows.flatMap((entry) => {
              if (entry.kind === 'row') return [renderRow(entry.row)];
              const { family, rows: variants, best } = entry.group;
              const open = openFamilies.has(family);
              const installedCount = variants.filter((v) => installedModelNames.has(v.displayName) || v.installed).length;
              const bestScore = getModelScore(best, modelScores);
              const toggleFamily = () => setExpandedFamilies((current) => {
                const next = new Set(current);
                if (next.has(family)) next.delete(family);
                else next.add(family);
                return next;
              });
              // Each fact goes in the column its header names. The row used to
              // be one wide cell with maker, installs, score and pulls run
              // together after the name, so nothing in it lined up with the
              // headers or with the versions it opens onto.
              const sizes = variants.map((v) => v.sizeGb).filter((gb): gb is number => gb != null && gb > 0);
              const smallest = sizes.length ? Math.min(...sizes) : null;
              const largest = sizes.length ? Math.max(...sizes) : null;
              const familyTags = [...new Set([best, ...variants].flatMap(getModelGoodForTags))];
              const maker = best.publisher ?? getModelOrigin(best.displayName).organization;
              const country = getDisplayCountry(best.displayName, best.publisher);
              const countryCode = country ? getCountryCode(country) : null;
              // Every family is a group, a family of one included (see
              // MIN_VARIANTS_TO_GROUP), so "1 version" is on screen.
              const versionCount = `${variants.length} version${variants.length === 1 ? '' : 's'}`;
              // The family's grade is its best version's, as its Match column is.
              const familyGrade = variants
                .filter((v) => getPlatformFit(v.displayName, platform, arch).compatible)
                .map((v) => ({
                  model: v.displayName,
                  grade: gradeRow(v, { vramGb, unifiedMemory, gpu: gpuModel, ...cardSplit(gpuCards), kvCache }, {
                    score: getModelScore(v, modelScores),
                    benchmark: getBenchmarkForModel(benchmarkByModel, v.displayName, v),
                    bandwidthGbps: rigGbps,
                  }),
                }))
                .sort((a, b) => (b.grade.points ?? -1) - (a.grade.points ?? -1))[0];
              return [
                <tr
                  key={`family:${family}`}
                  className={open ? 'model-family-row open' : 'model-family-row'}
                  // The whole row opens it, as the one wide button did. The
                  // button in Actions is the keyboard's way in; its click
                  // bubbles here, so this is the only handler.
                  onClick={toggleFamily}
                >
                  <td>
                    <div className="model-family-name">
                      <ChevronRight aria-hidden="true" className={open ? 'model-family-caret open' : 'model-family-caret'} />
                      {/* The family's face, from the version that represents
                          it. Collapsed, this row stands in for every variant
                          under it, and a name on its own made the closed list
                          read as a table of contents rather than as the
                          models themselves. */}
                      <AvatarBust generationKind={best.generationKind} model={best.displayName} size="tiny" />
                      <span>
                        <strong>{family}</strong>
                        {hideMaker && <em className="model-pulls-sub" title={country ? `${maker} · ${country}` : maker}>{maker}</em>}
                        {/* Popularity is a property of the family, not of a
                            tag: Ollama counts pulls per family. With the
                            Popularity column off screen, this is where it
                            goes. */}
                        {hidePopularity && best.pulls != null && (
                          <em className="model-pulls-sub" title={`${best.pulls.toLocaleString(formatLocale())} pulls on Ollama, counted across the whole family`}>
                            {formatPullCount(best.pulls)} pulls
                          </em>
                        )}
                      </span>
                    </div>
                  </td>
                  <td title={smallest != null ? 'Smallest to largest version' : undefined}>
                    <span className="size-grade-line">
                      {familyGrade && !nonChatKind(best) && <FitGradeChip grade={familyGrade.grade} model={familyGrade.model} family />}
                      {smallest != null && largest != null && (
                        <span className="model-family-size">
                          {smallest === largest ? formatModelGb(smallest) : `${smallest.toFixed(1)}–${formatModelGb(largest)}`}
                        </span>
                      )}
                    </span>
                  </td>
                  {!hideGoodFor && (
                    <td className="good-for-cell" title={familyTags.join(', ')}>
                      <div className="good-for-tags">
                        {familyTags.map((tag) => (
                          <span key={tag} className="good-for-chip">{tag}</span>
                        ))}
                      </div>
                    </td>
                  )}
                  {/* Who made it and where, once per family: every version
                      under this row shares both. */}
                  {!hideMaker && (
                    <td title={country ? `${maker} · ${country}` : maker}>
                      <span className={`origin-pill origin-${getModelOrigin(best.displayName).family}`}>{maker}</span>
                    </td>
                  )}
                  {!hideFrom && (
                    <td className="made-in-cell">
                      {countryCode && <span className="origin-country" title={country!}>{countryCode}</span>}
                    </td>
                  )}
                  <td>
                    {installedCount > 0 && (
                      <ModelStatusPill installed queued={false} label={`${installedCount} installed`} />
                    )}
                  </td>
                  <td title={bestScore ? 'The best Match Score in this family' : undefined}>
                    {bestScore && <ModelScorePill score={bestScore} />}
                  </td>
                  {!hidePopularity && (
                    <td className="speed-cell">
                      {hasAnyPullData && (
                        <div className="speed-pop-cell">
                          <PopularityMeter pulls={best.pulls} />
                        </div>
                      )}
                    </td>
                  )}
                  {showAdded && <td className="added-cell" />}
                  <td className="action-cell">
                    <button
                      type="button"
                      // A quiet link, not an outlined button: on most rows it
                      // was the same "Show 1 version" box down the column.
                      className="model-family-toggle"
                      aria-expanded={open}
                      // Starts with the words on it, so saying "click 4
                      // versions" works by voice (WCAG 2.5.3, label in name).
                      aria-label={open ? `Hide ${versionCount} of ${family}` : `${versionCount} of ${family}`}
                    >
                      {open ? 'Hide' : versionCount}
                    </button>
                  </td>
                </tr>,
                ...(open ? variants.map(renderRow) : []),
              ];
            });
            })()}
            {visibleRows.length === 0 && (
              <tr className="empty-row">
                <td colSpan={columnCount}>
                  <div className="table-empty-state">
                    <strong>No contestants match these filters</strong>
                    <span>Clear the search or show the full model pool.</span>
                    <button
                      type="button"
                      className="mini-button outline"
                      // Every filter, as Reset does: the maker, task, country and
                      // New filters used to stay on, and the table stayed empty.
                      onClick={() => {
                        setModelQuery('');
                        resetFilters();
                      }}
                    >
                      Show All
                    </button>
                  </div>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <div className="model-footer">
        <DiskGuard guard={diskGuard} />
        <div className="pull-queue" aria-live="polite">
          <div className="queue-status-copy">
            <span>Download Queue</span>
            <strong>{queueStatusLabel}</strong>
            <em>{queueHelperText}</em>
          </div>
          <div className="queue-chip-list" aria-label="Queued downloads">
            {isPulling && pullingModel && (
              <span
                className={isPullCancelRequested ? 'queue-chip stopping' : isPullPauseRequested ? 'queue-chip paused' : 'queue-chip active'}
                title={pullingModel}
              >
                <RefreshCw aria-hidden="true" />
                {getQueueChipModelName(pullingModel)}
              </span>
            )}
            {visibleQueuePreview.map((row) => (
              <span key={row.displayName} className="queue-chip" title={row.displayName}>
                {getQueueChipModelName(row.displayName)}
              </span>
            ))}
            {hiddenQueueCount > 0 && (
              <span className="queue-chip muted">+{hiddenQueueCount} more</span>
            )}
            {queuedCount === 0 && !isPulling && (
              <span className="queue-chip muted">Empty</span>
            )}
          </div>
          <div className="queue-actions">
            <button
              type="button"
              className={queuedCount > 0 || isPulling ? 'primary-button compact' : 'mini-button outline'}
              onClick={onPullQueued}
              disabled={queuedCount === 0 || isPulling}
            >
              <Download aria-hidden="true" />
              {isPulling ? 'Downloading' : isPullPaused ? 'Resume Download' : queuedCount > 0 ? 'Start Download' : 'Download'}
            </button>
            {canPause && (
              <button
                type="button"
                className="mini-button outline queue-pause-button"
                onClick={onPauseQueue}
                disabled={isPullPauseRequested || isPullCancelRequested}
                title="Pause the active Ollama pull and keep it in the queue"
              >
                <Pause aria-hidden="true" />
                {isPullPauseRequested ? 'Pausing' : 'Pause'}
              </button>
            )}
            {(queuedCount > 0 || isPulling) && (
              <button
                type="button"
                className="mini-button outline queue-cancel-button"
                onClick={onCancelQueue}
                disabled={isPullCancelRequested}
                title={isPulling ? 'Cancel the active Ollama pull and clear queued downloads' : 'Cancel all queued downloads'}
              >
                <X aria-hidden="true" />
                {isPullCancelRequested ? 'Canceling' : isPulling ? 'Cancel Queue' : 'Cancel Queue'}
              </button>
            )}
          </div>
        </div>
      </div>
      </div>
      <div className="cabinet-sidebar">
        <SelectedContestantCard
          row={selectedRow}
          profile={selectedProfile}
          score={selectedScore}
          vramGb={vramGb}
          installed={selectedInstalled}
          queued={selectedQueued}
          shortlisted={selectedShortlisted}
          speedDateLineupFull={speedDateLineupFull}
          pullProgress={selectedPullProgress}
          isPulling={selectedPulling}
          isPullStopping={Boolean(isPullCancelRequested && selectedPulling)}
          isBenchmarking={isBenchmarking}
          onChooseModel={onChooseModel}
          onScoreModel={onScoreModel}
          onQueueModel={onQueueModel}
          onCancelQueue={onCancelQueue}
          onDismissDownload={onDismissDownload}
          onToggleShortlist={onToggleShortlist}
          onOpenSpeedDate={onOpenSpeedDate}
          modelNotes={modelNotes}
          onSaveModelNote={onSaveModelNote}
          scoreTrend={scoreTrend}
          scoreDeltas={scoreDeltas}
          onQuickCheck={onQuickCheck}
        />
        <ModelCompareCard
          subject={selectedRow}
          rows={visibleRows}
          modelScores={modelScores}
          installedModelNames={installedModelNames}
          vramGb={vramGb}
          compareWith={compareWith}
          onCompareWith={setCompareWith}
        />
      </div>
      </div>
    </section>
  );
}
