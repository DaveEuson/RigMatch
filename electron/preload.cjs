// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
const { contextBridge, ipcRenderer } = require('electron');

// The regional format for dates and numbers, passed by main.cjs as a command
// line argument so the page has it before its first render, with no round trip.
const FORMAT_LOCALE_ARG = '--rigmatch-format-locale=';
const formatLocaleArg = process.argv.find((arg) => arg.startsWith(FORMAT_LOCALE_ARG));

const api = {
  formatLocale: formatLocaleArg ? formatLocaleArg.slice(FORMAT_LOCALE_ARG.length) : undefined,
  getSystemProfile: (options) => ipcRenderer.invoke('system:getProfile', options),
  // Credentials, encrypted by the system in the main process (secretStore.cjs).
  secrets: {
    get: (name) => ipcRenderer.invoke('secrets:get', name),
    set: (name, value) => ipcRenderer.invoke('secrets:set', name, value),
  },
  publishAppPreview: (html) => ipcRenderer.invoke('preview:publish', html),
  getGpuContention: () => ipcRenderer.invoke('system:getGpuContention'),
  getOllamaStatus: (baseUrl) => ipcRenderer.invoke('ollama:getStatus', baseUrl),
  getLmStudioStatus: (baseUrl) => ipcRenderer.invoke('lmstudio:getStatus', baseUrl),
  getEngineServers: (ports) => ipcRenderer.invoke('engines:getStatus', ports),
  getOllamaCatalog: (options) => ipcRenderer.invoke('ollama:getCatalog', options),
  openOllamaDownload: () => ipcRenderer.invoke('ollama:openDownload'),
  scanLan: () => ipcRenderer.invoke('network:scanLan'),
  addHostByAddress: (address) => ipcRenderer.invoke('network:addHostByAddress', address),
  pullModel: (request) => ipcRenderer.invoke('ollama:pullModel', request),
  abortPull: (progressId, reason) => ipcRenderer.invoke('ollama:abortPull', progressId, reason),
  deleteModel: (request) => ipcRenderer.invoke('ollama:deleteModel', request),
  runAdvancedGenerate: (request) => ipcRenderer.invoke('ollama:advancedGenerate', request),
  // ComfyUI, the image-generation runtime. Separate from the Ollama calls
  // above because it is a separate server with a different shape: submit a
  // graph, poll, then fetch the image by name.
  getComfyStatus: (baseUrl) => ipcRenderer.invoke('comfy:getStatus', baseUrl),
  comfySubmit: (baseUrl, graph, clientId) => ipcRenderer.invoke('comfy:submit', baseUrl, graph, clientId),
  comfyHistory: (baseUrl, promptId) => ipcRenderer.invoke('comfy:history', baseUrl, promptId),
  comfyImage: (baseUrl, ref) => ipcRenderer.invoke('comfy:image', baseUrl, ref),
  comfyInterrupt: (baseUrl, promptId) => ipcRenderer.invoke('comfy:interrupt', baseUrl, promptId),
  comfyFree: (baseUrl) => ipcRenderer.invoke('comfy:free', baseUrl),
  comfyPickFolder: () => ipcRenderer.invoke('comfy:pickFolder'),
  comfyVerifyFolder: (folder, serverCheckpoints) => ipcRenderer.invoke('comfy:verifyFolder', folder, serverCheckpoints),
  comfyLocateFolder: (baseUrl, serverCheckpoints) => ipcRenderer.invoke('comfy:locateFolder', baseUrl, serverCheckpoints),
  comfyFindLaunchers: (folder) => ipcRenderer.invoke('comfy:findLaunchers', folder),
  comfyLaunch: (folder, launcherPath) => ipcRenderer.invoke('comfy:launch', folder, launcherPath),
  comfyDownloadModel: (request) => ipcRenderer.invoke('comfy:downloadModel', request),
  comfyAbortDownload: (progressId) => ipcRenderer.invoke('comfy:abortDownload', progressId),
  /**
   * RigMatch Chat asking, through the loopback bridge, for a picture.
   *
   * The request arrives in the renderer because that is where the graph is
   * built — the same path the app's own chat uses, rather than a parallel one
   * that could drift from it.
   */
  onBridgeGenerateRequest: (callback) => {
    const listener = (_event, request) => callback(request);
    ipcRenderer.on('bridge:generateRequest', listener);
    return () => ipcRenderer.removeListener('bridge:generateRequest', listener);
  },
  reportBridgeGenerateResult: (result) => ipcRenderer.invoke('bridge:generateResult', result),
  /** RigMatch Chat asking RigMatch to test a model, rather than use it. */
  onBridgeTestRequest: (callback) => {
    const listener = (_event, request) => callback(request);
    ipcRenderer.on('bridge:testRequest', listener);
    return () => ipcRenderer.removeListener('bridge:testRequest', listener);
  },
  reportBridgeTestResult: (result) => ipcRenderer.invoke('bridge:testResult', result),
  /** RigMatch Chat asking to stop something it started. */
  onBridgeGenerateStop: (callback) => {
    const listener = (_event, request) => callback(request);
    ipcRenderer.on('bridge:generateStop', listener);
    return () => ipcRenderer.removeListener('bridge:generateStop', listener);
  },
  onComfyDownloadProgress: (callback) => {
    const listener = (_event, progress) => callback(progress);
    ipcRenderer.on('comfy:downloadProgress', listener);
    return () => ipcRenderer.removeListener('comfy:downloadProgress', listener);
  },
  openRouterGenerate: (request) => ipcRenderer.invoke('judge:openRouterGenerate', request),
  abortAdvancedGenerate: (streamId) => ipcRenderer.invoke('ollama:abortAdvancedGenerate', streamId),
  cancelBenchmark: (progressId) => ipcRenderer.invoke('benchmark:cancel', progressId),
  onAdvancedGenerateProgress: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('advanced-generate:progress', listener);
    return () => ipcRenderer.removeListener('advanced-generate:progress', listener);
  },
  runBenchmark: (request) => ipcRenderer.invoke('benchmark:run', request),
  retestBenchmarkPrompt: (request) => ipcRenderer.invoke('benchmark:retestPrompt', request),
  onBenchmarkProgress: (callback) => {
    const listener = (_event, update) => callback(update);
    ipcRenderer.on('benchmark:progress', listener);
    return () => ipcRenderer.removeListener('benchmark:progress', listener);
  },
  /** A drawing round's SVG to draw as a PNG for a judge that can see (main.cjs, requestDrawingPicture). */
  onDrawingPictureRequest: (callback) => {
    const listener = (_event, request) => callback(request);
    ipcRenderer.on('drawing:pictureRequest', listener);
    return () => ipcRenderer.removeListener('drawing:pictureRequest', listener);
  },
  reportDrawingPicture: (result) => ipcRenderer.invoke('drawing:pictureResult', result),
  getActiveBenchmark: () => ipcRenderer.invoke('benchmark:getActive'),
  onBenchmarkStatus: (callback) => {
    const listener = (_event, status) => callback(status);
    ipcRenderer.on('benchmark:status', listener);
    return () => ipcRenderer.removeListener('benchmark:status', listener);
  },
  // RigScore: one tier of the speed test at a time (electron/rigScoreRunner.cjs).
  runRigScore: (request) => ipcRenderer.invoke('rigscore:run', request),
  cancelRigScore: (progressId) => ipcRenderer.invoke('rigscore:cancel', progressId),
  // The scoreboard (electron/scoreboard.cjs): whether sharing is set up, and one result sent.
  getScoreboardInfo: () => ipcRenderer.invoke('rigscore:scoreboardInfo'),
  shareRigScore: (submission) => ipcRenderer.invoke('rigscore:share', submission),
  getScoreboard: (tier) => ipcRenderer.invoke('rigscore:board', tier),
  onRigScoreProgress: (callback) => {
    const listener = (_event, update) => callback(update);
    ipcRenderer.on('rigscore:progress', listener);
    return () => ipcRenderer.removeListener('rigscore:progress', listener);
  },
  // Context endurance: one model at 2K, 8K and 16K (electron/enduranceRunner.cjs).
  // Stop is cancelRigScore: it shares the speed test's slot.
  runEndurance: (request) => ipcRenderer.invoke('endurance:run', request),
  onEnduranceProgress: (callback) => {
    const listener = (_event, update) => callback(update);
    ipcRenderer.on('endurance:progress', listener);
    return () => ipcRenderer.removeListener('endurance:progress', listener);
  },
  // The pal check: one model plays a person in a short chat (electron/palCheckRunner.cjs).
  // Stop is cancelRigScore too.
  runPalCheck: (request) => ipcRenderer.invoke('pal:run', request),
  onPalProgress: (callback) => {
    const listener = (_event, update) => callback(update);
    ipcRenderer.on('pal:progress', listener);
    return () => ipcRenderer.removeListener('pal:progress', listener);
  },
  // The coding-agent check: tool jobs and a long prompt on one model (electron/codingAgentRunner.cjs).
  // Stop is cancelRigScore too.
  runCodingCheck: (request) => ipcRenderer.invoke('coding:run', request),
  onCodingProgress: (callback) => {
    const listener = (_event, update) => callback(update);
    ipcRenderer.on('coding:progress', listener);
    return () => ipcRenderer.removeListener('coding:progress', listener);
  },
  // The draft decoding check: the same answers with drafting on and off (electron/draftCheckRunner.cjs).
  // Stop is cancelRigScore too.
  runDraftCheck: (request) => ipcRenderer.invoke('draft:run', request),
  onDraftProgress: (callback) => {
    const listener = (_event, update) => callback(update);
    ipcRenderer.on('draft:progress', listener);
    return () => ipcRenderer.removeListener('draft:progress', listener);
  },
  onPullProgress: (callback) => {
    const listener = (_event, update) => callback(update);
    ipcRenderer.on('ollama:pullProgress', listener);
    return () => ipcRenderer.removeListener('ollama:pullProgress', listener);
  },
  sendChat: (request) => ipcRenderer.invoke('chat:send', request),
  getLogs: (limit) => ipcRenderer.invoke('logs:list', limit),
  appendLog: (entry) => ipcRenderer.invoke('logs:append', entry),
  clearLogs: () => ipcRenderer.invoke('logs:clear'),
  openLogsFolder: () => ipcRenderer.invoke('logs:openFolder'),
  checkForUpdates: (channel) => ipcRenderer.invoke('app:checkForUpdates', channel),
  openUpdatePage: (channel, url) => ipcRenderer.invoke('app:openUpdatePage', channel, url),
  closeApp: () => ipcRenderer.invoke('app:closeReady'),
  cancelCloseApp: () => ipcRenderer.invoke('app:closeCanceled'),
  onAppCloseRequest: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('app:closeRequested', listener);
    return () => ipcRenderer.removeListener('app:closeRequested', listener);
  },
  syncScores: (scores) => ipcRenderer.invoke('scores:sync', scores),
  openChatApp: () => ipcRenderer.invoke('app:openChatApp'),
  checkAutoUpdate: () => ipcRenderer.invoke('app:checkAutoUpdate'),
  downloadUpdate: () => ipcRenderer.invoke('app:downloadUpdate'),
  installUpdate: () => ipcRenderer.invoke('app:installUpdate'),
  onUpdaterStatus: (callback) => {
    const listener = (_event, status) => callback(status);
    ipcRenderer.on('updater:status', listener);
    return () => ipcRenderer.removeListener('updater:status', listener);
  },
  startOllamaInstall: () => ipcRenderer.invoke('ollama:startInstall'),
  cancelOllamaInstall: () => ipcRenderer.invoke('ollama:cancelInstall'),
  launchOllamaInstaller: (installerPath) => ipcRenderer.invoke('ollama:launchInstaller', installerPath),
  onOllamaInstallProgress: (callback) => {
    const listener = (_event, progress) => callback(progress);
    ipcRenderer.on('ollama:installProgress', listener);
    return () => ipcRenderer.removeListener('ollama:installProgress', listener);
  },
};

contextBridge.exposeInMainWorld('agentArcade', api);
