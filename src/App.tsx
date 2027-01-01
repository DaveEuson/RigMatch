// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { recordAchievements, resetAchievementsInMemory } from './lib/achievements';
import { ENGINE_PORTS_STORAGE_KEY, engineModelsOf, mergeEngineHosts, parseEnginePorts } from './lib/engineHosts';
import {
  ArrowLeft,
  Lightbulb,
  Trophy,
  X,
} from 'lucide-react';
import { agentArcadeApi, isDesktopRuntime } from './api';
import {
  buildBenchmarkPromptPlan,
  DEFAULT_BENCHMARK_QUESTIONS,
  normalizeBenchmarkQuestions,
  QUICK_CHECK_QUESTIONS,
  upgradeSavedQuestions,
  type BenchmarkQuestion,
  type BenchmarkQuestionCount,
} from './benchmarkSuite';
import { galleryDrawings, showDrawingsFrom, useDrawingPictureResponder, useShowDrawingCollector } from './lib/drawings';
import {
  demoBenchmark,
  demoRunHistory,
  demoCatalog,
  demoHosts,
  demoLmStudio,
  demoOllama,
  demoSystem,
  unscannedSystem,
  unscannedProviderStatus,
} from './sampleData';
import type {
  BenchmarkResult,
  BenchmarkStatus,
  CatalogModel,
  LocalModelProvider,
  ModelRow,
  NetworkHost,
  OllamaStatus,
  EngineServer,
  PullProgressUpdate,
  SystemProfile,
  OllamaInstallProgress,
  TestedModelScore,
  ChatMessage,
  SkillRunStatus,
  GpuContention,
  ScoreRigStamp,
  PendingRunMode,
  SkillTestSelection,
  RunFailure,
  RunProgress,
  PendingScoreClear,
} from './types';
import { QUALITY_FLOOR,
  SCORE_PRIORITY_STORAGE_KEY,
  compareTestedModelScores,
  formatMatchScore,
  toTestedModelScore,
  upsertModelScores,
} from './lib/scoring';
import { BALANCE_STORAGE_KEY, BALANCED, applyBalance, readBalances, type Balances } from './lib/balance';
import { codeWinner, labWinner, rankLabList, rankMatchResults, videoWinner } from './lib/channelWinners';
import { companionFallbackNote, companionLaunchMessage } from './lib/companionLaunch';
import { audioMakerChoices, chatPicks, videoMakerChoices } from './lib/chatMakers';
import { renderChatAudio, renderChatVideo, type ChatRender } from './lib/chatRenders';
import { installedAudioEntries } from './lib/audioLineup';
import { audioModelSpec } from './lib/audioCatalog';
import {
  WORKBENCH_STORAGE_KEY,
  balanceChannel,
  isComparedChannel,
  readWorkbench,
  workbenchById,
  workbenchForGoal,
  type ChannelId,
  type WorkbenchId,
} from './lib/workbench';
import { useLabResults, useLabSaveFailure } from './hooks/useLabResults';
import { useVideoLineupSession } from './hooks/useVideoLineupSession';
import { useRenderActivity, useRenderOutcome } from './hooks/useRenderActivity';
import { endImageTest, renderChannel, renderLabel, startImageTest, type RenderActivity } from './lib/renderActivity';
import type { StoredRunReport } from './lib/runReports';
import {
  RUN_REPORTS_STORAGE_KEY,
  addRunReport,
  makeReportId,
  parseStoredReports,
  removeModelFromReports,
  replaceRunInReports,
  reportQuestionPlan,
  reportResults,
  reportRows,
  reportStorageCandidates,
  reportSaveNote,
  rerankReport,
  rescoreEntry,
} from './lib/runReports';
import type { NavId, NavItem } from './lib/appConfig';
import { playCue, playJingle } from './lib/sound';
import { finishedSkillRun, nothingToRunNote } from './lib/skillRunNote';
import { describeRunFailure, droppedOutMessage, SHOW_ALREADY_RUNNING, showStoppedMessage, stoppedPartwayMessage } from './lib/runFailure';
import { isLineupShow } from './lib/wizardCopy';
import { ChannelSwitch } from './components/ChannelSwitch';
import { TopBar } from './components/TopBar';
import { comfyConnection, type ConnectionState } from './lib/serviceStatus';
import { LoadStrip } from './components/LoadStrip';
import { ActivityToast } from './components/ActivityToast';
import { TopMatchCard } from './components/TopMatchCard';
import { NoTestsYet } from './components/NoTestsYet';
import { TestDetail } from './components/TestDetail';
import { TestListColumn } from './components/TestListColumn';
import { buildTestList, findTest } from './lib/testList';
import { LAB_CHANNELS, SHOW_CHANNELS, TOP_TABS, tabForView, viewForTab, type TopTabId } from './lib/topTabs';
import {
  addSetValues,
  createEmptyBenchmark,
  createQueuedPullProgress,
  createRunProgressId,
  formatRunningTest,
  formatHistoryTime,
  getAgentName,
  getBenchmarkForModel,
  getDiskGuard,
  getHardwareFit,
  USABLE_VRAM_MIN_GB,
  getLineupBenchmarkBlocker,
  getModelAliases,
  getModelBenchmarkBlocker,
  getModelDreamTags,
  getModelEpithet,
  getModelGoodForLine,
  getModelProfile,
  getModelRuntime,
  getModelScore,
  getPlatformFit,
  getRigPick,
  getSavedThemeId,
  getSavedUiMode,
  getFriendlyModelName,
  getThemeLabel,
  isBenchmarkForAliases,
  isBenchmarkForModel,
  isPlaceholderBenchmark,
  isCloudModel,
  isEmbeddingModel,
  isHostBenchmarkReady,
  canGenerateText,
  canJoinComparison,
  canSeatInSimplePick,
  lacksChatFormat,
  noChatFormatReason,
  canHearAudio,
  canReadImages,
  isLikelyImageGenerationModel,
  isListTestResult,
  isRecord,
  mergeModelRows,
  normalizeBenchmarkResultModel,
  normalizeModelKey,
  ollamaModelMatchesAliases,
  removeBenchmarkResults,
  removeListTestScores,
  removeModelScores,
  removePullProgress,
  removePullProgressForModels,
  removeSetValues,
  sumQueuedGb,
  upsertBenchmarkResults,
} from './lib/modelCatalog';
import type {
  ListTestResult,
} from './lib/modelCatalog';
import { clearAppStorage, dropChat, dropTranscripts, historySaveNote, writeLocal, writeLocalJson, writeLocalJsonWithFallback } from './lib/safeStorage';
import { collapseModelVariants, compareForWizard } from './lib/wizardVariants';
import { restoreSavedScores, restoreShow } from './lib/savedHistory';
// Same constant the Simple Mode download step gates on, so the wizard cannot
// wave a lineup through that the run then refuses.
import { MIN_CONTESTANTS, canPauseDownload } from './lib/downloadStatus';
import {
  appendRuns,
  emptyRunHistory,
  getAllRunDeltas,
  getScoreTrend,
  readRunHistory,
  removeRuns,
  replaceRunScores,
  seedFromBenchmarkResults,
  toRunHardware,
  toRunHistoryEntry,
  writeRunHistory,
  runHistorySaveNote,
  type RunHistory,
} from './lib/runHistory';
import { estimateBenchmarkMs, estimateSpeedDateMs } from './lib/runEstimates';
import {
  APP_VERSION,
  CLEARED_TOP_MATCHES_STORAGE_KEY,
  DEFAULT_SHORTLIST_IDS,
  HISTORY_STORAGE_KEY,
  QUICK_CHECK_SHEET_STORAGE_KEY,
  LINEUP_STRIP_SCREENS,
  NAV_ITEM_BY_ID,
  SIMPLE_NAV_ORDER,
  TEST_SUITE_STORAGE_KEY,
  THEME_STORAGE_KEY,
  TUTORIAL_STORAGE_KEY,
  UI_MODE_STORAGE_KEY,
  SAMPLING_STORAGE_KEY,
  navItems,
  readCloseCleanupAsk,
  writeCloseCleanupAsk,
  type ThemeId,
  type UiMode,
} from './lib/appConfig';
import { ShareScorecard } from './components/ShareScorecard';
import { buildHatchProfile } from './lib/hatchProfile';
import { UpdateAvailableToast } from './components/UpdateAvailableToast';
import type { DreamFilterId, StepId as WizardStepId, WizardModel } from './components/SimpleWizard';
import { DeleteModelModal, CloseCleanupModal, ClearDataModal, SupportModal, ChoiceCruiseModal } from './components/dialogs';
import { SkillRunMiniBar, LiveBuildModal, DemoResultModal } from './components/SkillDemoViewers';
import { RunSheet } from './components/RunSheet';
import { ClearScoresModal } from './components/ClearScoresModal';
import { clearBlindTaste, clearModelFromBlindTaste, countBlindPicks, maskProgress, maskRows, maskText, readBlindTaste, requestTasteFocus, shuffleLineup } from './lib/blindMode';
import { BlindShowContext } from './lib/blindShowContext';
import { AnswerRetestContext, type AnswerRetest } from './lib/answerRetestContext';
import { useBlindShow } from './lib/useBlindShow';
import { BlindOverlay } from './components/BlindShow';
import { ThirdPartyDownloadConsentModal } from './components/ThirdPartyDownloadConsentModal';
import { SetupGuideDock } from './components/SetupGuideDock';
import { DownloadTickerDock } from './components/DownloadTickerDock';
import { pickJustChatModel } from './lib/justChat';
import { Elapsed } from './components/Elapsed';
import { FirstRunSplash } from './components/FirstRunSplash';
import { ModelPoolLineupStrip } from './components/ModelPoolLineupStrip';
import { WelcomeOverlay } from './components/WelcomeOverlay';
import { AchievementCues } from './components/TrojanReveal';
import type { SettingsSectionId } from './lib/settingsSections';
import { displaySuiteName, suiteNameFor } from './lib/testHistory';
import { extractHtmlDocument } from './lib/labPreview';
import {
  describeLabFailure,
  labChallengesWithOutput,
  readAdvancedLabResults,
  refreshLabResults,
  resultsOfShow,
  writeAdvancedLabResults,
  wasJudged,
  replacesBestAttempt,
  checkState,
  type DemoArtifact,
  type AdvancedLabResult,
} from './lib/labResults';
import {
  DEFAULT_APP_BUILDER_PRESET_ID,
  resolveAppBuilderPrompt,
  buildAppBuilderRetryPrompt,
  extractJudgedProblem,
  getListeningTestAudio,
  getVisionTestImageDataUrl,
  runAdvancedAppBuilderChallenge,
  runCodeChallenge,
  runAdvancedListeningChallenge,
  runAdvancedVisionChallenge,
  readingPictureSrc,
  DEFAULT_VISION_TEST_IMAGE,
  VISION_TEST_IMAGES,
} from './lib/labChallenges';
import { AUDIO_BENCHMARK_PROMPTS } from './lib/audioGenScoring';
import { forgetAudioLineup, startAudioLineup } from './lib/audioLineupSession';
import { forgetVideoLineup, startVideoLineup } from './lib/videoLineupSession';
import { forgetImageLineup } from './lib/imageLineupSession';
import { IMAGE_BENCHMARK_PROMPTS } from './lib/imageGenScoring';
import { judgeCandidates, toLabResult } from './lib/imageGenChallenge';
import { listenerCandidates } from './lib/audioGenChallenge';
import { drawableModels, recipeFootprintGb } from './lib/pictureRecipes';
import { batchSeed } from './lib/videoGen';
import { toVideoLabResult } from './lib/videoGenChallenge';
import { downloadPlan, formatBytesGb, generationCatalogRows, generationModelById } from './lib/generationCatalog';
import { readHuggingFaceToken, writeHuggingFaceToken } from './lib/huggingFaceToken';
import { useHuggingFaceToken } from './hooks/useHuggingFaceToken';
import { goalById, goalsAfterWelcome, presetIdForGoal } from './lib/goals';
import { isDockWorthyPullProgress, modelMatchesTask, nextDockExpiry } from './lib/modelCatalog';
import { chooseLineup } from './lib/chooseLineup';
import { NON_CHAT_NOTE, nonChatKind } from './lib/modelKind';
import { modelIdentities, sameModel } from './lib/modelKey.ts';
import { gpuDriverMessage } from './lib/gpuDriver';
import { codeJudgeFor, labJudgeFor } from './lib/labJudge.ts';
import { deletableRows, neverScoredRows, rowsExceptTopPick, topPickToKeep } from './lib/modelCleanup';
import { countModelNews } from './lib/modelNews';
import { runVideoLineupLive } from './lib/videoGenRunner';
import {
  allLineupEntries,
  asHardwareFit,
  comfyListing,
  estimateLineup,
  lineupEntry,
  runnableLineup,
  videoMachineFrom,
  type LineupOutcome,
  type VideoLineupEntry,
} from './lib/videoLineup';
import { cardSplit, footprintFit, gpuCardsName, largestCardGb, mixtureSpillFit, unifiedMemoryFit } from './lib/modelGrade';
import { formatVideoEstimate, videoFit } from './lib/videoFit';
import { readVideoCalibration } from './lib/videoCalibrationStore';
import { runImageLabChallenge } from './lib/imageGenRunner';
import { CUSTOM_IMAGE_PROMPT_ID } from './lib/imageGenScoring';
import { describeComfyBusy, getComfyStatus, locateComfyFolder } from './lib/comfyTransport';
import { ensureComfyRunning } from './lib/comfyStarter';
import { readComfySettings } from './lib/comfySettings';
import { judgeFallbackNote } from './lib/judgeFallback';
import {
  CODE_TASK_PRESETS,
  DEFAULT_CODE_LANGUAGE,
  resolveCodeTask,
  extractCodeBlock,
} from './lib/codeChallenge';
import {
  countWithVerb,
  formatGb,
  formatPullCount,
  formatThroughput,
  getErrorMessage,
} from './lib/format';
import { useAppLogs } from './hooks/useAppLogs';
import { useAppUpdates } from './hooks/useAppUpdates';
import { useModelNews } from './hooks/useModelNews';
import { useJudgeSettings } from './hooks/useJudgeSettings';
import { useComfy } from './hooks/useComfy';
import { useChat } from './hooks/useChat';
import { useGoals } from './hooks/useGoals';
import { attachmentBlockedReason } from './lib/chatCapabilityGuard';
import { usePullControl } from './hooks/usePullControl';
import { useGpuContention } from './hooks/useGpuContention';
import { gpuBusyNote } from './lib/gpuBusyNote';
import { RIG_SCORE_BUSY, rigScoreBusy, rigScoreSession, useRigScoreSession } from './lib/rigScoreLive';
import { pullOutcome } from './lib/pullControl';
import './App.css';
import './styles/shell.css';
import './styles/controls.css';
import './styles/runSheet.css';
import './styles/welcome.css';
import './styles/advanced.css';
import './styles/modelPage.css';
import './styles/settings.css';
import './styles/dialogs.css';
import './styles/testList.css';
import { matchMeasures } from './lib/matchCard';
import { fullRunLabel, questionSetLabel } from './lib/runSheet';
import { lazyPanel } from './lib/lazyPanel';

// Screens loaded the first time they are shown (lib/lazyPanel.tsx): neither
// mode needs the other's screens, and most sessions never open Settings,
// Labs or the run history.
const SimpleWizard = lazyPanel(() => import('./components/SimpleWizard').then((m) => m.SimpleWizard));
const ChannelComparisonPanel = lazyPanel(() => import('./components/ChannelComparisonPanel').then((m) => m.ChannelComparisonPanel));
const RunReportModal = lazyPanel(() => import('./components/RunReportModal').then((m) => m.RunReportModal));
const WhatsNewPanel = lazyPanel(() => import('./components/WhatsNewPanel').then((m) => m.WhatsNewPanel));
const ExportHatchModal = lazyPanel(() => import('./components/ExportHatchModal').then((m) => m.ExportHatchModal));
const ChatDock = lazyPanel(() => import('./components/ChatDock').then((m) => m.ChatDock));
const LanBrowser = lazyPanel(() => import('./components/LanBrowser').then((m) => m.LanBrowser));
const LogsView = lazyPanel(() => import('./components/LogsView').then((m) => m.LogsView));
const RigScorePanel = lazyPanel(() => import('./components/RigScorePanel').then((m) => m.RigScorePanel));
const ActivityPanel = lazyPanel(() => import('./components/ActivityPanel').then((m) => m.ActivityPanel));
const SpeedDatePanel = lazyPanel(() => import('./components/SpeedDatePanel').then((m) => m.SpeedDatePanel));
const UtilityPanel = lazyPanel(() => import('./components/UtilityPanel').then((m) => m.UtilityPanel));
const ModelCabinet = lazyPanel(() => import('./components/ModelCabinet').then((m) => m.ModelCabinet));
const ModelPage = lazyPanel(() => import('./components/ModelPage').then((m) => m.ModelPage));
const LiveFlirtSpotlight = lazyPanel(() => import('./components/LiveFlirtSpotlight').then((m) => m.LiveFlirtSpotlight));


// Quick TEST resource warning opt-out ('off' = user chose "don't warn again").
const QUICK_CHECK_WARNING_KEY = QUICK_CHECK_SHEET_STORAGE_KEY;
const initialHosts = isDesktopRuntime ? [] : demoHosts.filter((host) => host.isLocal);
const initialSelectedHostId = initialHosts[0]?.id ?? 'localhost';

// Start empty on desktop: pre-picking five models made the wizard tick "Pick"
// as done before the user chose anything, showed the alternatives grayed out
// as "Lineup full", and told people to pick while having already picked for
// them. Simple Mode offers an explicit "Choose for me" instead. The browser
// demo keeps a filled lineup so the flow can be explored without setup.
// "Clear all data" starts from here too: it refilled the five, Pick showed
// done and offered "Download 5 models" unchecked against the card (bug scan
// 2026-12-15, finding 27).
function startingShortlist(): Set<string> {
  return new Set(isDesktopRuntime ? [] : DEFAULT_SHORTLIST_IDS);
}

const LM_STUDIO_HOST_ID = 'lm-studio-localhost';
/** LM Studio's row in My PC's host table: the full refresh and the reconnect check both add it. */
function lmStudioHostFor(status: OllamaStatus, hostname: string): NetworkHost {
  return {
    id: LM_STUDIO_HOST_ID,
    hostname: `${hostname} (LM Studio)`,
    ip: '127.0.0.1',
    provider: 'LM Studio',
    discovery: 'lm-studio',
    version: status.version ?? undefined,
    models: status.models.length,
    status: 'Ready',
    pingMs: status.pingMs,
    baseUrl: status.baseUrl,
    isLocal: true,
    isDemo: !isDesktopRuntime,
  };
}
const welcomeChatMessage: ChatMessage = {
  id: 'welcome',
  role: 'agent',
  // True before and after a test, and for whichever model is picked: the old
  // line told someone who had just run a show to run one.
  content: "Hi! I'm the model you picked above. Ask me anything. I run on this computer, so what you type stays here: it's free, and there's no account.",
};

type PersistedHistory = {
  // Null on a fresh desktop install that has scores/scorecards but no single
  // "current" benchmark — restore derives fallbacks from benchmarkByModel.
  benchmark: BenchmarkResult | null;
  benchmarkByModel?: Record<string, BenchmarkResult>;
  listTestResult: ListTestResult | null;
  modelScores: Record<string, TestedModelScore>;
  chatMessagesByModel: Record<string, ChatMessage[]>;
  chatMessages?: ChatMessage[]; // kept for migrating old saves
  selectedModel?: string;
  savedAt: string;
};

/**
 * The skill each test Chat can ask for runs, by the name Chat uses for it.
 *
 * Chat speaks in what a person would ask for — a picture it reads, an app it
 * builds — and the run flow speaks in the skill's own name. One map, so the
 * two vocabularies meet in exactly one place.
 */
const SKILL_FOR_TEST: Record<'reading' | 'listening' | 'code' | 'app', 'vision' | 'listening' | 'code' | 'app-builder'> = {
  reading: 'vision',
  listening: 'listening',
  code: 'code',
  app: 'app-builder',
};

function App() {
  const savedHistory = useMemo(() => getSavedHistory(), []);
  const savedChat = useMemo(() => savedHistory?.chatMessagesByModel ?? getSavedChat(), [savedHistory]);
  // On desktop, start with no benchmark data — the demo transcript/scores are
  // preview-only sample data and must not appear as if the user ran a real test.
  // (modelScores is gated the same way below.)
  const initialBenchmark = savedHistory?.benchmark ?? (isDesktopRuntime ? null : demoBenchmark);
  // Desktop starts from a neutral "not scanned yet" profile so a failed launch
  // scan can never present sample hardware as detected fact (and size real model
  // recommendations against it). The browser demo keeps the sample data, which
  // is now labeled by the demo banner.
  const [system, setSystem] = useState<SystemProfile>(isDesktopRuntime ? unscannedSystem : demoSystem);
  const [ollama, setOllama] = useState<OllamaStatus>(isDesktopRuntime ? unscannedProviderStatus : demoOllama);
  const [lmStudio, setLmStudio] = useState<OllamaStatus>(isDesktopRuntime ? unscannedProviderStatus : demoLmStudio);
  // Basalt, Strata or llama.cpp servers the person already has running.
  const [engines, setEngines] = useState<EngineServer[]>([]);
  // Ports besides 8080 where the person runs an engine, as they typed them.
  const [enginePortsText, setEnginePortsText] = useState(() => {
    try { return localStorage.getItem(ENGINE_PORTS_STORAGE_KEY) ?? ''; } catch { return ''; }
  });
  // The checks below are built once, so they read the box through a ref.
  const enginePortsRef = useRef(enginePortsText);
  useEffect(() => {
    enginePortsRef.current = enginePortsText;
    try { localStorage.setItem(ENGINE_PORTS_STORAGE_KEY, enginePortsText); } catch { /* storage off: the box still works for this session */ }
  }, [enginePortsText]);
  const [catalog, setCatalog] = useState<CatalogModel[]>(demoCatalog.models);
  const [catalogMeta, setCatalogMeta] = useState({
    syncedAt: demoCatalog.syncedAt,
    source: demoCatalog.source,
    error: demoCatalog.error,
  });
  const [hosts, setHosts] = useState<NetworkHost[]>(initialHosts);
  const [selectedHostId, setSelectedHostId] = useState(initialSelectedHostId);
  const [selectedModel, setSelectedModel] = useState(savedHistory?.selectedModel ?? 'qwen2.5:7b');
  const [benchmark, setBenchmark] = useState<BenchmarkResult | null>(initialBenchmark);
  const [benchmarkByModel, setBenchmarkByModel] = useState<Record<string, BenchmarkResult>>(
    () => savedHistory?.benchmarkByModel ?? (initialBenchmark ? upsertBenchmarkResults({}, [initialBenchmark]) : {}),
  );
  const [queuedModelIds, setQueuedModelIds] = useState<Set<string>>(() => new Set());
  // The queue as it is now, for a download run that started with an older copy:
  // a model taken off the queue while another downloads must not start on its turn.
  const queuedModelIdsRef = useRef(queuedModelIds);
  useEffect(() => {
    queuedModelIdsRef.current = queuedModelIds;
  }, [queuedModelIds]);
  const [shortlistIds, setShortlistIds] = useState<Set<string>>(startingShortlist);
  const [isScanningRig, setIsScanningRig] = useState(false);
  const [isBenchmarking, setIsBenchmarking] = useState(false);
  const [externalBenchmark, setExternalBenchmark] = useState<BenchmarkStatus | null>(null);
  /** The outside test Stop was pressed on, so the button says so until it ends. */
  const [stoppingTestId, setStoppingTestId] = useState<string | null>(null);
  const [isListTesting, setIsListTesting] = useState(false);
  // Blind mode: the switch, and the show it is hiding names in right now.
  const blind = useBlindShow();
  const { setBlindOn, blindOn, begin: beginBlindShow, finish: finishBlindShow, end: endBlindShow } = blind;
  const [isPullingModels, setIsPullingModels] = useState(false);
  const [isPullPaused, setIsPullPaused] = useState(false);
  const [isDeletingModel, setIsDeletingModel] = useState(false);
  const [pullingModel, setPullingModel] = useState<string | null>(null);
  const [pullProgressByModel, setPullProgressByModel] = useState<Record<string, PullProgressUpdate>>({});
  // The floating download box shows an ended download for a few seconds, then
  // goes; this clock ticks once when the last of those runs out.
  const [dockClock, setDockClock] = useState(() => Date.now());
  useEffect(() => {
    const expiry = nextDockExpiry(Object.values(pullProgressByModel), Date.now());
    if (expiry === null) return undefined;
    const id = window.setTimeout(() => setDockClock(Date.now()), Math.max(0, expiry - Date.now()) + 50);
    return () => window.clearTimeout(id);
  }, [pullProgressByModel, dockClock]);
  const {
    cancelRequested: isPullCancelRequested,
    pauseRequested: isPullPauseRequested,
    currentRequest: currentPullRequest,
    shouldStop: pullQueueShouldStop,
    ask: askPullQueue,
    clearRequest: clearPullRequest,
    setActiveProgressId: setActivePullProgressId,
  } = usePullControl();
  const stopRunRef = useRef(false);
  // The benchmark progressId / skill-test streamId currently in flight, so Stop
  // can actually cancel the running generation instead of only being noticed at
  // the next model boundary (which made Stop feel dead for minutes).
  const activeBenchmarkProgressIdRef = useRef<string | null>(null);
  const activeSkillStreamIdRef = useRef<string | null>(null);
  const requestStopRun = useCallback(() => {
    stopRunRef.current = true;
    const progressId = activeBenchmarkProgressIdRef.current;
    if (progressId) void agentArcadeApi.cancelBenchmark?.(progressId);
  }, []);
  const requestStopSkills = useCallback(() => {
    stopSkillRef.current = true;
    const streamId = activeSkillStreamIdRef.current;
    if (streamId) void agentArcadeApi.abortAdvancedGenerate?.(streamId);
  }, []);
  const stopSkillRef = useRef(false);
  const [pendingDeleteModel, setPendingDeleteModel] = useState<ModelRow | null>(null);
  const [listTestResult, setListTestResult] = useState<ListTestResult | null>(savedHistory?.listTestResult ?? null);
  /**
   * A finished comparison used to announce itself only in the ticker, which
   * scrolls, and by quietly updating three screens the reader had to know to
   * visit. The bar says the report exists; opening it is their choice.
   */
  const [runReports, setRunReports] = useState<StoredRunReport[]>(() => {
    try { return parseStoredReports(JSON.parse(localStorage.getItem(RUN_REPORTS_STORAGE_KEY) ?? '[]')); }
    catch { return []; }
  });
  /** Which stored report the modal is showing, or null for the newest run. */
  const [openReportId, setOpenReportId] = useState<string | null>(null);
  const [reportReady, setReportReady] = useState(false);
  const historySaveFailedRef = useRef(false);
  /**
   * The saved report "Report ready" is about. Opening it by id shows the run as
   * it was saved; without one the modal rebuilt it from today's lineup and
   * answers, which by then could be a different show.
   */
  const [readyReportId, setReadyReportId] = useState<string | null>(null);
  const [reportOpen, setReportOpen] = useState(false);
  /**
   * The scores as measured. Everything downstream reads `modelScores` below,
   * which is this map re-summarized at the chat Balance fader — so
   * what gets saved here is always the measurement, never a view of it.
   */
  const [savedModelScores, setModelScores] = useState<Record<string, TestedModelScore>>(() =>
    savedHistory?.modelScores ?? (isDesktopRuntime ? {} : upsertModelScores({}, [demoBenchmark])),
  );
  /**
   * How much accuracy counts against speed: one Balance fader per channel,
   * asked before every test. The Match Score is the chat measurement, so the
   * chat fader is the one that re-summarizes it below.
   */
  const [balances, setBalances] = useState<Balances>(() => readBalances(
    localStorage.getItem(BALANCE_STORAGE_KEY),
    // The old three-way "Best Match Means" setting, carried over once.
    localStorage.getItem(SCORE_PRIORITY_STORAGE_KEY),
  ));
  const setBalance = useCallback((channel: ChannelId, value: number) => {
    setBalances((current) => (current[channel] === value ? current : { ...current, [channel]: value }));
  }, []);
  /** The channel picked in Advanced Mode; until someone picks, the first-run goal decides. */
  const [workbenchPick, setWorkbenchPick] = useState<WorkbenchId | null>(
    () => readWorkbench(localStorage.getItem(WORKBENCH_STORAGE_KEY)),
  );
  /**
   * Applied here, once, rather than at the thirty-seven places that render or
   * rank a Match. Those all read total, preciseTotal or grade, so rewriting the
   * three in one spot means a re-ranked list cannot end up beside a number that
   * was not.
   */
  const modelScores = useMemo(
    () => applyBalance(savedModelScores, balances.chat),
    [savedModelScores, balances.chat],
  );
  const [modelNotes, setModelNotes] = useState<Record<string, string>>(() => {
    try { return JSON.parse(localStorage.getItem('rigmatch:model-notes:v1') ?? '{}') as Record<string, string>; }
    catch { return {}; }
  });
  // The benchmark timeline. Seeded once from the pre-0.3.8 single-slot store so
  // upgrading users keep their existing results as the first point in a trend.
  const [runHistory, setRunHistory] = useState<RunHistory>(() => {
    // Preview mode gets a sample timeline so the trend and delta are visible on
    // the demo page; it is never persisted and never reaches desktop.
    if (!isDesktopRuntime) return demoRunHistory();
    const stored = readRunHistory();
    return seedFromBenchmarkResults(stored, savedHistory?.benchmarkByModel ?? {}, savedHistory?.modelScores ?? {});
  });
  // Derived, not tracked separately: before 0.3.8 this was its own useState that
  // was never persisted, so every trend reset on close.
  const scoreTrend = useMemo(() => getScoreTrend(runHistory), [runHistory]);
  const scoreDeltas = useMemo(() => getAllRunDeltas(runHistory), [runHistory]);
  // Achievements are read from what is already kept, so a run, a retest or a
  // judged show earns its badge the moment it is saved. The first look, as the
  // app opens, is quiet: anything found then was earned before this launch. The
  // preview page's sample data earns nothing. A show saves each contestant's run
  // as it finishes, so the look waits for the show to end: "First date" is
  // "Finish your first show", and it appeared after the first of two models.
  const achievementsLookedRef = useRef(false);
  useEffect(() => {
    if (!isDesktopRuntime || isListTesting) return;
    const quiet = !achievementsLookedRef.current;
    achievementsLookedRef.current = true;
    recordAchievements({
      runs: Object.values(runHistory.runs).flat(),
      results: Object.values(benchmarkByModel),
      // Saving a Lab result records its own; this is the backlog.
      labChallenges: quiet ? labChallengesWithOutput(readAdvancedLabResults()) : undefined,
      platform: system.platform,
    }, { quiet });
  }, [runHistory, benchmarkByModel, system.platform, isListTesting]);
  // Held here, not inside SimpleWizard: switching to Advanced unmounts the wizard,
  // and the user should come back to the step they left.
  const [wizardStep, setWizardStep] = useState<WizardStepId>('setup');
  // Set when Simple Mode sends the user to an Advanced-only view, so we can offer
  // a way back instead of silently changing modes under them.
  const [cameFromSimple, setCameFromSimple] = useState(false);
  // Contention measured when the run was confirmed, stamped onto every result
  // from that run. A ref rather than state: it must not trigger a re-render, and
  // it is read inside async run loops that would otherwise close over a stale value.
  const runGpuContentionRef = useRef<GpuContention['level'] | undefined>(undefined);
  /** Where the Balance fader stood when the current run started; every score from it records that. */
  const runBalanceRef = useRef<number | undefined>(undefined);
  // Re-measured every time the pre-flight modal opens: whether the GPU is busy
  // is a right-now fact, and a reading from earlier in the session would be
  // worse than none.
  const [pendingGpuContention, setPendingGpuContention] = useState<GpuContention | null>(null);
  const [pendingGpuChecking, setPendingGpuChecking] = useState(true);
  const [pendingRunMode, setPendingRunMode] = useState<PendingRunMode | null>(null);
  const [pendingSingleModel, setPendingSingleModel] = useState<string | null>(null);
  // How the run sheet opened: with its quick check ticked, straight into the
  // question editor, or from Simple Mode's show, whose step moves on only once
  // the show really starts.
  const [sheetQuick, setSheetQuick] = useState(false);
  const [sheetEditing, setSheetEditing] = useState(false);
  const [sheetSimple, setSheetSimple] = useState(false);
  const simpleBeginRef = useRef<(() => void) | null>(null);
  const [skillTestSelection, setSkillTestSelection] = useState<SkillTestSelection>({
    appBuilder: false,
    appPromptId: DEFAULT_APP_BUILDER_PRESET_ID,
    appCustomPrompt: '',
    image: false,
    imagePrompt: IMAGE_BENCHMARK_PROMPTS[0].id,
    video: false,
    recognize: false,
    recognizeImage: DEFAULT_VISION_TEST_IMAGE,
    listen: false,
    code: false,
    codeLanguage: DEFAULT_CODE_LANGUAGE,
    codeTaskId: CODE_TASK_PRESETS[0].id,
    codeCustomTask: '',
    skipQuestions: false,
  });
  const [skillRunStatus, setSkillRunStatus] = useState<SkillRunStatus>({ phase: 'idle', label: '', completed: 0, total: 0 });
  /** A show, a test or a skill run is going: the main process runs one at a time. */
  const showRunning = isListTesting || isBenchmarking || skillRunStatus.phase === 'running' || Boolean(externalBenchmark?.running);
  const [demoPopup, setDemoPopup] = useState<DemoArtifact[] | null>(null);
  // Live "watch it work" stream for an in-flight skill test (build / recognize).
  const [liveBuild, setLiveBuild] = useState<{ model: string; kind: 'app' | 'image' | 'vision'; text: string; done: boolean; error?: string } | null>(null);
  // Whether the live view is expanded (true) or minimized to the mini-bar (false).
  const [liveBuildOpen, setLiveBuildOpen] = useState(true);
  const [closeCleanupOpen, setCloseCleanupOpen] = useState(false);
  /** Whether the disk-space offer still appears on the way out. */
  const [closeCleanupAsk, setCloseCleanupAsk] = useState(() => readCloseCleanupAsk());
  const [isCloseCleanupDeleting, setIsCloseCleanupDeleting] = useState(false);
  const [closeCleanupMessage, setCloseCleanupMessage] = useState<string | null>(null);
  const [benchmarkQuestionCount, setBenchmarkQuestionCount] = useState<BenchmarkQuestionCount>(10);
  // How each model answers in a test (electron/modelSettings.cjs): RigMatch's
  // fixed settings, the same for every model, or each model's own. Kept, as a
  // choice the person made once.
  const [sampling, setSampling] = useState<'fixed' | 'model'>(() => {
    try { return localStorage.getItem(SAMPLING_STORAGE_KEY) === 'model' ? 'model' : 'fixed'; } catch { return 'fixed'; }
  });
  const chooseSampling = useCallback((next: 'fixed' | 'model') => {
    setSampling(next);
    writeLocal(SAMPLING_STORAGE_KEY, next);
  }, []);
  // Answer-grading mode: 'heuristic' (built-in, fast, offline) or 'judge' (grade
  // answers with a local model). Off by default so existing scores don't move.
  // How many improve passes each model has had this session (App Builder retries).
  const [improveCounts, setImproveCounts] = useState<Record<string, number>>({});
  const [benchmarkQuestions, setBenchmarkQuestions] = useState<BenchmarkQuestion[]>(() => getSavedBenchmarkQuestions());
  const [runProgress, setRunProgress] = useState<RunProgress | null>(null);
  const [activity, setActivity] = useState('Contestants is your hub: browse models, run tests, manage downloads, and start Speed Dating.');
  const [activeNavId, setActiveNavId] = useState<NavId>('models');
  const {
    comfyCheckpoints, comfyFolders, comfyReachable, comfyChecked, comfyQueue, comfyKnown, comfySettings,
    refreshComfyStatus, beginComfyDownload, endComfyDownload, abortComfyDownload,
  } = useComfy({ activeNavId });
  const {
    appLogs, logPath, isLoadingLogs,
    loadLogs, openLogsPanel, clearLogs, openLogsFolder, copyLogs, adoptClearedLogs,
  } = useAppLogs({ setActivity, setActiveNavId });
  const [ollamaInstallProgress, setOllamaInstallProgress] = useState<OllamaInstallProgress>({ phase: 'idle' });
  const [themeId, setThemeId] = useState<ThemeId>(() => getSavedThemeId());
  const [uiMode, setUiMode] = useState<UiMode>(() => getSavedUiMode());
  // The mode-jump banner is spent once Simple Mode is back, however it came
  // back: kept, it returned on its own the next time Advanced Mode opened.
  if (cameFromSimple && uiMode === 'beginner') setCameFromSimple(false);
  // First-launch splash: ask Simple vs Advanced before showing the app.
  /**
   * What to ask on launch. See firstRunStep: an upgrading user has already
   * answered the mode question, and the old gate read that as having answered
   * the goal question too — so everyone upgrading from 0.5 would have arrived
   * in 0.6 with the goal picker, the Matches board and the goal lens all dark.
   */
  // The message Simple Mode is currently showing, if any. Advanced reads the
  // same text off the Ticker and does not need it.
  const [simpleNotice, setSimpleNotice] = useState<string | null>(null);
  /**
   * Something Simple Mode can do about the notice it is showing.
   *
   * Notices there used to be pure text, which is fine for "the run stopped" and
   * useless for "RigMatch does not know where ComfyUI is" — that one named
   * Settings → Generation, a place Simple Mode does not have, so the only way
   * out was to find Advanced Mode. The fix belongs beside the problem.
   */
  const [simpleNoticeAction, setSimpleNoticeAction] =
    useState<{ label: string; run: () => void | Promise<void> } | null>(null);
  const [supportModalOpen, setSupportModalOpen] = useState(false);
  const [pendingThirdPartyDownloadRows, setPendingThirdPartyDownloadRows] = useState<ModelRow[] | null>(null);
  // A download the Video Lab asked for, waiting on the same consent dialog,
  // and the one in flight once it is agreed to.
  const [pendingLabDownload, setPendingLabDownload] = useState<ModelRow | null>(null);
  const [labDownloadName, setLabDownloadName] = useState<string | null>(null);
  const [chosenModel, setChosenModel] = useState<string | null>(null);
  /** The model "Export model profile" was asked for: the one on its page. */
  const [exportHatchModel, setExportHatchModel] = useState<string | null>(null);
  const [clearedTopMatches, setClearedTopMatches] = useState<Set<string>>(() => getSavedClearedTopMatches());
  const [setupGuideOpen, setSetupGuideOpen] = useState(false);
  const [clearDataOpen, setClearDataOpen] = useState(false);
  const [pendingScoreClear, setPendingScoreClear] = useState<PendingScoreClear | null>(null);
  // A Settings section a link elsewhere asks for, such as ComfyUI help on Models.
  const [settingsSectionRequest, setSettingsSectionRequest] = useState<{ id: SettingsSectionId; at: number } | null>(null);
  // Spent once Settings is left: kept, every later visit reopened that section.
  if (settingsSectionRequest && activeNavId !== 'settings') setSettingsSectionRequest(null);
  // The welcome again, from Settings. The first run's own is useGoals' showModeSplash.
  const [welcomeReplay, setWelcomeReplay] = useState(false);
  // My PC's views: the computer and its connections, its speed score
  // (RigScorePanel), or everything logged.
  const [myPcView, setMyPcView] = useState<'overview' | 'speed' | 'logs'>('overview');
  /** "Logs" after a failed show: My PC, on its Logs view. */
  const openRunLogs = useCallback(() => {
    openLogsPanel();
    setMyPcView('logs');
  }, [openLogsPanel]);

  const selectedHost = hosts.find((host) => host.id === selectedHostId) ?? hosts[0];

  // The chosen match's own server, when it runs in Basalt, Strata or llama.cpp.
  const chosenEngineModel = chosenModel ? engineModelsOf(engines).find((model) => model.model === chosenModel) : undefined;
  const chosenEngine = chosenEngineModel ? { label: chosenEngineModel.providerLabel ?? 'Local AI server', baseUrl: chosenEngineModel.baseUrl ?? '' } : undefined;

  const localModels = useMemo(
    () => [
      ...ollama.models.map((model) => ({
        ...model,
        provider: model.provider ?? ('ollama' as LocalModelProvider),
        providerLabel: model.providerLabel ?? 'Ollama',
        baseUrl: model.baseUrl ?? ollama.baseUrl,
      })),
      ...lmStudio.models.map((model) => ({
        ...model,
        provider: model.provider ?? ('lm-studio' as LocalModelProvider),
        providerLabel: model.providerLabel ?? 'LM Studio',
        baseUrl: model.baseUrl ?? lmStudio.baseUrl,
      })),
      ...engineModelsOf(engines),
    ],
    [engines, lmStudio.baseUrl, lmStudio.models, ollama.baseUrl, ollama.models],
  );

  // The machine a video model is sized against, rebuilt only when the hardware
  // changes: the profile refreshes its live load every few seconds, and every
  // model row would be rebuilt with it.
  // One card's own memory: the same as vramGb unless several cards split models.
  const oneCardGb = largestCardGb(system.gpu);
  // The card's name, or the cards' as one name where several split models: what a score made here is stamped with.
  const cardsName = gpuCardsName(system.gpu);
  const videoMachine = useMemo(
    () => videoMachineFrom({
      platform: system.platform,
      memory: { totalGb: system.memory.totalGb },
      // ComfyUI runs a graph on one card, so it gets one card's memory.
      gpu: { vramGb: oneCardGb, model: system.gpu.model, isUnifiedMemory: system.gpu.isUnifiedMemory },
    }),
    [system.platform, system.memory.totalGb, oneCardGb, system.gpu.model, system.gpu.isUnifiedMemory],
  );

  // Read from the encrypted store after the first render: a gated video row
  // changes from "Needs a token" once it is.
  const huggingFaceToken = useHuggingFaceToken();
  const modelRows = useMemo(
    () => {
      // A mixture of experts too big for graphics memory can still run with
      // part of it in system memory; the override reaches the fit pill, the
      // download guard and Simple Mode alike (mixtureSpillFit). Shared memory
      // has no system memory to spill into, so it gets its own (unifiedMemoryFit).
      const spillHardware = {
        vramGb: system.gpu.vramGb, unifiedMemory: Boolean(system.gpu.isUnifiedMemory), ramGb: system.memory.totalGb, gpu: system.gpu.model,
        ...cardSplit(system.gpu.cards),
      };
      const rows = mergeModelRows(catalog, localModels).map((row) => {
        const spill = mixtureSpillFit(row, spillHardware) ?? unifiedMemoryFit(row, spillHardware);
        return spill ? { ...row, fitOverride: spill } : row;
      });
      // Generation models join the same list rather than living on a screen of
      // their own. Someone who wants to make a video searches for "makes
      // video"; that video comes from Hugging Face and runs on ComfyUI is our
      // problem, not a category they should have to learn.
      const hasToken = Boolean(huggingFaceToken);
      const generation: ModelRow[] = generationCatalogRows(comfyFolders)
        .map((entry) => {
          // Sized the way the Video Lab sizes it: ComfyUI offloads what VRAM
          // cannot hold, so VRAM alone called runnable models too big and the
          // download queue refused them.
          const lineup = entry.generationKind === 'video' ? lineupEntry(entry.generationId) : undefined;
          // A three-file picture model is sized by what it holds at once, not
          // by its download: the encoder is swapped out before it draws.
          const footprint = entry.generationKind === 'image' ? recipeFootprintGb(entry.generationId) : null;
          return {
            ...entry,
            displayName: entry.name,
            installed: entry.installedFile,
            ready: entry.installedFile,
            installLabel: entry.installedFile ? 'Installed' : 'Download',
            canDownload: !entry.installedFile,
            pulls: null,
            // Both say which part of the download has to fit (footprintFit):
            // the Size column shows the whole download, and the fit reads a
            // smaller number. A Mac's video fit already says how much it needs.
            ...(lineup
              ? {
                fitOverride: videoMachine.unifiedMemory
                  ? asHardwareFit(videoFit(lineup.sizing, videoMachine, { hasToken: hasToken || entry.installedFile }))
                  : footprintFit(asHardwareFit(videoFit(lineup.sizing, videoMachine, { hasToken: hasToken || entry.installedFile })), lineup.sizing.ditGb, entry.sizeGb),
              }
              : {}),
            ...(footprint != null
              ? { fitOverride: footprintFit(getHardwareFit({ params: entry.params, sizeGb: footprint }, videoMachine.vramGb), footprint, entry.sizeGb) }
              : {}),
          };
        });
      return [...generation, ...rows];
    },
    [catalog, localModels, comfyFolders, videoMachine, system.gpu.vramGb, system.gpu.isUnifiedMemory, system.memory.totalGb, system.gpu.model, system.gpu.cards, huggingFaceToken],
  );

  const selectedRow = modelRows.find(
    (row) => row.displayName === selectedModel || row.id === selectedModel,
  );

  const [chatImageRunning, setChatImageRunning] = useState(false);

  /**
   * Making a picture from the chat box, when this computer really can.
   *
   * Memoised because it is handed to useChat: an object literal rebuilt every
   * render rebuilds every callback that depends on it, including sendChat.
   */
  const { refresh: refreshChatGpu } = useGpuContention();

  const chatImageGeneration = useMemo(() => {
    // Video and audio checkpoints cannot draw a still.
    //
    // The first checkpoint ComfyUI reported on this machine was ltx-video-2b,
    // and handing that to the image graph fails with "CLIPTextEncode: clip
    // input is invalid: None" — it carries no text encoder. The offer appeared,
    // it was pressed, and it could never have worked: exactly the empty promise
    // this feature exists to prevent, made by the feature itself.
    const drawable = drawableModels(comfyListing({ checkpoints: comfyCheckpoints, folders: comfyFolders ?? undefined }));

    return {
      // ComfyUI answering is not the same as ComfyUI being able to draw.
      available: drawable.length > 0,
      // The one that would actually be used, so the companion can name it
      // rather than leaving Make image as a leap of faith.
      checkpoint: drawable[0] ?? null,
      run: async (prompt: string, signal: AbortSignal) => {
        setChatImageRunning(true);
        try {
          const result = await runImageLabChallenge({
            checkpoint: drawable[0],
            promptId: CUSTOM_IMAGE_PROMPT_ID,
            customPrompt: prompt,
            ollamaBaseUrl: ollama.baseUrl,
            comfyBaseUrl: comfySettings.baseUrl,
            signal,
          });
          return result.imageDataUrl
            ? { dataUrl: result.imageDataUrl }
            : { error: result.error || 'ComfyUI returned no image.' };
        } catch (error) {
          return { error: getErrorMessage(error) };
        } finally {
          setChatImageRunning(false);
        }
      },
      gpuNote: async () => gpuBusyNote(await refreshChatGpu()),
    };
  }, [comfyCheckpoints, comfyFolders, ollama.baseUrl, comfySettings.baseUrl, refreshChatGpu]);

  /**
   * Generate on behalf of RigMatch Chat.
   *
   * The companion cannot drive ComfyUI and should not learn how — everything
   * needed is here already and a second implementation would be a second thing
   * to keep right. It asks over the loopback bridge, the main process relays
   * the request here, and this runs the very same path the app's own chat uses,
   * so the two cannot drift apart.
   *
   * Chat can stop what it asked for: the bridge passes its Stop on, and the
   * job's AbortController, kept below, is what it reaches.
   */
  const chatRenderStops = useRef(new Map<string, AbortController>());
  // A judge that can see is shown each drawing as a picture this window draws.
  useDrawingPictureResponder();
  // The stage's drawings outlive the stage, which unmounts when the show is minimized.
  useShowDrawingCollector();
  useEffect(() => {
    if (!agentArcadeApi.onBridgeGenerateRequest) return undefined;
    return agentArcadeApi.onBridgeGenerateRequest(({ id, prompt, kind }) => {
      // Clips and sounds have their own path, further down.
      if (kind && kind !== 'image') return;
      void (async () => {
        if (!chatImageGeneration.available) {
          await agentArcadeApi.reportBridgeGenerateResult?.({
            id,
            error: 'No ComfyUI checkpoint that can draw is loaded, so RigMatch cannot make a picture right now.',
          });
          return;
        }
        const controller = new AbortController();
        chatRenderStops.current.set(id, controller);
        try {
          const result = await chatImageGeneration.run(prompt, controller.signal);
          await agentArcadeApi.reportBridgeGenerateResult?.({ id, ...result, ...(controller.signal.aborted ? { stopped: true } : {}) });
        } finally {
          chatRenderStops.current.delete(id);
        }
      })();
    });
  }, [chatImageGeneration]);

  const {
    chatOpen, setChatOpen, chatInput, setChatInput,
    chatAttachment, setChatAttachment, chatMessagesByModel,
    chatMessages, chatSupportsImages, sendChat, runChatAction, dropAttachment, resetChat,
    isReplying, stopReply,
  } = useChat({
    selectedModel,
    selectedRow,
    ollama,
    welcomeMessage: welcomeChatMessage,
    initialMessagesByModel: savedChat,
    setActivity,
    imageGeneration: chatImageGeneration,
  });
  /**
   * Switch the model the chat is talking to, and keep the attachment honest.
   *
   * The attach button is gated on what the model can do, but nothing re-checked
   * after the model changed — so a recording made for a listening model was
   * still sent to a text one, and came back as "Failed to load image or audio
   * file". That reads as a broken recording rather than the wrong model.
   */
  const changeChatModel = useCallback((nextModel: string) => {
    setSelectedModel(nextModel);
    if (!chatAttachment) return;
    const nextRow = modelRows.find((row) => row.displayName === nextModel || row.id === nextModel);
    const reason = attachmentBlockedReason({
      kind: chatAttachment.kind,
      model: nextModel,
      canSee: canReadImages(nextRow ?? { displayName: nextModel }),
      canHear: canHearAudio(nextRow ?? { displayName: nextModel }),
    });
    if (reason) dropAttachment(reason, nextModel);
  }, [chatAttachment, modelRows, dropAttachment]);

  // No name fallback: a model without the audio capability rejects the request
  // outright rather than answering badly, so guessing would produce a 400.
  const chatSupportsAudio = canHearAudio(selectedRow ?? { displayName: selectedModel });
  const selectedModelScore = selectedRow
    ? getModelScore(selectedRow, modelScores)
    : modelScores[selectedModel];
  const selectedBenchmark = getBenchmarkForModel(benchmarkByModel, selectedModel, selectedRow)
    ?? (benchmark && isBenchmarkForModel(benchmark, selectedModel, selectedRow) ? benchmark : null);
  const selectedHostCanBenchmark = Boolean(selectedRow?.localProvider === 'lm-studio' || isHostBenchmarkReady(selectedHost, ollama));

  const installedModelNames = useMemo(
    () => new Set(localModels.map((model) => model.model || model.name)),
    [localModels],
  );

  useEffect(() => {
    if (modelRows.length > 0 && !selectedRow) {
      setSelectedModel('qwen2.5:7b');
    }
  }, [modelRows, selectedRow]);


  const {
    modelNews, modelNewsNotificationsEnabled, notificationPermission,
    applyCatalogNews, resetModelNews, toggleModelNewsNotifications,
  } = useModelNews({ setActivity });

  const canBenchmark = Boolean(selectedRow?.installed && selectedHostCanBenchmark);
  const agentName = getAgentName(selectedModel);
  const shortlistedRows = useMemo(
    // canJoinComparison here as well as at the doors: the shortlist persists in
    // localStorage, so names can arrive from older sessions that predate the
    // rule. Whatever got in, nothing without a text floor reaches a run.
    () => modelRows.filter((row) => shortlistIds.has(row.displayName) && canJoinComparison(row)).slice(0, 5),
    [modelRows, shortlistIds],
  );
  // The models the run sheet is about to test: one, or the installed lineup.
  const sheetLineupRows = useMemo(
    () => (pendingRunMode === 'single'
      ? modelRows.filter((row) => row.displayName === (pendingSingleModel ?? selectedModel))
      : shortlistedRows.filter((row) => row.installed).slice(0, 5)),
    [pendingRunMode, pendingSingleModel, selectedModel, modelRows, shortlistedRows],
  );
  const installedRowsForCleanup = useMemo(() => deletableRows(modelRows), [modelRows]);
  // Any installed text model can judge, LM Studio's included: an LM Studio
  // user with no Ollama models had no judge at all, so their chat and
  // writing answers went unmarked and could not crown anyone.
  const judgeCandidateRows = useMemo(
    () => modelRows.filter((row) => row.installed && row.runtime !== 'comfyui'),
    [modelRows],
  );
  const judgeEndpoints = useMemo(
    () => Object.fromEntries(judgeCandidateRows.map((row) => [
      row.displayName,
      { provider: row.localProvider ?? 'ollama', baseUrl: row.localBaseUrl, weights: modelIdentities(row.displayName, row.installedModel) },
    ])) as Record<string, { provider: LocalModelProvider; baseUrl?: string; weights?: string[] }>,
    [judgeCandidateRows],
  );
  const {
    qualityMode, setQualityMode, setJudgeModel,
    judgeSource, setJudgeSource, cloudJudgeModel, setCloudJudgeModel,
    openRouterKey, setOpenRouterKey,
    judgeModelOptions, judgeChosen, effectiveJudgeModel, autoJudgeModels, effectiveJudge,
    resetJudgeSettings,
  } = useJudgeSettings({ installedRows: judgeCandidateRows, vramGb: system.gpu.vramGb });
  // Labs' judge marks on its own program, as a show's does (judgeEndpoints).
  // One in LM Studio used to be swapped for an Ollama one, or none, while
  // Labs spoke only to Ollama.
  const skillTestJudge = useMemo(() => {
    if (!effectiveJudge || effectiveJudge.provider !== 'local') return effectiveJudge;
    return { ...effectiveJudge, baseUrl: judgeEndpoints[effectiveJudge.model]?.baseUrl ?? ollama.baseUrl };
  }, [effectiveJudge, judgeEndpoints, ollama.baseUrl]);
  /** Every identity of an installed model, so a copy under another name is known to be the same weights. */
  const identityOf = useCallback((name: string) => judgeEndpoints[name]?.weights ?? modelIdentities(name), [judgeEndpoints]);
  /** The judge for one contestant's app or code: never itself, unless the person chose it. */
  const skillJudgeFor = useCallback((model: string) => labJudgeFor(model, skillTestJudge, {
    chosen: judgeChosen,
    candidates: judgeModelOptions,
    baseUrlOf: (name) => judgeEndpoints[name]?.baseUrl ?? ollama.baseUrl,
    identityOf,
  }), [skillTestJudge, judgeChosen, judgeModelOptions, judgeEndpoints, ollama.baseUrl, identityOf]);
  /** The judge for one contestant's code: as above, or one picked automatically while judging is off. */
  const codeSkillJudgeFor = useCallback((model: string) => codeJudgeFor(model, skillTestJudge, autoJudgeModels, {
    chosen: judgeChosen,
    candidates: judgeModelOptions,
    baseUrlOf: (name) => judgeEndpoints[name]?.baseUrl ?? ollama.baseUrl,
    identityOf,
  }), [skillTestJudge, autoJudgeModels, judgeChosen, judgeModelOptions, judgeEndpoints, ollama.baseUrl, identityOf]);
  // Where a model's Labs test goes: its own program's address. Main reads an
  // LM Studio one and asks LM Studio, so App Builder, Code and picture reading
  // run where the model lives instead of being sent to Ollama.
  const labBaseUrl = useCallback(
    (model: string) => getModelRuntime(modelRows.find((row) => row.displayName === model), ollama).baseUrl,
    [modelRows, ollama],
  );

  const unscoredRowsForCleanup = useMemo(
    () => neverScoredRows(installedRowsForCleanup, modelScores),
    [installedRowsForCleanup, modelScores],
  );
  // The Top Match on screen, when it is on this PC: what "keeping your match" keeps.
  const cleanupKeep = useMemo(
    () => topPickToKeep(modelRows, modelScores, system.gpu.vramGb, clearedTopMatches, system.gpu.model, oneCardGb, cardsName),
    [modelRows, modelScores, system.gpu.vramGb, clearedTopMatches, system.gpu.model, oneCardGb, cardsName],
  );
  const exceptTopPickRowsForCleanup = useMemo(
    () => rowsExceptTopPick(modelRows, cleanupKeep),
    [modelRows, cleanupKeep],
  );

  const lowScoredRowsForCleanup = useMemo(
    () => installedRowsForCleanup.filter((row) => {
      const score = getModelScore(row, modelScores);
      return Boolean(score && score.total <= 80);
    }),
    [installedRowsForCleanup, modelScores],
  );
  const scoredModelCount = Object.keys(modelScores).length;
  const benchmarkPromptPlan = useMemo(
    () => buildBenchmarkPromptPlan(benchmarkQuestionCount, benchmarkQuestions),
    [benchmarkQuestionCount, benchmarkQuestions],
  );
  // The question set by its own name ("Difficult Subjects"), so the history
  // can say which test was which; it said "Custom Suite" for every preset.
  const currentSuiteName = useMemo(() => suiteNameFor(benchmarkQuestions), [benchmarkQuestions]);
  /**
   * Append finished runs to the timeline. Called per model as each one
   * completes, so stopping a Speed Dating run part-way still keeps whatever
   * finished. appendRuns dedupes on (model, completedAt), so the batch call at
   * the end of a run is a no-op rather than a double entry.
   */
  const recordRuns = useCallback((results: BenchmarkResult[]) => {
    if (!isDesktopRuntime || !results.length) return;
    const entries = results.map((result) => {
      const score = toTestedModelScore(result, currentSuiteName);
      return toRunHistoryEntry(result, {
        system,
        suiteName: currentSuiteName,
        preciseTotal: score.preciseTotal,
        scoreSchemaVersion: score.scoreSchemaVersion,
        gpuContention: runGpuContentionRef.current,
      });
    });
    setRunHistory((current) => appendRuns(current, entries));
  }, [currentSuiteName, system]);
  /**
   * Keep a finished test as a report that can be reopened: its ranking and
   * its answers. Comparisons always were; a test of one model was not, so it
   * vanished the moment that model was tested again (Dave's Difficult
   * Subjects run on yi:9b had nowhere to show up).
   */
  /** The run as a report: its results ranked at the fader it ran at, so the winner heads them. */
  const saveTestReport = useCallback((results: BenchmarkResult[], winner: string, balance: number = BALANCED, fromShow = false): string | undefined => {
    if (!results.length) return undefined;
    const completedAt = new Date().toISOString();
    const report: StoredRunReport = {
      id: makeReportId(completedAt, winner),
      completedAt,
      winner,
      results: reportResults(results, currentSuiteName, balance),
      questionCount: Math.max(...results.map((r) => r.prompts.length)),
      suiteName: currentSuiteName,
      ...(fromShow ? { fromShow: true } : {}),
      // The whole result, not just its prompts: the transcript panel reads
      // scores off it too, and storing the shape it already expects means a
      // reopened report renders through exactly the same component.
      transcripts: Object.fromEntries(results.map((r) => [r.model, r])),
    };
    setRunReports((current) => addRunReport(current, report));
    return report.id;
  }, [currentSuiteName]);
  const queuedRows = useMemo(
    () => modelRows.filter((row) => queuedModelIds.has(row.displayName)),
    [modelRows, queuedModelIds],
  );
  const pullCanPause = canPauseDownload(isPullingModels, modelRows.find((row) => row.displayName === pullingModel));
  // Who the Run sheet counts. Simple Mode runs the picks on the PC and goes on
  // without one whose download failed, so its estimate and "N contestants"
  // leave that one out; the full sheet refuses to start until all are there.
  const sheetContestants = sheetSimple ? shortlistedRows.filter((row) => row.installed) : shortlistedRows;
  /** This computer's own pace for these contestants, per model, or null when it has none. */
  const measuredShowPaceMs = (rows: ModelRow[]) => {
    const estimate = estimateSpeedDateMs(runHistory, {
      models: rows.map((row) => row.displayName),
      questionCount: benchmarkQuestionCount,
      hardware: toRunHardware(system),
    });
    return estimate.source === 'measured' ? estimate.ms / Math.max(1, rows.length) : null;
  };
  const diskGuard = useMemo(
    () => getDiskGuard(modelRows, queuedRows, system.storage.availableGb),
    [modelRows, queuedRows, system.storage.availableGb],
  );
  const topRigPick = useMemo(
    () => getRigPick(modelRows, modelScores, system.gpu.vramGb, clearedTopMatches, system.gpu.model, oneCardGb, cardsName),
    [clearedTopMatches, modelRows, modelScores, system.gpu.vramGb, system.gpu.model, oneCardGb, cardsName],
  );

  /**
   * What Simple Mode's show should measure.
   *
   * The wizard asks who your dream model is and then ran the same question
   * round whatever the answer, so a coding buddy and a picture reader were
   * both crowned on chat. The three answers Ollama can settle on its own now
   * run their own test; makers need ComfyUI and still fall back to the
   * questions, which is the next thing to fix rather than a thing to pretend
   * about.
   */
  const [wizardDream, setWizardDream] = useState<DreamFilterId>('all');
  // Pick is mounted only while it is the step, and it opened on the goal's chip
  // every time: picking pictures, going on and coming back put it on chat again,
  // and the round that followed was a chat round on a picture lineup. Once the
  // person has been to Pick, it opens where they left it.
  const [wizardDreamSeen, setWizardDreamSeen] = useState(false);
  const changeWizardDream = useCallback((dream: DreamFilterId) => {
    setWizardDream(dream);
    setWizardDreamSeen(true);
  }, []);
  const wizardRound: 'chat' | 'code' | 'vision' | 'listening' = wizardDream === 'code' ? 'code'
    : wizardDream === 'read-image' ? 'vision'
      : wizardDream === 'hear' ? 'listening'
        : 'chat';
  const wizardModels = useMemo<WizardModel[]>(() => {
    const vramGb = system.gpu.vramGb;
    const mapped = modelRows
      // The wizard exists to seat a Speed Dating lineup, and generation models
      // can never sit in one — showing them as pickable contestants and then
      // silently refusing the pick was the cold walkthrough's worst finding.
      // They live in Models and run in the Lab; the video/image dream filters
      // say so instead of listing them. Decision and speech models are kept
      // out the same way, and a model still to download needs Ollama: without
      // it the card queued a download that never started, and "Choose for me"
      // filled the lineup with them, leaving Next disabled with no reason.
      .filter((row) => canSeatInSimplePick(row, system.platform, ollama.ready))
      // An LM Studio model takes every round, on LM Studio (labBaseUrl); the
      // listening round's own filter keeps out models that cannot hear.
      .map((row) => ({ row, fit: getHardwareFit(row, vramGb) }))
      .filter((entry) => entry.fit.recommend && entry.fit.tone !== 'unknown')
      // Runs well first, then installed, then recommended for the goal, then the
      // largest that fits (see compareForWizard).
      .sort((a, b) => compareForWizard(a, b, wizardDream))
      .map(({ row, fit }): WizardModel => ({
        row,
        // Friendly name for beginners; the raw pull tag shows as subtext.
        name: getFriendlyModelName(row.displayName),
        epithet: getModelEpithet(row),
        goodForLine: getModelGoodForLine(row),
        fitTier: fit.tone === 'sweet-spot' ? 'great' : fit.tone === 'good' ? 'well' : 'slower',
        // The grid only ever shows models that fit, so every tier label reads the
        // same. State the numbers a beginner actually needs to judge it.
        // Not "2 of 0.5 GB": under USABLE_VRAM_MIN_GB the model runs on the processor.
        fitDetail: row.sizeGb && vramGb >= USABLE_VRAM_MIN_GB
          ? `${row.sizeGb.toFixed(1)} of ${formatGb(vramGb)}`
          : row.sizeGb
            ? `${formatGb(row.sizeGb)} on disk`
            : '',
        dreamTags: getModelDreamTags(row),
      }));

    // One card per model name — see collapseModelVariants for the reasoning
    // (first outside review: "many versions of Gemma 4").
    // The goal first, then one card per name, so a family's card is a size
    // that can do what was asked. Collapsed first, Gemma 4 was gemma4:12b on
    // a 24 GB card, which cannot hear, and "Listens" showed no contestants
    // though e4b and e2b fit and hear.
    const forGoal = wizardDream === 'all' ? mapped : mapped.filter((model) => model.dreamTags.includes(wizardDream));
    return collapseModelVariants(forGoal, shortlistIds);
  }, [modelRows, shortlistIds, system.gpu.vramGb, system.platform, ollama.ready, wizardDream]);
  /**
   * The channel whose results that round is ranked on.
   *
   * A coding buddy builds the small app rather than answering a code snippet
   * question: it is the one round whose result a beginner can open, click and
   * judge for themselves, which is worth more here than a number alone.
   */
  const wizardChannel: 'chat' | 'app' | 'reading' | 'listening' = wizardRound === 'vision' ? 'reading'
    : wizardRound === 'code' ? 'app'
      : wizardRound;
  /** The skill each round runs, and the fader it is ranked at. */
  const wizardSkill = wizardRound === 'code' ? 'app-builder' : wizardRound;
  const wizardBalance = wizardChannel === 'app' ? balances.code : balances[wizardChannel];

  /**
   * What the wizard's Compare screen watches while a skill round runs.
   *
   * The picture, listening and app rounds report through `skillRunStatus`,
   * which the wizard has never seen: its progress bar reads `RunProgress`, and
   * its "the show is over" latch waits for a run to go active and then idle. So
   * a picture round ran invisibly — Compare sat at 0% with Meet the winner
   * disabled for as long as anyone waited — and where an earlier chat run had
   * left `phase: 'complete'` behind, the latch released on the spot and crowned
   * the previous board while the round was still going.
   */
  // wizardRunProgress is derived below, after the show's results it is read against.

  // Advanced's stats strip. Read once from the stored choice, falling back to
  // a rule based on how much height this screen actually has — see
  // scripts/measure-shell.mjs for the numbers that set the threshold.

  /**
   * What this PC can actually generate.
   *
   * The Pick screen filters generation models out of the Speed Dating lineup —
   * correctly, they cannot be benchmarked — and then had to describe the empty
   * grid. It said "No contestants can make video on this PC", which is not
   * true: LTX-Video and WAN both ship in the catalog and run here. Handing
   * the wizard the real figures lets it say something true instead of
   * discouraging someone away from a feature that works.
   */
  const generationSummary = useMemo(() => {
    const summarize = (kind: 'image' | 'video' | 'audio') => {
      // Only the ones that run here: Simple Mode says "N run on this PC", and
      // counting every catalog row made that true of models too big for it.
      const rows = modelRows.filter((row) => row.generationKind === kind
        && getHardwareFit(row, system.gpu.vramGb).recommend);
      return {
        total: rows.length,
        installed: rows.filter((row) => row.installed).length,
        names: rows.map((row) => row.displayName),
      };
    };
    return { image: summarize('image'), video: summarize('video'), audio: summarize('audio') };
  }, [modelRows, system.gpu.vramGb]);

  /**
   * The picture makers that fit this PC and are not in ComfyUI yet, for
   * Simple Mode's picture card to offer. Sized by what is actually missing:
   * Z-Image Turbo and FLUX.2 [klein] share one 8 GB encoder.
   */
  const pictureMakersToGet = useMemo(() => modelRows
    .filter((row) => row.generationKind === 'image' && row.generationId && !row.installed
      && getHardwareFit(row, system.gpu.vramGb).recommend)
    .flatMap((row) => {
      const model = generationModelById(row.generationId!);
      const bytes = model ? downloadPlan(model, comfyFolders).totalBytes : 0;
      return model && bytes > 0 ? [{ id: model.id, name: row.displayName, note: model.note ?? '', bytes }] : [];
    }), [modelRows, system.gpu.vramGb, comfyFolders]);

  // Simple Mode needs its own share state: Advanced's lives inside the profile
  // panel, which is not mounted in the guided path.
  const [shareWinnerOpen, setShareWinnerOpen] = useState(false);

  const tellUser = useCallback((message: string, action?: { label: string; run: () => void | Promise<void> }) => {
    setActivity(message);
    setSimpleNotice(message);
    // Cleared when absent, so an offer from a previous problem cannot sit under
    // an unrelated message and appear to fix it.
    setSimpleNoticeAction(action ?? null);
  }, []);

  // What a save of the test timeline or the test history came to. A store that
  // could not be saved at all is said once, until a save of it lands again; a
  // partial save is a status line each time, as for the scores' history.
  const saveFailedRef = useRef(new Set<string>());
  const noteSaveOutcome = useCallback((store: 'timeline' | 'reports', note: string | null, failed: boolean) => {
    if (failed) {
      if (!saveFailedRef.current.has(store) && note) tellUser(note);
      saveFailedRef.current.add(store);
      return;
    }
    saveFailedRef.current.delete(store);
    if (note) setActivity(note);
  }, [tellUser]);

  // A Lab result storage refused is held for the session (labResults.ts). Said
  // once here, since the test's own screen reports a clean finish either way.
  const labSaveProblem = useLabSaveFailure();
  const [announcedLabSaveProblem, setAnnouncedLabSaveProblem] = useState<string | null>(null);
  if (labSaveProblem !== announcedLabSaveProblem) {
    setAnnouncedLabSaveProblem(labSaveProblem);
    if (labSaveProblem) tellUser(labSaveProblem);
  }

  /**
   * Chat with one model. RigMatch Chat lists Ollama's models only, so one in
   * LM Studio opens in the app's own chat panel, which reaches both: "Chat
   * with" an LM Studio winner opened RigMatch Chat on some other model.
   *
   * RigMatch Chat is its own window. When it is already open the main process
   * starts no second copy, and nothing in this window moved, so say where it
   * is. When it cannot open, the chat opens here and says why.
   */
  const openChatWith = useCallback((model: string) => {
    setSelectedModel(model);
    const inLmStudio = modelRows.find((row) => row.displayName === model)?.localProvider === 'lm-studio';
    if (isDesktopRuntime && !inLmStudio) {
      void agentArcadeApi.openChatApp().then((result) => {
        if (result?.ok) {
          if (result.reason === 'already running') tellUser('RigMatch Chat is already open, in its own window.');
          return;
        }
        setChatOpen(true);
        tellUser(companionFallbackNote(result));
      });
    } else {
      setChatOpen(true);
    }
  }, [modelRows, setChatOpen, tellUser]);

  /**
   * Cheap provider-only re-check: no hardware scan, no catalog sync. Used on
   * failure paths where the interesting question is just "is Ollama still
   * there", and where a full rig refresh would be far too heavy.
   */
  const refreshProviderStatus = useCallback(async () => {
    try {
      const [ollamaStatus, lmStudioStatus, engineServers] = await Promise.all([
        agentArcadeApi.getOllamaStatus(),
        agentArcadeApi.getLmStudioStatus(),
        agentArcadeApi.getEngineServers(parseEnginePorts(enginePortsRef.current)).catch(() => []),
      ]);
      setOllama(ollamaStatus);
      setLmStudio(lmStudioStatus);
      setEngines(engineServers);
    } catch {
      // Unreachable is itself the answer here, and the reconnect poll will keep
      // trying. Nothing to report that the failure message hasn't already said.
    }
  }, []);

  // `userInitiated` decides whether this refresh is allowed to reach the network
  // beyond the local machine. A user pressing "Check again" gets a live catalog
  // sync and a CUDA-version lookup; anything automatic — launch, the reconnect
  // poll — reads the machine and reuses the cached catalog instead. Forcing on
  // every call is what turned the 15s offline poll into a continuous scrape of
  // ollama.com.
  const runRigRefresh = useCallback(async ({ userInitiated }: { userInitiated: boolean }) => {
    setIsScanningRig(true);
    setActivity('Checking this computer, Ollama, and available models...');

    try {
      const [profile, ollamaStatus, lmStudioStatus, engineServers, catalogResponse] = await Promise.all([
        agentArcadeApi.getSystemProfile({ checkForUpdates: userInitiated }),
        agentArcadeApi.getOllamaStatus(),
        agentArcadeApi.getLmStudioStatus(),
        // An engine is optional: looking for one must never fail the whole check.
        agentArcadeApi.getEngineServers(parseEnginePorts(enginePortsRef.current)).catch(() => [] as EngineServer[]),
        agentArcadeApi.getOllamaCatalog({ force: userInitiated }),
      ]);

      setSystem(profile);
      setOllama(ollamaStatus);
      setLmStudio(lmStudioStatus);
      setEngines(engineServers);
      setCatalog(catalogResponse.models);
      setCatalogMeta({
        syncedAt: catalogResponse.syncedAt,
        source: catalogResponse.source,
        error: catalogResponse.error,
      });

      const nextNewsState = applyCatalogNews(catalogResponse.models);

      const localHost: NetworkHost = {
        id: 'localhost',
        hostname: `${profile.hostname} (This Machine)`,
        ip: profile.networks[0]?.address ?? '127.0.0.1',
        provider: 'Ollama',
        discovery: 'ollama',
        version: ollamaStatus.version ?? undefined,
        models: ollamaStatus.models.length,
        status: ollamaStatus.ready ? 'Ready' : 'Offline',
        pingMs: ollamaStatus.pingMs,
        baseUrl: ollamaStatus.baseUrl,
        isLocal: true,
        isDemo: !isDesktopRuntime,
      };
      const lmStudioHost: NetworkHost | null = lmStudioStatus.ready ? lmStudioHostFor(lmStudioStatus, profile.hostname) : null;

      setHosts(mergeEngineHosts(lmStudioHost ? [localHost, lmStudioHost] : [localHost], engineServers, profile.hostname, !isDesktopRuntime));
      setSelectedHostId(ollamaStatus.ready ? localHost.id : lmStudioHost?.id ?? localHost.id);

      if (ollamaStatus.models.length > 0 || lmStudioStatus.models.length > 0) {
        const availableModels = [...ollamaStatus.models, ...lmStudioStatus.models];
        setSelectedModel((current) =>
          availableModels.some((model) => model.model === current) ? current : availableModels[0].model,
        );
      }

      // In plain words: a first run read "Computer check complete via desktop
      // bridge. Model catalog synced from Ollama library live scan." beside a
      // page saying Ollama could not be found.
      const catalogNote = catalogResponse.error ? ` Couldn't update the model list: ${catalogResponse.error}` : '';
      const catalogSyncNote = !catalogResponse.error && catalogResponse.models.length > 0
        ? ' Model list updated.'
        : '';
      const lmStudioNote = lmStudioStatus.ready
        ? ` LM Studio found ${lmStudioStatus.models.length} local model${lmStudioStatus.models.length === 1 ? '' : 's'} for testing/chat.`
        : '';
      const newModelCount = countModelNews(catalogResponse.models, nextNewsState.latestNewModelIds);
      const modelNewsNote = newModelCount > 0
        ? ` ${newModelCount} new model${newModelCount === 1 ? '' : 's'} found.`
        : '';
      setActivity(
        isDesktopRuntime
          ? `Checked your computer.${ollamaStatus.ready ? '' : " Ollama isn't running."}${catalogNote}${catalogSyncNote}${lmStudioNote}${modelNewsNote}`
          : `Preview sample data loaded.${catalogNote}${catalogSyncNote}${lmStudioNote}${modelNewsNote}`,
      );
    } catch (error) {
      setActivity(`Computer check failed: ${getErrorMessage(error)}`);
    } finally {
      setIsScanningRig(false);
    }
  }, [applyCatalogNews]);

  // Every control that says "check my computer" is the user asking for it, so
  // these may sync. Takes no arguments so wiring it straight to onClick cannot
  // smuggle a MouseEvent in as options.
  const refreshRig = useCallback(() => runRigRefresh({ userInitiated: true }), [runRigRefresh]);


  const openOllamaDownload = useCallback(async () => {
    setActivity('Opening Ollama official download page...');

    try {
      await agentArcadeApi.openOllamaDownload();
      setActivity('Ollama download page opened. RigMatch downloads through Ollama; LM Studio models can be tested when the LM Studio local server is running.');
    } catch (error) {
      setActivity(`Could not open Ollama download page: ${getErrorMessage(error)}`);
    }
  }, []);

  useEffect(() => {
    return agentArcadeApi.onOllamaInstallProgress?.((progress) => {
      setOllamaInstallProgress(progress);
    });
  }, []);

  const startOllamaInstall = useCallback(async () => {
    setOllamaInstallProgress({ phase: 'downloading', percent: 0, receivedBytes: 0, totalBytes: 0 });
    try {
      await agentArcadeApi.startOllamaInstall();
    } catch (err) {
      setOllamaInstallProgress({ phase: 'error', error: getErrorMessage(err) });
    }
  }, []);

  // Idle at once here too: the main process confirms, but the bar must not sit
  // on a download that has been stopped while the confirmation travels.
  const cancelOllamaInstall = useCallback(async () => {
    setOllamaInstallProgress({ phase: 'idle' });
    await agentArcadeApi.cancelOllamaInstall().catch(() => undefined);
  }, []);

  const launchOllamaInstaller = useCallback(async (installerPath: string) => {
    try {
      await agentArcadeApi.launchOllamaInstaller(installerPath);
    } catch (err) {
      setActivity(`Could not launch installer: ${getErrorMessage(err)}`);
    }
  }, []);

  const openSetupGuide = useCallback(() => {
    setSetupGuideOpen(true);
    setActivity('Ollama setup guide opened. RigMatch v1 is focused on this computer only.');
  }, []);

  const {
    updateChannel, updateCheck, isCheckingUpdates, autoUpdateStatus, dismissedUpdateVersion,
    downloadUpdate, installUpdate, selectUpdateChannel, checkForUpdates, openUpdatePage,
    dismissUpdatePrompt,
  } = useAppUpdates({ setActivity });

  const requestClearData = useCallback(() => {
    setClearDataOpen(true);
  }, []);

  const requestClearScore = useCallback((model: string) => {
    setPendingScoreClear({ mode: 'single', model });
  }, []);

  const requestClearAllScores = useCallback(() => {
    setPendingScoreClear({ mode: 'all' });
  }, []);

  const clearTopMatch = useCallback(() => {
    if (!topRigPick) return;

    const model = topRigPick.row.displayName;
    const aliases = getModelAliases(topRigPick.row);
    setClearedTopMatches((current) => addSetValues(current, aliases));
    if (aliases.includes(selectedModel)) {
      setChosenModel(null);
    }
    setActivity(`${model} was cleared as Top Match for now. Its scorecard is still saved.`);
  }, [selectedModel, topRigPick]);

  const restoreClearedTopMatches = useCallback(() => {
    setClearedTopMatches(new Set<string>());
    setActivity('Cleared Top Match candidates were restored. Saved scorecards are eligible again.');
  }, []);

  const cancelClearScores = useCallback(() => {
    setPendingScoreClear(null);
  }, []);

  /** Every name one model's "Clear score" removes, so the dialog counts what the clear does. */
  const scoreClearAliases = useCallback((model: string) => {
    const targetRow = modelRows.find((row) =>
      row.displayName === model ||
      row.id === model ||
      normalizeModelKey(row.displayName) === normalizeModelKey(model),
    );
    return targetRow ? getModelAliases(targetRow) : [model];
  }, [modelRows]);

  const confirmClearScores = useCallback(() => {
    if (!pendingScoreClear) return;

    if (pendingScoreClear.mode === 'all') {
      setModelScores({});
      setBenchmarkByModel({});
      setListTestResult(null);
    setReportReady(false);
      setClearedTopMatches(new Set<string>());
      setBenchmark(createEmptyBenchmark(selectedModel, ollama.baseUrl));
      setRunProgress(null);
      setPendingScoreClear(null);
      // Clear the timeline too — otherwise "clear all" leaves trends behind and
      // the next run reports a delta against a score the user thought was gone.
      setRunHistory(emptyRunHistory());
      // Reports carry every model's answers. Written here because the save
      // effect skips an empty list.
      setRunReports([]);
      writeLocalJson(RUN_REPORTS_STORAGE_KEY, []);
      setOpenReportId(null);
      clearBlindTaste();
      setActivity('All saved match scores, test transcripts, and score history were cleared. Ollama models stayed installed.');
      return;
    }

    const aliases = scoreClearAliases(pendingScoreClear.model);

    setModelScores((current) => removeModelScores(current, aliases));
    setBenchmarkByModel((current) => removeBenchmarkResults(current, aliases));
    setListTestResult((current) => removeListTestScores(current, aliases));
    setClearedTopMatches((current) => removeSetValues(current, aliases));
    setRunHistory((current) => removeRuns(current, aliases));
    clearModelFromBlindTaste(aliases);
    setRunReports((current) => {
      const next = removeModelFromReports(current, aliases);
      if (next.length === 0 && current.length > 0) writeLocalJson(RUN_REPORTS_STORAGE_KEY, []);
      return next;
    });
    setBenchmark((current) =>
      current && isBenchmarkForAliases(current, aliases)
        ? createEmptyBenchmark(selectedModel, ollama.baseUrl)
        : current,
    );
    setRunProgress(null);
    setPendingScoreClear(null);
    setActivity(`${pendingScoreClear.model} score and test transcript cleared. The model is still installed.`);
  }, [scoreClearAliases, ollama.baseUrl, pendingScoreClear, selectedModel]);


  const selectUiMode = useCallback((nextMode: UiMode) => {
    setUiMode(nextMode);
    setActivity(nextMode === 'beginner'
      ? 'Simple mode selected. RigMatch will keep the interface focused on the next useful step.'
      : 'Advanced mode selected. RigMatch will show more setup details, commands, and diagnostics.');
  }, []);

  const {
    showModeSplash, showGoalsIntro, showGoalsEditor, setShowGoalsEditor, selectedGoals,
    chooseInterfaceMode, saveGoalsFromIntro, dismissGoalsIntro, saveGoalsFromSettings, resetGoals,
  } = useGoals({ selectUiMode, setActivity });

  /**
   * What Advanced Mode is testing. It follows the first-run goal until someone
   * picks a channel, then remembers the pick. Simple Mode has no channels, and
   * everything it shows is ranked as chat.
   */
  const workbench: WorkbenchId = workbenchPick ?? workbenchForGoal(selectedGoals[0]);
  const workbenchInfo = workbenchById(uiMode === 'advanced' ? workbench : 'all');
  const activeChannel = balanceChannel(workbenchInfo.id);
  const chooseWorkbench = useCallback((id: WorkbenchId) => {
    setWorkbenchPick(id);
    writeLocal(WORKBENCH_STORAGE_KEY, id);
  }, []);
  // Images, Video and Audio run on ComfyUI, so choosing any of them is the
  // moment to start it: loading by the time anything is tested, and nobody
  // leaves RigMatch to find a .bat file. Once a session, and only while
  // Settings allows it.
  const wantsComfy = workbenchInfo.id === 'images' || workbenchInfo.id === 'video' || workbenchInfo.id === 'audio';
  useEffect(() => {
    if (wantsComfy) void ensureComfyRunning('auto');
  }, [wantsComfy]);
  /** The Run dialog asks the fader of the channel it serves: code and reading pictures have their own. */
  const runChannel: ChannelId = workbenchInfo.id === 'code' || workbenchInfo.id === 'reading' ? workbenchInfo.id : 'chat';

  const labResults = useLabResults();
  /** When this session's Simple show began: its board holds only what that show produced. */
  const [simpleShowStartedAt, setSimpleShowStartedAt] = useState<string | null>(null);

  /**
   * The show's results, from whichever round it ran.
   *
   * A skill round writes Lab results rather than Match scores, so the Winner
   * screen reads those when the show was a coding job, a picture test or a
   * listening test — ranked at that channel's fader, among the models that
   * were actually picked, so the board on the last screen is the show that
   * just happened and not a different one.
   */
  const wizardSkillBoard = useMemo(() => {
    if (wizardRound === 'chat') return null;
    const picked = new Set(shortlistedRows.map((row) => row.displayName));
    const mine = resultsOfShow(labResults, picked, simpleShowStartedAt);
    // Failures stay on the board. Dropping them made a round where nobody
    // passed indistinguishable from a round that never ran — and since the
    // winner screen unlocks on having a winner, five models that all fell short
    // left the show with no way forward and nothing said. They are listed,
    // last, and none of them is crowned.
    const board = rankLabList(mine, wizardChannel as Exclude<typeof wizardChannel, 'chat'>, wizardBalance);
    return board.length > 0 ? board : null;
  }, [wizardRound, wizardChannel, shortlistedRows, labResults, wizardBalance, simpleShowStartedAt]);

  /**
   * This show's own result, when it was a show of the lineup on screen.
   *
   * The chat round crowned `topRigPick` — the best score ever saved on this
   * computer — and called it the best "out of the N you tested". After a show
   * where a model dropped out, that crowned whoever had finished first; after
   * any show it could crown a model from an earlier session that was not in
   * the lineup at all. The show's result is what the show decided.
   */
  const wizardShowResult = useMemo(() => {
    if (!listTestResult) return null;
    return isLineupShow(listTestResult, shortlistedRows) ? listTestResult : null;
  }, [listTestResult, shortlistedRows]);

  /**
   * That result in the order the Winner screen's "Rank by" asks for.
   *
   * The show never sends the balance to the test, so the old "What matters
   * more?" in the sheet only changed the label beside the score: a chat show
   * always crowned at Balanced. At Balanced this is the show's own order.
   */
  const wizardShowRanked = useMemo(() => {
    if (!wizardShowResult) return null;
    const rescored = applyBalance(Object.fromEntries(wizardShowResult.results.map((score) => [score.model, score])), wizardBalance);
    return Object.values(rescored).sort(compareTestedModelScores);
  }, [wizardShowResult, wizardBalance]);

  /**
   * What the wizard's Compare screen watches while a skill round runs.
   *
   * The picture, listening and app rounds report through `skillRunStatus`,
   * which the wizard has never seen: its progress bar reads `RunProgress`, and
   * its "the show is over" latch waits for a run to go active and then idle. So
   * a picture round ran invisibly — Compare sat at 0% with Meet the winner
   * disabled for as long as anyone waited — and where an earlier chat run had
   * left `phase: 'complete'` behind, the latch released on the spot and crowned
   * the previous board while the round was still going.
   *
   * A finished show is this lineup's only while its results are. Once the
   * lineup changed, "complete" belonged to a show that was no longer on the
   * stage, and it kept Show and Winner ticked. A round nobody could take
   * (total 0) stays: the Winner screen says why.
   */
  const wizardRunProgress: RunProgress | null = useMemo(() => {
    const progress = (() => {
      if (wizardRound === 'chat') return runProgress;
      // The code round asks its questions first, and those run on runProgress.
      // The screen read "Warming up… 0%" for the whole of that phase.
      if (skillRunStatus.phase === 'idle') return wizardRound === 'code' ? runProgress : null;
      const total = Math.max(skillRunStatus.total, 1);
      return {
        mode: 'speed-date',
        // The code round's questions already crowned a winner, so apps that all
        // failed or were stopped do not take that away.
        phase: skillRunStatus.phase === 'failed' && skillRunStatus.total > 0 && wizardRound === 'code' && wizardShowResult
          ? 'complete' : skillRunStatus.phase,
        failureKind: skillRunStatus.stopped ? 'stopped' : undefined,
        label: skillRunStatus.label,
        // The label ends "… — <model>"; the screen names who is up now.
        currentModel: skillRunStatus.label.split(' — ')[1] ?? '',
        completed: skillRunStatus.completed,
        total: skillRunStatus.total,
        percent: Math.round((skillRunStatus.completed / total) * 100),
        message: skillRunStatus.label,
      } satisfies RunProgress;
    })();
    if (progress?.phase === 'complete' && progress.total > 0 && !(wizardShowResult || wizardSkillBoard)) return null;
    return progress;
  }, [wizardRound, runProgress, skillRunStatus, wizardShowResult, wizardSkillBoard]);
  // What a blind show's screens are given: the lineup and the run renamed to
  // their seats, the live scores taken out. The real values when it is off.
  const blindMasking = blind.masking;
  const blindLineup = blind.session?.lineup;
  const showRows = useMemo(
    () => (blindMasking && blindLineup ? maskRows(shortlistedRows, blindLineup, blindMasking.names) : shortlistedRows),
    [blindMasking, blindLineup, shortlistedRows],
  );
  const showProgress = useMemo(
    () => (blindMasking && runProgress ? maskProgress(runProgress, blindMasking.names) : runProgress),
    [blindMasking, runProgress],
  );
  const showWizardProgress = useMemo(
    () => (blindMasking && wizardRunProgress ? maskProgress(wizardRunProgress, blindMasking.names) : wizardRunProgress),
    [blindMasking, wizardRunProgress],
  );
  /**
   * The show as the report bar, the report and History tell it: ranked at the
   * fader, which is where the Top Match is ranked. In Simple Mode that is the
   * Winner screen's order: after "Rank by", the crown moved while the bar still
   * said the Balanced winner "came first" and the report ranked it top. In
   * Advanced Mode it is the show channel's fader, as on the comparison panel.
   */
  const shownShowResult = useMemo(() => {
    if (!listTestResult) return null;
    const ranked = uiMode === 'beginner'
      ? (wizardShowResult === listTestResult ? wizardShowRanked : null)
      : rankMatchResults(listTestResult.results, balances[runChannel]);
    return ranked?.length ? { ...listTestResult, winner: ranked[0].model, results: ranked } : listTestResult;
  }, [uiMode, listTestResult, wizardShowResult, wizardShowRanked, balances, runChannel]);

  // What the show will ask, said in the Pick footer beside "Change".
  const wizardPlanLine = wizardRound === 'vision' ? 'One picture to describe.'
    : wizardRound === 'listening' ? 'One recording to write down.'
      : `${benchmarkQuestionCount} questions, ${questionSetLabel(benchmarkQuestions)}.${wizardRound === 'code' ? ' Then each builds an app.' : ''}`;

  const wizardWinner = useMemo(
    () => (wizardSkillBoard
      // The first one that actually passed. A result that failed its check is
      // never crowned, at any fader position.
      ? (() => {
        const top = wizardSkillBoard.find((ranked) => ranked.standing !== 'failed')?.item;
        return top
          ? { model: top.model, score: top.score, scoreLabel: String(top.score), grade: top.grade }
          : null;
      })()
      // A picture or listening round that produced nothing must not borrow the
      // chat show's winner: "named the most of the test picture" about a model
      // that was never shown one. Nor does a chat round borrow the best score
      // ever saved: that crowned a model that was never in this lineup, and kept
      // the Winner step ticked after the lineup changed.
      : wizardRound === 'vision' || wizardRound === 'listening'
      ? null
      : wizardShowRanked
      ? (() => {
        const top = wizardShowRanked[0];
        return top
          ? { model: top.model, score: top.total, scoreLabel: formatMatchScore(top), grade: top.grade, measures: matchMeasures(top) }
          : null;
      })()
      : null),
    [wizardRound, wizardSkillBoard, wizardShowRanked],
  );

  // The winner the screen shows, not the Top Pick. After a skill round, or
  // with an older higher score saved, the button labelled with the winner
  // chatted with, and shared, a different model. It opens the chat and only
  // that: it also raised the "romantic cruise" card, a list of terminal, REST
  // and Docker recipes, over the chat a newcomer had just asked for.
  const openChatWithWinner = useCallback(() => {
    const model = wizardWinner?.model ?? topRigPick?.row.displayName;
    if (!model) return;
    openChatWith(model);
  }, [wizardWinner, topRigPick, openChatWith]);
  const shareTarget = useMemo(() => {
    const row = wizardWinner ? modelRows.find((candidate) => candidate.displayName === wizardWinner.model) : undefined;
    const score = row ? getModelScore(row, modelScores) : undefined;
    if (row && score) return { model: row.displayName, score };
    // A winner with no Match score (a picture or listening round) has no card
    // to share. Falling back to the Top Pick shared a different model.
    if (wizardWinner) return null;
    return topRigPick?.score ? { model: topRigPick.row.displayName, score: topRigPick.score } : null;
  }, [wizardWinner, modelRows, modelScores, topRigPick]);

  /**
   * How the whole lineup placed, best first.
   *
   * The show is a comparison and the Winner screen was throwing the comparison
   * away: it announced one model "out of the 5 you tested" and then showed
   * nothing whatever about the other four. Every score is already here; only
   * Advanced Mode was allowed to see them, which is exactly backwards for the
   * mode whose users will never open Advanced.
   */
  const wizardLineupResults = useMemo(
    () => (wizardSkillBoard
      ? wizardSkillBoard.map(({ item: result, standing }) => {
        // The coding round also asked questions, and that score is this
        // model's Match: shown beside the app's, never instead of it.
        const asked = wizardChannel === 'app' ? modelScores[result.model] : undefined;
        return {
          model: result.model,
          name: getFriendlyModelName(result.model),
          scoreLabel: String(result.score),
          total: result.score,
          grade: result.grade,
          note: standing === 'failed'
            ? 'did not pass the check'
            : asked ? `${formatMatchScore(asked)} Match on the questions` : undefined,
        };
      })
      : wizardRound === 'vision' || wizardRound === 'listening'
      ? []
      : wizardShowRanked
      ? wizardShowRanked.map((score) => ({
        model: score.model,
        name: getFriendlyModelName(score.model),
        scoreLabel: formatMatchScore(score),
        total: score.total,
        grade: score.grade,
        accuracy: score.sobriety,
        rate: formatThroughput(score),
      }))
      : shortlistedRows
      .flatMap((row) => {
        const score = modelScores[row.displayName];
        return score ? [{ row, score }] : [];
      })
      // The app's own comparator, not a total-descending sort: the board shows
      // the one-decimal Match value, and ranking on the rounded integer put
      // 87.5 above 87.6 — a list that visibly contradicted its own numbers.
      .sort((a, b) => compareTestedModelScores(a.score, b.score))
      .map(({ row, score }) => ({
        model: row.displayName,
        name: getFriendlyModelName(row.displayName),
        scoreLabel: formatMatchScore(score),
        total: score.total,
        grade: score.grade,
        accuracy: score.sobriety,
        rate: formatThroughput(score),
      }))),
    [shortlistedRows, modelScores, wizardRound, wizardSkillBoard, wizardChannel, wizardShowRanked],
  );
  // This show's drawings, and only for a round that asked the questions: a
  // picture or listening round asks no drawing, and the last show's pictures
  // under its board read as part of it.
  const wizardDrawings = useMemo(
    () => galleryDrawings(
      wizardLineupResults.map((result) => result.model),
      wizardRound === 'chat' || wizardRound === 'code' ? wizardShowResult?.drawings : undefined,
    ),
    [wizardLineupResults, wizardRound, wizardShowResult],
  );
  const lineupSession = useVideoLineupSession();
  /** Whatever ComfyUI is rendering for RigMatch now, wherever it was started. */
  const renderActivity = useRenderActivity();
  /** How the last render ended: announced in the status bar, and kept in Activity. */
  const renderOutcome = useRenderOutcome();
  const renderEndedAt = renderOutcome?.endedAt ?? null;
  const [announcedRenderEnd, setAnnouncedRenderEnd] = useState(renderEndedAt);
  if (renderEndedAt !== announcedRenderEnd) {
    setAnnouncedRenderEnd(renderEndedAt);
    if (renderOutcome) setActivity(renderOutcome.message);
  }
  // Images and video are judged by a model that can see, made audio by one that
  // can hear. With none installed, accuracy cannot be measured there, so those
  // faders hold at speed.
  const pictureJudged = useMemo(() => judgeCandidates(ollama.models).length > 0, [ollama.models]);
  /** The model that listens to made audio, from what is installed. */
  const audioListener = useMemo(() => listenerCandidates(ollama.models)[0] ?? '', [ollama.models]);
  const balanceLock = (channel: ChannelId) => {
    if ((channel === 'images' || channel === 'video') && !pictureJudged) {
      return 'No model that can check pictures is available right now, so only speed can be measured. Install one, or start Ollama, and accuracy counts again.';
    }
    // Audio is never held at speed: when no model can hear, your ear can judge a clip.
    return null;
  };
  /** The vision model that checks pictures and clips, from what is installed. */
  const pictureJudge = useMemo(() => judgeCandidates(ollama.models)[0] ?? '', [ollama.models]);
  // The speed test and the context check on My PC (lib/rigScoreLive.ts) hold the card too.
  const rigSession = useRigScoreSession();
  const rigScoreRunning = rigScoreBusy(rigSession);
  // Every test on this computer, for the Tests column beside Results. A blind
  // show's contestants stay out of it until the reveal.
  const testEntries = useMemo(
    () => buildTestList(
      { reports: runReports, history: runHistory, scores: modelScores, lab: labResults, speed: rigSession.history },
      { hide: blindMasking ? blindLineup : undefined },
    ),
    [runReports, runHistory, modelScores, labResults, rigSession.history, blindMasking, blindLineup],
  );
  const [selectedTestId, setSelectedTestId] = useState<string | null>(null);
  const [testListOpen, setTestListOpen] = useState(false);
  // A test that was cleared, or pushed out by newer ones, is no longer there to open.
  const selectedTest = findTest(testEntries, selectedTestId);
  /** Something else holds the graphics card, so a render timed now would measure the contention. */
  const gpuBusy = isListTesting || isBenchmarking || runProgress?.phase === 'running' || Boolean(externalBenchmark?.running) || rigScoreRunning;
  /** One winner per channel, from its own measurement at its own fader. Chat and All keep the Top Match. */
  const channelWinner = useMemo(() => {
    const judged = (value: number) => (pictureJudged ? value : 0);
    switch (workbenchInfo.id) {
      case 'code': return codeWinner(savedModelScores, balances.code);
      case 'images': return labWinner(labResults, 'images', judged(balances.images));
      case 'listening': return labWinner(labResults, 'listening', balances.listening);
      case 'reading': return labWinner(labResults, 'reading', balances.reading);
      case 'video': return videoWinner(lineupSession.record, judged(balances.video));
      case 'audio': return labWinner(labResults, 'audio', balances.audio);
      default: return null;
    }
  }, [workbenchInfo.id, savedModelScores, labResults, lineupSession.record, balances, pictureJudged]);

  /**
   * What RigMatch Chat is offered for each thing RigMatch tests.
   *
   * Each chat choice opens on the model that channel's own tests crowned, and a
   * clip or a sound is made by the channel winner when it can run here, else by
   * the fastest that can (chatMakers.ts). Worked out here, where the rankings
   * are, and sent to Chat with the scores.
   */
  const chatModelPicks = useMemo(() => chatPicks({
    chosen: selectedModel || null,
    scores: savedModelScores,
    results: labResults,
    balances: { code: balances.code, reading: balances.reading, listening: balances.listening },
  }), [selectedModel, savedModelScores, labResults, balances.code, balances.reading, balances.listening]);
  const chatListing = useMemo(
    () => comfyListing({ checkpoints: comfyCheckpoints, folders: comfyFolders ?? undefined }),
    [comfyCheckpoints, comfyFolders],
  );
  /** Every video model that can run here, as Chat lists them: tested first. */
  const chatVideoChoices = useMemo(() => {
    if (!comfyReachable) return [];
    const options = { calibration: readVideoCalibration(), saved: labResults };
    return videoMakerChoices({
      runnable: runnableLineup(chatListing, videoMachine, options),
      catalog: allLineupEntries(chatListing),
      record: lineupSession.record,
      balance: pictureJudged ? balances.video : 0,
      secondsFor: (entry) => estimateLineup([entry], videoMachine, options).seconds,
    });
  }, [comfyReachable, chatListing, videoMachine, labResults, lineupSession.record, pictureJudged, balances.video]);
  const chatAudioChoices = useMemo(() => (comfyReachable
    ? audioMakerChoices({ installed: installedAudioEntries(chatListing), results: labResults, balance: balances.audio })
    : []), [comfyReachable, chatListing, labResults, balances.audio]);
  /**
   * The model a Chat request runs on: the one it asked for, else the first
   * offered. A key Chat was never offered is refused rather than guessed at,
   * since the only sender that can name one is a Chat reading this same list.
   */
  const chatVideoEntry = useCallback((key?: string | null) => {
    const wanted = key || chatVideoChoices[0]?.key;
    if (!wanted || !chatVideoChoices.some((choice) => choice.key === wanted)) return null;
    return allLineupEntries(chatListing).find((entry) => entry.key === wanted) ?? null;
  }, [chatVideoChoices, chatListing]);
  const chatAudioEntry = useCallback((key?: string | null) => {
    const wanted = key || chatAudioChoices[0]?.key;
    if (!wanted || !chatAudioChoices.some((choice) => choice.key === wanted)) return null;
    return audioModelSpec(wanted) ?? null;
  }, [chatAudioChoices]);

  // Chat asking for a clip or a sound. Pictures keep their own path, above.
  useEffect(() => {
    if (!agentArcadeApi.onBridgeGenerateRequest) return undefined;
    return agentArcadeApi.onBridgeGenerateRequest(({ id, prompt, kind, model }) => {
      if (kind !== 'video' && kind !== 'audio') return;
      void (async () => {
        const report = (result: ChatRender) => agentArcadeApi.reportBridgeGenerateResult?.({ id, ...result });
        const noun = kind === 'video' ? 'a clip' : 'audio';
        const entry = kind === 'video' ? chatVideoEntry(model) : null;
        const spec = kind === 'audio' ? chatAudioEntry(model) : null;
        const name = entry?.name ?? spec?.name;
        if (!name) {
          await report({
            error: model
              ? `RigMatch cannot make ${noun} with that model here. Pick another one.`
              : kind === 'video'
                ? 'No video model that can run on this PC is installed, or ComfyUI is not running.'
                : 'No audio model is installed, or ComfyUI is not running.',
          });
          return;
        }
        // One render at a time: a second would slow both, and time neither honestly.
        if (renderActivity) {
          await report({ error: `RigMatch is busy with ${renderActivity.model ?? 'another render'}. Try again when it finishes.` });
          return;
        }
        const controller = new AbortController();
        chatRenderStops.current.set(id, controller);
        const key = `chat:${id}`;
        startImageTest({ key, kind, name, message: `Making ${noun} for RigMatch Chat: “${prompt}”`, stop: () => controller.abort() });
        try {
          const baseUrl = comfySettings.baseUrl;
          const result: ChatRender = entry
            ? await renderChatVideo({ entry, prompt, baseUrl, signal: controller.signal })
            : spec
              ? await renderChatAudio({ spec, prompt, baseUrl, signal: controller.signal })
              : { error: 'Nothing is installed to make it with.' };
          endImageTest(key, result.stopped
            ? { message: `Stopped making ${noun} for RigMatch Chat.`, failed: false }
            : result.error
              ? { message: `${name} could not make ${noun} for RigMatch Chat: ${result.error}`, failed: true }
              : { message: `${name} made ${noun} for RigMatch Chat.`, failed: false });
          await report(result);
        } catch (error) {
          endImageTest(key, { message: `${name} could not make ${noun} for RigMatch Chat: ${getErrorMessage(error)}`, failed: true });
          await report({ error: getErrorMessage(error) });
        } finally {
          chatRenderStops.current.delete(id);
        }
      })();
    });
  }, [chatVideoEntry, chatAudioEntry, comfySettings.baseUrl, renderActivity]);

  // Chat's Stop, for whichever of its jobs is still running.
  useEffect(() => {
    if (!agentArcadeApi.onBridgeGenerateStop) return undefined;
    return agentArcadeApi.onBridgeGenerateStop(({ id }) => chatRenderStops.current.get(id)?.abort());
  }, []);
  /** Images, Video and Listening compare their own results; Speed Dating cannot test them. */
  const comparedWorkbench = isComparedChannel(workbenchInfo.id) ? { ...workbenchInfo, id: workbenchInfo.id } : null;
  /** The goal the Run dialog's focus suggestion answers: the channel's, on a channel. */
  const runGoal: string | undefined = workbenchInfo.id === 'all' ? selectedGoals[0] : workbenchInfo.goals[0];

  const confirmClearData = useCallback(async () => {
    // The run log is cleared first but must not gate anything: the main process
    // rate-limits log clearing, so clearing logs and then clearing data a moment
    // later threw, and the single try/catch abandoned the whole wipe — the user
    // saw "Could not clear all data" and none of it was cleared. A file lock or
    // a permissions error would have done the same. Its failure is now reported
    // alongside the wipe rather than instead of it.
    let logNote = '';
    try {
      adoptClearedLogs(await agentArcadeApi.clearLogs());
    } catch (error) {
      logNote = ` The run log could not be cleared: ${getErrorMessage(error)}`;
    }

    try {
      // Every namespaced key, not a hand-written list of six — see
      // clearAppStorage. The state resets below then stop the save effects
      // writing anything back, and stop the UI showing data that is gone.
      clearAppStorage();
      // The speed test and context check hold their results in memory, and the
      // next run would write the cleared ones back.
      rigScoreSession.reloadSaved();
      // Same invariant as initialBenchmark above: on desktop the demo transcript
      // and scores must never appear as if the user ran a real test. Clearing
      // everything and then seeding sample data is the worst place to break it —
      // the save effect writes it straight back, so it survives restart and reads
      // as a genuine saved run. Preview keeps the demo so the browser still has
      // something to show after a reset.
      setBenchmark(isDesktopRuntime ? createEmptyBenchmark(selectedModel, ollama.baseUrl) : demoBenchmark);
      setBenchmarkByModel(isDesktopRuntime ? {} : upsertBenchmarkResults({}, [demoBenchmark]));
      setModelScores({});
      setListTestResult(null);
    setReportReady(false);
      setQueuedModelIds(new Set<string>());
      setShortlistIds(startingShortlist());
      setPendingRunMode(null);
      setPendingSingleModel(null);
      setBenchmarkQuestionCount(10);
      setBenchmarkQuestions([...DEFAULT_BENCHMARK_QUESTIONS]);
      setRunProgress(null);
      setThemeId('orange');
      // Deliberately not resetting uiMode. Clearing your scores is not a reason
      // to demote an Advanced user to Simple Mode and hand them the beginner
      // wizard — they asked to clear data, not to start over. The matching keys
      // are in KEEP_ON_CLEAR, so the choice also survives a restart.
      resetChat();
      setChosenModel(null);
      setClearedTopMatches(new Set<string>());
      resetModelNews();
      setSheetQuick(false);
      setSheetEditing(false);
      setSheetSimple(false);
      // The guide is not reopened either. Clearing data is not the same as
      // asking to be taught the app again, and the Matchmaker Menu title
      // reopens it on demand for anyone who does want it.
      setPendingDeleteModel(null);
      // Persisted settings whose state outlived the old wipe: the judge setup
      // and, worst of them, the OpenRouter API key, which stayed in the field
      // and would be written back the next time it changed.
      resetJudgeSettings();
      // The sweep clears local storage; the token's encrypted copy goes here.
      void writeHuggingFaceToken('');
      setModelNotes({});
      setRunHistory(emptyRunHistory());
      // The picks, and the switch: it is a setting, and settings go.
      clearBlindTaste();
      setBlindOn(false);
      resetGoals();
      // Still in memory after the keys were removed, and written back by the
      // next save: reports, Lab results (so every per-channel Top Match) and
      // earned badges all came back after "Clear all data".
      setRunReports([]);
      refreshLabResults();
      // The last picture, video and sound races, kept in memory: the video
      // Top Match was still shown until a restart.
      forgetVideoLineup();
      forgetImageLineup();
      forgetAudioLineup();
      resetAchievementsInMemory();
      // The faders and the channel are preferences about data that is gone.
      setBalances(readBalances(null, null));
      setWorkbenchPick(null);
      setClearDataOpen(false);
      setActivity(`RigMatch app data cleared. Ollama models were left installed.${logNote}`);
    } catch (error) {
      setActivity(`Could not clear all data: ${getErrorMessage(error)}`);
    }
  }, [ollama.baseUrl, selectedModel, adoptClearedLogs, resetModelNews, resetJudgeSettings, resetChat, resetGoals, setBlindOn]);

  const requestDeleteModel = useCallback((row: ModelRow) => {
    if (row.localProvider === 'lm-studio') {
      setActivity(`${row.displayName} is managed by LM Studio. Delete it from LM Studio if you want to free disk space.`);
      return;
    }
    // Deliberately does NOT touch selectedModel. It used to, which was fine on
    // the Models screen but wrong from the Closet in Settings: clicking Evict
    // reassigned the app's selected model, and canceling the confirmation left
    // it reassigned — Top Pick and chat silently pointing somewhere new after an
    // action the user backed out of.
    setPendingDeleteModel(row);
  }, []);

  const cancelDeleteModel = useCallback(() => {
    if (isDeletingModel) return;
    setPendingDeleteModel(null);
  }, [isDeletingModel]);

  const removeDeletedModelFromState = useCallback((row: ModelRow) => {
    const aliases = getModelAliases(row);

    setOllama((current) => ({
      ...current,
      models: current.models.filter((model) => !ollamaModelMatchesAliases(model, aliases)),
    }));
    setHosts((current) => current.map((host) =>
      host.id === selectedHostId
        ? { ...host, models: Math.max(0, (host.models || 0) - 1) }
        : host,
    ));
    setModelScores((current) => removeModelScores(current, aliases));
    setBenchmarkByModel((current) => removeBenchmarkResults(current, aliases));
    // Run history deliberately survives an uninstall: deleting a model frees
    // disk, it does not mean "forget what I measured". Reinstalling later picks
    // the trend back up. Clearing scores (confirmClearScores) is the explicit
    // way to erase measurements, and that path does drop the timeline.
    setShortlistIds((current) => removeSetValues(current, aliases));
    setQueuedModelIds((current) => removeSetValues(current, aliases));
    setClearedTopMatches((current) => removeSetValues(current, aliases));

    // The last show and the last single test belong to the model too. Left in
    // place, the Winner screen and the report bar kept crowning a model that
    // was no longer on the PC, and "Chat with the winner" aimed at it.
    setListTestResult((current) => removeListTestScores(current, aliases));
    const nextModel = modelRows.find((candidate) => !aliases.includes(candidate.displayName) && candidate.installed)?.displayName
      ?? modelRows.find((candidate) => !aliases.includes(candidate.displayName))?.displayName
      ?? 'qwen2.5:7b';
    setBenchmark((current) => (current && aliases.includes(current.model)
      ? createEmptyBenchmark(nextModel, current.baseUrl)
      : current));

    if (aliases.includes(selectedModel)) {
      setSelectedModel(nextModel);
    }
  }, [modelRows, selectedHostId, selectedModel]);

  const confirmDeleteModel = useCallback(async () => {
    if (!pendingDeleteModel) return;

    const modelName = pendingDeleteModel.installedModel?.model ?? pendingDeleteModel.displayName;
    const targetHost = selectedHost?.hostname ?? 'selected computer';

    setIsDeletingModel(true);
    setActivity(`Deleting ${modelName} from ${targetHost}...`);

    try {
      const result = await agentArcadeApi.deleteModel({
        model: modelName,
        baseUrl: ollama.baseUrl,
      });

      removeDeletedModelFromState(pendingDeleteModel);
      setPendingDeleteModel(null);
      setActivity(`${result.model} deleted from ${targetHost}. Download it again if that match deserves another test.`);
    } catch (error) {
      setActivity(`Model delete failed: ${getErrorMessage(error)}`);
    } finally {
      setIsDeletingModel(false);
    }
  }, [ollama.baseUrl, pendingDeleteModel, removeDeletedModelFromState, selectedHost?.hostname]);

  const closeAppAfterCleanup = useCallback(async () => {
    setCloseCleanupOpen(false);
    setCloseCleanupMessage(null);
    await agentArcadeApi.closeApp();
  }, []);

  const cancelCloseCleanup = useCallback(() => {
    setCloseCleanupOpen(false);
    setCloseCleanupMessage(null);
    void agentArcadeApi.cancelCloseApp().catch(() => undefined);
  }, []);

  const deleteRowsThenClose = useCallback(async (rows: ModelRow[], label: string) => {
    if (rows.length === 0) {
      setCloseCleanupMessage(`No ${label} models were found.`);
      return;
    }

    setIsCloseCleanupDeleting(true);
    setCloseCleanupMessage(null);
    setActivity(`Deleting ${rows.length} ${label} model${rows.length === 1 ? '' : 's'} before closing...`);

    let deletedCount = 0;
    try {
      for (const row of rows) {
        const modelName = row.installedModel?.model ?? row.displayName;
        await agentArcadeApi.deleteModel({
          model: modelName,
          baseUrl: ollama.baseUrl,
        });
        removeDeletedModelFromState(row);
        deletedCount += 1;
      }

      setActivity(`Deleted ${deletedCount} ${label} model${deletedCount === 1 ? '' : 's'} before closing.`);
      await closeAppAfterCleanup();
    } catch (error) {
      const message = `Deleted ${deletedCount} of ${rows.length}. Cleanup stopped: ${getErrorMessage(error)}`;
      setCloseCleanupMessage(message);
      setActivity(message);
    } finally {
      setIsCloseCleanupDeleting(false);
    }
  }, [closeAppAfterCleanup, ollama.baseUrl, removeDeletedModelFromState]);

  useEffect(() => {
    if (!agentArcadeApi.onAppCloseRequest) return undefined;

    return agentArcadeApi.onAppCloseRequest(() => {
      // Nothing to offer, or the offer was declined for good.
      if (installedRowsForCleanup.length === 0 || !closeCleanupAsk) {
        void agentArcadeApi.closeApp();
        return;
      }

      setCloseCleanupMessage(null);
      setCloseCleanupOpen(true);
    });
  }, [installedRowsForCleanup.length, closeCleanupAsk]);

  const selectNav = useCallback((id: NavId) => {
    setActiveNavId(id);
    setSelectedTestId(null);
    setTestListOpen(false);
    // Changing screens is not news: with activity shown as a toast, announcing
    // every click would cover the screen you just opened.
    if (id === 'history') void loadLogs();
  }, [loadLogs]);

  /** Where a render in flight is shown in full: its model's row for a test of one, Comparison for a race. */
  /**
   * Open a model from another screen, and actually land on it.
   *
   * What's New sent the reader to the Models screen with the model selected and
   * the channel left as it was. Opening a new cloud model while the channel was
   * Reads images put them in front of an empty table: the model cannot read
   * pictures, so the channel's lens filtered it out, and Open looked broken. A
   * model the channel would hide moves to All, where every model is; a model the
   * channel already shows leaves the channel alone.
   */
  /** A model opened from another screen, and when, so the list can bring it into view. */
  const [revealModel, setRevealModel] = useState<{ model: string; at: number } | null>(null);
  // Spent once the Models screen is left. Kept, it was new again to every later
  // mount of the list, which cleared the filters on each visit.
  if (revealModel && activeNavId !== 'models') setRevealModel(null);
  const openModelRow = useCallback((model: string) => {
    setSelectedModel(model);
    const row = modelRows.find((candidate) => candidate.displayName === model || candidate.id === model);
    const lens = workbenchInfo.taskFilter;
    if (!row || (lens && !modelMatchesTask(row, lens))) chooseWorkbench('all');
    // The moment, not the name: switching channel remounts the list, and a name
    // it has already seen would leave the row collapsed and off screen.
    setRevealModel({ model, at: Date.now() });
    selectNav('models');
  }, [modelRows, workbenchInfo.taskFilter, chooseWorkbench, selectNav]);

  const openRender = useCallback((render: RenderActivity) => {
    chooseWorkbench(renderChannel(render.kind));
    const row = render.solo && render.key
      ? modelRows.find((candidate) => candidate.generationId === render.key)
      : undefined;
    if (row) {
      setSelectedModel(row.displayName);
      setRevealModel({ model: row.displayName, at: Date.now() });
    }
    // A test with no row of its own, such as the Lab's picture test, is on Labs.
    selectNav(row ? 'models' : 'speedDate');
  }, [chooseWorkbench, modelRows, selectNav]);

  // Simple Mode runs as a wizard: when the rig check passes while the user is
  // on the setup round, move them to the pick round instead of waiting for a
  // manual navigation. (The comparison round advances on run completion.)
  const prevOllamaReadyRef = useRef(ollama.ready);
  useEffect(() => {
    const wasReady = prevOllamaReadyRef.current;
    prevOllamaReadyRef.current = ollama.ready;
    if (uiMode !== 'beginner' || wasReady || !ollama.ready) return;
    if (activeNavId === 'lan') {
      selectNav('models');
      setActivity('Local AI is ready. Next round: pick up to 5 contestants for the lineup.');
    }
  }, [activeNavId, ollama.ready, selectNav, uiMode]);

  const selectTheme = useCallback((nextThemeId: ThemeId) => {
    setThemeId(nextThemeId);
    setActivity(`${getThemeLabel(nextThemeId)} theme selected.`);
  }, []);


  /**
   * Say something the user genuinely needs to read, in whichever mode they are in.
   *
   * setActivity alone was not enough: it renders only inside <Ticker>, which is
   * gated to Advanced, so in Simple Mode — the default — every refusal and
   * failure was written to state nobody paints. Use this for anything a user
   * must act on; plain setActivity remains right for running commentary.
   */
  // tellUser is defined above openChatWith, the first thing that speaks through it.
  // Once per problem, in both modes: what the strip's "Driver not working"
  // means and what to do about it.
  const gpuDriverProblem = system.gpu.driverProblem;
  useEffect(() => {
    if (gpuDriverProblem) tellUser(gpuDriverMessage(gpuDriverProblem));
  }, [gpuDriverProblem, tellUser]);

  // Stamped onto every score at scoring time. Scores are relative to a rig,
  // and Ollama tags mutate — the digest is the only durable identity for the
  // weights that actually earned the number.
  const rigStampForModel = useCallback((model: string): ScoreRigStamp => {
    // LM Studio has no digest, but its quantization is now known, and a score
    // without one cannot tell a Q4 run from a Q8 run of the same model.
    const installed = localModels.find((m) => m.name === model || m.model === model);

    // Where this actually ran.
    //
    // A benchmark can go to an Ollama on another computer — getHostBenchmarkBlocker
    // allows a remote host that reports ready, and the request goes to that
    // host's own baseUrl. This used to stamp the local card regardless, so a
    // model scored on someone else's machine came back credited to this one:
    // a false statement made by the very mechanism built to stop scores being
    // attributed to hardware that did not earn them.
    //
    // RigMatch cannot ask a remote Ollama what card it has, so the honest stamp
    // names the host and no hardware at all. Everything downstream now treats a
    // stamp with a host as measured elsewhere and asks for a retest here.
    // An LM Studio model always runs on this computer, so a remote Ollama
    // being selected says nothing about where its score was measured.
    const remoteHost = installed?.provider !== 'lm-studio' && selectedHost && !selectedHost.isLocal && !selectedHost.isDemo
      ? selectedHost.hostname
      : undefined;

    return {
      ...(remoteHost
        ? { host: remoteHost }
        // Both cards where two split models, with what they hold together: the
        // first card's name over the pooled memory described a card that does not exist.
        : { gpu: cardsName, vramGb: system.gpu.vramGb, driverVersion: system.gpu.driverVersion || undefined }),
      appVersion: APP_VERSION,
      modelDigest: installed?.digest,
      quantization: installed?.quantization,
    };
  }, [localModels, selectedHost, cardsName, system.gpu.vramGb, system.gpu.driverVersion]);


  const requestBenchmarkForModel = useCallback((model: string, options?: { quick?: boolean }) => {
    const row = modelRows.find((candidate) => candidate.displayName === model || candidate.id === model);
    const installed = Boolean(row?.installed || installedModelNames.has(model));
    const hostBlocker = getModelBenchmarkBlocker(row, selectedHost, ollama);

    if (!installed) {
      setActivity('Pick an installed local model before starting the compatibility test.');
      return;
    }

    if (hostBlocker) {
      setActivity(hostBlocker);
      return;
    }

    setSelectedModel(model);
    setPendingSingleModel(model);
    setSheetQuick(Boolean(options?.quick));
    setSheetEditing(false);
    setSheetSimple(false);
    setPendingRunMode('single');
  }, [installedModelNames, modelRows, ollama, selectedHost]);

  const requestBenchmark = useCallback(() => {
    if (!canBenchmark) {
      setActivity(getModelBenchmarkBlocker(selectedRow, selectedHost, ollama) ?? 'Pick an installed local model before starting the compatibility test.');
      return;
    }

    requestBenchmarkForModel(selectedModel);
  }, [canBenchmark, ollama, requestBenchmarkForModel, selectedHost, selectedModel, selectedRow]);

  const requestBenchmarkRow = useCallback((row: ModelRow) => {
    requestBenchmarkForModel(row.displayName);
  }, [requestBenchmarkForModel]);

  /**
   * The picture test for one checkpoint, as the Images screen runs it: the same
   * benchmark prompt, the same judge, and the result kept where every other
   * picture result is kept, so a test started from Chat counts for the same
   * crown as one started here.
   */
  const runPictureTest = useCallback(async (checkpoint: string) => {
    const key = `picture-test:${checkpoint}`;
    const promptId = IMAGE_BENCHMARK_PROMPTS[0].id;
    const controller = new AbortController();
    startImageTest({ key, kind: 'image', name: checkpoint, message: `Testing ${checkpoint}`, stop: () => controller.abort() });
    try {
      const run = await runImageLabChallenge({
        checkpoint,
        promptId,
        judgeModel: pictureJudge || undefined,
        ollamaBaseUrl: ollama.baseUrl,
        comfyBaseUrl: comfySettings.baseUrl,
        signal: controller.signal,
      });
      const result = toLabResult(run, promptId);
      if (!result.error) writeAdvancedLabResults({ ...readAdvancedLabResults(), [`image:${checkpoint}`]: result });
      endImageTest(key, result.error
        ? { message: `${checkpoint} could not be tested: ${result.error}`, failed: true }
        : { message: `${checkpoint} scored ${result.score} (${result.grade}).`, failed: false });
    } catch (error) {
      endImageTest(key, { message: `${checkpoint} could not be tested: ${getErrorMessage(error)}`, failed: true });
    }
  }, [pictureJudge, ollama.baseUrl, comfySettings.baseUrl]);



  const saveModelNote = useCallback((model: string, note: string) => {
    setModelNotes((current) => {
      const next = { ...current, [model]: note };
      writeLocalJson('rigmatch:model-notes:v1', next);
      return next;
    });
  }, []);

  const startBenchmark = useCallback(async (modelOverride?: string | null, questionsOverride?: BenchmarkQuestion[]) => {
    // The main process refuses it during a speed test; say so before trying.
    if (rigScoreBusy(rigScoreSession.getState())) {
      tellUser(RIG_SCORE_BUSY);
      return;
    }
    const modelToTest = modelOverride ?? selectedModel;
    const rowToTest = modelRows.find((row) => row.displayName === modelToTest || row.id === modelToTest);
    const runtime = getModelRuntime(rowToTest, ollama);
    const hostBlocker = getModelBenchmarkBlocker(rowToTest, selectedHost, ollama);
    const progressId = createRunProgressId('single');
    activeBenchmarkProgressIdRef.current = progressId;
    const questions = questionsOverride ?? benchmarkPromptPlan;
    const count = questionsOverride ? questionsOverride.length : benchmarkQuestionCount;
    // A quick check's three questions all have a right answer, and the sheet
    // says rules mark them and nothing leaves the computer. It used to send
    // the judge anyway, an OpenRouter one included.
    const quick = questionsOverride === QUICK_CHECK_QUESTIONS;

    if (hostBlocker) {
      setRunProgress({
        mode: 'single',
        phase: 'failed',
        label: 'Test Model',
        currentModel: modelToTest,
        completed: 0,
        total: 1,
        percent: 0,
        message: hostBlocker,
        failureKind: 'other',
      });
      setActivity(hostBlocker);
      return;
    }

    setIsBenchmarking(true);
    setSelectedModel(modelToTest);
    setRunProgress({
      progressId,
      mode: 'single',
      phase: 'running',
      label: 'Test Model',
      currentModel: modelToTest,
      completed: 0,
      total: 1,
      percent: 12,
      message: `${count} question suite warming up...`,
      questionIndex: 0,
      questionTotal: questions.length,
      questionLabel: questions[0]?.label,
      questionPrompt: questions[0]?.prompt,
      completedQuestions: 0,
      questionScores: {},
    });
    setActivity(`Testing ${modelToTest} with ${count} questions for speed, reliability, and computer fit...`);

    try {
      // This model's own judge: one picked automatically steps aside when it is
      // the model under test (labJudgeFor), as it already did in the Labs.
      const judge = quick ? null : skillJudgeFor(modelToTest);
      const result = normalizeBenchmarkResultModel(await agentArcadeApi.runBenchmark({
        model: modelToTest,
        baseUrl: runtime.baseUrl,
        provider: runtime.provider,
        questionCount: count,
        questions,
        progressId,
        qualityMode: judge ? 'judge' : 'heuristic',
        ...(judge ? { judgeModel: judge.model, judgeProvider: judge.provider, judgeApiKey: judge.apiKey } : {}),
        autoJudgeModels,
        judgeEndpoints,
        sampling,
      }), modelToTest);
      setBenchmark(result);
      setBenchmarkByModel((current) => upsertBenchmarkResults(current, [result]));
      const runBalance = runBalanceRef.current;
      setModelScores((current) => upsertModelScores(current, [result], currentSuiteName, rigStampForModel, runBalance));
      setClearedTopMatches((current) => removeSetValues(current, [result.model, modelToTest]));
      recordRuns([result]);
      saveTestReport([result], result.model);
      setRunProgress({
        progressId,
        mode: 'single',
        phase: 'complete',
        label: 'Test Model',
        currentModel: result.model,
        completed: 1,
        total: 1,
        percent: 100,
        message: `${result.model} finished with ${result.scores.grade} grade.`,
        questionIndex: result.prompts.length - 1,
        questionTotal: result.prompts.length,
        questionLabel: result.prompts[result.prompts.length - 1]?.label,
        questionPrompt: result.prompts[result.prompts.length - 1]?.prompt,
        completedQuestions: result.prompts.length,
        questionScores: Object.fromEntries(result.prompts.map((prompt) => [prompt.id, prompt.sobrietyScore])),
        lastResult: {
          model: result.model,
          total: result.scores.total,
          scoreLabel: formatMatchScore(result.scores),
          grade: result.scores.grade,
        },
      });
      const judgeNote = judgeFallbackNote(result.prompts, result.model);
      setActivity(`${result.model} finished with ${result.scores.grade} grade and ${formatMatchScore(result.scores)} match score.${judgeNote ? ` ${judgeNote}` : ''}`);
      // Run Logs previously only recorded failures — both appendLog calls lived in
      // catch blocks — so a panel whose whole purpose is showing what ran was
      // empty after every successful run.
      await agentArcadeApi.appendLog({
        level: 'info',
        source: 'renderer',
        message: `Tested ${result.model}: ${formatMatchScore(result.scores)} Match (${result.scores.grade})`,
        details: {
          model: result.model,
          computer: selectedHost?.hostname ?? system.hostname,
          questions: result.questionCount,
          elapsedMs: result.elapsedMs,
          speed: result.scores.speed,
          answerQuality: result.scores.sobriety,
          finishRate: result.scores.stability,
          computerFit: result.scores.fit,
          suite: currentSuiteName,
        },
      });
      playJingle('test-complete');
    } catch (error) {
      const errorMessage = getErrorMessage(error);
      await agentArcadeApi.appendLog({
        level: 'error',
        source: 'renderer',
        message: `Model test failed: ${modelToTest}`,
        details: {
          model: modelToTest,
          computer: selectedHost?.hostname ?? system.hostname,
          baseUrl: runtime.baseUrl,
          provider: runtime.provider,
          questionCount: benchmarkQuestionCount,
          error: errorMessage,
        },
      }).catch(() => undefined);
      void loadLogs();
      // In plain words, as the show says it. A single test passed Ollama's raw
      // text on, so 0.40's "untrusted mount point" explanation never reached it.
      const failure = describeRunFailure(errorMessage, runtime.providerLabel);
      if (failure.kind === 'stopped') failure.reason = 'You stopped the test.';
      setRunProgress({
        progressId,
        mode: 'single',
        phase: 'failed',
        label: 'Test Model',
        currentModel: modelToTest,
        completed: 0,
        total: 1,
        percent: 0,
        message: failure.reason,
        failureKind: failure.kind,
      });
      tellUser(failure.kind === 'stopped' ? failure.reason : `The test stopped. ${failure.reason}`);
      playCue('buzz');
      // Re-read the provider. The commonest reason a run dies is that Ollama
      // went away mid-test, and nothing here updated ollama.ready — so the app
      // kept showing "Ollama ready" and "Desktop bridge online" for a provider
      // that was gone. Worse, the 15s auto-reconnect poll is gated on
      // !ollama.ready, so a stale true meant it never engaged and the app could
      // not self-heal until the user manually pressed Check Local.
      void refreshProviderStatus();
    } finally {
      activeBenchmarkProgressIdRef.current = null;
      setIsBenchmarking(false);
    }
  }, [benchmarkPromptPlan, benchmarkQuestionCount, currentSuiteName, loadLogs, modelRows, ollama, recordRuns, saveTestReport, refreshProviderStatus, selectedHost, selectedModel, system.hostname, skillJudgeFor, rigStampForModel, tellUser, autoJudgeModels, judgeEndpoints, sampling]);

  /**
   * "Test this question again": one answer the PC broke, asked again with this
   * model's current judge and settings, and the run scored again with the new
   * answer (electron/benchmarkRetest.cjs). Every place that holds that same
   * run (the model's latest result, its score, the show, the saved report) is
   * updated; a different, later run of the model is left alone. Runs do not
   * save their judge, so the retest uses the one set now.
   */
  const [retesting, setRetesting] = useState<{ model: string; promptId: string } | null>(null);
  const retestAnswer = useCallback(async (previous: BenchmarkResult, promptId: string) => {
    if (!agentArcadeApi.retestBenchmarkPrompt || retesting || isBenchmarking) return;
    if (rigScoreBusy(rigScoreSession.getState())) {
      tellUser(RIG_SCORE_BUSY);
      return;
    }
    const model = previous.model;
    const label = previous.prompts.find((prompt) => prompt.id === promptId)?.label ?? 'That question';
    // The usual check before a test. An answer runs out of time when something
    // else holds the card, and asking again while it is heavily used would only
    // repeat it, so that waits. A card that is merely busy is said, as the run
    // sheet says it, and the question is asked anyway.
    const card = await agentArcadeApi.getGpuContention().catch(() => null);
    if (card?.level === 'heavy') {
      tellUser(`${card.message} Close it, then ask again.`);
      return;
    }
    const busyNote = card?.level === 'busy' ? ` ${card.message}` : '';
    const row = modelRows.find((candidate) => candidate.displayName === model || candidate.id === model);
    const runtime = getModelRuntime(row, ollama);
    const judge = skillJudgeFor(model);
    const progressId = createRunProgressId('single');
    activeBenchmarkProgressIdRef.current = progressId;
    setRetesting({ model, promptId });
    setIsBenchmarking(true);
    setActivity(`Asking ${model} ${label} again...`);
    try {
      const retested = normalizeBenchmarkResultModel(await agentArcadeApi.retestBenchmarkPrompt({
        previous,
        promptId,
        progressId,
        settings: {
          baseUrl: runtime.baseUrl,
          provider: runtime.provider,
          qualityMode: judge ? 'judge' : 'heuristic',
          ...(judge ? { judgeModel: judge.model, judgeProvider: judge.provider, judgeApiKey: judge.apiKey } : {}),
          autoJudgeModels,
          judgeEndpoints,
        },
      }), model);
      const key = normalizeModelKey(model);
      const sameRun = (entry: { model: string; completedAt: string } | null | undefined) => Boolean(entry)
        && normalizeModelKey(entry!.model) === key && entry!.completedAt === previous.completedAt;
      const rescore = (entry: TestedModelScore) => rescoreEntry(retested, entry);
      // The answer asked again may be the drawing, which the show's gallery keeps apart.
      const retestedDrawing = showDrawingsFrom([retested])?.[retested.model];
      setBenchmark((current) => (sameRun(current) ? retested : current));
      setBenchmarkByModel((current) => (sameRun(getBenchmarkForModel(current, model, row)) ? upsertBenchmarkResults(current, [retested]) : current));
      setModelScores((current) => {
        const saved = Object.entries(current).find(([, score]) => sameRun(score));
        return saved ? { ...current, [saved[0]]: rescore(saved[1]) } : current;
      });
      setListTestResult((current) => (current && current.results.some(sameRun)
        ? {
          ...current,
          results: current.results.map((entry) => (sameRun(entry) ? rescore(entry) : entry)),
          ...(retestedDrawing ? { drawings: { ...current.drawings, [retested.model]: retestedDrawing } } : {}),
        }
        : current));
      setRunReports((current) => replaceRunInReports(current, retested, rescoreEntry, rerankReport));
      // The timeline keeps one entry per run, so the run's entry takes the new score in place.
      setRunHistory((current) => replaceRunScores(current, retested, toTestedModelScore(retested).preciseTotal));
      const answer = retested.prompts.find((prompt) => prompt.id === promptId);
      tellUser(answer?.timedOut
        ? `${label} ran out of time again, so the score is unchanged. Something may still be using the graphics card.${busyNote}`
        : `Asked “${label}” again. ${model} now scores ${formatMatchScore(retested.scores)} (${retested.scores.grade}).${busyNote}`);
    } catch (error) {
      const failure = describeRunFailure(getErrorMessage(error), runtime.providerLabel);
      tellUser(failure.kind === 'stopped' ? 'You stopped asking it again. The first answer stays.' : `Could not ask it again. ${failure.reason}`);
    } finally {
      activeBenchmarkProgressIdRef.current = null;
      setRetesting(null);
      setIsBenchmarking(false);
    }
  }, [retesting, isBenchmarking, tellUser, modelRows, ollama, skillJudgeFor, autoJudgeModels, judgeEndpoints]);

  const requestQuickCheckRow = useCallback((row: ModelRow) => {
    // Through the sheet with its quick check ticked, unless someone chose to
    // start quick checks straight away.
    let skipSheet = false;
    try { skipSheet = localStorage.getItem(QUICK_CHECK_WARNING_KEY) === 'off'; } catch { /* storage unavailable */ }
    if (skipSheet) {
      void startBenchmark(row.displayName, QUICK_CHECK_QUESTIONS);
      return;
    }
    requestBenchmarkForModel(row.displayName, { quick: true });
  }, [requestBenchmarkForModel, startBenchmark]);

  const requestThirdPartyModelDownloads = useCallback((rows: ModelRow[]) => {
    const missingRows = rows.filter((row) => !row.installed);
    if (missingRows.length === 0) return;
    setPendingThirdPartyDownloadRows(missingRows);
  }, []);

  // Clears what a download left on screen (a failure) without queuing it again.
  const dismissDownload = useCallback((model: string) => {
    setPullProgressByModel((current) => removePullProgress(current, model));
  }, []);

  const queueModel = useCallback((row: ModelRow) => {
    if (row.localProvider === 'lm-studio' || row.canDownload === false) {
      setActivity(`${row.displayName} is already available through ${row.localProviderLabel ?? 'a local provider'}; no Ollama download needed.`);
      return;
    }
    setSelectedModel(row.displayName);
    if (queuedModelIds.has(row.displayName)) {
      const next = new Set(queuedModelIds);
      next.delete(row.displayName);
      setQueuedModelIds((current) => removeSetValues(current, [row.displayName]));
      setPullProgressByModel((current) => removePullProgress(current, row.displayName));
      setActivity(`${row.displayName} removed from the download queue. Queue now totals ${formatGb(sumQueuedGb(modelRows, next))}.`);
      return;
    }

    const rowGb = row.sizeGb || 0;
    const freeAfterQueue = system.storage.availableGb - sumQueuedGb(modelRows, queuedModelIds) - rowGb;

    if (rowGb <= 0) {
      setActivity(`${row.displayName} has unknown size. Check the model page before downloading.`);
      return;
    }

    const platformFit = getPlatformFit(row.displayName, system.platform, system.arch);
    if (!platformFit.compatible) {
      setActivity(`${row.displayName} is macOS-only (MLX format) and cannot be downloaded on ${system.platform === 'win32' ? 'Windows' : 'Linux'}.`);
      return;
    }

    const hardwareFit = getHardwareFit(row, system.gpu.vramGb);
    if (!hardwareFit.recommend) {
      setActivity(`${row.displayName} is ${hardwareFit.label.toLowerCase()} for this rig: ${hardwareFit.detail}`);
      return;
    }

    if (freeAfterQueue < 10) {
      setActivity(`${row.displayName} blocked: ${formatGb(rowGb)} would leave only ${formatGb(freeAfterQueue)} free. Keep at least 10 GB open.`);
      return;
    }

    // Through the model's terms, like every other way into the queue. The
    // Models screen used to queue straight away, so its downloads were the only
    // ones that never showed the licence.
    requestThirdPartyModelDownloads([row]);
  }, [modelRows, queuedModelIds, requestThirdPartyModelDownloads, system.gpu.vramGb, system.platform, system.arch, system.storage.availableGb]);

  const cancelDownloadQueue = useCallback(() => {
    if (isPullingModels) {
      if (isPullCancelRequested) {
        setActivity('Download queue stop is already requested. Waiting for the current Ollama pull to finish.');
        return;
      }

      askPullQueue('cancel');
      setIsPullPaused(false);
      // A generation download is a file stream, not an Ollama pull, and
      // abortPull cannot touch it — without this the multi-gigabyte fetch
      // carried on writing after Stop and the UI said it had stopped.
      abortComfyDownload();
      setQueuedModelIds(new Set<string>());
      setPullProgressByModel((current) => {
        if (!pullingModel) return {};
        const activeProgress = current[pullingModel] ?? createQueuedPullProgress(pullingModel, ollama.baseUrl);
        return {
          [pullingModel]: {
            ...activeProgress,
            phase: activeProgress.phase === 'complete' ? 'complete' : 'pulling',
            status: 'Stopping after current pull',
            updatedAt: new Date().toISOString(),
          },
        };
      });
      setActivity(
        pullingModel
          ? `Canceling the download queue and stopping ${pullingModel}.`
          : 'Canceling the download queue.',
      );
      return;
    }

    // A paused queue that is then cancelled used to leave this set, and the
    // auto-start effect waits for it to clear: nothing queued afterwards began.
    setIsPullPaused(false);

    if (queuedModelIds.size === 0) {
      setActivity('Download queue is already empty.');
      return;
    }

    const queuedGb = sumQueuedGb(modelRows, queuedModelIds);
    setQueuedModelIds(new Set<string>());
    setPullProgressByModel((current) => removePullProgressForModels(current, queuedModelIds));
    setActivity(`Download queue canceled. Removed ${formatGb(queuedGb)} of planned downloads.`);
  }, [isPullCancelRequested, isPullingModels, modelRows, ollama.baseUrl, pullingModel, queuedModelIds, abortComfyDownload, askPullQueue]);

  const pauseDownloadQueue = useCallback(() => {
    if (!isPullingModels || !pullingModel) {
      setActivity('No active download to pause.');
      return;
    }

    if (!pullCanPause) {
      setActivity(`${pullingModel} is a ComfyUI file and cannot pause. Cancel stops it.`);
      return;
    }

    if (isPullPauseRequested || isPullCancelRequested) {
      setActivity('Download pause/stop is already requested.');
      return;
    }

    askPullQueue('pause');
    setPullProgressByModel((current) => {
      const activeProgress = current[pullingModel] ?? createQueuedPullProgress(pullingModel, ollama.baseUrl);
      return {
        ...current,
        [pullingModel]: {
          ...activeProgress,
          phase: 'paused',
          status: 'Pausing download',
          speedBps: 0,
          updatedAt: new Date().toISOString(),
        },
      };
    });
    setActivity(`Pausing ${pullingModel}. Start Download will resume through Ollama instead of dropping the queue.`);
  }, [isPullCancelRequested, isPullPauseRequested, isPullingModels, ollama.baseUrl, pullCanPause, pullingModel, askPullQueue]);

  /**
   * Fetch a generation model into ComfyUI's own folders.
   *
   * Needs somewhere to write, and ComfyUI never says where it lives — so
   * without a verified folder this stops and says so rather than failing
   * somewhere less obvious. The encoder rides along: a video checkpoint on its
   * own renders nothing.
   */
  /**
   * Look for ComfyUI on the user's behalf, from wherever they were refused.
   *
   * Same search Settings runs, and the same verification: the folder is checked
   * against the checkpoints the running ComfyUI lists, so a second install
   * cannot quietly collect a multi-gigabyte download the live server never
   * looks at.
   *
   * Deliberately does not restart the download. The person asked RigMatch to
   * find a folder, not to spend their bandwidth — it reports what it found and
   * lets them press the button again.
   */
  const findComfyForDownload = useCallback(async () => {
    tellUser('Looking for ComfyUI…');
    const outcome = await locateComfyFolder();
    if (outcome.found) {
      tellUser(`Found ComfyUI at ${outcome.folder}, and checked it against the copy that is `
        + 'running. Start the download again and it will land there.');
      return;
    }
    if (outcome.reason === 'not-running') {
      // Keeps the button. "Start ComfyUI first" is an instruction the person can
      // carry out in the next thirty seconds, and taking the control away means
      // their reward for following it is having to trigger the whole download
      // again to get the offer back — the same shape of dead end this replaced.
      tellUser(
        'Start ComfyUI first — RigMatch finds it by looking at what is already running. '
        + 'Once it is up, try again.',
        { label: 'Look again', run: findComfyForDownload },
      );
      return;
    }
    tellUser('RigMatch could not work out where ComfyUI keeps its models. Switch to Advanced Mode '
      + '→ Settings → Generation, where you can pick the folder yourself.');
  }, [tellUser]);

  const downloadGenerationModel = useCallback(async (row: ModelRow): Promise<boolean> => {
    /**
     * Refusing a download must LOOK like refusing it.
     *
     * These early returns used to leave no progress entry behind, and
     * getDownloadRowStatus reads "no entry" as 'queued' — so a download that
     * was declined before it started sat in the list saying "Queued" forever,
     * with the reason in a single Ticker line that scrolls away and never
     * appears in Simple Mode at all. A stuck progress bar is worse than an
     * error: it tells the user to keep waiting.
     */
    const refuse = (why: string, action?: { label: string; run: () => void | Promise<void> }): false => {
      setPullProgressByModel((current) => ({
        ...current,
        [row.displayName]: {
          id: `comfy-refused-${row.displayName}`,
          model: row.displayName,
          phase: 'failed',
          status: why,
          percent: null,
          error: why,
          updatedAt: new Date().toISOString(),
        },
      }));
      tellUser(why, action);
      return false;
    };

    const model = row.generationId ? generationModelById(row.generationId) : undefined;
    if (!model) {
      return refuse(`${row.displayName} is not in RigMatch's download list, so there is nothing to fetch.`);
    }

    const { folder: comfyRoot } = readComfySettings();
    if (!comfyRoot) {
      // The old wording sent people to Settings → Generation, which exists only in
      // Advanced Mode — so in Simple Mode, where a beginner most likely picked
      // "making images" in the first place, the instruction named a place they
      // could not reach. The search that Settings runs is offered here instead.
      return refuse(
        `${row.displayName} installs into ComfyUI — a separate free program RigMatch does not `
        + 'install — and RigMatch does not know where it is yet. Start ComfyUI, then let '
        + 'RigMatch look for it.',
        { label: 'Find ComfyUI for me', run: findComfyForDownload },
      );
    }

    const { needed, totalBytes } = downloadPlan(model, comfyFolders);
    if (needed.length === 0) return true;

    setActivity(`Downloading ${needed.map((m) => m.label).join(' + ')} — ${formatBytesGb(totalBytes)} in total.`);
    for (const [index, item] of needed.entries()) {
      // A video model and its encoder are two files; Stop during the first
      // must not be followed by the second starting anyway.
      if (pullQueueShouldStop()) return false;
      const progressId = createRunProgressId('comfy');
      beginComfyDownload(progressId);
      const unsubscribe = agentArcadeApi.onComfyDownloadProgress?.((progress) => {
        if (progress.id !== progressId) return;
        setPullProgressByModel((current) => ({
          ...current,
          [row.displayName]: {
            id: progressId,
            model: row.displayName,
            phase: 'pulling',
            status: `${item.label} — ${formatBytesGb(progress.received)} of ${formatBytesGb(progress.total)}`,
            percent: progress.percent,
            // The detail line under the bar reads these three; without them a
            // moving download said "-- MB/s · waiting for bytes" at 3%.
            completedBytes: progress.received,
            totalBytes: progress.total || undefined,
            speedBps: progress.bytesPerSecond ?? undefined,
            updatedAt: new Date().toISOString(),
          },
        }));
      });
      try {
        await agentArcadeApi.comfyDownloadModel?.({
          root: comfyRoot, folder: item.folder, filename: item.filename,
          url: item.url, expectedBytes: item.bytes, progressId,
          // Checked before ComfyUI can see the file. The token goes only with a
          // gated file, and the downloader keeps it off the CDN.
          sha256: item.sha256,
          token: item.gated ? readHuggingFaceToken() || undefined : undefined,
          // Free space is checked for the whole model before its first file.
          laterBytes: needed.slice(index + 1).reduce((sum, later) => sum + later.bytes, 0),
        });
      } catch (error) {
        // A canceled stream lands here too; say stopped rather than failed,
        // since the user asked for it.
        const message = getErrorMessage(error);
        if (pullQueueShouldStop()) {
          setActivity(`${item.label} download stopped.`);
          return false;
        }
        return refuse(`${item.label} could not be downloaded. ${message}`);
      } finally {
        endComfyDownload();
        unsubscribe?.();
      }
    }
    // ComfyUI only rescans its folders at startup, so a fresh file is invisible
    // until it does. Better said now than discovered as a missing model later.
    setActivity(`${row.displayName} downloaded. Restart ComfyUI so it picks up the new file.`);
    void refreshComfyStatus();
    return true;
  }, [comfyFolders, tellUser, refreshComfyStatus, beginComfyDownload, endComfyDownload, pullQueueShouldStop, findComfyForDownload]);

  /**
   * A generation download the Video Lab asked for, rather than the queue.
   *
   * The queue sizes every row against VRAM and waits on Ollama, and neither
   * belongs to a video model: the Lab has already said whether it fits, and a
   * ComfyUI download has nothing to do with Ollama. It still goes through the
   * same consent dialog and the same downloader, one at a time, so Stop always
   * reaches the download it names.
   */
  const requestLabDownload = useCallback((generationId: string) => {
    const row = modelRows.find((candidate) => candidate.generationId === generationId);
    if (!row || row.installed) return;
    if (isPullingModels || labDownloadName) {
      tellUser('Another download is running. Let it finish, or stop it, before starting this one.');
      return;
    }
    setPendingLabDownload(row);
  }, [modelRows, isPullingModels, labDownloadName, tellUser]);

  const confirmLabDownload = useCallback(async () => {
    const row = pendingLabDownload;
    setPendingLabDownload(null);
    if (!row) return;
    setLabDownloadName(row.displayName);
    clearPullRequest();
    try {
      const downloaded = await downloadGenerationModel(row);
      setPullProgressByModel((current) => {
        const entry = current[row.displayName];
        if (downloaded) {
          return {
            ...current,
            [row.displayName]: {
              ...(entry ?? createQueuedPullProgress(row.displayName, ollama.baseUrl)),
              phase: 'complete',
              status: 'Downloaded. Restart ComfyUI so it can see the new files.',
              percent: 100,
              updatedAt: new Date().toISOString(),
            },
          };
        }
        // A refusal has already said why; a stopped download leaves nothing to show.
        return entry?.phase === 'failed' ? current : removePullProgress(current, row.displayName);
      });
    } finally {
      clearPullRequest();
      setLabDownloadName(null);
    }
  }, [pendingLabDownload, downloadGenerationModel, clearPullRequest, ollama.baseUrl]);

  const stopLabDownload = useCallback(() => {
    askPullQueue('cancel');
    abortComfyDownload();
  }, [askPullQueue, abortComfyDownload]);

  const pullQueuedModels = useCallback(async () => {
    if (queuedRows.length === 0) {
      setActivity('Pick a model to download before starting the queue.');
      return;
    }

    // Only Ollama models need Ollama. A ComfyUI download is a file fetch into
    // a folder and has nothing to do with it, so a queue of those must not be
    // blocked by an unrelated service being off.
    if (!ollama.ready && queuedRows.some((row) => row.runtime !== 'comfyui')) {
      setActivity('Ollama must be running before RigMatch can download models.');
      return;
    }

    clearPullRequest();
    setIsPullPaused(false);
    setIsPullingModels(true);
    let completedCount = 0;
    let wasCanceled = false;
    let activePullModel: string | null = null;
    const startingCount = queuedRows.length;

    try {
      for (const row of queuedRows) {
        if (pullQueueShouldStop()) {
          wasCanceled = true;
          break;
        }
        // queuedRows is the queue as it was when this run began.
        if (!queuedModelIdsRef.current.has(row.displayName)) continue;

        // A generation model is a .safetensors file for ComfyUI, not something
        // `ollama pull` could ever fetch. Routed here rather than filtered out
        // of the queue, so the reason is visible instead of the row silently
        // doing nothing.
        if (row.runtime === 'comfyui') {
          // Named as the download in progress, so its X stops the file (through
          // cancelDownloadQueue) instead of only taking it off the queue.
          setPullingModel(row.displayName);
          const done = await downloadGenerationModel(row);
          if (done) {
            completedCount += 1;
            setPullProgressByModel((current) => ({
              ...current,
              [row.displayName]: {
                ...(current[row.displayName] ?? createQueuedPullProgress(row.displayName, ollama.baseUrl)),
                phase: 'complete',
                status: 'Downloaded. Restart ComfyUI so it can see the new files.',
                percent: 100,
                updatedAt: new Date().toISOString(),
              },
            }));
          } else if (pullQueueShouldStop()) {
            // Stopped: nothing to show, rather than "Stopping" for ever.
            setPullProgressByModel((current) => removePullProgress(current, row.displayName));
            wasCanceled = true;
            break;
          }
          continue;
        }

        const progressId = createRunProgressId('pull');
        activePullModel = row.displayName;
        setActivePullProgressId(progressId);
        setPullingModel(row.displayName);
        setPullProgressByModel((current) => ({
          ...current,
          [row.displayName]: {
            ...(current[row.displayName] ?? createQueuedPullProgress(row.displayName, ollama.baseUrl)),
            id: progressId,
            model: row.displayName,
            baseUrl: ollama.baseUrl,
            phase: 'started',
            status: current[row.displayName]?.phase === 'paused' ? 'Resuming download' : 'Starting download',
            percent: current[row.displayName]?.percent ?? 0,
            speedBps: 0,
            updatedAt: new Date().toISOString(),
          },
        }));
        setActivity(`${pullProgressByModel[row.displayName]?.phase === 'paused' ? 'Resuming' : 'Downloading'} ${row.displayName} into ${selectedHost?.hostname ?? 'this computer'}... This can take a while.`);
        await agentArcadeApi.pullModel({
          model: row.displayName,
          baseUrl: ollama.baseUrl,
          progressId,
        });

        setOllama((current) => {
          if (current.models.some((model) => (model.model || model.name) === row.displayName)) return current;

          return {
            ...current,
            models: [
              ...current.models,
              {
                name: row.displayName,
                model: row.displayName,
                sizeGb: row.sizeGb || 0,
                parameterSize: row.params,
              },
            ],
          };
        });

        completedCount += 1;
        setPullProgressByModel((current) => ({
          ...current,
          [row.displayName]: {
            ...(current[row.displayName] ?? createQueuedPullProgress(row.displayName, ollama.baseUrl)),
            id: progressId,
            model: row.displayName,
            baseUrl: ollama.baseUrl,
            phase: 'complete',
            status: 'Download complete',
            percent: 100,
            speedBps: 0,
            updatedAt: new Date().toISOString(),
          },
        }));
        setQueuedModelIds((current) => {
          const next = new Set(current);
          next.delete(row.displayName);
          return next;
        });
      }

      if (pullQueueShouldStop()) {
        wasCanceled = true;
      }

      if (wasCanceled) {
        const finishedLabel = completedCount === 0
          ? 'No models finished downloading.'
          : `${completedCount} of ${startingCount} model${startingCount === 1 ? '' : 's'} finished. Refreshing the model list...`;
        setActivity(`Download queue stopped. ${finishedLabel}`);
        if (completedCount > 0) {
          await refreshRig();
        }
        return;
      }

      // Only what this run handled. Wiping the whole set also dropped a model
      // queued while the run was going, which then sat "Queued" with nothing
      // left to start it.
      setQueuedModelIds((current) => {
        const next = new Set(current);
        for (const row of queuedRows) next.delete(row.displayName);
        return next;
      });
      setActivity(`${completedCount} model${completedCount === 1 ? '' : 's'} downloaded. Refreshing the model list...`);
      await refreshRig();
    } catch (error) {
      const outcome = pullOutcome({ request: currentPullRequest(), hasActiveModel: Boolean(activePullModel) });
      if (outcome === 'paused' && activePullModel) {
        const pausedModel = activePullModel;
        setIsPullPaused(true);
        setQueuedModelIds((current) => {
          const next = new Set(current);
          next.add(pausedModel);
          return next;
        });
        setPullProgressByModel((current) => ({
          ...current,
          [pausedModel]: {
            ...(current[pausedModel] ?? createQueuedPullProgress(pausedModel, ollama.baseUrl)),
            model: pausedModel,
            baseUrl: ollama.baseUrl,
            phase: 'paused',
            status: 'Paused',
            percent: current[pausedModel]?.percent ?? null,
            speedBps: 0,
            error: null,
            updatedAt: new Date().toISOString(),
          },
        }));
        setActivity(`Paused ${pausedModel}. Start Download will resume through Ollama's cached layers when possible.`);
        return;
      }

      if (outcome === 'canceled') {
        setPullProgressByModel({});
        setActivity('Download queue canceled. No more queued models will start.');
        return;
      }

      if (activePullModel) {
        const failedModel = activePullModel;
        // Take it out of the queue. The queue was only ever emptied on success
        // or an explicit cancel, so a failed model stayed queued — and the
        // auto-start effect below restarts the queue the moment isPullingModels
        // goes false. A bad tag, a 404, or a full disk therefore produced a
        // tight retry loop against Ollama with the ticker flickering the same
        // error forever, and no way out but canceling the whole queue. The
        // failed entry stays in pullProgressByModel so the UI can show what
        // happened and offer a retry.
        setQueuedModelIds((current) => {
          const next = new Set(current);
          next.delete(failedModel);
          return next;
        });
        setPullProgressByModel((current) => ({
          ...current,
          [failedModel]: {
            ...(current[failedModel] ?? createQueuedPullProgress(failedModel, ollama.baseUrl)),
            model: failedModel,
            baseUrl: ollama.baseUrl,
            phase: 'failed',
            status: 'Download failed',
            percent: current[failedModel]?.percent ?? null,
            speedBps: 0,
            error: getErrorMessage(error),
            updatedAt: new Date().toISOString(),
          },
        }));
      }
      setActivity(`Model download failed: ${getErrorMessage(error)}`);
      playCue('buzz');
    } finally {
      setPullingModel(null);
      setIsPullingModels(false);
      clearPullRequest();
    }
    // downloadGenerationModel closes over the ComfyUI file lists; without it
    // here a queue would write against whatever they were when this callback
    // was last built, and re-download a file already fetched.
  }, [ollama.baseUrl, ollama.ready, pullProgressByModel, queuedRows, refreshRig, selectedHost?.hostname, downloadGenerationModel, clearPullRequest, currentPullRequest, pullQueueShouldStop, setActivePullProgressId]);

  const queueMissingSpeedDateModels = useCallback((rows: ModelRow[]) => {
    const missingRows = rows.filter((row) => !row.installed && !queuedModelIds.has(row.displayName));

    if (missingRows.length === 0) {
      const queuedMissingCount = rows.filter((row) => !row.installed && queuedModelIds.has(row.displayName)).length;
      setActivity(
        queuedMissingCount > 0
          ? 'All missing Speed Dating contestants are already queued for download.'
          : 'All selected Speed Dating contestants are already downloaded.',
      );
      return;
    }

    const nextQueuedIds = new Set(queuedModelIds);
    let nextQueuedGb = sumQueuedGb(modelRows, nextQueuedIds);
    const queuedRowsForDownload: ModelRow[] = [];
    const blockedReasons: string[] = [];

    for (const row of missingRows) {
      const rowGb = row.sizeGb || 0;

      if (rowGb <= 0) {
        blockedReasons.push(`${row.displayName}: unknown size`);
        continue;
      }

      const platformFit = getPlatformFit(row.displayName, system.platform, system.arch);
      if (!platformFit.compatible) {
        blockedReasons.push(`${row.displayName}: ${platformFit.reason}`);
        continue;
      }

      const hardwareFit = getHardwareFit(row, system.gpu.vramGb);
      if (!hardwareFit.recommend) {
        blockedReasons.push(`${row.displayName}: ${hardwareFit.label.toLowerCase()}`);
        continue;
      }

      const freeAfterQueue = system.storage.availableGb - nextQueuedGb - rowGb;
      if (freeAfterQueue < 10) {
        blockedReasons.push(`${row.displayName}: would leave ${formatGb(freeAfterQueue)} free`);
        continue;
      }

      nextQueuedIds.add(row.displayName);
      nextQueuedGb += rowGb;
      queuedRowsForDownload.push(row);
    }

    if (queuedRowsForDownload.length === 0) {
      tellUser(`Nothing could be queued for download. ${blockedReasons[0] ?? 'Check model availability first.'} Go back and pick a different model.`);
      return;
    }

    setSelectedModel(queuedRowsForDownload[0].displayName);
    setQueuedModelIds(nextQueuedIds);
    setPullProgressByModel((current) => {
      const next = { ...current };
      queuedRowsForDownload.forEach((row) => {
        next[row.displayName] = next[row.displayName] ?? createQueuedPullProgress(row.displayName, ollama.baseUrl);
      });
      return next;
    });

    const blockedNote = blockedReasons.length > 0 ? ` ${blockedReasons.length} could not be queued.` : '';
    setActivity(`${queuedRowsForDownload.length === 1 ? queuedRowsForDownload[0].displayName : `${queuedRowsForDownload.length} models`} added to the download queue.${blockedNote}`);
  }, [modelRows, ollama.baseUrl, queuedModelIds, system.gpu.vramGb, system.platform, system.arch, system.storage.availableGb, tellUser]);

  const confirmThirdPartyModelDownloads = useCallback(() => {
    if (!pendingThirdPartyDownloadRows) return;
    queueMissingSpeedDateModels(pendingThirdPartyDownloadRows);
    setPendingThirdPartyDownloadRows(null);
  }, [pendingThirdPartyDownloadRows, queueMissingSpeedDateModels]);

  /**
   * "Just let me chat": one model to talk to, no show. Someone who came to
   * replace a chat service did not come to compare five models for fifteen
   * minutes. The model is one already on the PC when there is one, and a good
   * all-round download when there is not, through the same consent and queue
   * as any other download. Its chat opens by itself when it has arrived.
   */
  const justChatChoice = useMemo(
    () => pickJustChatModel(modelRows, system.gpu.vramGb, { canDownload: ollama.ready }),
    [modelRows, system.gpu.vramGb, ollama.ready],
  );
  const [justChatTarget, setJustChatTarget] = useState<string | null>(null);

  const startJustChat = useCallback(() => {
    if (!justChatChoice) return;
    const row = modelRows.find((candidate) => candidate.displayName === justChatChoice.model);
    if (!row) return;
    if (row.installed) {
      openChatWith(row.displayName);
      return;
    }
    // A failed pull leaves its entry behind; a retry starts from a clean one.
    setPullProgressByModel((current) => removePullProgress(current, row.displayName));
    setJustChatTarget(row.displayName);
    requestThirdPartyModelDownloads([row]);
  }, [justChatChoice, modelRows, openChatWith, requestThirdPartyModelDownloads]);

  // Open the chat when the model arrives, and stop waiting for it if the
  // download was declined or did not finish.
  useEffect(() => {
    if (!justChatTarget) return;
    const row = modelRows.find((candidate) => candidate.displayName === justChatTarget);
    if (row?.installed) {
      setJustChatTarget(null);
      openChatWith(justChatTarget);
      return;
    }
    const phase = pullProgressByModel[justChatTarget]?.phase;
    const stillComing = pendingThirdPartyDownloadRows !== null
      || queuedModelIds.has(justChatTarget)
      || phase === 'queued' || phase === 'started' || phase === 'pulling' || phase === 'paused';
    if (!stillComing) setJustChatTarget(null);
  }, [justChatTarget, modelRows, openChatWith, pendingThirdPartyDownloadRows, pullProgressByModel, queuedModelIds]);

  const justChatForWizard = useMemo(() => {
    if (!justChatChoice) return null;
    const progress = pullProgressByModel[justChatChoice.model];
    const waiting = justChatTarget === justChatChoice.model;
    const state: 'idle' | 'getting' | 'failed' = justChatChoice.installed
      ? 'idle'
      : waiting
        ? 'getting'
        : progress?.phase === 'failed' ? 'failed' : 'idle';
    return {
      name: justChatChoice.name,
      sizeGb: justChatChoice.sizeGb,
      installed: justChatChoice.installed,
      state,
      percent: typeof progress?.percent === 'number' ? progress.percent : null,
    };
  }, [justChatChoice, justChatTarget, pullProgressByModel]);

  // "Choose for me": a lineup from the cards Pick is showing for the chosen
  // goal (see chooseLineup). Those cards already fit this PC, can hold a
  // conversation, and come one per model name, so the field is varied rather
  // than five sizes of Gemma. It used to rank the whole catalog largest first
  // and ignore the goal, queueing 56 GB of models nobody had seen on screen.
  const chooseShortlistForMe = useCallback((cards: WizardModel[]) => {
    const ranked = chooseLineup(cards).map((card) => card.row);

    if (ranked.length === 0) {
      // "chat models", not "models": this ranks Speed Dating contestants, and
      // image and video makers are excluded by design. Saying "no models fit"
      // turns a deliberate filter into a claim about the hardware — the same
      // mistake that told people this PC could not make video.
      tellUser('No chat models fit this computer yet — run the computer check first, or download one from the list.');
      return;
    }

    setShortlistIds(new Set(ranked.map((row) => row.displayName)));
    setActivity(`Picked ${ranked.length} contestant${ranked.length === 1 ? '' : 's'} that fit this computer.`);
  }, [tellUser]);

  const toggleShortlist = useCallback((row: ModelRow) => {
    if (lacksChatFormat(row)) {
      setActivity(noChatFormatReason(row.displayName));
      return;
    }
    if (!canJoinComparison(row)) {
      const kind = nonChatKind(row);
      setActivity(kind
        ? `${row.displayName} cannot join Speed Dating — the comparison is a conversation. ${NON_CHAT_NOTE[kind]}`
        : `${row.displayName} cannot join Speed Dating — the comparison is a conversation, and this model does not chat. Generation models race each other in the Lab, where every model gets the same prompt and seed.`);
      return;
    }
    const hardwareFit = getHardwareFit(row, system.gpu.vramGb);
    const platformFit = getPlatformFit(row.displayName, system.platform, system.arch);

    setShortlistIds((current) => {
      const next = new Set(current);
      if (next.has(row.displayName)) {
        next.delete(row.displayName);
        setActivity(`${row.displayName} removed from the Speed Dating lineup.`);
        return next;
      }

      if (!platformFit.compatible) {
        setActivity(`${row.displayName} cannot join Speed Dating on this computer: ${platformFit.reason}`);
        return current;
      }

      if (!hardwareFit.recommend) {
        setActivity(`${row.displayName} is ${hardwareFit.label.toLowerCase()} for this rig, so it is staying out of the Speed Dating lineup.`);
        return current;
      }

      if (next.size >= 5) {
        setActivity('The Speed Dating lineup is full. Remove one model from the lineup below before adding another.');
        return current;
      }

      next.add(row.displayName);
      setActivity(`${row.displayName} added to the Speed Dating lineup.`);
      return next;
    });
  }, [system.gpu.vramGb, system.platform, system.arch]);

  /**
   * Why the lineup cannot start the show right now, or null when it can. The
   * sheet still opens for "Questions and judge" and shows this on its button.
   */
  const lineupBlocker = useCallback((): string | null => {
    const incompatibleLineupRows = shortlistedRows.filter((row) => !getPlatformFit(row.displayName, system.platform, system.arch).compatible);
    if (incompatibleLineupRows.length > 0) {
      const first = incompatibleLineupRows[0];
      const reason = getPlatformFit(first.displayName, system.platform, system.arch).reason;
      return `${first.displayName} cannot run on this computer: ${reason}. Take it out of the lineup first.`;
    }
    const runnableRows = shortlistedRows.filter((row) => row.installed).slice(0, 5);
    const missingDownloadCount = shortlistedRows.filter((row) => !row.installed).length;
    if (missingDownloadCount > 0) {
      return `${countWithVerb(missingDownloadCount, 'contestant', 'needs', 'need')} downloading first.`;
    }
    if (runnableRows.length < MIN_CONTESTANTS) {
      return `Pick at least ${MIN_CONTESTANTS} installed models for the show. Five is the sweet spot.`;
    }
    return getLineupBenchmarkBlocker(runnableRows, selectedHost, ollama);
  }, [ollama, selectedHost, shortlistedRows, system.platform, system.arch]);

  const requestListTest = useCallback(() => {
    const blocker = lineupBlocker();
    if (blocker) {
      setActivity(blocker);
      return;
    }
    setPendingSingleModel(null);
    setSheetQuick(false);
    setSheetEditing(false);
    setSheetSimple(false);
    setPendingRunMode('speed-date');
  }, [lineupBlocker]);

  /** "Questions and judge": the show's sheet with the editor open, whether or not the lineup can run yet. */
  const openQuestionsSheet = useCallback(() => {
    setPendingSingleModel(null);
    setSheetQuick(false);
    setSheetSimple(false);
    setSheetEditing(true);
    setPendingRunMode('speed-date');
  }, []);

  /** Resolves true only when the show finished with results: the Code round builds after nothing else. */
  const runListTest = useCallback(async (questionsOverride?: BenchmarkQuestion[]): Promise<boolean> => {
    // One show at a time. During a show the wizard's done steps stay
    // clickable, and Start began a second show on top of the first: the main
    // process refused every contestant ("A benchmark is already running",
    // reported as Ollama's words) and the first show ran on behind it. The
    // show already running stays on screen.
    if (showRunning) {
      tellUser(SHOW_ALREADY_RUNNING);
      return false;
    }
    // The main process refuses every contestant during a speed test, and the
    // show would end with no results; say so before starting. As a failed run,
    // as below: a toast alone left Simple Mode waiting on Compare with no Stop,
    // or crowned the last show's winner again.
    if (rigScoreBusy(rigScoreSession.getState())) {
      setRunProgress({
        mode: 'speed-date',
        phase: 'failed',
        label: 'Speed Dating',
        currentModel: 'Waiting',
        completed: 0,
        total: 0,
        percent: 0,
        message: RIG_SCORE_BUSY,
        failureKind: 'other',
      });
      tellUser(RIG_SCORE_BUSY);
      return false;
    }
    // The quick check runs the lineup on its three questions instead of the set.
    const plan = questionsOverride ?? benchmarkPromptPlan;
    const count = questionsOverride ? questionsOverride.length : benchmarkQuestionCount;
    // Rules only, and nothing off the machine: see startBenchmark.
    const quick = questionsOverride === QUICK_CHECK_QUESTIONS;
    // Advanced Mode only: Simple Mode has no switch for it (see BlindSwitch).
    const blindShow = blindOn && uiMode === 'advanced';
    const lineupRows = shortlistedRows.filter((row) => row.installed && getPlatformFit(row.displayName, system.platform, system.arch).compatible).slice(0, 5);
    // A blind show seats the lineup at random, or Contestant 1 is whoever was picked first.
    const runnableRows = blindShow ? shuffleLineup(lineupRows) : lineupRows;
    const hostBlocker = getLineupBenchmarkBlocker(runnableRows, selectedHost, ollama);
    const listRunId = createRunProgressId('speed-date');
    const firstProgressId = `${listRunId}-0`;

    // requestListTest checks this, but Simple Mode calls runListTest directly
    // (onStartShow), bypassing it. With nothing runnable the loop below never
    // executes, and the unseeded results.reduce threw "Reduce of empty array
    // with no initial value" straight at the user. Reachable in practice:
    // shortlisted models can all be platform-incompatible, which this filter
    // removes but the download step's count does not.
    if (runnableRows.length < MIN_CONTESTANTS) {
      // Ollama was down when RigMatch last looked, so the installed list is
      // stale: the offline poll runs every 15 s. Run again straight after
      // starting Ollama said the models were not installed. Look now, and say
      // what is true.
      const stale = !ollama.ready && !shortlistedRows.every((row) => row.localProvider === 'lm-studio');
      if (stale) void refreshProviderStatus();
      const why = stale
        ? 'Ollama was not answering when RigMatch last checked. RigMatch is checking again now; run the show again in a few seconds.'
        : runnableRows.length === 0
        // Scoped to chat models for the same reason as onChooseForMe above.
        ? 'No installed chat models can run on this computer yet. Download at least two that fit.'
        : `Speed Dating needs at least ${MIN_CONTESTANTS} installed models that run on this computer.`;
      // Reported as a failed run rather than by clearing runProgress. Simple
      // Mode latches `awaitingRun` when it asks for a show and only releases it
      // once the run goes active or reports complete/failed — so returning
      // silently would swap the crash for a wizard stuck on Compare with Next
      // disabled under "The show is still running", no Back, and no way out but
      // a restart. A failed phase releases it and shows the reason.
      setRunProgress({
        mode: 'speed-date',
        phase: 'failed',
        label: 'Speed Dating',
        currentModel: runnableRows[0]?.displayName ?? 'Waiting',
        completed: 0,
        total: runnableRows.length,
        percent: 0,
        message: why,
        failureKind: stale ? 'unreachable' : 'too-few',
      });
      setActivity(why);
      return false;
    }

    if (hostBlocker) {
      setRunProgress({
        mode: 'speed-date',
        phase: 'failed',
        label: 'Speed Dating',
        currentModel: runnableRows[0]?.displayName ?? 'Waiting',
        completed: 0,
        total: runnableRows.length,
        percent: 0,
        message: hostBlocker,
        failureKind: 'other',
      });
      setActivity(hostBlocker);
      return false;
    }

    stopRunRef.current = false;
    setIsListTesting(true);
    playCue('curtain');
    if (blindShow) beginBlindShow(runnableRows.map((row) => row.displayName));
    setListTestResult(null);
    setReportReady(false);
    setRunProgress({
      progressId: firstProgressId,
      mode: 'speed-date',
      phase: 'running',
      label: 'Speed Dating',
      currentModel: runnableRows[0]?.displayName ?? 'Waiting',
      completed: 0,
      total: runnableRows.length,
      percent: 0,
      message: `0 of ${runnableRows.length} model candidates tested with ${count} questions each.`,
      questionIndex: 0,
      questionTotal: plan.length,
      questionLabel: plan[0]?.label,
      questionPrompt: plan[0]?.prompt,
      completedQuestions: 0,
      questionScores: {},
    });
    setActivity(`Running Speed Dating across ${runnableRows.length} model candidates with ${count} questions each...`);

    try {
      const results: BenchmarkResult[] = [];
      // Contestants that could not finish. One model failing used to end the
      // whole show: the rest never ran, and whoever had finished was crowned
      // "out of the 3 you tested". A runner crash, one dropped connection or one
      // slow question was enough. Now that model sits out and the show goes on.
      const failures: RunFailure[] = [];
      let stoppedByUser = false;
      let stoppedDuring: string | null = null;
      for (const [index, row] of runnableRows.entries()) {
        const progressId = `${listRunId}-${index}`;
        activeBenchmarkProgressIdRef.current = progressId;
        setRunProgress((current) => ({
          progressId,
          mode: 'speed-date',
          phase: 'running',
          label: 'Speed Dating',
          currentModel: row.displayName,
          completed: index,
          total: runnableRows.length,
          percent: Math.round(((index + 0.25) / runnableRows.length) * 100),
          message: `Testing candidate ${index + 1} of ${runnableRows.length}.`,
          questionIndex: 0,
          questionTotal: plan.length,
          questionLabel: plan[0]?.label,
          questionPrompt: plan[0]?.prompt,
          completedQuestions: 0,
          questionScores: {},
          lastResult: current?.lastResult,
          failedModels: [...failures],
        }));
        setActivity(`Speed Dating: testing compatibility with ${row.displayName}...`);
        const runtime = getModelRuntime(row, ollama);
        let result: BenchmarkResult;
        try {
          // Each contestant's own judge. One judge for the whole lineup meant
          // that, picked automatically, it marked its own answers on its turn.
          const judge = quick ? null : skillJudgeFor(row.displayName);
          result = normalizeBenchmarkResultModel(await agentArcadeApi.runBenchmark({
          model: row.displayName,
          baseUrl: runtime.baseUrl,
          provider: runtime.provider,
          questionCount: count,
          questions: plan,
          progressId,
          qualityMode: judge ? 'judge' : 'heuristic',
          ...(judge ? { judgeModel: judge.model, judgeProvider: judge.provider, judgeApiKey: judge.apiKey } : {}),
          autoJudgeModels,
          judgeEndpoints,
          sampling,
          }), row.displayName);
        } catch (error) {
          const raw = getErrorMessage(error);
          const failure = describeRunFailure(raw, row.localProviderLabel ?? 'Ollama');
          // Stop ends the show. Anything else ends only this contestant's run.
          if (stopRunRef.current || failure.kind === 'stopped') {
            stoppedByUser = true;
            stoppedDuring = row.displayName;
            break;
          }
          failures.push({ model: row.displayName, ...failure });
          void agentArcadeApi.appendLog({
            level: 'warn',
            source: 'renderer',
            message: `Speed Dating went on without ${row.displayName}`,
            details: { model: row.displayName, reason: failure.reason, error: raw },
          }).catch(() => undefined);
          // Its question count and scores go with it: kept, they were added on
          // top of its place in the count ("Progress 50%" for one that never
          // ran) and shown as the next contestant's answers so far.
          setRunProgress((current) => (current ? {
            ...current,
            completed: index + 1,
            questionIndex: 0,
            completedQuestions: 0,
            questionScores: {},
            failedModels: [...failures],
            message: `${getFriendlyModelName(row.displayName)} couldn't finish. ${failure.reason}`,
          } : current));
          continue;
        }
        results.push(result);
        setBenchmarkByModel((current) => upsertBenchmarkResults(current, [result]));
        const runBalance = runBalanceRef.current;
        setModelScores((current) => upsertModelScores(current, [result], currentSuiteName, rigStampForModel, runBalance));
        setClearedTopMatches((current) => removeSetValues(current, [result.model, row.displayName]));
        recordRuns([result]);
        const isStopped = stopRunRef.current;
        setRunProgress({
          progressId: !isStopped && runnableRows[index + 1] ? `${listRunId}-${index + 1}` : progressId,
          mode: 'speed-date',
          phase: isStopped ? 'complete' : 'running',
          label: 'Speed Dating',
          currentModel: runnableRows[index + 1]?.displayName ?? result.model,
          completed: index + 1,
          total: runnableRows.length,
          percent: isStopped ? 100 : Math.round(((index + 1) / runnableRows.length) * 100),
          // Blind: no score until the viewer has picked.
          message: isStopped
            ? `Stopped early — ${index + 1} of ${runnableRows.length} models tested.`
            : blindShow ? `${index + 1} of ${runnableRows.length} contestants have answered.` : `${result.model} scored ${result.scores.total} (${result.scores.grade}).`,
          // The next contestant has answered nothing yet. This one's scores,
          // kept, were shown as the next one's "answers so far", and its
          // questions were counted twice. The last one keeps its own.
          ...(!isStopped && runnableRows[index + 1] ? {
            questionIndex: 0,
            questionTotal: plan.length,
            questionLabel: plan[0]?.label,
            questionPrompt: plan[0]?.prompt,
            completedQuestions: 0,
            questionScores: {},
          } : {
            questionIndex: result.prompts.length - 1,
            questionTotal: result.prompts.length,
            questionLabel: result.prompts[result.prompts.length - 1]?.label,
            questionPrompt: result.prompts[result.prompts.length - 1]?.prompt,
            completedQuestions: result.prompts.length,
            questionScores: Object.fromEntries(result.prompts.map((prompt) => [prompt.id, prompt.sobrietyScore])),
          }),
          lastResult: {
            model: result.model,
            total: result.scores.total,
            scoreLabel: formatMatchScore(result.scores),
            grade: result.scores.grade,
          },
          failedModels: [...failures],
        });
        if (isStopped) break;
      }

      // Belt and braces: the guard above makes this unreachable today, but an
      // unseeded reduce over an empty array throws a raw TypeError that lands
      // in front of the user as the run's failure message. Fail with something
      // readable if a future path ever gets here with nothing.
      if (results.length === 0) {
        const ended = showStoppedMessage(failures, stoppedByUser, getFriendlyModelName, (model) => (
          runnableRows.find((candidate) => candidate.displayName === model)?.localProviderLabel ?? 'Ollama'
        ));
        await agentArcadeApi.appendLog({
          level: stoppedByUser ? 'info' : 'error',
          source: 'renderer',
          message: 'Speed Dating ended with no model finished',
          details: { candidates: runnableRows.map((row) => row.displayName), failures, stoppedByUser },
        }).catch(() => undefined);
        setRunProgress((current) => ({
          mode: 'speed-date',
          phase: 'failed',
          label: 'Speed Dating',
          currentModel: current?.currentModel ?? runnableRows[0].displayName,
          completed: current?.completed ?? 0,
          total: runnableRows.length,
          percent: current?.percent ?? 0,
          message: ended.message,
          failureKind: ended.kind,
          failedModels: [...failures],
          lastResult: current?.lastResult,
        }));
        // Simple Mode's Compare screen says this in full; a notice above it
        // repeated the same sentence word for word.
        if (uiMode !== 'beginner') tellUser(ended.message);
        setActivity(ended.message);
        endBlindShow();
        void refreshProviderStatus();
        return false;
      }
      // Stopped before every model had its turn: the finished scores are kept
      // (above), and nobody is crowned from part of a show.
      if ((stoppedByUser || stopRunRef.current) && results.length + failures.length < runnableRows.length) {
        const message = stoppedPartwayMessage(results.map((result) => result.model), stoppedDuring, getFriendlyModelName);
        await agentArcadeApi.appendLog({
          level: 'info',
          source: 'renderer',
          message: 'Speed Dating stopped before every model finished',
          details: { finished: results.map((result) => result.model), stoppedDuring, failures },
        }).catch(() => undefined);
        setRunProgress((current) => ({
          mode: 'speed-date',
          phase: 'failed',
          label: 'Speed Dating',
          currentModel: stoppedDuring ?? results[results.length - 1].model,
          completed: current?.completed ?? results.length,
          total: runnableRows.length,
          percent: current?.percent ?? 0,
          message,
          failureKind: 'stopped',
          failedModels: [...failures],
          lastResult: current?.lastResult,
        }));
        if (uiMode !== 'beginner') tellUser(message);
        setActivity(message);
        endBlindShow();
        return false;
      }
      // Crowned at the fader the show was started at, which is where the Top
      // Match is ranked. The results come back summarized at Balanced, and
      // whoever led that order was crowned whatever the fader said: the report,
      // "gets the rose" and the log named one model while Top Match named another.
      const runBalance = runBalanceRef.current ?? BALANCED;
      const ranked = rankMatchResults(results.map((r) => toTestedModelScore(r, currentSuiteName)), runBalance);
      const winner = results.find((result) => result.model === ranked[0].model) ?? results[0];

      setBenchmark(winner);
      setBenchmarkByModel((current) => upsertBenchmarkResults(current, results));
      setSelectedModel(winner.model);
      setRunProgress({
        progressId: `${listRunId}-complete`,
        mode: 'speed-date',
        phase: 'complete',
        label: 'Speed Dating',
        currentModel: winner.model,
        completed: runnableRows.length,
        total: runnableRows.length,
        percent: 100,
        message: stoppedByUser
          ? `Stopped early — ${results.length} of ${runnableRows.length} models tested.`
          : `${winner.model} gets the rose for this computer.`,
        failedModels: [...failures],
        questionIndex: winner.prompts.length - 1,
        questionTotal: winner.prompts.length,
        questionLabel: winner.prompts[winner.prompts.length - 1]?.label,
        questionPrompt: winner.prompts[winner.prompts.length - 1]?.prompt,
        completedQuestions: winner.prompts.length,
        questionScores: Object.fromEntries(winner.prompts.map((prompt) => [prompt.id, prompt.sobrietyScore])),
        lastResult: {
          model: winner.model,
          total: ranked[0].total,
          scoreLabel: formatMatchScore(ranked[0]),
          grade: ranked[0].grade,
        },
      });
      // Kept at Balanced, the weighting every saved score is kept at, so the
      // screens can re-rank it at any fader position; the winner is the fader's.
      setListTestResult({
        winner: winner.model,
        questionCount: plan.length,
        results: results
          .map((r) => toTestedModelScore(r, currentSuiteName))
          .sort(compareTestedModelScores),
        ...(failures.length ? { failures: [...failures] } : {}),
        // On the show itself, so its galleries never show another run's pictures.
        ...(showDrawingsFrom(results) ? { drawings: showDrawingsFrom(results) } : {}),
      });
      if (failures.length) tellUser(droppedOutMessage(failures, getFriendlyModelName));
      // In the same render as the result, so no screen shows it before the pick step covers them.
      if (blindShow) finishBlindShow(results, ranked.map((entry) => ({ model: entry.model, total: entry.total, scoreLabel: formatMatchScore(entry), grade: entry.grade })), winner.model);
      setReadyReportId(saveTestReport(results, winner.model, runBalance, true) ?? null);
      // A show set up with judges, scored by rules where they gave no usable
      // mark, read as judged: nothing said so.
      const judgeNotes = results.map((result) => judgeFallbackNote(result.prompts, result.model)).filter(Boolean);
      if (judgeNotes.length > 0) setActivity(judgeNotes.join(' '));
      // The report bar announces the winner; a toast as well said it twice,
      // on screen and to screen readers, and by the model's raw id.
      setReportReady(true);
      await agentArcadeApi.appendLog({
        level: 'info',
        source: 'renderer',
        message: `Speed Dating finished: ${winner.model} won with ${formatMatchScore(ranked[0])} Match (${ranked[0].grade})`,
        details: {
          computer: selectedHost?.hostname ?? system.hostname,
          modelsTested: results.length,
          questionsEach: winner.questionCount,
          suite: currentSuiteName,
          balance: runBalance,
          ranking: ranked
            .map((entry) => `${entry.model}: ${formatMatchScore(entry)} ${entry.grade}`)
            .join(', '),
        },
      });
      playJingle('speed-date-complete');
      if (uiMode === 'beginner') selectNav('history');
      return true;
    } catch (error) {
      const errorMessage = getErrorMessage(error);
      await agentArcadeApi.appendLog({
        level: 'error',
        source: 'renderer',
        message: 'Speed Dating failed',
        details: {
          computer: selectedHost?.hostname ?? system.hostname,
          baseUrl: ollama.baseUrl,
          questionCount: count,
          candidates: runnableRows.map((row) => row.displayName),
          error: errorMessage,
        },
      }).catch(() => undefined);
      void loadLogs();
      const failure = describeRunFailure(errorMessage);
      setRunProgress((current) => ({
        mode: 'speed-date',
        phase: 'failed',
        label: 'Speed Dating',
        currentModel: current?.currentModel ?? 'Unknown candidate',
        completed: current?.completed ?? 0,
        total: current?.total ?? runnableRows.length,
        percent: current?.percent ?? 0,
        message: failure.reason,
        failureKind: failure.kind,
        lastResult: current?.lastResult,
      }));
      if (uiMode !== 'beginner') tellUser(`The show stopped. ${failure.reason}`);
      endBlindShow();
      // See the note in startBenchmark's catch: without this, ollama.ready
      // stays stale-true and the reconnect poll never starts.
      void refreshProviderStatus();
      return false;
    } finally {
      activeBenchmarkProgressIdRef.current = null;
      setIsListTesting(false);
    }
  }, [benchmarkPromptPlan, benchmarkQuestionCount, currentSuiteName, showRunning, loadLogs, ollama, recordRuns, saveTestReport, refreshProviderStatus, selectNav, selectedHost, shortlistedRows, system.hostname, system.platform, system.arch, uiMode, skillJudgeFor, rigStampForModel, tellUser, autoJudgeModels, judgeEndpoints, blindOn, beginBlindShow, finishBlindShow, endBlindShow, sampling]);

  /**
   * A skill run that throws must not leave the mini bar spinning forever.
   * These are launched with `void`, so nothing else catches them.
   */
  const reportSkillRunFailure = useCallback((error: unknown) => {
    const message = getErrorMessage(error);
    setSkillRunStatus({ phase: 'failed', label: `Skill tests stopped: ${message}`, completed: 0, total: 0 });
    setLiveBuild(null);
    activeSkillStreamIdRef.current = null;
    tellUser(`Skill tests stopped: ${message}`);
  }, [tellUser]);

  /**
   * `only` runs one skill across the models given, whatever the Skill Tests
   * checkboxes say. Simple Mode's show uses it: someone who asked for a coding
   * buddy gets the coding job, and someone who asked for a picture reader gets
   * the picture test, rather than the question round every answer used to get.
   */
  const runSkillTestsAfterRun = useCallback(async (
    models: string[],
    only?: 'app-builder' | 'code' | 'vision' | 'listening',
  ) => {
    const selection = only
      ? {
        ...skillTestSelection,
        appBuilder: only === 'app-builder',
        code: only === 'code',
        recognize: only === 'vision',
        listen: only === 'listening',
        image: false,
        video: false,
      }
      : skillTestSelection;
    const appPrompt = resolveAppBuilderPrompt(selection.appPromptId, selection.appCustomPrompt);
    const codeTask = resolveCodeTask(selection.codeTaskId, selection.codeCustomTask);
    const jobs: Array<{ model: string; kind: 'app-builder' | 'image' | 'vision' | 'code' | 'listening' | 'video' }> = [];
    // Only models the provider reports as able to hear. A model without the
    // `audio` capability fails the request outright — measured on gemma3:4b,
    // which reads images happily and returns "Failed to load image or audio
    // file" for the same call — and would take an F for being asked something
    // it cannot do.
    const canHear = (model: string) => canHearAudio(
      modelRows.find((row) => row.displayName === model) ?? { displayName: model },
    );
    // Same rule for eyes as for ears: what the provider reports about this
    // model, with the name only as the fallback for one it will not describe.
    // The name rule alone knows `gemma3` and not `gemma4`, so a model that
    // reports `vision` was dropped from the picture round without a word.
    const canSee = (model: string) => canReadImages(
      modelRows.find((row) => row.displayName === model) ?? { displayName: model },
    );
    // Each runs on the model's own program (labBaseUrl), LM Studio's too.
    for (const model of models) {
      if (selection.appBuilder && !isLikelyImageGenerationModel(model) && !isEmbeddingModel(model)) {
        jobs.push({ model, kind: 'app-builder' });
      }
      if (selection.code && !isLikelyImageGenerationModel(model) && !isEmbeddingModel(model)) {
        jobs.push({ model, kind: 'code' });
      }
      if (selection.recognize && canSee(model)) {
        jobs.push({ model, kind: 'vision' });
      }
      if (selection.listen && canHear(model)) {
        jobs.push({ model, kind: 'listening' });
      }
    }

    // Generation jobs do not come from this model list at all. Every other
    // skill runs on the model's own program; images and video run on ComfyUI
    // checkpoints, so the candidates are whatever ComfyUI has loaded. Asking
    // Ollama for them is what made the image checkbox silently do nothing — it
    // looked for installed models named flux or sdxl, and Ollama has none.
    let videoEntries: VideoLineupEntry[] = [];
    if (selection.image || selection.video) {
      // One check for the whole batch. Every generation job in it shares the
      // same ComfyUI, so if it is busy now none of them will be measuring this
      // computer.
      const busy = await describeComfyBusy();
      if (busy) {
        setActivity(busy);
        void agentArcadeApi.appendLog({ level: 'warn', source: 'renderer', message: `Generation jobs skipped: ${busy}` });
      }
      const comfy = busy ? { checkpoints: [], textEncoders: [] } : await getComfyStatus();
      if (selection.image) {
        // A video or audio checkpoint in a still-image graph fails deep in the
        // sampler with a shape error, so it is never offered one.
        for (const name of drawableModels(comfyListing(comfy))) {
          jobs.push({ model: name, kind: 'image' });
        }
      }
      if (selection.video) {
        // Every video model on disk that runs here, each with its own files
        // and graph. A checkpoint name and the first encoder in the folder was
        // how an LTX-2 file reached the LTX-Video 0.9 graph.
        videoEntries = runnableLineup(comfyListing(comfy), videoMachine, { calibration: readVideoCalibration() });
        for (const entry of videoEntries) jobs.push({ model: entry.key, kind: 'video' });
      }
    }

    if (!jobs.length) {
      // Silence here stranded the wizard: it waits for a run to start and then
      // stop, and a round where nothing was eligible never did either. Say what
      // happened, in the terms of what was asked for — and nothing at all when
      // no skill was asked for, which is most runs.
      const nothing = nothingToRunNote(selection);
      if (!nothing) return;
      setSkillRunStatus({ phase: 'complete', label: nothing, completed: 0, total: 0 });
      setActivity(nothing);
      return;
    }

    // One seed for the whole batch. Every video model then renders identical
    // input so the comparison is fair, while a later batch gets a different
    // seed and does real work instead of being served ComfyUI's cache — which
    // returns the previous video in about 1.5s and would read as a fast rig.
    const videoSeed = batchSeed();

    // A vision recognition job needs a picture to read; load the bundled test
    // image once up front.
    const visionImage = jobs.some((job) => job.kind === 'vision') ? await getVisionTestImageDataUrl(selection.recognizeImage) : '';
    // Likewise the listening test needs its recording, loaded once rather than
    // per model — it is 630 KB of base64.
    const listeningAudio = jobs.some((job) => job.kind === 'listening') ? await getListeningTestAudio() : '';

    const demos: DemoArtifact[] = [];
    /** Contestants whose code nobody else installed could mark. */
    const unjudgedCode: string[] = [];
    // Filled by the first video job, which renders every video model at once.
    let videoOutcomes: LineupOutcome[] | null = null;
    stopSkillRef.current = false;
    let done = 0;
    let saved = 0;
    let failure = '';
    for (const [index, job] of jobs.entries()) {
      if (stopSkillRef.current) break;
      done = index + 1;
      const label = job.kind === 'app-builder' ? `App Builder skill test — ${job.model}`
        : job.kind === 'code' ? `Code Challenge — ${job.model}`
        : job.kind === 'image' ? `Image skill test — ${job.model}`
        : job.kind === 'video' ? `Video skill test — ${videoEntries.find((entry) => entry.key === job.model)?.name ?? job.model}`
        : job.kind === 'listening' ? `Listening skill test — ${job.model}`
        : `Image recognition skill test — ${job.model}`;
      setSkillRunStatus({ phase: 'running', label, completed: index, total: jobs.length });
      setActivity(`Skill test ${index + 1}/${jobs.length}: ${label}. This can take a few minutes per model.`);
      setLiveBuildOpen(true);
      let result: AdvancedLabResult;
      if (job.kind === 'app-builder') {
        // Stream the model reasoning + code live into the "watch it build" modal.
        const streamId = `build-${Date.now()}-${index}`;
        activeSkillStreamIdRef.current = streamId;
        setLiveBuild({ model: job.model, kind: 'app', text: '', done: false });
        const unsubscribe = agentArcadeApi.onAdvancedGenerateProgress?.((payload) => {
          if (payload.streamId !== streamId) return;
          setLiveBuild({ model: payload.model ?? job.model, kind: 'app', text: payload.text, done: payload.done, error: payload.error });
        });
        try {
          const judge = skillJudgeFor(job.model);
          result = await runAdvancedAppBuilderChallenge(
            job.model, labBaseUrl(job.model), appPrompt, streamId, undefined,
            judge ? { ...judge, taskDescription: appPrompt } : undefined,
          );
        } finally {
          unsubscribe?.();
        }
      } else if (job.kind === 'code') {
        // Only a judge can mark code, and one picked automatically never marks
        // its own (labJudgeFor). With nobody else installed the run used to
        // fail before writing a line, save nothing and still report success.
        const codeJudge = codeSkillJudgeFor(job.model);
        if (!codeJudge) {
          unjudgedCode.push(job.model);
          continue;
        }
        // Stream the model writing the solution, then judge it (judge-only).
        const streamId = `code-${Date.now()}-${index}`;
        activeSkillStreamIdRef.current = streamId;
        setLiveBuild({ model: job.model, kind: 'app', text: '', done: false });
        const unsubscribe = agentArcadeApi.onAdvancedGenerateProgress?.((payload) => {
          if (payload.streamId !== streamId) return;
          setLiveBuild({ model: payload.model ?? job.model, kind: 'app', text: payload.text, done: payload.done, error: payload.error });
        });
        try {
          result = await runCodeChallenge(
            job.model, labBaseUrl(job.model), selection.codeLanguage, codeTask.task, codeTask.reference, streamId,
            codeJudge,
          );
        } finally {
          unsubscribe?.();
        }
      } else if (job.kind === 'vision') {
        // Stream the model's live description of the test image.
        const streamId = `recognize-${Date.now()}-${index}`;
        activeSkillStreamIdRef.current = streamId;
        setLiveBuild({ model: job.model, kind: 'vision', text: '', done: false });
        const unsubscribe = agentArcadeApi.onAdvancedGenerateProgress?.((payload) => {
          if (payload.streamId !== streamId) return;
          setLiveBuild({ model: payload.model ?? job.model, kind: 'vision', text: payload.text, done: payload.done, error: payload.error });
        });
        try {
          result = await runAdvancedVisionChallenge(job.model, labBaseUrl(job.model), visionImage, {
            streamId,
            // Checked against what is in it only when it is one of RigMatch's own pictures.
            picture: VISION_TEST_IMAGES.find((image) => image.src === selection.recognizeImage)?.id,
          });
        } finally {
          unsubscribe?.();
        }
      } else if (job.kind === 'listening') {
        // The transcript arrives as tokens, so it can be watched being typed
        // out the same way a description is.
        const streamId = `listening-${Date.now()}-${index}`;
        activeSkillStreamIdRef.current = streamId;
        setLiveBuild({ model: job.model, kind: 'vision', text: '', done: false });
        const unsubscribe = agentArcadeApi.onAdvancedGenerateProgress?.((payload) => {
          if (payload.streamId !== streamId) return;
          setLiveBuild({ model: payload.model ?? job.model, kind: 'vision', text: payload.text, done: payload.done, error: payload.error });
        });
        try {
          result = await runAdvancedListeningChallenge(job.model, labBaseUrl(job.model), listeningAudio, streamId);
        } finally {
          unsubscribe?.();
        }
      } else if (job.kind === 'video') {
        // job.model is a lineup key. The batch's video models all render as
        // one lineup the first time a video job comes up — the same seed and
        // graph the Video Lab would use, and the frames judged only once every
        // model has rendered, so none is timed while the judge sits in VRAM.
        // Each later video job then reads its own result from it.
        const entry = videoEntries.find((candidate) => candidate.key === job.model)!;
        if (!videoOutcomes) {
          const firstVideo = index;
          const stopVideo = new AbortController();
          videoOutcomes = await runVideoLineupLive({
            entries: videoEntries,
            promptId: selection.imagePrompt,
            judgeModel: pictureJudge || undefined,
            ollamaBaseUrl: ollama.baseUrl,
            seed: videoSeed,
            signal: stopVideo.signal,
            onProgress: (progress) => {
              // Stop is honored between models, as it is between other jobs.
              if (stopSkillRef.current) stopVideo.abort();
              if (progress.phase !== 'rendering') return;
              setSkillRunStatus({
                phase: 'running',
                label: `Video skill test — ${progress.entry.name}`,
                completed: firstVideo + progress.index,
                total: jobs.length,
              });
              setLiveBuild({ model: progress.entry.name, kind: 'image', text: '', done: false });
            },
          });
        }
        const outcome = videoOutcomes.find((candidate) => candidate.entry.key === job.model);
        // Stopped before this model's turn: there is nothing to record.
        if (!outcome) continue;
        result = toVideoLabResult(outcome.result, selection.imagePrompt, undefined, {
          model: entry.name,
          // This dialog unloads ComfyUI only where Settings says it is
          // RigMatch's alone. A model that started warm looks faster than it
          // is, so only an unloaded run is kept as this machine's measured
          // time (measuredSecondsFor reads the GPU name). The score is kept.
          gpu: readComfySettings().dedicated ? videoMachine.gpuName : undefined,
        });
        setLiveBuild({ model: entry.name, kind: 'image', text: '', done: true, error: result.error });
      } else {
        // Image generation can't stream tokens — show a "generating" state.
        // job.model is a ComfyUI checkpoint here, not an Ollama model.
        setLiveBuild({ model: job.model, kind: 'image', text: '', done: false });
        const run = await runImageLabChallenge({
          checkpoint: job.model,
          promptId: selection.imagePrompt,
          judgeModel: pictureJudge || undefined,
          ollamaBaseUrl: ollama.baseUrl,
        });
        result = toLabResult(run, selection.imagePrompt);
        setLiveBuild({ model: job.model, kind: 'image', text: '', done: true, error: result.error });
      }
      if (result.error) failure = result.error;
      else {
        saved += 1;
        const key = job.kind === 'image' ? `image:${job.model}`
          : job.kind === 'video' ? `video:${job.model}`
          : job.kind === 'vision' ? `vision:${job.model}`
          : job.kind === 'code' ? `code:${job.model}`
          // Listening has its own key, which the Listening Lab and a row's
          // test read. It fell through to the bare name, App Builder's, and a
          // run with both ticked replaced the app with the transcript.
          : job.kind === 'listening' ? `listening:${job.model}`
          : job.model;
        writeAdvancedLabResults({ ...readAdvancedLabResults(), [key]: result });
        // Every skill test lands in Run Logs, pass or fail, with the rubric that
        // produced the grade. A model that returns nothing is the case most
        // worth being able to look up afterwards.
        void agentArcadeApi.appendLog({
          level: result.error || result.score === 0 ? 'error' : 'info',
          source: 'renderer',
          message: `Skill test ${job.kind} · ${job.model}: ${result.score} (${result.grade})`,
          details: {
            model: job.model,
            challenge: job.kind,
            score: result.score,
            grade: result.grade,
            elapsedMs: result.elapsedMs,
            responseChars: result.response?.length ?? 0,
            producedImage: Boolean(result.imageDataUrl),
            error: result.error ?? null,
            failedChecks: (result.checks ?? []).filter((check) => checkState(check) === 'failed').map((check) => `${check.label}: ${check.detail}`),
            notChecked: (result.checks ?? []).filter((check) => checkState(check) === 'unchecked').map((check) => check.label),
          },
        });
        if (job.kind === 'app-builder') {
          const html = extractHtmlDocument(result.response);
          if (html) demos.push({ model: job.model, kind: 'app', html, judged: wasJudged(result), grade: result.grade, score: result.score });
        } else if (job.kind === 'code') {
          const code = extractCodeBlock(result.response);
          if (code) demos.push({ model: job.model, kind: 'code', code, language: result.language, note: result.checks[0]?.detail, grade: result.grade, score: result.score });
        } else if (job.kind === 'image' || job.kind === 'video') {
          // Carry the reason forward when nothing usable came back, so the viewer
          // can say why instead of showing an empty panel next to a grade.
          // A video's viewable artifact is its judged frame, so it rides the
          // image kind; without this branch the frame was produced, scored,
          // saved — and then silently dropped from the results popup.
          // result.model rather than job.model: a video job's key is an id,
          // and its result carries the name a person reads.
          demos.push({ model: result.model, kind: 'image', imageDataUrl: result.imageDataUrl, note: describeLabFailure(result), grade: result.grade, score: result.score });
        } else if (job.kind === 'vision') {
          demos.push({ model: job.model, kind: 'vision', imageDataUrl: readingPictureSrc(result), description: result.response, note: describeLabFailure(result), grade: result.grade, score: result.score });
        }
      }
    }
    const finished = finishedSkillRun({ stopped: stopSkillRef.current, done, total: jobs.length, saved, reason: failure });
    setSkillRunStatus(finished);
    // The live build view hands off to the rendered-app viewer below.
    activeSkillStreamIdRef.current = null;
    setLiveBuild(null);
    // Auto-open a viewer for whatever the models produced, per the "pop up to
    // view this when a demo completes" flow.
    if (demos.length) {
      setDemoPopup(demos);
      setActivity(`Demo ready — ${demos.length} result${demos.length === 1 ? '' : 's'} to view. Lab Grades saved in Settings → Advanced Lab.`);
    } else if (stopSkillRef.current || saved === 0) {
      setActivity(`${finished.label}${/[.!?]$/.test(finished.label) ? '' : '.'}`);
    } else {
      setActivity(`Skill tests finished (${jobs.length} run${jobs.length === 1 ? '' : 's'}). Lab Grades are saved in Settings → Advanced Lab.`);
    }
    if (unjudgedCode.length) {
      const names = unjudgedCode.map(getFriendlyModelName).join(', ');
      tellUser(`The code challenge skipped ${names}: no other model on this computer can mark its code, and a model marking its own grades itself generously. Install a second model, or pick a judge yourself.`);
    }
    // pictureJudge checks the pictures and clips, and modelRows says which
    // models can hear; without them here the run would use whatever was
    // installed when this callback was last built.
  }, [ollama.baseUrl, labBaseUrl, skillTestSelection, skillJudgeFor, codeSkillJudgeFor, modelRows, videoMachine, pictureJudge, tellUser]);

  /**
   * Chat asking RigMatch to test a model.
   *
   * Every choice in Chat names a model RigMatch has an opinion about, and until
   * now the only way to earn that opinion was to find the model in RigMatch and
   * start its test there. The test itself is RigMatch's own — the same solo run
   * its screens start, with the same prompt, the same judge and the same
   * unload — so what Chat triggers and what Advanced Mode triggers cannot
   * drift apart. Chat hears whether it started; the run itself is watched in
   * RigMatch, where the status bar and Activity already show it.
   */
  useEffect(() => {
    if (!agentArcadeApi.onBridgeTestRequest) return undefined;
    return agentArcadeApi.onBridgeTestRequest(({ id, kind, model }) => {
      void (async () => {
        const answer = (result: { started: boolean; message?: string; error?: string }) =>
          agentArcadeApi.reportBridgeTestResult?.({ id, ...result });
        // One render at a time, as every other path here refuses.
        if (kind !== 'chat' && renderActivity) {
          await answer({ started: false, error: `RigMatch is busy with ${renderActivity.model ?? 'another render'}.` });
          return;
        }
        try {
          if (kind === 'video') {
            const entry = chatVideoEntry(model);
            if (!entry) {
              await answer({ started: false, error: 'RigMatch cannot test that video model here.' });
              return;
            }
            await answer({ started: true, message: `Testing ${entry.name} in RigMatch.` });
            const estimate = estimateLineup([entry], videoMachine, { calibration: readVideoCalibration(), saved: labResults });
            void startVideoLineup({
              entries: [entry],
              // What its time will be read against, as the Video Lab reads it.
              expected: { [entry.key]: { low: estimate.low, high: estimate.high, basis: estimate.basis } },
              promptId: IMAGE_BENCHMARK_PROMPTS[0].id,
              customPrompt: '',
              judgeModel: pictureJudge || undefined,
              ollamaBaseUrl: ollama.baseUrl,
              // Cold, the way every other time on the board was measured.
              unloadBetweenRuns: true,
              gpuName: videoMachine.gpuName,
              balance: pictureJudged ? balances.video : 0,
              solo: true,
            });
            return;
          }
          if (kind === 'audio') {
            const spec = chatAudioEntry(model);
            if (!spec) {
              await answer({ started: false, error: 'RigMatch cannot test that audio model here.' });
              return;
            }
            await answer({ started: true, message: `Testing ${spec.name} in RigMatch.` });
            void startAudioLineup({
              entries: [{ key: spec.key, name: spec.name }],
              promptId: AUDIO_BENCHMARK_PROMPTS[0].id,
              customPrompt: '',
              listenerModel: audioListener || undefined,
              ollamaBaseUrl: ollama.baseUrl,
              unloadBetweenRuns: true,
              balance: balances.audio,
              solo: true,
            });
            return;
          }
          if (kind === 'image') {
            const checkpoint = chatImageGeneration.checkpoint;
            if (!checkpoint) {
              await answer({ started: false, error: 'No checkpoint that can draw is installed in ComfyUI.' });
              return;
            }
            await answer({ started: true, message: `Testing ${checkpoint} in RigMatch.` });
            void runPictureTest(checkpoint);
            return;
          }
          const row = modelRows.find((candidate) => candidate.displayName === model || candidate.id === model);
          const blocker = getModelBenchmarkBlocker(row, selectedHost, ollama);
          if (!row?.installed && !installedModelNames.has(model)) {
            await answer({ started: false, error: `${model} is not installed here.` });
            return;
          }
          if (blocker) {
            await answer({ started: false, error: blocker });
            return;
          }
          // The four skills a chat model is measured on beyond its answers.
          // Each is the same run its own screen starts, on this one model, so a
          // test begun from Chat and one begun in Advanced cannot disagree.
          // A model is never asked to do what it cannot: an eyeless model asked
          // to read a picture would take an F for the question, not the answer.
          if (kind !== 'chat') {
            if (kind === 'reading' && !canReadImages(row ?? { displayName: model })) {
              await answer({ started: false, error: `${model} cannot read pictures, so there is nothing to measure.` });
              return;
            }
            if (kind === 'listening' && !canHearAudio(row ?? { displayName: model })) {
              await answer({ started: false, error: `${model} cannot listen to audio, so there is nothing to measure.` });
              return;
            }
            // One test at a time. These share the graphics card, the run
            // status and the Stop flag with every other run, so a second one
            // started while the first is going measures the contention and
            // leaves two runs writing over each other's progress.
            if (gpuBusy || skillRunStatus.phase === 'running') {
              await answer({ started: false, error: 'RigMatch is already running a test. This can start when that one finishes.' });
              return;
            }
            await answer({ started: true, message: `Testing ${model} in RigMatch.` });
            void runSkillTestsAfterRun([model], SKILL_FOR_TEST[kind]).catch(reportSkillRunFailure);
            return;
          }
          // Not "Testing …": this one opens the resource warning and waits for
          // a person. Chat said a run had begun while RigMatch sat on a dialog
          // nobody had looked at yet.
          await answer({ started: true, message: `RigMatch has ${model} ready — confirm the run there and it starts.` });
          requestBenchmarkForModel(model);
        } catch (error) {
          await answer({ started: false, error: getErrorMessage(error) });
        }
      })();
    });
  }, [
    chatVideoEntry, chatAudioEntry, chatImageGeneration.checkpoint, renderActivity, pictureJudge, pictureJudged,
    ollama, audioListener, videoMachine, labResults, balances.video, balances.audio, modelRows, selectedHost,
    installedModelNames, requestBenchmarkForModel, runPictureTest,
    runSkillTestsAfterRun, reportSkillRunFailure, gpuBusy, skillRunStatus.phase,
  ]);

  // One improve pass: hand the model its previous attempt (plus an optional user
  // hint), stream the rebuild into the live view, and return the new result — or
  // null if the pass errored or produced no usable app. Shared by the single
  // "Try again" retry and the auto-improve loop.
  const runImprovePass = useCallback(async (
    model: string,
    previousHtml: string,
    hint: string | undefined,
    label: string,
    reviewNote?: string,
  ): Promise<{ result: AdvancedLabResult; html: string } | null> => {
    const retryPrompt = buildAppBuilderRetryPrompt(previousHtml, hint, reviewNote);
    const streamId = `retry-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
    activeSkillStreamIdRef.current = streamId;
    setSkillRunStatus({ phase: 'running', label, completed: 0, total: 1 });
    setLiveBuildOpen(true);
    setLiveBuild({ model, kind: 'app', text: '', done: false });
    const unsubscribe = agentArcadeApi.onAdvancedGenerateProgress?.((payload) => {
      if (payload.streamId !== streamId) return;
      setLiveBuild({ model: payload.model ?? model, kind: 'app', text: payload.text, done: payload.done, error: payload.error });
    });
    setImproveCounts((current) => ({ ...current, [model]: (current[model] ?? 0) + 1 }));
    let result: AdvancedLabResult;
    try {
      // Break out of the fixed benchmark seed so a pass never regenerates the
      // exact same output, but keep temperature moderate — improve passes refine
      // the existing code, they shouldn't re-roll it wildly.
      const retryOptions = { seed: Math.floor(Math.random() * 1_000_000_000), temperature: 0.4 };
      const retryJudge = skillJudgeFor(model) ?? undefined;
      result = await runAdvancedAppBuilderChallenge(model, labBaseUrl(model), retryPrompt, streamId, retryOptions, retryJudge);
    } catch (error) {
      setActivity(`Improve pass failed: ${getErrorMessage(error)}.`);
      return null;
    } finally {
      unsubscribe?.();
      activeSkillStreamIdRef.current = null;
    }
    if (result.error) {
      setActivity(`Improve pass failed: ${result.error}.`);
      return null;
    }
    const html = extractHtmlDocument(result.response);
    if (!html) {
      setActivity(`${model}'s new attempt didn't return a usable app.`);
      return null;
    }
    return { result, html };
  }, [labBaseUrl, skillJudgeFor]);

  // "Second chance" for an App Builder result: one improve pass, optionally
  // steered by a user hint. Restores the previous result if the pass fails, so
  // the user is never left staring at an empty screen.
  const retryAppBuilder = useCallback(async (previousDemo: DemoArtifact, hint?: string) => {
    const { model, html: previousHtml } = previousDemo;
    if (!previousHtml) return;
    setDemoPopup(null);
    setActivity(`Giving ${model} a second chance at the app${hint ? ' with your hint' : ''}...`);
    // If a judge already diagnosed this attempt, hand its finding to the model
    // alongside any user hint — targeted feedback beats "something is wrong".
    const storedReview = extractJudgedProblem(readAdvancedLabResults()[model]?.checks);
    const pass = await runImprovePass(model, previousHtml, hint, `Second chance — ${model}`, storedReview);
    setLiveBuild(null);
    setSkillRunStatus({ phase: 'complete', label: 'Second chance finished', completed: 1, total: 1 });
    if (!pass) {
      setDemoPopup([previousDemo]);
      return;
    }
    writeAdvancedLabResults({ ...readAdvancedLabResults(), [model]: pass.result });
    setDemoPopup([{ model, kind: 'app', html: pass.html, judged: wasJudged(pass.result), grade: pass.result.grade, score: pass.result.score }]);
    setActivity(`${model}'s new attempt scored ${pass.result.score} (${pass.result.grade}).`);
  }, [runImprovePass]);

  // Auto-improve: run up to N improve passes back to back, each feeding the
  // latest code forward, and keep the BEST attempt: a judged score beats an
  // unjudged one, then the higher score wins (replacesBestAttempt). Stops early on a strong score or when
  // the user hits Stop. Always ends showing something — the best attempt so far.
  const autoImproveAppBuilder = useCallback(async (previousDemo: DemoArtifact, times: number) => {
    const { model, html: startHtml } = previousDemo;
    if (!startHtml) return;
    const total = Math.max(1, Math.min(10, Math.round(times)));
    // A judge is CONFIGURED — used only for the closing tip. The early-stop below
    // checks whether each pass was ACTUALLY judged (a configured judge can still
    // fail on a pass), so a structural 100 can never end the loop.
    const judgeConfigured = Boolean(skillTestJudge);
    setDemoPopup(null);
    stopSkillRef.current = false;
    let best = previousDemo;
    let latestHtml = startHtml;
    let completed = 0;
    // Each pass refines the latest code, steered by what the judge found wrong
    // with it — a build → review → fix loop, not independent re-rolls. Seed the
    // first pass with the stored diagnosis of the attempt being improved.
    let reviewNote = extractJudgedProblem(readAdvancedLabResults()[model]?.checks);
    for (let pass = 1; pass <= total; pass += 1) {
      if (stopSkillRef.current) break;
      setActivity(`Auto-improve pass ${pass} of ${total} for ${model}...`);
      const attempt = await runImprovePass(model, latestHtml, undefined, `Auto-improve ${pass}/${total} — ${model}`, reviewNote);
      if (!attempt) break;
      completed += 1;
      latestHtml = attempt.html;
      reviewNote = extractJudgedProblem(attempt.result.checks);
      const passJudged = wasJudged(attempt.result);
      const candidate: DemoArtifact = { model, kind: 'app', html: attempt.html, judged: passJudged, grade: attempt.result.grade, score: attempt.result.score };
      if (replacesBestAttempt(candidate, best)) {
        best = candidate;
        writeAdvancedLabResults({ ...readAdvancedLabResults(), [model]: attempt.result });
      }
      // A strong score only ends the loop when the JUDGE actually verified this
      // pass — a structural 100 (or a pass where the judge failed) can't. This is
      // what made ×3 quit after one pass when the structural score read 100.
      if (passJudged && (attempt.result.score ?? 0) >= 85) break;
    }
    setLiveBuild(null);
    setSkillRunStatus({ phase: 'complete', label: 'Auto-improve finished', completed: 1, total: 1 });
    setDemoPopup([best]);
    setActivity(completed > 0
      ? `Auto-improve finished after ${completed} pass${completed === 1 ? '' : 'es'} — best attempt scored ${best.score} (${best.grade}).${judgeConfigured ? '' : ' Tip: turn on Judge grading so auto-improve can tell which attempt actually works.'}`
      : 'Auto-improve could not complete a pass — showing the previous attempt.');
  }, [runImprovePass, skillTestJudge]);

  useEffect(() => {
    if (!pendingRunMode) { setPendingGpuContention(null); setPendingGpuChecking(true); return; }
    let canceled = false;
    void agentArcadeApi.getGpuContention()
      .then((result) => { if (!canceled) setPendingGpuContention(result); })
      // A failed probe means the same thing as "could not check", which the
      // assessment already reports as `unknown` — so stay silent rather than
      // surfacing an error the user cannot act on.
      .catch(() => undefined)
      .finally(() => { if (!canceled) setPendingGpuChecking(false); });
    return () => { canceled = true; };
  }, [pendingRunMode]);

  /**
   * Simple Mode's show, once its sheet is confirmed. The round decides what
   * runs: questions, questions and then an app, or a skill test alone.
   */
  const startSimpleShow = useCallback(() => {
    // A show is running: Start leaves it alone (see runListTest). Clearing the
    // state below would cut the running show's results out of its own round.
    if (showRunning) {
      tellUser(SHOW_ALREADY_RUNNING);
      return;
    }
    // Clear the last round's ending before starting this one: the wizard
    // releases its Compare step when the run it is watching goes from running
    // to finished, and a 'complete' left over from the previous show is
    // finished the instant this one begins.
    setSkillRunStatus({ phase: 'idle', label: '', completed: 0, total: 0 });
    setSimpleShowStartedAt(new Date().toISOString());
    if (wizardRound === 'chat') { void runListTest(); return; }
    // The models picked for the show, in the order they were picked.
    const models = shortlistedRows.filter((row) => row.installed).map((row) => row.displayName);
    if (wizardRound === 'code') {
      // A coding buddy is asked and then made to build: the questions measure
      // how it answers, the app measures whether what it writes runs. Either
      // alone crowns a model on half the job.
      // Stop must stop the builds too, not only the questions before them.
      // Only after questions that finished: a round where every model failed
      // or the show stopped went on to build apps anyway.
      void runListTest()
        .then((finished) => (finished && !stopRunRef.current ? runSkillTestsAfterRun(models, 'app-builder') : undefined))
        .catch(reportSkillRunFailure);
      return;
    }
    void runSkillTestsAfterRun(models, wizardSkill as 'app-builder' | 'vision' | 'listening').catch(reportSkillRunFailure);
  }, [reportSkillRunFailure, runListTest, runSkillTestsAfterRun, shortlistedRows, showRunning, tellUser, wizardRound, wizardSkill]);

  const closeRunSheet = useCallback(() => {
    setPendingRunMode(null);
    setPendingSingleModel(null);
    setSheetQuick(false);
    setSheetEditing(false);
    setSheetSimple(false);
    simpleBeginRef.current = null;
  }, []);

  const confirmPendingRun = useCallback(({ skipQuickSheet, skillsOnly }: { skipQuickSheet: boolean; skillsOnly: boolean }) => {
    const mode = pendingRunMode;
    const model = pendingSingleModel;
    const quick = sheetQuick;
    const simple = sheetSimple;
    const beginSimple = simpleBeginRef.current;
    const skillModels = mode === 'single'
      ? [model ?? selectedModel].filter(Boolean)
      : shortlistedRows.filter((row) => row.installed).slice(0, 5).map((row) => row.displayName);
    // Captured before the sheet closes: every result from this run carries the
    // contention that was measured when the user chose to start it.
    runGpuContentionRef.current = pendingGpuContention?.level;
    // And where the fader stood when they chose to start.
    runBalanceRef.current = simple ? wizardBalance : balances[runChannel];
    closeRunSheet();

    if (simple) {
      startSimpleShow();
      beginSimple?.();
      return;
    }

    if (quick) {
      if (skipQuickSheet) {
        try { localStorage.setItem(QUICK_CHECK_WARNING_KEY, 'off'); } catch { /* storage unavailable */ }
      }
      if (mode === 'single') void startBenchmark(model, QUICK_CHECK_QUESTIONS);
      else void runListTest(QUICK_CHECK_QUESTIONS);
      return;
    }

    // Skill tests only: the sheet worked out whether any were picked that this
    // lineup can do, and an image-only lineup always lands here.
    if (skillsOnly) {
      setActivity('Running the skill tests only; the questions were skipped.');
      void runSkillTestsAfterRun(skillModels).catch(reportSkillRunFailure);
      return;
    }

    if (mode === 'single') {
      stopRunRef.current = false;
      void startBenchmark(model)
        .then(() => (stopRunRef.current ? undefined : runSkillTestsAfterRun(skillModels)))
        .catch(reportSkillRunFailure);
      return;
    }

    if (mode === 'speed-date') {
      void runListTest()
        .then(() => (stopRunRef.current ? undefined : runSkillTestsAfterRun(skillModels)))
        .catch(reportSkillRunFailure);
    }
  }, [balances, closeRunSheet, pendingGpuContention, pendingRunMode, pendingSingleModel, runChannel, runListTest, runSkillTestsAfterRun, selectedModel, sheetQuick, sheetSimple, shortlistedRows, startBenchmark, startSimpleShow, reportSkillRunFailure, wizardBalance]);

  const cancelPendingRun = useCallback(() => {
    closeRunSheet();
    setActivity('Canceled before anything ran.');
  }, [closeRunSheet]);


  // Launch scan: reads this machine, reuses the cached catalog. Not user-initiated,
  // so it performs no version lookups.
  useEffect(() => {
    void runRigRefresh({ userInitiated: false });
  }, [runRigRefresh]);

  // Auto-reconnect: poll every 15s while Ollama is offline so the app self-heals
  // once the user installs or starts Ollama without needing to click "Check Local".
  //
  // This polls ONLY the local provider status. It used to call the full rig
  // refresh, which forced a live ollama.com catalog sync — roughly sixty requests
  // every fifteen seconds, indefinitely, in the exact state a brand-new user
  // starts in. Once Ollama appears, one full refresh runs and the poll stops.
  useEffect(() => {
    if (!isDesktopRuntime) return;
    if (ollama.ready) return;
    const id = setInterval(() => {
      void (async () => {
        try {
          const status = await agentArcadeApi.getOllamaStatus();
          setOllama(status);
          if (status.ready) void runRigRefresh({ userInitiated: false });
        } catch {
          // Offline is the expected case on this path — keep polling quietly.
        }
      })();
    }, 15_000);
    return () => clearInterval(id);
  }, [ollama.ready, runRigRefresh]);

  // The same for LM Studio, which was only looked for at launch and on Check
  // Local: start it after RigMatch and its models never appeared. One local
  // request per 15 s, and none once it answers.
  useEffect(() => {
    if (!isDesktopRuntime) return;
    if (lmStudio.ready) return;
    const id = setInterval(() => {
      void (async () => {
        try {
          const status = await agentArcadeApi.getLmStudioStatus();
          // A server that wants a token is running: say so on My PC.
          if (!status.ready && !/API token/.test(status.error ?? '')) return;
          setLmStudio(status);
          if (!status.ready) return;
          // Only LM Studio's own entry. A full refresh here replaced the host
          // list (dropping LAN hosts), reset the selected host and rewrote the
          // activity line, in the middle of whatever show was running.
          setHosts((current) => current.some((host) => host.id === LM_STUDIO_HOST_ID)
            ? current
            : [...current, lmStudioHostFor(status, system.hostname)]);
        } catch {
          // Not running is the usual answer here.
        }
      })();
    }, 15_000);
    return () => clearInterval(id);
  }, [lmStudio.ready, system.hostname]);

  // While a test is running, poll just the (cheap) system profile every ~1.6s so
  // the live-stage meters actually move. refreshRig is too heavy to poll — it
  // also re-scrapes the Ollama catalog.
  useEffect(() => {
    if (!isDesktopRuntime) return;
    if (runProgress?.phase !== 'running') return;
    let canceled = false;
    const id = setInterval(() => {
      void agentArcadeApi.getSystemProfile()
        .then((profile) => { if (!canceled) setSystem(profile); })
        .catch(() => { /* ignore transient poll errors */ });
    }, 1600);
    return () => { canceled = true; clearInterval(id); };
  }, [runProgress?.phase]);

  useEffect(() => {
    writeLocalJson(TEST_SUITE_STORAGE_KEY, benchmarkQuestions);
  }, [benchmarkQuestions]);

  useEffect(() => {
    writeLocal(THEME_STORAGE_KEY, themeId);
  }, [themeId]);

  useEffect(() => {
    writeLocalJson(BALANCE_STORAGE_KEY, balances);
  }, [balances]);

  /**
   * Saved through the same fallback ladder the history uses. Transcripts are
   * the bulky part, so when the browser refuses the write the answers go before
   * the reports do — a list that says "the answers were not kept" is still the
   * list the reader came for.
   */
  useEffect(() => {
    if (runReports.length === 0) return;
    const written = writeLocalJsonWithFallback(RUN_REPORTS_STORAGE_KEY, reportStorageCandidates(runReports));
    noteSaveOutcome('reports', reportSaveNote(written), written < 0);
  }, [runReports, noteSaveOutcome]);

  // Every change to the timeline is written here, the one place that can say
  // when storage refused it. writeRunHistory kept the newest 50 runs when the
  // full write failed and told nobody: up to 150 runs and their trends were
  // gone at the next launch (bug scan 2026-12-15, finding 26).
  useEffect(() => {
    if (!isDesktopRuntime) return;
    const written = writeRunHistory(runHistory);
    noteSaveOutcome('timeline', runHistorySaveNote(written), written !== null && written.saved < 0);
  }, [runHistory, noteSaveOutcome]);

  useEffect(() => {
    writeLocal(UI_MODE_STORAGE_KEY, uiMode);
  }, [uiMode]);

  useEffect(() => {
    writeLocalJson(CLEARED_TOP_MATCHES_STORAGE_KEY, [...clearedTopMatches]);
  }, [clearedTopMatches]);

  useEffect(() => {
    // Drop attached image data URLs before persisting — they can be large and
    // would quickly blow the localStorage quota. Transcript text still saves.
    const chatForSave: Record<string, ChatMessage[]> = {};
    for (const [model, msgs] of Object.entries(chatMessagesByModel)) {
      chatForSave[model] = msgs.some((m) => m.images?.length)
        ? msgs.map((m) => (m.images?.length ? { ...m, images: undefined } : m))
        : msgs;
    }
    const history: PersistedHistory = {
      // The empty stand-in shown after clearing is not a result to keep.
      benchmark: benchmark && isPlaceholderBenchmark(benchmark) ? null : benchmark,
      benchmarkByModel,
      listTestResult,
      // The measurement, not the current view of it.
      modelScores: savedModelScores,
      chatMessagesByModel: chatForSave,
      selectedModel,
      savedAt: new Date().toISOString(),
    };
    // This is the write that fills the quota — it carries every prompt and full
    // response for every tested model. An uncaught throw here kills the render,
    // and once the quota is full every other write fails too. Degrade instead:
    // shed chat, then answer text, keeping scores to the last.
    const written = writeLocalJsonWithFallback(HISTORY_STORAGE_KEY, [
      () => history,
      () => dropChat(history),
      () => dropTranscripts(dropChat(history)),
      () => ({ ...dropChat(history), benchmarkByModel: {}, benchmark: null }),
    ]);
    const note = historySaveNote(written);
    if (written < 0) {
      // Once until a save lands again, not at every change of state.
      if (!historySaveFailedRef.current && note) tellUser(note);
      historySaveFailedRef.current = true;
    } else {
      historySaveFailedRef.current = false;
      if (note) setActivity(note);
    }
  }, [benchmark, benchmarkByModel, chatMessagesByModel, listTestResult, savedModelScores, selectedModel, tellUser]);

  useEffect(() => {
    if (!isDesktopRuntime) return;
    // Capabilities ride along with the scores.
    //
    // RigMatch Chat lists models by name and score and says nothing about what
    // any of them can do, so "which of these could read a picture?" has no
    // answer on screen. Ollama reports this per model and RigMatch already
    // reads it; the companion polls this bridge every fifteen seconds anyway,
    // so sending it costs nothing and saves the companion asking Ollama itself.
    const capabilities: Record<string, string[]> = {};
    for (const row of modelRows) {
      if (!row.installed) continue;
      const able: string[] = [];
      if (canGenerateText(row)) able.push('text');
      if (canReadImages(row)) able.push('vision');
      if (canHearAudio(row)) able.push('audio');
      if (able.length) capabilities[row.displayName] = able;
    }
    // Which checkpoint a picture would actually be made with, and whether one
    // is there at all.
    //
    // The companion's panel could say picture-making was not a model, but not
    // what it *was*. Someone with SDXL Turbo installed looked for it in the
    // model list, did not find it, and reasonably concluded the companion could
    // not see it — when in truth the companion had never been told. Pressing
    // Make image was a leap of faith either way: ComfyUI answering is not the
    // same as ComfyUI being able to draw.
    const imageMaker = {
      ready: chatImageGeneration.available,
      checkpoint: chatImageGeneration.checkpoint ?? null,
    };

    void agentArcadeApi.syncScores({
      scores: modelScores,
      chosen: selectedModel,
      capabilities,
      imageMaker,
      // Every model a clip or a sound could be made with, tested first, with how
      // long a clip should take here. The first is what Chat uses unless you pick.
      videoMaker: {
        ready: chatVideoChoices.length > 0,
        model: chatVideoChoices[0]?.name ?? null,
        seconds: chatVideoChoices[0]?.seconds ?? null,
        choices: chatVideoChoices,
      },
      audioMaker: {
        ready: chatAudioChoices.length > 0,
        model: chatAudioChoices[0]?.name ?? null,
        choices: chatAudioChoices,
      },
      // The model each chat choice opens on.
      picks: chatModelPicks,
    } as Record<string, unknown>);
  }, [modelScores, selectedModel, modelRows, chatImageGeneration, chatVideoChoices, chatAudioChoices, chatModelPicks]);

  useEffect(() => {
    if (!agentArcadeApi.onBenchmarkProgress) return undefined;

    return agentArcadeApi.onBenchmarkProgress((update) => {
      setRunProgress((current) => {
        if (!current || current.progressId !== update.id || current.phase !== 'running') return current;

        const promptTotal = update.promptTotal || current.questionTotal || benchmarkPromptPlan.length;
        const completedQuestions = update.phase === 'prompt-complete'
          ? Math.min(promptTotal, update.promptIndex + 1)
          : current.completedQuestions ?? 0;
        const runTotal = update.runTotal ?? current.questionRunTotal ?? 1;
        const runIndex = update.runIndex ?? 0;
        const promptFraction = update.phase === 'prompt-complete'
          ? 1
          : update.phase === 'prompt-run'
            ? Math.min(0.9, 0.15 + (runIndex / Math.max(1, runTotal)) * 0.75)
            : update.phase === 'prompt-start'
              ? 0.1
              // After the first timed run (0.15), before the rest: the bar must
              // not step back while the judge marks the answer.
              : update.phase === 'judging'
                ? 0.2
                : 0;
        const currentPromptProgress = promptTotal > 0
          ? Math.min(1, (update.promptIndex + promptFraction) / promptTotal)
          : 0;
        const percent = current.mode === 'speed-date' && current.total > 0
          ? Math.min(99, Math.round(((current.completed + currentPromptProgress) / current.total) * 100))
          : Math.min(96, Math.round(currentPromptProgress * 100));
        const questionKey = update.promptId ?? String(update.promptIndex);

        return {
          ...current,
          percent,
          questionIndex: Math.min(Math.max(0, update.promptIndex), Math.max(0, promptTotal - 1)),
          questionTotal: promptTotal,
          questionLabel: update.promptLabel ?? current.questionLabel,
          // Carried alongside the label, and kept in step with it: a stale type
          // over a fresh label is how a caption ends up describing the previous
          // question, which is the failure this field exists to prevent.
          questionType: update.promptType ?? (update.promptLabel ? undefined : current.questionType),
          questionPrompt: update.prompt ?? current.questionPrompt,
          questionPhase: update.phase,
          questionJudge: update.phase === 'judging' ? update.judge : undefined,
          questionRunIndex: typeof update.runIndex === 'number' ? update.runIndex : current.questionRunIndex,
          questionRunTotal: update.runTotal ?? current.questionRunTotal,
          completedQuestions,
          message: update.message ?? current.message,
          questionScores: typeof update.sobrietyScore === 'number'
            ? { ...(current.questionScores ?? {}), [questionKey]: update.sobrietyScore }
            : current.questionScores,
        };
      });
    });
  }, [benchmarkPromptPlan.length]);

  // Mirror the main process's authoritative benchmark state so a run is always
  // visible in the UI — even after a renderer reload or a non-UI trigger.
  useEffect(() => {
    if (!agentArcadeApi.getActiveBenchmark) return undefined;
    let canceled = false;
    const apply = (status: BenchmarkStatus | undefined) => {
      if (!canceled) setExternalBenchmark(status?.running ? status : null);
    };
    agentArcadeApi.getActiveBenchmark().then(apply).catch(() => {});
    const off = agentArcadeApi.onBenchmarkStatus?.(apply);
    return () => { canceled = true; off?.(); };
  }, []);

  useEffect(() => {
    if (!agentArcadeApi.onPullProgress) return undefined;

    return agentArcadeApi.onPullProgress((update) => {
      setPullProgressByModel((current) => ({
        ...current,
        [update.model]: {
          ...(current[update.model] ?? {}),
          ...update,
        },
      }));
    });
  }, []);

  useEffect(() => {
    // Not while the Video Lab's own download runs: two file streams would
    // share one Stop, and it would reach only the newer.
    if (queuedRows.length > 0 && !isPullingModels && !isPullPaused && ollama.ready && !labDownloadName) {
      void pullQueuedModels();
    }
  }, [isPullPaused, isPullingModels, ollama.ready, pullQueuedModels, queuedRows.length, labDownloadName]);

  /**
   * The winner's jingle belongs to a result, not to a re-ranking.
   *
   * It fired on any rise in the Top Match's score, and the Balance fader
   * re-ranks what has already been measured: dragging it from speed towards
   * accuracy handed the crown to a different model every few notches, and the
   * app sang each time. Nothing was being measured; the same numbers were
   * being sorted differently. So the jingle now needs a run behind it — during
   * one, or in the moments after it, while the scores settle.
   */
  const runActiveAtRef = useRef(0);
  useEffect(() => {
    if (isBenchmarking || isListTesting) runActiveAtRef.current = Date.now();
  }, [isBenchmarking, isListTesting]);

  const prevTopScoreRef = useRef<number | null>(null);
  useEffect(() => {
    const score = topRigPick?.score?.total ?? null;
    const prev = prevTopScoreRef.current;
    if (score !== null && score !== prev) {
      // Not in a blind show: a fanfare as a contestant finishes is its score.
      // Nor for answers too weak to call a Match (QUALITY_FLOOR).
      if (prev !== null && score > prev && (topRigPick?.score?.sobriety ?? 0) >= QUALITY_FLOOR && !blindMasking && Date.now() - runActiveAtRef.current < 10_000) {
        playJingle('new-winner');
      }
      prevTopScoreRef.current = score;
    }
  }, [topRigPick?.score?.total, topRigPick?.score?.sobriety, blindMasking]);

  const visibleNavItems = useMemo(() => {
    const hasScores = scoredModelCount > 0;
    if (uiMode === 'advanced') {
      return navItems.filter((item) => item.id !== 'agent' || hasScores);
    }
    return SIMPLE_NAV_ORDER
      .map((id) => NAV_ITEM_BY_ID.get(id))
      .filter((item): item is NavItem => Boolean(item))
      .filter((item) => item.id !== 'history' || hasScores)
      .filter((item) => item.id !== 'agent' || hasScores);
  }, [scoredModelCount, uiMode]);
  // The Speed Dating lineup means nothing on a channel Speed Dating cannot test.
  // Not while the live show is up: during a run the only thing to do is Stop.
  const showGlobalLineup = uiMode === 'advanced' && LINEUP_STRIP_SCREENS.includes(activeNavId) && !comparedWorkbench
    && runProgress?.phase !== 'running';

  useEffect(() => {
    if (visibleNavItems.some((item) => item.id === activeNavId)) return;
    setActiveNavId(uiMode === 'advanced' ? 'models' : 'lan');
  }, [activeNavId, uiMode, visibleNavItems]);

  // ---- The top bar and the load strip (the redesign's shell) ----
  const activeTab = tabForView(activeNavId, workbench);
  /** Results has the Tests column beside it; a test chosen there takes the screen's place. */
  const resultsSplit = uiMode === 'advanced' && activeTab === 'results';
  const showingTest = resultsSplit && selectedTest !== null;
  const selectTab = useCallback((id: string) => {
    const view = viewForTab(id as TopTabId, workbench);
    if (view.workbench) chooseWorkbench(view.workbench);
    selectNav(view.nav);
  }, [workbench, chooseWorkbench, selectNav]);
  // Simple Mode's step tracker is the wizard's; it renders into the bar.
  const [trackerSlot, setTrackerSlot] = useState<HTMLDivElement | null>(null);
  const rigChecked = Boolean(system.cpu.brand || system.gpu.model);
  const connections: { ollama: ConnectionState; comfy: ConnectionState; lmStudio?: ConnectionState } = {
    // Each service says its own state. Ollama used to light up green when only
    // LM Studio answered, which said Ollama was running when it was not. With
    // LM Studio carrying the tests, a stopped Ollama is grey, not red: nothing
    // is broken.
    ollama: ollama.ready ? 'ok' : isScanningRig ? 'testing' : lmStudio.ready ? 'off' : rigChecked ? 'down' : 'untested',
    lmStudio: lmStudio.ready ? 'ok' : undefined,
    comfy: comfyConnection({ checked: comfyChecked, reachable: comfyReachable, folder: comfySettings.folder, known: comfyKnown }),
  };
  // The pill names ComfyUI, and My PC's ComfyUI row is where its dot is explained.
  const [focusComfy, setFocusComfy] = useState(false);
  const clearComfyFocus = useCallback(() => setFocusComfy(false), []);
  const openConnections = useCallback(() => {
    if (uiMode === 'beginner') { setCameFromSimple(true); selectUiMode('advanced'); }
    selectNav('lan');
    // The rows live on Overview. Left on Logs, the pill opened the log, and the
    // focus waited to scroll a later Overview visit unasked.
    setMyPcView('overview');
    setFocusComfy(true);
  }, [uiMode, selectUiMode, selectNav]);
  const openComfySettings = useCallback(() => {
    setSettingsSectionRequest({ id: 'generation', at: Date.now() });
    selectNav('settings');
  }, [selectNav]);
  const openChatApp = useCallback(async () => {
    if (isDesktopRuntime) {
      const result = await agentArcadeApi.openChatApp();
      const problem = companionLaunchMessage(result, import.meta.env.DEV);
      if (problem) {
        // The chat built into RigMatch, as "Chat with" falls back to. This
        // button explained the failure and left no chat open at all.
        setChatOpen(true);
        alert(`${problem}\n\nRigMatch's own chat is open in the meantime.`);
      }
      // Its own window, already open: nothing here moves, so say where it is.
      else if (result.reason === 'already running') tellUser('RigMatch Chat is already open, in its own window.');
    } else {
      setChatOpen(true);
    }
  }, [setChatOpen, tellUser]);
  // The reveal's "See the results": Results, with the pick just saved in view.
  // It used to close on Comparison, though the reveal had just said the pick
  // was on Results. A Lab channel's Results has no Your taste, so Reads
  // images opens chat's, as the Top Match chip does.
  const closeBlindReveal = useCallback(() => {
    endBlindShow();
    if (workbenchInfo.id === 'reading') chooseWorkbench('chat');
    selectNav('history');
    requestTasteFocus();
  }, [endBlindShow, workbenchInfo.id, chooseWorkbench, selectNav]);
  // What is running, for the load strip. A render and a run can overlap; the
  // render is what holds the graphics card, so it is the one shown.
  const runningLine = renderActivity ? (
    <>
      <i className="running-dot" aria-hidden="true" />
      <button type="button" className="running-open" onClick={() => openRender(renderActivity)} title="Open the screen that shows it">
        {renderLabel(renderActivity)} · {renderActivity.model ?? 'ComfyUI'}
        {renderActivity.step ? ` · ${renderActivity.step.index + 1} of ${renderActivity.step.total}` : ''}
      </button>
      {renderActivity.startedAt !== null && <Elapsed since={renderActivity.startedAt} />}
      <button type="button" className="running-stop" onClick={renderActivity.stop}>Stop</button>
    </>
  ) : runProgress?.phase === 'running' ? (
    <>
      <i className="running-dot" aria-hidden="true" />
      <button type="button" className="running-open" onClick={() => (uiMode === 'advanced' ? selectNav('speedDate') : undefined)}>
        Running {runProgress.label}{showProgress?.currentModel ? ` · ${showProgress.currentModel}` : ''}
      </button>
    </>
  ) : skillRunStatus.phase === 'running' ? (
    <>
      <i className="running-dot" aria-hidden="true" />
      <span>Running {skillRunStatus.label}</span>
    </>
  ) : rigScoreRunning ? (
    // The speed test on My PC, from any screen: it holds the card, so the
    // run buttons elsewhere are off while it goes, and this says why.
    <>
      <i className="running-dot" aria-hidden="true" />
      <button type="button" className="running-open" onClick={() => { if (uiMode === 'advanced') { selectNav('lan'); setMyPcView('speed'); } }}>
        {rigSession.endurance ? 'Running the context check' : rigSession.pal ? 'Running the pal check' : 'Running the speed test'}
      </button>
      <button type="button" className="running-stop" onClick={rigScoreSession.stop}>Stop</button>
    </>
  ) : externalBenchmark?.running ? (
    // A test this window didn't start: RigMatch Chat, a script, or one still
    // going from before a reload. It floated over the top bar as "Benchmark
    // running", and clicking it did nothing; there is no screen to open for
    // it, so it is text here, with the one thing a person can do about it.
    <>
      <i className="running-dot" aria-hidden="true" />
      {/* Where it came from is said aloud too: a title reaches only a mouse.
          Not "RigMatch Chat": Chat's tests run in this window, on its own line. */}
      <span title="Started outside this window: by a script, or before the window reloaded">
        {formatRunningTest(externalBenchmark)}
        <span className="sr-only"> (started outside this window)</span>
      </span>
      {externalBenchmark.progressId && (
        <button
          type="button"
          className="running-stop"
          disabled={stoppingTestId === externalBenchmark.progressId}
          onClick={() => {
            const id = externalBenchmark.progressId!;
            setStoppingTestId(id);
            void agentArcadeApi.cancelBenchmark?.(id).catch(() => setStoppingTestId(null));
          }}
        >
          {stoppingTestId === externalBenchmark.progressId ? 'Stopping' : 'Stop'}
        </button>
      )}
    </>
  ) : isPullingModels && pullingModel ? (
    <>
      <i className="running-dot" aria-hidden="true" />
      <span>Downloading {pullingModel}</span>
    </>
  ) : null;
  // The load strip is always on screen, so it reads the computer every few
  // seconds even with nothing running (a run polls faster, above). Only while
  // the window is visible: a hidden RigMatch has nobody to show it to.
  useEffect(() => {
    if (!isDesktopRuntime) return undefined;
    if (runProgress?.phase === 'running') return undefined;
    let canceled = false;
    const id = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      void agentArcadeApi.getSystemProfile()
        .then((profile) => { if (!canceled) setSystem(profile); })
        .catch(() => { /* ignore transient poll errors */ });
    }, 5000);
    return () => { canceled = true; clearInterval(id); };
  }, [runProgress?.phase]);

  // Offered wherever answers are shown, except in a blind show before its
  // reveal (the names stay hidden) and in the browser preview (no models).
  const answerRetest = useMemo<AnswerRetest | null>(() => (blindMasking || !agentArcadeApi.retestBenchmarkPrompt ? null : {
    retest: (result, promptId) => { void retestAnswer(result, promptId); },
    retesting,
    stop: () => {
      const progressId = activeBenchmarkProgressIdRef.current;
      if (progressId) void agentArcadeApi.cancelBenchmark?.(progressId);
    },
  }), [blindMasking, retestAnswer, retesting]);

  return (
    <BlindShowContext.Provider value={blindMasking}>
    <AnswerRetestContext.Provider value={answerRetest}>
    <div
      className={`app-shell ${showGlobalLineup ? 'has-global-lineup' : 'no-global-lineup'}${!isDesktopRuntime ? ' has-demo-banner' : ''}`}
      data-theme={themeId}
      data-ui-mode={uiMode}
    >
      {/* Browser demo only: sample scores are pre-filled so the UI can be explored
          without Ollama. Say so loudly — a visitor who mistakes sample numbers for
          real measurements has every reason to distrust the whole tool. */}
      {!isDesktopRuntime && (
        <div className="demo-data-banner" role="status">
          <Lightbulb aria-hidden="true" />
          <span>
            <strong>Interactive demo — these scores are sample data.</strong>{' '}
            Nothing is being benchmarked here. Download the app to test your own models on your own hardware.
          </span>
          <a
            className="mini-button"
            href="https://github.com/DaveEuson/RigMatch/releases/latest"
            target="_blank"
            rel="noopener noreferrer"
          >
            Get RigMatch
          </a>
        </div>
      )}
      {/* A blind show's pick counts as busy: a badge for testing a model would name it. */}
      <AchievementCues busy={isBenchmarking || isListTesting || Boolean(blindMasking)} />
      {showModeSplash && (
        <WelcomeOverlay
          vramGb={system.gpu.vramGb || 0}
          onFinish={({ goals, advanced }) => {
            chooseInterfaceMode(advanced ? 'advanced' : 'beginner', goals);
            // The old guide's flag: anyone welcomed has had the tour it replaced.
            writeLocal(TUTORIAL_STORAGE_KEY, 'seen');
          }}
        />
      )}
      {welcomeReplay && (
        <WelcomeOverlay
          vramGb={system.gpu.vramGb || 0}
          initialGoal={selectedGoals[0]}
          replay
          onClose={() => setWelcomeReplay(false)}
          onFinish={({ goals, advanced }) => {
            setWelcomeReplay(false);
            saveGoalsFromSettings(goalsAfterWelcome(selectedGoals, goals));
            // "Let's go" keeps the mode; only the Advanced door changes it. It
            // switched an Advanced user to Simple.
            if (advanced) selectUiMode('advanced');
            else if (uiMode === 'beginner') setWizardStep('setup');
          }}
        />
      )}
      {/* Upgraded from a version without goals: ask the new question, leave
          the mode they already chose alone. */}
      {showGoalsIntro && (
        <FirstRunSplash
          vramGb={system.gpu.vramGb || 0}
          initialGoals={selectedGoals}
          // After Clear all data the question comes back too, and "New in this
          // version… your saved scores are untouched" was false twice over.
          isUpgrade={scoredModelCount > 0}
          onSaveGoals={saveGoalsFromIntro}
          onCancel={dismissGoalsIntro}
        />
      )}
      {!showModeSplash && showGoalsEditor && (
        <FirstRunSplash
          vramGb={system.gpu.vramGb || 0}
          initialGoals={selectedGoals}
          onSaveGoals={saveGoalsFromSettings}
          onCancel={() => setShowGoalsEditor(false)}
        />
      )}
      <TopBar
        uiMode={uiMode}
        onUiModeChange={selectUiMode}
        tabs={uiMode === 'advanced' ? TOP_TABS.map((tab) => ({ ...tab, count: tab.id === 'whatsNew' ? countModelNews(catalog, modelNews.latestNewModelIds) : undefined })) : undefined}
        activeTab={activeTab ?? undefined}
        onSelectTab={selectTab}
        tracker={uiMode === 'beginner' ? <div className="top-bar-tracker-slot" ref={setTrackerSlot} /> : undefined}
        // Hidden in a blind show: it re-ranks as each contestant finishes.
        topMatch={topRigPick?.score && !blindMasking
          ? { model: topRigPick.row.displayName, name: getFriendlyModelName(topRigPick.row.displayName), scoreLabel: formatMatchScore(topRigPick.score) }
          : null}
        // The Top Match is the chat round's winner. Results follows the channel
        // being tested, so from Reading or Images it opened on an empty board.
        onOpenTopMatch={() => {
          if (workbenchInfo.id !== 'all' && workbenchInfo.id !== 'chat') chooseWorkbench('chat');
          selectNav('history');
        }}
        themeId={themeId}
        onThemeChange={setThemeId}
        connections={connections}
        onOpenConnections={openConnections}
        // From the top bar Settings opens on Preferences, not on the last section a link asked for.
        onOpenSettings={() => { setSettingsSectionRequest(null); selectNav('settings'); }}
        onOpenChat={() => { void openChatApp(); }}
        onOpenSupport={() => setSupportModalOpen(true)}
        // The whole blind session, reveal included: the overlay leaves an
        // element that is already inert to its owner.
        sealed={Boolean(blind.session)}
      />
      <LoadStrip system={system} running={runningLine} hideReadings={Boolean(blindMasking)} />
      {uiMode === 'beginner' && (
        <SimpleWizard
          trackerSlot={trackerSlot}
          // Only when there is one to open — that is what keeps the Compare
          // step disabled rather than dead on a machine that has never run one.
          // A picture or listening round saves no report, so the newest one
          // was some other show's.
          onOpenRunReport={(wizardRound === 'chat' || wizardRound === 'code') && (listTestResult || runReports.length > 0)
            ? () => { setOpenReportId(readyReportId ?? runReports[0]?.id ?? null); setReportOpen(true); }
            : undefined}
          system={system}
          ollamaReady={ollama.ready || lmStudio.ready}
          lmStudioOnly={!ollama.ready && lmStudio.ready}
          isScanning={isScanningRig}
          onCheckComputer={refreshRig}
          onGetOllama={openOllamaDownload}
          ollamaInstallProgress={ollamaInstallProgress}
          onStartOllamaInstall={startOllamaInstall}
          onCancelOllamaInstall={cancelOllamaInstall}
          onLaunchOllamaInstaller={launchOllamaInstaller}
          wizardModels={wizardModels}
          comfySetup={{
            // Only when a chosen goal actually runs through ComfyUI. Someone
            // who picked "everyday chat" is told nothing about a program they
            // will never install.
            needed: selectedGoals.some((id) => goalById(id)?.runtime === 'comfyui'),
            // Reachable is not enough: the first checkpoint on a real machine
            // was a video model with no text encoder, so "ComfyUI is running"
            // and "ComfyUI can draw" are different claims.
            ready: chatImageGeneration.available,
            checkpoint: chatImageGeneration.checkpoint ?? null,
            reachable: comfyReachable,
          }}
          initialDream={wizardDreamSeen ? wizardDream : dreamForGoal(selectedGoals[0])}
          dream={wizardDream}
          notice={blindMasking && simpleNotice ? maskText(simpleNotice, blindMasking.names) : simpleNotice}
          noticeAction={simpleNoticeAction}
          onDismissNotice={() => { setSimpleNotice(null); setSimpleNoticeAction(null); }}
          modelsLoading={modelRows.length === 0}
          shortlistIds={shortlistIds}
          shortlistedRows={showRows}
          onTogglePick={toggleShortlist}
          onChooseForMe={chooseShortlistForMe}
          pullProgressByModel={pullProgressByModel}
          onStartDownloads={() => requestThirdPartyModelDownloads(shortlistedRows)}
          onCancelDownloads={cancelDownloadQueue}
          isListTesting={isListTesting}
          benchmarkActive={isListTesting || isBenchmarking || runProgress?.phase === 'running' || skillRunStatus.phase === 'running' || Boolean(externalBenchmark?.running)}
          runProgress={showWizardProgress}
          onDreamChange={changeWizardDream}
          round={wizardRound}
          onStartShow={(begin, options) => {
            // Through the sheet like every run. The wizard moves to its show
            // step only when the sheet is confirmed.
            simpleBeginRef.current = begin;
            setPendingSingleModel(null);
            setSheetQuick(false);
            setSheetEditing(Boolean(options?.settingsOpen));
            setSheetSimple(true);
            setPendingRunMode('speed-date');
          }}
          balance={wizardBalance}
          onBalanceChange={(value) => setBalance(wizardChannel === 'app' ? 'code' : wizardChannel, value)}
          onStopShow={() => { requestStopRun(); requestStopSkills(); }}
          planLine={wizardPlanLine}
          // A picture or listening round asks no questions, so there is no time to give.
          showDuration={wizardRound === 'chat' || wizardRound === 'code'
            ? fullRunLabel({ questionCount: benchmarkQuestionCount, models: shortlistedRows.length, measuredPerModelMs: measuredShowPaceMs(shortlistedRows) }).duration
            : undefined}
          winner={wizardWinner}
          lineupResults={wizardLineupResults}
          drawings={wizardDrawings}
          droppedOut={wizardSkillBoard ? undefined : wizardShowResult?.failures}
          generation={generationSummary}
          videoLineup={{
            comfyReachable,
            comfyFolders,
            judgeModel: pictureJudge,
            ollamaBaseUrl: ollama.baseUrl,
            onCheckComfy: () => { void refreshComfyStatus(); },
            onDownloadModel: requestLabDownload,
            onStopDownload: stopLabDownload,
            balance: balances.video,
            onBalanceChange: (value) => setBalance('video', value),
          }}
          makerRun={{
            context: {
              comfyReachable,
              comfyFolders,
              judgeModel: pictureJudge,
              listenerModel: audioListener,
              ollamaBaseUrl: ollama.baseUrl,
              machine: videoMachine,
              gpuBusy,
              onCheckComfy: () => { void refreshComfyStatus(); },
              // No Models screen in Simple Mode: this is the trip to Advanced,
              // and the banner there says why the interface changed.
              onOpenModels: () => { setCameFromSimple(true); selectUiMode('advanced'); selectNav('models'); },
              // Simple has no Models screen, so the picture card offers these itself.
              toDownload: pictureMakersToGet,
              onDownloadModel: requestLabDownload,
              onStopDownload: stopLabDownload,
              pullProgressByModel,
            },
            // Ranked where the channel's own fader stands, and flat on speed
            // where nothing installed can judge what came out.
            balances: {
              images: pictureJudged ? balances.images : 0,
              audio: audioListener ? balances.audio : 0,
            },
          }}
          onChatWithWinner={openChatWithWinner}
          continueChat={chatMessages.some((message) => message.role === 'user')
            ? { name: getFriendlyModelName(selectedModel) }
            : null}
          onContinueChat={() => openChatWith(selectedModel)}
          justChat={justChatForWizard}
          onJustChat={startJustChat}
          onOpenScorecard={() => { setCameFromSimple(true); selectUiMode('advanced'); selectNav('history'); }}
          onRunAgain={() => undefined}
          onSwitchToAdvanced={() => {
            setCameFromSimple(false);
            // Land on the model the Winner screen crowned, which "Rank by" can move.
            if (wizardWinner?.model) setSelectedModel(wizardWinner.model);
            selectUiMode('advanced');
          }}
          initialStep={wizardStep}
          onStepChange={(next) => { setWizardStep(next); setSimpleNotice(null); setSimpleNoticeAction(null); }}
          onShareScore={shareTarget ? () => setShareWinnerOpen(true) : undefined}
        />
      )}
      {shareWinnerOpen && shareTarget && (
        <ShareScorecard
          model={shareTarget.model}
          score={shareTarget.score}
          system={system}
          onClose={() => setShareWinnerOpen(false)}
        />
      )}
      {uiMode === 'advanced' && (
      <>

      <main className="stage-content">
        {/* The page's one h1, naming the screen, for screen readers: no Advanced
            screen had one, and their visible titles are h2s under it. */}
        <h1 className="sr-only">RigMatch Advanced Mode: {TOP_TABS.find((tab) => tab.id === activeTab)?.label ?? 'Models'}</h1>
        {/* Over the screen, not the window: the top bar and its live CPU and GPU
            strip stay in view while a run goes. */}
        {uiMode === 'advanced' && runProgress?.phase === 'running' && (
          <LiveFlirtSpotlight
            progress={showProgress ?? runProgress}
            rows={runProgress.mode === 'speed-date'
              ? showRows
              : modelRows.filter((row) => row.displayName === runProgress.currentModel)}
            onStop={requestStopRun}
          />
        )}
        {/* One header row for every screen, so the panel below is always the
            second row of the stage, whatever this tab adds above it. */}
        <div className="screen-nav">
          {/* "See the full scorecard" used to switch modes silently — the whole
              interface changed with no explanation and no way back. Say what
              happened and offer the return trip. */}
          {cameFromSimple && (
            <div className="mode-jump-banner" role="status">
              {/* Not "the full scorecard": Models and My PC come here too. */}
              <span>
                This screen lives in <strong>Advanced Mode</strong>, so RigMatch switched you over.
              </span>
              <button
                type="button"
                className="mini-button"
                onClick={() => setCameFromSimple(false)}
                aria-label="Dismiss this note and stay in Advanced Mode"
              >
                Got it
              </button>
              <button
                type="button"
                className="mini-button"
                onClick={() => { setCameFromSimple(false); selectUiMode('beginner'); }}
              >
                <ArrowLeft aria-hidden="true" />
                Back to the guided wizard
              </button>
            </div>
          )}
          {/* What a tab holds, under the bar. Models filters by what a model is
              for; Comparison and Labs choose which show to run; Results and Labs
              have more than one view until their screens are rebuilt. */}
          {activeTab === 'models' && <ChannelSwitch value={workbench} onChange={chooseWorkbench} label="Show" />}
          {activeTab === 'comparison' && <ChannelSwitch value={workbench} onChange={chooseWorkbench} channels={SHOW_CHANNELS} label="The show for" />}
          {activeTab === 'labs' && (
            <>
              <ChannelSwitch value={workbench} onChange={chooseWorkbench} channels={LAB_CHANNELS} label="Lab" />
              <div className="screen-tabs" role="group" aria-label="Lab view">
                <button type="button" aria-pressed={activeNavId === 'speedDate'} onClick={() => selectNav('speedDate')}>Compare models</button>
                <button type="button" aria-pressed={activeNavId === 'activity'} onClick={() => selectNav('activity')}>Test one at a time</button>
              </div>
            </>
          )}
          {activeTab === 'results' && (
            <>
              <div className="screen-tabs" role="group" aria-label="Results view">
                <button type="button" aria-pressed={activeNavId === 'history'} onClick={() => selectNav('history')}>Scorecards</button>
                {scoredModelCount > 0 && (
                  <button type="button" aria-pressed={activeNavId === 'agent'} onClick={() => selectNav('agent')}>Top Pick</button>
                )}
                <button type="button" aria-pressed={activeNavId === 'activity'} onClick={() => selectNav('activity')}>Running now</button>
                {/* Narrow windows keep the list behind this button. */}
                <button
                  type="button"
                  className="test-list-toggle"
                  aria-expanded={testListOpen}
                  aria-controls="test-list"
                  onClick={() => setTestListOpen((open) => !open)}
                >
                  Tests ({testEntries.length})
                </button>
              </div>
            </>
          )}
          {activeTab === 'mypc' && (
            <div className="screen-tabs" role="group" aria-label="My PC view">
              <button type="button" aria-pressed={myPcView === 'overview'} onClick={() => setMyPcView('overview')}>Overview</button>
              <button type="button" aria-pressed={myPcView === 'speed'} onClick={() => setMyPcView('speed')}>Speed score</button>
              <button type="button" aria-pressed={myPcView === 'logs'} onClick={() => { setMyPcView('logs'); void loadLogs(); }}>
                Logs <span className="news-count">{appLogs.length}</span>
              </button>
            </div>
          )}
        </div>
        {resultsSplit && (
          <TestListColumn
            entries={testEntries}
            selectedId={selectedTest?.id ?? null}
            open={testListOpen}
            onSelect={(id) => { setSelectedTestId(id); setTestListOpen(false); }}
            onOverview={() => { setSelectedTestId(null); setTestListOpen(false); }}
            onClose={() => setTestListOpen(false)}
          />
        )}
        {showingTest && selectedTest && (
          <TestDetail
            entry={selectedTest}
            reports={runReports}
            history={runHistory}
            scores={modelScores}
            labResults={labResults}
            speed={rigSession.history}
            modelRows={modelRows}
            // The row that was open is gone from the screen; focus goes back to the list.
            onBack={() => { setSelectedTestId(null); setTimeout(() => document.querySelector<HTMLElement>('.test-list-overview')?.focus(), 0); }}
            onOpenModel={(model) => { setSelectedModel(model); selectNav('agent'); }}
            onOpenSpeed={() => { selectNav('lan'); setMyPcView('speed'); }}
          />
        )}
        {activeNavId === 'lan' && myPcView === 'logs' && (
          <section className="panel logs-page" aria-label="Logs">
            <header className="page-head">
              <div>
                <h2>Logs</h2>
                <p>What RigMatch wrote down: tests, downloads, connections and errors. Kept on this computer only.</p>
              </div>
            </header>
            <LogsView
              entries={appLogs}
              logPath={logPath}
              loading={isLoadingLogs}
              onRefresh={loadLogs}
              onCopy={() => { void copyLogs(); }}
              onOpenFolder={() => { void openLogsFolder(); }}
              onClear={() => { void clearLogs(); }}
            />
          </section>
        )}
        {activeNavId === 'lan' && myPcView === 'speed' && (
          <RigScorePanel
            system={system}
            ollama={ollama}
            // Its own run is not a reason to wait.
            busy={gpuBusy && !rigScoreRunning}
            pullProgressByModel={pullProgressByModel}
            // A missing tier model goes through the same consent dialog and
            // queue as any other download; RigScore never pulls on its own.
            onDownloadModel={(model) => {
              const row = modelRows.find((candidate) => candidate.displayName === model);
              if (!row) return false;
              requestThirdPartyModelDownloads([row]);
              return true;
            }}
          />
        )}
        {activeNavId === 'lan' && myPcView === 'overview' && (
          <LanBrowser
            active={true}
            system={system}
            ollama={ollama}
            lmStudio={lmStudio}
            hosts={hosts}
            selectedHostId={selectedHostId}
            isScanning={isScanningRig}
            onScan={refreshRig}
            enginePorts={enginePortsText}
            onEnginePorts={setEnginePortsText}
            onSelect={setSelectedHostId}
            onInstallOllama={openOllamaDownload}
            ollamaInstallProgress={ollamaInstallProgress}
            onStartOllamaInstall={startOllamaInstall}
            onCancelOllamaInstall={cancelOllamaInstall}
            onLaunchOllamaInstaller={launchOllamaInstaller}
            onScanRig={refreshRig}
            onOpenSetupGuide={openSetupGuide}
            comfy={{
              checked: comfyChecked,
              reachable: comfyReachable,
              folder: comfySettings.folder,
              known: comfyKnown,
              pictureModels: drawableModels(chatListing).length,
              queue: comfyQueue,
            }}
            onOpenComfySettings={openComfySettings}
            focusComfy={focusComfy}
            onComfyFocused={clearComfyFocus}
          />
        )}
        {activeNavId === 'models' && (
          <ModelCabinet
            // Keyed by channel, so switching re-applies the channel's filter and
            // All starts unfiltered instead of keeping the last channel's.
            key={workbenchInfo.id}
            active={true}
            rows={modelRows}
            reveal={revealModel}
            comfyFolderSet={Boolean(comfySettings.folder)}
            goalLens={workbenchInfo.taskFilter ?? undefined}
            generationTest={{
              comfyReachable,
              comfyFolders,
              judgeModel: pictureJudge,
              listenerModel: audioListener,
              ollamaBaseUrl: ollama.baseUrl,
              machine: videoMachine,
              balances,
              onBalanceChange: setBalance,
              lockedReason: balanceLock,
              gpuBusy,
              onCheckComfy: () => { void refreshComfyStatus(); },
              // From the All channel too: comparing pictures is the Images
              // channel's Comparison, not chat's Speed Dating.
              onOpenComparison: (channel) => { chooseWorkbench(channel); selectNav('speedDate'); },
            }}
            channel={workbenchInfo.id}
            renderingModelId={renderActivity?.solo ? renderActivity.key : null}
            skillTest={{
              ollamaBaseUrl: ollama.baseUrl,
              ollamaReady: ollama.ready,
              balances,
              onBalanceChange: setBalance,
              gpuBusy,
              onOpenListeningLab: () => selectNav('activity'),
              onOpenComparison: () => selectNav('speedDate'),
            }}
            // Settings already explains ComfyUI in plain language; window.open
            // was popup-blocked in the browser preview and the review found the
            // button dead. In-app navigation cannot be blocked.
            onOpenComfyHelp={openComfySettings}
            selectedModel={selectedModel}
            installedModelNames={installedModelNames}
            shortlistIds={shortlistIds}
            queuedModelIds={queuedModelIds}
            pullProgressByModel={pullProgressByModel}
            modelScores={modelScores}
            benchmarkByModel={benchmarkByModel}
            diskGuard={diskGuard}
            vramGb={system.gpu.vramGb}
            unifiedMemory={Boolean(system.gpu.isUnifiedMemory)}
            gpuModel={system.gpu.model}
            gpuCards={system.gpu.cards}
            kvCache={system.ollamaKvCache?.type}
            platform={system.platform}
            arch={system.arch}
            queuedCount={queuedRows.length}
            isBenchmarking={isBenchmarking || isListTesting}
            isListTesting={isListTesting}
            isPulling={isPullingModels}
            isPullCancelRequested={isPullCancelRequested}
            isPullPauseRequested={isPullPauseRequested}
            isPullPaused={isPullPaused}
            isDeletingModel={isDeletingModel}
            pullingModel={pullingModel}
            listTestResult={listTestResult}
            runProgress={runProgress}
            questionCount={benchmarkQuestionCount}
            shortlistedCount={shortlistedRows.length}
            onSelect={setSelectedModel}
            onScoreModel={requestBenchmarkRow}
            onDeleteModel={requestDeleteModel}
            onClearScore={requestClearScore}
            onQueueModel={queueModel}
            onDismissDownload={dismissDownload}
            canPause={pullCanPause}
            onPullQueued={pullQueuedModels}
            onPauseQueue={pauseDownloadQueue}
            onCancelQueue={cancelDownloadQueue}
            onToggleShortlist={toggleShortlist}
            onOpenSuiteEditor={openQuestionsSheet}
            onOpenSpeedDate={() => selectNav('speedDate')}
            onOpenTopPick={() => selectNav('agent')}
            onRefresh={refreshRig}
            onChooseModel={(model) => { setSelectedModel(model); setChosenModel(model); }}
            onOpenModelChat={(model) => { setSelectedModel(model); setChatOpen(true); }}
            modelNotes={modelNotes}
            onSaveModelNote={saveModelNote}
            scoreTrend={scoreTrend}
            scoreDeltas={scoreDeltas}
            newModelIds={new Set(modelNews.latestNewModelIds)}
            onQuickCheck={requestQuickCheckRow}
          />
        )}
        {activeNavId === 'whatsNew' && (
          <WhatsNewPanel
            active={true}
            catalog={catalog}
            catalogMeta={catalogMeta}
            rows={modelRows}
            modelNews={modelNews}
            notificationsEnabled={modelNewsNotificationsEnabled}
            notificationPermission={notificationPermission}
            isScanning={isScanningRig}
            getModelSpecialties={(model) => getModelProfile(model).specialties}
            formatHistoryTime={formatHistoryTime}
            formatGb={formatGb}
            formatPullCount={formatPullCount}
            onRefresh={refreshRig}
            onToggleNotifications={toggleModelNewsNotifications}
            onOpenModel={openModelRow}
          />
        )}
        {activeNavId === 'speedDate' && comparedWorkbench && (
          <ChannelComparisonPanel
            workbench={comparedWorkbench}
            labResults={labResults}
            // A model tested on its own from the Models screen is not part of the race.
            lineup={{
              record: lineupSession.record,
              running: lineupSession.running && !lineupSession.solo,
              current: lineupSession.solo ? null : lineupSession.current,
            }}
            balance={balances[activeChannel]}
            onBalanceChange={(value) => setBalance(activeChannel, value)}
            lockedReason={balanceLock(activeChannel)}
            onOpenLab={() => selectNav('activity')}
            run={{
              comfyReachable,
              comfyFolders,
              judgeModel: pictureJudge,
              listenerModel: audioListener,
              ollamaBaseUrl: ollama.baseUrl,
              machine: videoMachine,
              gpuBusy,
              onCheckComfy: () => { void refreshComfyStatus(); },
              onOpenModels: () => selectNav('models'),
            }}
          />
        )}
        {activeNavId === 'speedDate' && !comparedWorkbench && (
          <SpeedDatePanel
            active={true}
            host={selectedHost}
            allModelRows={modelRows}
            shortlistedRows={showRows}
            modelScores={modelScores}
            benchmarkByModel={benchmarkByModel}
            listTestResult={listTestResult}
            runProgress={showProgress}
            isListTesting={isListTesting}
            vramGb={system.gpu.vramGb}
            questionCount={benchmarkQuestionCount}
            questionPlan={benchmarkPromptPlan}
            onQuestionCountChange={setBenchmarkQuestionCount}
            onOpenSuiteEditor={openQuestionsSheet}
            onOpenLogs={openRunLogs}
            onOpenModelPool={() => selectNav('models')}
            onOpenHistory={() => selectNav('history')}
            onRemoveCandidate={toggleShortlist}
            onQueueMissingModels={requestThirdPartyModelDownloads}
            onRunListTest={requestListTest}
            workbench={workbenchInfo}
            balance={balances[activeChannel]}
            onBalanceChange={(value) => setBalance(activeChannel, value)}
            labResults={labResults}
            blindOn={blind.blindOn}
            onBlindChange={blind.setBlindOn}
          />
        )}
        {activeNavId === 'agent' && !showingTest && (
          <ModelPage
            model={selectedModel}
            benchmark={selectedBenchmark}
            score={selectedModelScore}
            modelScores={modelScores}
            rows={modelRows}
            host={selectedHost}
            system={system}
            runReports={runReports}
            runHistory={runHistory}
            topPick={topRigPick}
            clearedTopMatchCount={clearedTopMatches.size}
            onSelect={setSelectedModel}
            onRunTest={requestBenchmark}
            onChoose={() => setChosenModel(selectedModel)}
            onChat={() => openChatWith(selectedModel)}
            onOpenTest={(id) => { setOpenReportId(id); setReportOpen(true); }}
            onEditQuestions={openQuestionsSheet}
            onClearTopMatch={clearTopMatch}
            onRestoreClearedTopMatches={restoreClearedTopMatches}
            onClearScore={requestClearScore}
            onExportForHatch={() => setExportHatchModel(selectedModel)}
          />
        )}
        {activeNavId === 'activity' && !showingTest && (
          <ActivityPanel
            testsListed={resultsSplit}
            runReports={runReports}
            onOpenReport={(id) => { setOpenReportId(id); setReportOpen(true); }}
            runProgress={runProgress}
            skillRunStatus={skillRunStatus}
            pullProgressByModel={pullProgressByModel}
            isListTesting={isListTesting}
            modelScores={modelScores}
            selectedModel={selectedModel}
            ollama={ollama}
            labModels={localModels}
            system={system}
            onOpenModels={() => selectNav('models')}
            onOpenScorecards={() => selectNav('history')}
            onRerunTest={requestBenchmarkForModel}
            onStopBenchmark={requestStopRun}
            onStopSkillTests={requestStopSkills}
            onDownloadGenerationModel={requestLabDownload}
            onStopGenerationDownload={stopLabDownload}
            workbench={workbenchInfo}
            balances={balances}
            onBalanceChange={setBalance}
            onOpenComparison={() => selectNav('speedDate')}
            render={renderActivity}
            onOpenRender={openRender}
            lastRender={renderOutcome}
          />
        )}
        {(activeNavId === 'history' || activeNavId === 'settings') && !showingTest && (
          <UtilityPanel
            noTests={testEntries.length === 0}
            panel={activeNavId}
            listTestResult={shownShowResult}
            selectedHost={selectedHost}
            selectedModel={selectedModel}
            ollama={ollama}
            system={system}
            themeId={themeId}
            modelScores={modelScores}
            updateChannel={updateChannel}
            updateCheck={updateCheck}
            isCheckingUpdates={isCheckingUpdates}
            uiMode={uiMode}
            selectedGoals={selectedGoals}
            installedRows={modelRows.filter((row) => row.installed)}
            logPath={logPath}
            onThemeChange={selectTheme}
            onUiModeChange={selectUiMode}
            // The Top Match leads the Scorecards, under the Results title.
            topMatch={testEntries.length === 0 ? (
              <NoTestsYet
                system={system}
                topPick={topRigPick}
                onTest={requestBenchmarkForModel}
                onOpenModels={() => selectNav('models')}
              />
            ) : (
              <TopMatchCard
                system={system}
                topPick={topRigPick}
                onUseTopPick={(model) => { setSelectedModel(model); setChosenModel(model); }}
                onTestAgain={requestBenchmarkForModel}
                onClearTopPick={clearTopMatch}
                onRestoreClearedTopPicks={restoreClearedTopMatches}
                clearedTopPickCount={clearedTopMatches.size}
                workbench={workbench}
                channelWinner={channelWinner}
                balance={balances[activeChannel]}
                onBalanceChange={(value) => setBalance(activeChannel, value)}
                balanceLocked={balanceLock(activeChannel)}
                onOpenChannel={() => selectNav(workbenchInfo.home)}
              />
            )}
            onEditGoals={() => setShowGoalsEditor(true)}
            onShowWelcome={() => setWelcomeReplay(true)}
            sectionRequest={settingsSectionRequest}
            onDeleteModel={requestDeleteModel}
            onRefreshLogs={loadLogs}
            onClearScore={requestClearScore}
            onClearAllScores={requestClearAllScores}
            onClearAllData={requestClearData}
            onOpenSetupGuide={openSetupGuide}
            onUpdateChannelChange={selectUpdateChannel}
            onCheckForUpdates={checkForUpdates}
            onOpenUpdatePage={openUpdatePage}
            autoUpdateStatus={autoUpdateStatus}
            onDownloadUpdate={downloadUpdate}
            onInstallUpdate={installUpdate}
            onSelectTopPick={(model) => { setSelectedModel(model); selectNav('agent'); }}
            workbench={workbenchInfo}
            channelBalance={balances[activeChannel]}
            onChannelBalanceChange={(value) => setBalance(activeChannel, value)}
            channelBalanceLock={balanceLock(activeChannel)}
            labResults={labResults}
          />
        )}
      </main>

      {showGlobalLineup && (
        <ModelPoolLineupStrip
          className="speed-date-lineup-builder global-lineup-strip"
          rows={showRows}
          // Only models a show can run: ComfyUI checkpoints came first in the list,
          // and every one was refused once picked.
          installedRows={modelRows.filter((row) => row.installed && canJoinComparison(row) && !shortlistIds.has(row.displayName))}
          // A saved score beside a seat says who sits there.
          modelScores={blindMasking ? {} : modelScores}
          disabled={isBenchmarking || isListTesting || rigScoreRunning}
          isListTesting={isListTesting}
          canRunSpeedDate={shortlistedRows.length >= MIN_CONTESTANTS && shortlistedRows.every((row) => row.installed) && !isBenchmarking && !isListTesting && !rigScoreRunning}
          onRemove={toggleShortlist}
          onAdd={toggleShortlist}
          onRunListTest={requestListTest}
          onOpenSpeedDate={() => selectNav('speedDate')}
        />
      )}
      </>
      )}

      {uiMode === 'advanced' && (queuedRows.length > 0 || Boolean(pullingModel) || Object.values(pullProgressByModel).some((progress) => isDockWorthyPullProgress(progress, dockClock))) && (
        <div className="download-dock-float">
          <DownloadTickerDock
            queuedRows={queuedRows}
            pullProgressByModel={pullProgressByModel}
            isPulling={isPullingModels}
            pullingModel={pullingModel}
            isPullCancelRequested={isPullCancelRequested}
            isPullPauseRequested={isPullPauseRequested}
            isPullPaused={isPullPaused}
            canPause={pullCanPause}
            now={dockClock}
            onResumeQueue={pullQueuedModels}
            onPauseQueue={pauseDownloadQueue}
            onCancelQueue={cancelDownloadQueue}
            onOpenDownloads={() => selectNav('models')}
          />
        </div>
      )}
      <ActivityToast message={activity} mask={blindMasking ? (text) => maskText(text, blindMasking.names) : undefined} />
      {/* Not over an open chat: it sat on the message box, bottom right, until it was closed.
          Not before a blind show's reveal, either: it names the winner. */}
      {reportReady && !reportOpen && !chatOpen && shownShowResult && !blind.session && (
        <div className="report-ready-bar" role="status">
          <Trophy aria-hidden="true" />
          <span>
            Report ready: {shownShowResult.results.length} model{shownShowResult.results.length === 1 ? '' : 's'} compared,
            {' '}{getFriendlyModelName(shownShowResult.winner)} came first
          </span>
          <button type="button" className="btn btn-line btn-sm" onClick={() => { setOpenReportId(readyReportId); setReportOpen(true); setReportReady(false); }}>
            See the report
          </button>
          <button type="button" className="report-ready-dismiss" onClick={() => setReportReady(false)} aria-label="Dismiss report notice">
            <X aria-hidden="true" />
          </button>
        </div>
      )}
      {reportOpen && (() => {
        // A row in Activity opens that stored run; finishing a run opens the
        // one that just happened. Both render through the same modal.
        const stored = openReportId ? runReports.find((entry) => entry.id === openReportId) : null;
        const result = stored ? { winner: stored.winner, results: stored.results } : shownShowResult;
        if (!result) return null;
        // A saved report's answers, or none: today's answers are another run's.
        const benchmarks = stored ? (stored.transcripts ?? {}) : benchmarkByModel;
        const rows = stored ? reportRows(result.results, modelRows) : shortlistedRows;
        const storedPlan = stored ? reportQuestionPlan(stored) : undefined;
        return (
        <RunReportModal
          result={result}
          rows={rows}
          benchmarks={benchmarks}
          subtitle={stored ? `${displaySuiteName(stored.suiteName)} · ${formatHistoryTime(stored.completedAt)}` : undefined}
          questionPlan={storedPlan ?? benchmarkQuestions.slice(0, benchmarkQuestionCount)}
          onClose={() => { setReportOpen(false); setReportReady(false); setOpenReportId(null); }}
          onOpenScorecards={() => {
            setReportOpen(false); setReportReady(false); setOpenReportId(null);
            // Simple Mode has no Scorecards screen, so this did nothing there. It
            // goes where the Winner screen's "See every answer" goes.
            if (uiMode === 'beginner') { setCameFromSimple(true); selectUiMode('advanced'); }
            selectNav('history');
          }}
        />
        );
      })()}

      {chatOpen && (
        <ChatDock
          agentName={agentName}
          model={selectedModel}
          messages={chatMessages}
          value={chatInput}
          onChange={setChatInput}
          onClose={() => setChatOpen(false)}
          onSend={sendChat}
          liveShowActive={uiMode === 'advanced' && runProgress?.phase === 'running'}
          canSendImages={chatSupportsImages}
          isReplying={isReplying}
          onStopReply={stopReply}
          canSendAudio={chatSupportsAudio}
          pendingAttachment={chatAttachment}
          onAttach={setChatAttachment}
          onRunAction={runChatAction}
          actionRunning={chatImageRunning}
          // canGenerateText, not just "installed": the list offered SDXL Turbo
          // as something to converse with. It is a ComfyUI checkpoint — asking
          // it a question sends a chat request to a model that produces pixels,
          // which fails in a way that reads as the app being broken.
          availableModels={modelRows.filter((row) => row.installed && canGenerateText(row)).map((row) => row.displayName)}
          onModelChange={changeChatModel}
          noShowYet={scoredModelCount === 0}
          onRunShow={() => { setChatOpen(false); selectUiMode('beginner'); }}
        />
      )}

      {setupGuideOpen && (
        <SetupGuideDock
          system={system}
          onClose={() => setSetupGuideOpen(false)}
          onInstallOllama={openOllamaDownload}
        />
      )}

      {pendingRunMode && (
        <RunSheet
          mode={pendingRunMode}
          simpleRound={sheetSimple ? wizardRound : undefined}
          quick={sheetQuick}
          onQuickChange={setSheetQuick}
          initialEditing={sheetEditing}
          startBlockedReason={pendingRunMode === 'speed-date' && !sheetSimple ? lineupBlocker() : null}
          selectedModel={pendingSingleModel ?? selectedModel}
          measuredPerModelMs={(() => {
            if (pendingRunMode === 'speed-date') {
              return measuredShowPaceMs(sheetContestants);
            }
            const estimate = estimateBenchmarkMs(runHistory, {
              model: pendingSingleModel ?? selectedModel,
              questionCount: benchmarkQuestionCount,
              hardware: toRunHardware(system),
            });
            return estimate.source === 'measured' ? estimate.ms : null;
          })()}
          shortlistedCount={sheetContestants.length}
          uninstalledContestantCount={shortlistedRows.filter((r) => !r.installed).length}
          questionCount={benchmarkQuestionCount}
          benchmarkQuestions={benchmarkQuestions}
          system={system}
          onCancel={cancelPendingRun}
          onConfirm={confirmPendingRun}
          gpuContention={pendingGpuContention}
          gpuChecking={pendingGpuChecking}
          onDownloadMissing={() => requestThirdPartyModelDownloads(shortlistedRows)}
          onChangeQuestionCount={setBenchmarkQuestionCount}
          sampling={sampling}
          onChangeSampling={chooseSampling}
          onChangeQuestions={setBenchmarkQuestions}
          // A test: the first judge that is not the model. A show: the first,
          // who marks every contestant but itself. It was worked out against
          // whatever model happened to be selected.
          autoJudgeModel={pendingRunMode === 'single'
            ? autoJudgeModels.find((m) => !sameModel(identityOf(m), identityOf(pendingSingleModel ?? selectedModel))) ?? ''
            : autoJudgeModels[0] ?? ''}
          judgeCandidates={pendingRunMode === 'single'
            ? autoJudgeModels.filter((m) => !sameModel(identityOf(m), identityOf(pendingSingleModel ?? selectedModel)))
            : autoJudgeModels}
          sameAsContestant={(model: string) => (pendingRunMode === 'single'
            ? [pendingSingleModel ?? selectedModel]
            : shortlistedRows.filter((row) => row.installed).slice(0, 5).map((row) => row.displayName)
          ).some((contestant) => sameModel(identityOf(contestant), identityOf(model)))}
          goalPresetId={presetIdForGoal(runGoal)}
          goalDesire={runGoal ? goalById(runGoal)?.desire.toLowerCase() : undefined}
          qualityMode={qualityMode}
          judgeModel={effectiveJudgeModel}
          judgeModelOptions={judgeModelOptions}
          onChangeQualityMode={setQualityMode}
          onChangeJudgeModel={setJudgeModel}
          judgeSource={judgeSource}
          onChangeJudgeSource={setJudgeSource}
          cloudJudgeModel={cloudJudgeModel}
          onChangeCloudJudgeModel={setCloudJudgeModel}
          openRouterKey={openRouterKey}
          onChangeOpenRouterKey={setOpenRouterKey}
          // The show's questions and Labs' code are both marked by
          // effectiveJudge, on the judge's own program.
          judgeActive={Boolean(effectiveJudge)}
          lineupModels={pendingRunMode === 'single'
            ? [pendingSingleModel ?? selectedModel].filter(Boolean)
            : shortlistedRows.filter((row) => row.installed).slice(0, 5).map((row) => row.displayName)}
          skillSelection={skillTestSelection}
          onSkillSelectionChange={setSkillTestSelection}
          listenCapable={sheetLineupRows.some((row) => canHearAudio(row))}
          // By what each model's program reports, as the run decides it. The
          // sheet went by name, which knows gemma3 and not gemma-3 or gemma4,
          // so a lineup that could read pictures was told none could.
          readCapable={sheetLineupRows.some((row) => canReadImages(row))}
          comfyCheckpoints={drawableModels(chatListing)}
          videoLineup={(() => {
            // Worked out only while this dialog is open, which is the one place that asks.
            const calibration = readVideoCalibration();
            const entries = runnableLineup(comfyFolders, videoMachine, { calibration });
            const text = formatVideoEstimate(estimateLineup(entries, videoMachine, { calibration }), { roughNote: false });
            return { count: entries.length, estimate: text.charAt(0).toLowerCase() + text.slice(1) };
          })()}
          balance={sheetSimple ? {
            value: wizardBalance,
            onChange: (value) => setBalance(wizardChannel === 'app' ? 'code' : wizardChannel, value),
            channel: workbenchById(wizardChannel === 'app' ? 'code' : wizardChannel).label,
            accuracyMeans: workbenchById(wizardChannel === 'app' ? 'code' : wizardChannel).accuracyMeans,
          } : {
            value: balances[runChannel],
            onChange: (value) => setBalance(runChannel, value),
            channel: workbenchById(runChannel).label,
            accuracyMeans: workbenchById(runChannel).accuracyMeans,
          }}
        />
      )}


      {liveBuild && liveBuildOpen && (
        <LiveBuildModal build={liveBuild} onClose={() => setLiveBuildOpen(false)} />
      )}

      {skillRunStatus.phase === 'running' && (!liveBuild || !liveBuildOpen) && (
        <SkillRunMiniBar
          status={skillRunStatus}
          canShowLive={Boolean(liveBuild)}
          onShow={() => { if (liveBuild) setLiveBuildOpen(true); else selectNav('activity'); }}
          onStop={requestStopSkills}
        />
      )}

      {demoPopup && demoPopup.length > 0 && (
        <DemoResultModal
          demos={demoPopup}
          onClose={() => setDemoPopup(null)}
          onRetry={(demo, hint) => { if (demo.html) void retryAppBuilder(demo, hint); }}
          onAutoImprove={(demo, times) => { if (demo.html) void autoImproveAppBuilder(demo, times); }}
          improveCounts={improveCounts}
          judgeActive={Boolean(skillTestJudge)}
        />
      )}

      {pendingThirdPartyDownloadRows && (
        <ThirdPartyDownloadConsentModal
          rows={pendingThirdPartyDownloadRows}
          onCancel={() => setPendingThirdPartyDownloadRows(null)}
          onConfirm={confirmThirdPartyModelDownloads}
        />
      )}

      {pendingLabDownload && (
        <ThirdPartyDownloadConsentModal
          rows={[pendingLabDownload]}
          onCancel={() => setPendingLabDownload(null)}
          onConfirm={() => void confirmLabDownload()}
        />
      )}

      {chosenModel && (
        <ChoiceCruiseModal
          model={chosenModel}
          inLmStudio={modelRows.find((r) => r.displayName === chosenModel)?.localProvider === 'lm-studio'}
          engine={chosenEngine}
          // The modal closes first: the in-app chat opened behind it.
          onOpenChat={() => { setChosenModel(null); openChatWith(chosenModel); }}
          host={selectedHost}
          score={(() => {
            const row = modelRows.find((r) => r.displayName === chosenModel);
            return (row ? getModelScore(row, modelScores) : modelScores[chosenModel]) ?? null;
          })()}
          system={system}
          onClose={() => setChosenModel(null)}
        />
      )}

      {exportHatchModel && (
        <ExportHatchModal
          result={buildHatchProfile({
            recommendedTag: exportHatchModel,
            only: true,
            isTopMatch: exportHatchModel === topRigPick?.row.displayName,
            // Ollama-pullable chat models only — LM Studio / cloud / image / embedding can't be `ollama pull`-ed.
            candidates: modelRows
              .filter((row) => row.localProvider !== 'lm-studio'
                && !isCloudModel(row.displayName)
                && !isEmbeddingModel(row.displayName)
                && canGenerateText(row))
              .map((row) => ({ tag: row.displayName, sizeGb: row.sizeGb, score: getModelScore(row, modelScores) })),
            device: system.gpu.model && system.gpu.model !== 'Unknown GPU'
              ? [system.gpu.model, system.gpu.vramGb > 0 ? `${Math.round(system.gpu.vramGb)} GB` : null].filter(Boolean).join(' · ')
              : (system.cpu.brand || 'This computer'),
            gpuLabel: system.gpu.model && system.gpu.model !== 'Unknown GPU' ? system.gpu.model : 'this computer',
            vramGb: system.gpu.vramGb,
            ramGb: system.memory.totalGb,
            reason: exportHatchModel === topRigPick?.row.displayName ? topRigPick.reason : null,
          })}
          onClose={() => setExportHatchModel(null)}
        />
      )}

      {updateCheck?.status === 'available' && updateCheck.latestVersion && updateCheck.latestVersion !== dismissedUpdateVersion && (
        <UpdateAvailableToast
          update={updateCheck}
          onGetUpdate={() => { void openUpdatePage(); dismissUpdatePrompt(); }}
          onDismiss={dismissUpdatePrompt}
        />
      )}

      {pendingDeleteModel && (
        <DeleteModelModal
          row={pendingDeleteModel}
          host={selectedHost}
          ollamaUrl={ollama.baseUrl}
          isDeleting={isDeletingModel}
          onCancel={cancelDeleteModel}
          onConfirm={confirmDeleteModel}
        />
      )}

      {clearDataOpen && (
        <ClearDataModal
          onCancel={() => setClearDataOpen(false)}
          onConfirm={confirmClearData}
        />
      )}
      {closeCleanupOpen && (
        <CloseCleanupModal
          installedRows={installedRowsForCleanup}
          unscoredRows={unscoredRowsForCleanup}
          lowScoredRows={lowScoredRowsForCleanup}
          isDeleting={isCloseCleanupDeleting}
          message={closeCleanupMessage}
          exceptTopPickRows={exceptTopPickRowsForCleanup}
          topPickName={cleanupKeep}
          onDeleteUnscored={() => { void deleteRowsThenClose(unscoredRowsForCleanup, 'unscored'); }}
          onDeleteLowScored={() => { void deleteRowsThenClose(lowScoredRowsForCleanup, 'low-scored'); }}
          onDeleteExceptTopPick={() => { void deleteRowsThenClose(exceptTopPickRowsForCleanup, 'all but your Top Pick'); }}
          onDeleteEverything={() => { void deleteRowsThenClose(installedRowsForCleanup, 'installed'); }}
          onCancel={cancelCloseCleanup}
          onUnderstand={() => { void closeAppAfterCleanup(); }}
          askAgain={closeCleanupAsk}
          onAskAgainChange={(ask) => { setCloseCleanupAsk(ask); writeCloseCleanupAsk(ask); }}
        />
      )}
      {supportModalOpen && (
        <SupportModal onClose={() => setSupportModalOpen(false)} />
      )}
      {pendingScoreClear && (
        <ClearScoresModal
          pending={pendingScoreClear}
          scoreCount={scoredModelCount}
          blindPicks={countBlindPicks(readBlindTaste(), pendingScoreClear.mode === 'all' ? null : scoreClearAliases(pendingScoreClear.model))}
          onCancel={cancelClearScores}
          onConfirm={confirmClearScores}
        />
      )}
      {blind.session && blind.session.stage !== 'running' && (
        <BlindOverlay session={blind.session} onPick={blind.pick} onSkip={blind.end} onClose={closeBlindReveal} />
      )}

    </div>
    </AnswerRetestContext.Provider>
    </BlindShowContext.Provider>
  );
}


/**
 * A Match is the best model for a goal on this hardware — Dave's definition.
 * Picks that map to a goal borrow its match label ("Best for talking");
 * the scored qualities keep their plain names, since "Best for sticking to
 * facts" is a quality of a chat model, not a goal someone arrives with.
 */
/** The wizard dream matching a goal, for opening PICK on the splash answer. */
function dreamForGoal(goalId: string | undefined): 'talk' | 'write' | 'code' | 'read-image' | 'hear' | 'image' | 'video' | 'audio' | undefined {
  switch (goalId) {
    case 'talk': return 'talk';
    case 'write': return 'write';
    case 'code': return 'code';
    // These three opened Pick on "Show everyone" and ran a chat show, so the
    // one thing the person said they wanted was not what was tested.
    case 'describe-image': return 'read-image';
    case 'transcribe-file': return 'hear';
    case 'make-audio': return 'audio';
    case 'make-images': return 'image';
    case 'make-video':
    case 'animate-image': return 'video';
    default: return undefined;
  }
}


function getSavedBenchmarkQuestions() {
  try {
    const saved = window.localStorage.getItem(TEST_SUITE_STORAGE_KEY);
    if (!saved) return [...DEFAULT_BENCHMARK_QUESTIONS];
    return upgradeSavedQuestions(normalizeBenchmarkQuestions(JSON.parse(saved)));
  } catch {
    return [...DEFAULT_BENCHMARK_QUESTIONS];
  }
}

function getSavedHistory(): PersistedHistory | null {
  try {
    const saved = window.localStorage.getItem(HISTORY_STORAGE_KEY);
    if (!saved) return null;

    const parsed = JSON.parse(saved) as Partial<PersistedHistory>;
    const scores = restoreSavedScores(parsed);
    if (!scores) return null;
    const { benchmark, benchmarkByModel, modelScores } = scores;

    const firstByModel = Object.values(benchmarkByModel)[0];
    const selectedModel = typeof parsed.selectedModel === 'string'
      ? parsed.selectedModel
      : benchmark?.model ?? firstByModel?.model ?? 'qwen2.5:7b';
    return {
      benchmark,
      benchmarkByModel,
      listTestResult: isListTestResult(parsed.listTestResult) ? restoreShow(parsed.listTestResult) : null,
      modelScores,
      chatMessagesByModel: normalizeSavedChatMessagesByModel(parsed.chatMessagesByModel, parsed.chatMessages, selectedModel),
      selectedModel,
      savedAt: typeof parsed.savedAt === 'string' ? parsed.savedAt : benchmark?.completedAt ?? firstByModel?.completedAt ?? '',
    };
  } catch {
    return null;
  }
}

/**
 * The in-app chat saved beside the scores, whether or not any score is.
 *
 * getSavedHistory returns null with no scores, and the chat went with it: the
 * save that runs at launch then wrote an empty chat over the file. Anyone who
 * chatted before testing anything, or pressed "Clear all scores" (which says
 * chat is kept), lost every conversation at the next start.
 */
function getSavedChat(): Record<string, ChatMessage[]> {
  try {
    const saved = window.localStorage.getItem(HISTORY_STORAGE_KEY);
    if (!saved) return {};
    const parsed = JSON.parse(saved) as Partial<PersistedHistory>;
    const selectedModel = typeof parsed.selectedModel === 'string' ? parsed.selectedModel : 'qwen2.5:7b';
    return normalizeSavedChatMessagesByModel(parsed.chatMessagesByModel, parsed.chatMessages, selectedModel);
  } catch {
    return {};
  }
}

function getSavedClearedTopMatches(): Set<string> {
  try {
    const saved = window.localStorage.getItem(CLEARED_TOP_MATCHES_STORAGE_KEY);
    if (!saved) return new Set<string>();
    const parsed = JSON.parse(saved);
    if (!Array.isArray(parsed)) return new Set<string>();
    return new Set(parsed.filter((item): item is string => typeof item === 'string'));
  } catch {
    return new Set<string>();
  }
}

function normalizeSavedChatMessages(value: unknown): ChatMessage[] {
  if (!Array.isArray(value)) return [welcomeChatMessage];

  const messages = value.filter(isChatMessage);
  const conversation = messages.filter((message) => message.id !== welcomeChatMessage.id).slice(-99);
  return [welcomeChatMessage, ...conversation];
}

function normalizeSavedChatMessagesByModel(
  byModel: unknown,
  legacyMessages: unknown,
  legacyModel: string,
): Record<string, ChatMessage[]> {
  if (byModel !== null && typeof byModel === 'object' && !Array.isArray(byModel)) {
    const result: Record<string, ChatMessage[]> = {};
    for (const [key, val] of Object.entries(byModel as Record<string, unknown>)) {
      result[key] = normalizeSavedChatMessages(val);
    }
    return result;
  }
  // Migrate old flat chatMessages → put under the selected model's key
  if (legacyModel && Array.isArray(legacyMessages) && legacyMessages.length > 0) {
    return { [legacyModel]: normalizeSavedChatMessages(legacyMessages) };
  }
  return {};
}

function isChatMessage(value: unknown): value is ChatMessage {
  if (!isRecord(value)) return false;
  return (
    typeof value.id === 'string' &&
    (value.role === 'user' || value.role === 'agent') &&
    typeof value.content === 'string'
  );
}


// Its own component so it can hold a hook. Inline in the parent's JSX it was the
// one dialog left claiming aria-modal with nothing behind the claim — no focus
// moved in, no trap, no Escape — while AppBuilderPreviewModal, rendered
// directly above it, had all three.
// The rotating tips, from the one place definitions live. They used to be
// written out here, which meant the explanations existed only in Advanced Mode
// — shown to the people who needed them least. See lib/glossary.ts.


export default App;
