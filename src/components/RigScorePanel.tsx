// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
import { useEffect, useMemo, useState } from 'react';
import { agentArcadeApi, isDesktopRuntime } from '../api';
import { formatDateTime, formatDay, formatGb, formatThroughputValue } from '../lib/format';
import { formatLocale } from '../lib/formatLocale';
import { gpuWord, spillWord } from '../lib/machineWords';
import {
  RIG_HEADLINE_TIER,
  RIG_REFERENCE_MACHINE,
  RIG_REFERENCES,
  RIG_TIERS,
  RIG_WORKLOAD,
  rigPoints,
  type RigPoints,
  type RigTier,
  type RigTierId,
} from '../lib/rigScore';
import { describeChange, historyRows, latestByTier } from '../lib/rigScoreHistory';
import { describeDisturbance, rigHeadline, tierAvailability, tiersToRun, tooBigText, type RigProgress, type RigResult } from '../lib/rigScoreRun';
import { RIG_SPEED_BANDS, bandRange, promptWaitSeconds, speedBand } from '../lib/rigScoreScale';
import { rigScoreBusy, rigScoreSession as session, useRigScoreSession } from '../lib/rigScoreLive';
import { largestCardGb } from '../lib/modelGrade';
import { boardRows, type RigBoardReply } from '../lib/rigScoreBoard';
import type { ScoreboardInfo } from '../lib/rigScoreSubmit';
import type { GpuContention, OllamaStatus, PullProgressUpdate, SystemProfile } from '../types';
import { CodingAgentCheck } from './CodingAgentCheck';
import { DraftDecodingCheck } from './DraftDecodingCheck';
import { ContextEndurance } from './ContextEndurance';
import { GpuContentionNote } from './GpuContentionNote';
import { PalCheck } from './PalCheck';
import { RigShareDialog } from './RigShareDialog';
import './RigScorePanel.css';

const tierById = (id: RigTierId): RigTier => RIG_TIERS.find((tier) => tier.id === id) ?? RIG_TIERS[0];

function formatTps(value: number): string {
  const rounded = formatThroughputValue(value);
  return rounded === null ? '--' : Number(rounded).toLocaleString(formatLocale());
}

const formatPoints = (points: number) => points.toLocaleString(formatLocale());
const shortDigest = (digest?: string) => (digest ? digest.replace(/^sha256-/, '').slice(0, 12) : null);

function progressText(progress: RigProgress | null): string {
  if (!progress || progress.phase === 'checking') return 'Checking Ollama…';
  if (progress.phase === 'loading') return 'Loading the model (warm-up, not timed)…';
  if (progress.phase === 'unloading') return 'Unloading the model…';
  return `Timed run ${progress.run} of ${progress.of}…`;
}

/** What a disturbed run was disturbed by, short, for a table cell (the full sentence is describeDisturbance's). */
const disturbedBecause = (result: RigResult, shared: boolean) => (result.disturbedBy ?? []).join('; ') || `something else used the ${gpuWord(shared)}`;

function pointsText(points: RigPoints, disturbed = false): string {
  // The points exist, but a run something else disturbed is not offered as a score.
  if (disturbed) return 'Not a clean score';
  if (points.kind === 'points') return formatPoints(points.points);
  if (points.kind === 'pending') return 'After the reference is measured';
  return 'No points: not the same test as the reference';
}

function downloadText(progress: PullProgressUpdate | undefined): string | null {
  if (!progress) return null;
  if (progress.phase === 'queued') return 'Waiting to download';
  if (progress.phase === 'paused') return 'Download paused';
  if (progress.phase === 'started' || progress.phase === 'pulling') {
    return progress.percent == null ? 'Downloading' : `Downloading, ${Math.round(progress.percent)}%`;
  }
  return null;
}

export function RigScorePanel({
  system,
  ollama,
  busy,
  pullProgressByModel,
  onDownloadModel,
}: {
  system: SystemProfile;
  ollama: OllamaStatus;
  /** A show or test is running: the graphics card is taken. */
  busy: boolean;
  pullProgressByModel: Record<string, PullProgressUpdate>;
  /** Opens the download consent dialog for a tier's model; false when it cannot. */
  onDownloadModel: (model: string) => boolean;
}) {
  // App's session, so a run outlives a visit to another tab and App knows the card is busy.
  const state = useRigScoreSession();
  const [contention, setContention] = useState<GpuContention | null>(null);
  const [downloadNote, setDownloadNote] = useState<string | null>(null);
  // Share shows only once this copy knows where the scoreboard is (electron/scoreboard.cjs).
  const [scoreboard, setScoreboard] = useState<ScoreboardInfo | null>(null);
  const [sharing, setSharing] = useState<RigResult | null>(null);
  // The board under the tiers: the tier the person picked, or the hero's until they do.
  const [pickedBoardTier, setPickedBoardTier] = useState<RigTierId | null>(null);
  const [board, setBoard] = useState<{ tier: RigTierId; reply: RigBoardReply } | null>(null);
  // Bumped after a share, so the board shows the new row without a visit elsewhere.
  const [boardReads, setBoardReads] = useState(0);

  useEffect(() => {
    let live = true;
    agentArcadeApi.getScoreboardInfo?.().then((info) => { if (live) setScoreboard(info); }).catch(() => {});
    return () => { live = false; };
  }, []);

  useEffect(() => {
    let live = true;
    agentArcadeApi.getGpuContention().then((reading) => { if (live) setContention(reading); }).catch(() => {});
    return () => { live = false; };
  }, []);

  const installed = useMemo(() => ollama.models.map((model) => model.name), [ollama.models]);
  const shared = Boolean(system.gpu.isUnifiedMemory);
  // The session words its own failures (busy, shared) and needs to know which computer this is.
  useEffect(() => { session.setSharedMemory(shared); }, [shared]);
  // One card's memory: a tier runs on one card, which is what its result names (readRigMachine).
  const machine = { vramGb: largestCardGb(system.gpu), isUnifiedMemory: system.gpu.isUnifiedMemory };
  const latest = useMemo(() => latestByTier(state.history), [state.history]);
  const rows = useMemo(() => historyRows(state.history), [state.history]);
  const runnable = tiersToRun(machine, installed);
  const running = state.running;
  const canRun = ollama.ready && !busy && !rigScoreBusy(state) && Boolean(agentArcadeApi.runRigScore);

  // The headline is the Standard tier. Until it has a result, the hero shows
  // the tier that has one, says what the Standard tier needs, and gives no
  // speed band: a 3B model writing fast says little about the 8B headline.
  const { result: heroResult, band: heroBand } = rigHeadline(latest);
  const heroTier = heroResult ? tierById(heroResult.tier) : tierById(RIG_HEADLINE_TIER);
  const heroPoints = heroResult ? rigPoints(heroResult.measure, heroResult.stamp) : null;
  const headlineTier = tierById(RIG_HEADLINE_TIER);
  const headlineAvailability = tierAvailability(headlineTier, machine, installed);

  const boardTier = pickedBoardTier ?? heroTier.id;
  const boardShown = Boolean(scoreboard?.available && agentArcadeApi.getScoreboard);
  // A board for another tier reads as "Reading the board…" until this one lands;
  // after a share the old rows stay up until the new reply replaces them.
  useEffect(() => {
    if (!boardShown) return undefined;
    let live = true;
    agentArcadeApi.getScoreboard?.(boardTier)
      .then((reply) => { if (live) setBoard({ tier: boardTier, reply }); })
      .catch(() => { if (live) setBoard({ tier: boardTier, reply: { ok: false, error: 'RigMatch couldn\'t read the scoreboard. Try again later.' } }); });
    return () => { live = false; };
  }, [boardShown, boardTier, boardReads]);

  const requestDownload = (model: string) => {
    setDownloadNote(onDownloadModel(model)
      ? null
      : `RigMatch could not offer ${model} yet: the model list has not loaded. Try again in a moment.`);
  };

  const reference = RIG_REFERENCES[RIG_HEADLINE_TIER] ?? RIG_REFERENCES.light;

  return (
    <section className="panel rigscore-page" aria-label="Speed score">
      <header className="page-head">
        <div>
          <h2>Speed score</h2>
          <p>
            How fast this PC runs local AI, as a number you can set beside another computer&apos;s.
            Every computer runs the same test on the same models. It is separate from the Match Score.
          </p>
        </div>
        <div className="page-head-actions">
          {running ? (
            <button type="button" className="btn btn-line" onClick={session.stop}>Stop</button>
          ) : (
            <button
              type="button"
              className="btn btn-gold"
              disabled={!canRun || runnable.length === 0}
              onClick={() => { void session.runTiers(runnable); }}
            >
              Run the speed test
            </button>
          )}
        </div>
      </header>

      <div className="rigscore-notes" role="status">
        {running && (
          <p>
            <strong>Testing the {tierById(running.tier).label} tier.</strong> {progressText(state.progress)}
            {running.queued.length > 0 && ` Then ${running.queued.map((id) => tierById(id).label).join(', ')}.`}
          </p>
        )}
        {!isDesktopRuntime && <p>This is the browser preview, so these numbers are samples, not a measurement of your computer.</p>}
        {isDesktopRuntime && !ollama.ready && <p>Ollama is not running, so the speed test cannot start. My PC › Overview shows how to start it.</p>}
        {busy && !running && <p>A test is running. The speed test waits until it has finished, so the two do not share the {gpuWord(shared)}.</p>}
        {ollama.ready && runnable.length === 0 && !running && <p>No tier is ready to run yet. Each tier below says what it needs.</p>}
        {state.saveFailed && <p>The last result could not be saved: this computer&apos;s storage for RigMatch is full. It stays until RigMatch closes.</p>}
        {downloadNote && <p>{downloadNote}</p>}
      </div>
      <GpuContentionNote contention={contention} />

      <div className="rigscore-hero">
        <div className="rigscore-headline">
          {heroResult && heroPoints ? (
            <>
              <span className="rigscore-kicker">RigScore · {heroTier.label} tier · {heroTier.model}{heroResult.disturbed ? ' · disturbed run' : ''}</span>
              {heroPoints.kind === 'points' && !heroResult.disturbed ? (
                <p className="rigscore-number"><strong>{formatPoints(heroPoints.points)}</strong> <span>points</span></p>
              ) : (
                <p className="rigscore-number"><strong>{formatTps(heroResult.measure.decodeTps)}</strong> <span>tok/s writing</span></p>
              )}
              {heroResult.disturbed && <p className="rigscore-sub">Not a clean score. {describeDisturbance(heroResult.disturbedBy, shared)}</p>}
              {heroBand && !heroResult.disturbed && <p className="rigscore-band"><b>{heroBand.label}.</b> {heroBand.feel}</p>}
              {!heroResult.disturbed && heroPoints.kind === 'pending' && <p className="rigscore-sub">Points after the reference is measured.</p>}
              {!heroResult.disturbed && heroPoints.kind === 'not-comparable' && <p className="rigscore-sub">No points: {heroPoints.notes.join(' ')}</p>}
              {!heroResult.disturbed && heroPoints.kind === 'points' && heroPoints.notes.length > 0 && (
                <p className="rigscore-sub">Against the reference: {heroPoints.notes.join(' ')}</p>
              )}
              {heroResult.tier !== RIG_HEADLINE_TIER && (
                <p className="rigscore-sub">
                  This is the {heroTier.label} tier ({heroTier.model}). The headline and its speed band come from the{' '}
                  {headlineTier.label} tier ({headlineTier.model}).{' '}
                  {headlineAvailability.kind === 'needs-download' && `It needs a ${formatGb(headlineAvailability.sizeGb)} download first.`}
                  {headlineAvailability.kind === 'too-big' && (shared ? `This computer's shared memory is too small for it, so it is not run.` : `This PC's graphics card is too small for it, so it is not run.`)}
                  {headlineAvailability.kind === 'ready' && 'Run it to see it here.'}
                </p>
              )}
            </>
          ) : (
            <>
              <span className="rigscore-kicker">RigScore</span>
              <p className="rigscore-empty">No speed score yet</p>
              <p className="rigscore-sub">
                Run the speed test to measure this PC. Each tier loads its model, warms it up, then times three runs:
                about a minute a tier on most {shared ? 'computers' : 'graphics cards'}.
              </p>
            </>
          )}
        </div>
        <ol className="rigscore-scale" aria-label="What the writing speed feels like">
          {RIG_SPEED_BANDS.map((band) => (
            <li key={band.id} aria-current={heroBand?.id === band.id && !heroResult?.disturbed ? 'true' : undefined}>
              <b>{band.label}</b>
              <span>{bandRange(band)}</span>
              <em>{band.feel}</em>
            </li>
          ))}
        </ol>
      </div>

      <h3 className="mypc-heading">Tiers</h3>
      <table className="rigscore-table rigscore-tiers">
        <thead>
          <tr>
            <th scope="col">Tier</th>
            <th scope="col">Model</th>
            <th scope="col">Writing</th>
            <th scope="col">Reading the prompt</th>
            <th scope="col">Points</th>
            <th scope="col"><span className="sr-only">Status</span></th>
          </tr>
        </thead>
        <tbody>
          {RIG_TIERS.map((tier) => {
            const result = latest[tier.id];
            // The newest run of the tier, which is not the result shown when it was disturbed.
            const newest: RigResult | undefined = state.history.find((entry) => entry.tier === tier.id);
            const availability = tierAvailability(tier, machine, installed);
            const isRunning = running?.tier === tier.id;
            const isQueued = running?.queued.includes(tier.id) ?? false;
            const message = state.messages[tier.id];
            const download = downloadText(pullProgressByModel[tier.model]);
            const band = result ? speedBand(result.measure.decodeTps) : null;
            const wait = result ? promptWaitSeconds(result.measure.prefillTps, RIG_WORKLOAD.promptTokensTarget) : null;
            return (
              <tr key={tier.id} className={isRunning ? 'running' : undefined}>
                <td data-label="Tier">
                  <strong>{tier.label}</strong>
                  {tier.id === RIG_HEADLINE_TIER && <small>Headline</small>}
                </td>
                <td data-label="Model">
                  <span className="figure">{tier.model}</span>
                  {result ? (
                    <small>
                      {[result.stamp.quantization, shortDigest(result.stamp.modelDigest),
                        result.measure.loadSeconds > 0 ? `loads in ${result.measure.loadSeconds.toFixed(1)} s` : null].filter(Boolean).join(' · ')}
                    </small>
                  ) : <small>{availability.kind === 'ready' ? 'Installed' : `${formatGb(tier.sizeGb)} download`}</small>}
                </td>
                <td data-label="Writing">
                  {result ? (
                    <>
                      <span className="figure">{formatTps(result.measure.decodeTps)} tok/s</span>
                      {band && !result.disturbed && <small>{band.label}</small>}
                    </>
                  ) : <span className="rigscore-dim">--</span>}
                </td>
                <td data-label="Reading the prompt">
                  {result ? (
                    <>
                      <span className="figure">{formatTps(result.measure.prefillTps)} tok/s</span>
                      {wait !== null && <small>A page-long prompt in {wait < 10 ? wait.toFixed(1) : Math.round(wait)} s</small>}
                    </>
                  ) : <span className="rigscore-dim">--</span>}
                </td>
                <td data-label="Points">
                  {result
                    ? <span className={rigPoints(result.measure, result.stamp).kind === 'points' && !result.disturbed ? 'figure' : 'rigscore-dim'}>{pointsText(rigPoints(result.measure, result.stamp), result.disturbed)}</span>
                    : <span className="rigscore-dim">--</span>}
                  {result?.disturbed && <small>Disturbed: {disturbedBecause(result, shared)}. Run it again.</small>}
                  {newest?.disturbed && newest.id !== result?.id && (
                    <small>The latest run was disturbed ({disturbedBecause(newest, shared)}), so it is not used here.</small>
                  )}
                  {result && result.gpuShare !== null && result.gpuShare < 0.99 && (
                    <small>Ran {Math.round(result.gpuShare * 100)}% on the {gpuWord(shared)}; the rest {spillWord(shared)}.</small>
                  )}
                </td>
                <td data-label="Status" className="rigscore-status">
                  {isRunning && <span>{progressText(state.progress)}</span>}
                  {!isRunning && isQueued && <span>Next</span>}
                  {!isRunning && !isQueued && availability.kind === 'too-big' && (
                    <span>{tooBigText(availability)}</span>
                  )}
                  {!isRunning && !isQueued && availability.kind === 'needs-download' && (
                    download ? <span>{download}</span> : (
                      <button type="button" className="btn btn-line btn-sm" onClick={() => requestDownload(tier.model)} disabled={!ollama.ready}>
                        Download ({formatGb(availability.sizeGb)})
                      </button>
                    )
                  )}
                  {!isRunning && !isQueued && availability.kind === 'ready' && (
                    <button
                      type="button"
                      className="btn btn-line btn-sm"
                      disabled={!canRun}
                      onClick={() => { void session.runTiers([tier]); }}
                      aria-label={`Run the ${tier.label} tier`}
                    >
                      {result ? 'Run again' : 'Run'}
                    </button>
                  )}
                  {result && scoreboard?.available && !isRunning && !isQueued && (
                    result.sharedAt
                      ? <small className="rigscore-shared" title={`Shared ${formatDateTime(result.sharedAt)}`}>Shared</small>
                      : (
                        <button type="button" className="btn btn-line btn-sm" onClick={() => setSharing(result)} aria-label={`Share the ${tier.label} result`}>
                          Share
                        </button>
                      )
                  )}
                  {message && !isRunning && <small className="rigscore-message">{message}</small>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      {heroResult && (
        <>
          <h3 className="mypc-heading">What was measured</h3>
          <dl className="rigscore-stamp">
            <div><dt>{shared ? 'GPU' : 'Graphics card'}</dt><dd>{heroResult.stamp.gpu ?? 'Not read'}</dd></div>
            <div><dt>{shared ? 'Shared memory' : 'Graphics memory'}</dt><dd>{heroResult.stamp.vramGb ? formatGb(heroResult.stamp.vramGb) : 'Not read'}</dd></div>
            <div><dt>Driver</dt><dd>{heroResult.stamp.driverVersion ?? 'Not read'}</dd></div>
            <div><dt>Ollama</dt><dd>{heroResult.stamp.ollamaVersion ?? 'Not read'}</dd></div>
            <div><dt>RigMatch</dt><dd>{heroResult.stamp.appVersion}</dd></div>
            <div><dt>Model file</dt><dd>{[heroResult.stamp.quantization, shortDigest(heroResult.stamp.modelDigest)].filter(Boolean).join(' · ') || 'Not confirmed'}</dd></div>
            <div><dt>Test</dt><dd>Version {heroResult.stamp.workloadVersion}, {heroResult.stamp.numCtx.toLocaleString(formatLocale())} context</dd></div>
            <div><dt>Measured</dt><dd>{formatDateTime(heroResult.completedAt)}</dd></div>
          </dl>
        </>
      )}

      {rows.length > 0 && (
        <>
          <h3 className="mypc-heading">Past runs on this PC</h3>
          <table className="rigscore-table rigscore-history">
            <thead>
              <tr>
                <th scope="col">When</th>
                <th scope="col">Tier</th>
                <th scope="col">Writing</th>
                <th scope="col">Reading the prompt</th>
                <th scope="col">Points</th>
                <th scope="col">Latest run against this one</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ result, latest: isLatest, sinceThen }) => (
                <tr key={result.id}>
                  <td data-label="When">{formatDateTime(result.completedAt)}</td>
                  <td data-label="Tier">{tierById(result.tier).label}</td>
                  <td data-label="Writing"><span className="figure">{formatTps(result.measure.decodeTps)} tok/s</span></td>
                  <td data-label="Reading the prompt"><span className="figure">{formatTps(result.measure.prefillTps)} tok/s</span></td>
                  <td data-label="Points">
                    <span className={rigPoints(result.measure, result.stamp).kind === 'points' && !result.disturbed ? 'figure' : 'rigscore-dim'}>
                      {pointsText(rigPoints(result.measure, result.stamp), result.disturbed)}
                    </span>
                    {result.disturbed && <small>Disturbed: {disturbedBecause(result, shared)}.</small>}
                  </td>
                  <td data-label="Latest run against this one">
                    {isLatest && <span className="rigscore-dim">Latest</span>}
                    {sinceThen?.comparable && (
                      <>
                        <span>{describeChange(sinceThen.changePct)}</span>
                        {sinceThen.notes.length > 0 && <small>{sinceThen.notes.join(' ')}</small>}
                      </>
                    )}
                    {sinceThen && !sinceThen.comparable && (
                      <>
                        <span className="rigscore-dim">Not compared</span>
                        <small>{sinceThen.notes.join(' ')}</small>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      {boardShown && scoreboard && (
        <>
          <h3 className="mypc-heading">Scoreboard</h3>
          <p className="rigscore-board-intro">
            Speed scores people shared, by graphics card. Each figure is the middle value of everyone's results for that card.
            A share shows within five minutes.
          </p>
          <div className="rigscore-board-tiers" role="group" aria-label="Scoreboard tier">
            {RIG_TIERS.map((tier) => (
              <button
                key={tier.id}
                type="button"
                className="btn btn-line btn-sm"
                aria-pressed={boardTier === tier.id}
                onClick={() => setPickedBoardTier(tier.id)}
              >
                {tier.label}
              </button>
            ))}
          </div>
          {(!board || board.tier !== boardTier) && <p className="rigscore-board-note" role="status">Reading the board…</p>}
          {board && board.tier === boardTier && !board.reply.ok && <p className="rigscore-board-note" role="status">{board.reply.error}</p>}
          {board && board.tier === boardTier && board.reply.ok && (() => {
            const shown = board.reply.board;
            const rows = boardRows(shown, latest[boardTier]?.stamp);
            return (
              <>
                <p className="rigscore-board-note">
                  {shown.model}.{' '}
                  {shown.reference
                    ? `The reference PC (${shown.reference.gpu}, ${formatGb(shown.reference.vramGb)}) is 1,000 points.`
                    : 'No reference PC has been measured for this tier yet, so there are no points.'}
                </p>
                {rows.length === 0 ? (
                  <p className="rigscore-board-note">No results for this tier yet. Share one and yours is the first.</p>
                ) : (
                  <table className="rigscore-table rigscore-board" aria-label={`${shown.tier} tier board`}>
                    <thead>
                      <tr>
                        <th scope="col">Graphics card</th>
                        <th scope="col">Memory</th>
                        <th scope="col">Results</th>
                        <th scope="col">Writing, tok/s</th>
                        <th scope="col">Reading, tok/s</th>
                        <th scope="col">Points</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((row) => (
                        <tr key={`${row.gpu}|${row.vramGb ?? ''}`} className={row.mine ? 'rigscore-board-mine' : undefined}>
                          <td>{row.gpu}{row.mine && <small>this PC</small>}</td>
                          <td>{row.vramGb === null ? 'Not named' : formatGb(row.vramGb)}</td>
                          <td>{row.results.toLocaleString(formatLocale())}</td>
                          <td>{formatTps(row.decodeTps)}</td>
                          <td>{formatTps(row.prefillTps)}</td>
                          <td>{row.points === null ? 'No points' : formatPoints(row.points)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </>
            );
          })()}
          <p className="rigscore-board-note">
            <a className="mini-button outline" href={scoreboard.boardUrl} target="_blank" rel="noopener noreferrer">See the full board</a>
          </p>
        </>
      )}

      <ContextEndurance models={ollama.models} ready={ollama.ready} busy={busy} sharedMemory={shared} />
      <CodingAgentCheck models={ollama.models} ready={ollama.ready} busy={busy} sharedMemory={shared} />
      <DraftDecodingCheck models={ollama.models} ready={ollama.ready} busy={busy} sharedMemory={shared} />
      <PalCheck models={ollama.models} ready={ollama.ready} busy={busy} sharedMemory={shared} />

      <p className="rigscore-footnote">
        1,000 points is the reference PC, an {RIG_REFERENCE_MACHINE}
        {reference ? `, measured ${formatDay(reference.measuredOn)}` : ''}. Twice as fast at both writing and reading is 2,000.
        Writing is how fast the answer comes out; reading is how fast the model takes in your prompt.
        Two runs are compared only when the model files, the test version and the context size match;
        a different Ollama or driver is named beside the comparison.
        {scoreboard?.available ? ' Results stay on this PC unless you press Share on one.' : ' Results stay on this PC.'}
      </p>

      {sharing && scoreboard && (
        <RigShareDialog
          result={sharing}
          boardUrl={scoreboard.boardUrl}
          onClose={() => setSharing(null)}
          onShared={(id) => { session.markShared(id); setBoardReads((reads) => reads + 1); }}
        />
      )}
    </section>
  );
}
