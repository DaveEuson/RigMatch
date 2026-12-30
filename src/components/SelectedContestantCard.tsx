// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
import { formatGb, formatThroughput } from '../lib/format';
import type { ModelProfile } from '../lib/modelCatalog';
import { describeAbilities, describeFitPlainly, downloadBlockedLabel, getFriendlyModelName, getHardwareFit, getSelectedContestantBlurb, isVisiblePullProgress } from '../lib/modelCatalog';
import { downloadCloseAction } from '../lib/downloadStatus';
import { draftsNow } from '../lib/draftCheck';
import { getModelOrigin } from '../lib/modelOrigins';
import type { RunDelta } from '../lib/runHistory';
import type { ModelRow, PullProgressUpdate, TestedModelScore } from '../types';
import { AvatarBust } from './Avatars';
import { describeModelTag, describeQuantization } from '../lib/modelVariants.ts';
import { DownloadProgressInline } from './DownloadProgressInline';
import { ScoreDeltaCell, ScoreRadar, ScoreSparkline } from './ScoreVisuals';

export function SelectedContestantCard({
  row,
  profile,
  score,
  vramGb,
  installed,
  queued,
  shortlisted,
  speedDateLineupFull,
  pullProgress,
  isPulling,
  isPullStopping,
  isBenchmarking,
  onScoreModel,
  onQueueModel,
  onCancelQueue,
  onDismissDownload,
  onToggleShortlist,
  onOpenSpeedDate,
  modelNotes,
  onSaveModelNote,
  scoreTrend,
  scoreDeltas,
  onQuickCheck,
  onChooseModel,
}: {
  row?: ModelRow;
  profile: ModelProfile;
  score?: TestedModelScore;
  vramGb: number;
  installed: boolean;
  queued: boolean;
  shortlisted: boolean;
  speedDateLineupFull: boolean;
  pullProgress?: PullProgressUpdate;
  isPulling: boolean;
  isPullStopping: boolean;
  isBenchmarking: boolean;
  onChooseModel: (model: string) => void;
  onScoreModel: (row: ModelRow) => void;
  onQueueModel: (row: ModelRow) => void;
  onCancelQueue: () => void;
  onDismissDownload: (model: string) => void;
  onToggleShortlist: (row: ModelRow) => void;
  onOpenSpeedDate: () => void;
  modelNotes: Record<string, string>;
  onSaveModelNote: (model: string, note: string) => void;
  scoreTrend: Record<string, number[]>;
  scoreDeltas: Record<string, RunDelta>;
  onQuickCheck: (row: ModelRow) => void;
}) {
  if (!row) {
    return (
      <section className="contestant-spotlight empty" aria-label="Selected contestant">
        <div>
          <span>Selected Model</span>
          <strong>No model selected</strong>
          <em>Pick a model from the table to inspect its profile, fit, and next action.</em>
        </div>
      </section>
    );
  }

  const hardwareFit = getHardwareFit(row, vramGb);
  const noteValue = modelNotes[row.displayName] ?? '';
  const sizeLabel = row.sizeGb ? formatGb(row.sizeGb) : 'Size unknown';
  // Ollama and LM Studio both report it for an installed model; most tags
  // never say it, so the download line was the only place it could go.
  const quantization = row.installedModel?.quantization;
  const tagFacts = describeModelTag(row.displayName);
  const quantFact = tagFacts.some((fact) => fact.kind === 'quant') ? null : describeQuantization(quantization);
  const variantFacts = quantFact ? [...tagFacts, quantFact] : tagFacts;
  const abilities = describeAbilities(row);
  // The fit line says what happens; the caution under it is only for a fit
  // that needs one. A comfortable one said the same thing twice.
  const fitCaution = hardwareFit.tone !== 'sweet-spot' && hardwareFit.tone !== 'good' ? hardwareFit.detail : null;
  const matchLabel = score ? `${score.total} Match · ${score.grade}` : 'No score yet';
  const statusLabel = installed
    ? 'Installed locally'
    : queued
      ? 'In download queue'
      : row.live
        ? 'Available to download'
        : 'Catalog pick';
  const canJoinSpeedDate = installed && hardwareFit.recommend;
  const canChangeSpeedDateSlot = shortlisted || (canJoinSpeedDate && !speedDateLineupFull);
  const origin = getModelOrigin(row.displayName);
  const showDownloadProgress = !installed && (queued || isPulling || isVisiblePullProgress(pullProgress));
  const blockedLabel = queued ? null : downloadBlockedLabel(hardwareFit);
  /** A ComfyUI model: it is tested from its row, not asked questions. */
  const makesMedia = row.runtime === 'comfyui';
  const trend = scoreTrend[row.displayName] ?? [];
  const delta = scoreDeltas[row.displayName] ?? null;

  const vramNeeded = row.sizeGb ?? 0;
  const vramHint = !hardwareFit.recommend && vramNeeded > 0
    ? vramNeeded <= 8
      ? `A GPU with 8 GB VRAM (e.g. RTX 3060) would run this model.`
      : vramNeeded <= 16
        ? `A GPU with 16 GB VRAM (e.g. RTX 4080) would unlock this model.`
        : vramNeeded <= 24
          ? `A GPU with 24 GB VRAM (e.g. RTX 3090 or 4090) is needed.`
          : `This model needs high-end hardware (48 GB+ VRAM or Apple M-series with unified memory).`
    : null;

  return (
    <section className="contestant-spotlight" aria-label={`Selected contestant is ${row.displayName}`}>
      <AvatarBust generationKind={row.generationKind} model={row.displayName} size="small" />
      <div className="contestant-spotlight-copy">
        <h2 className="contestant-name">{getFriendlyModelName(row.displayName)}</h2>
        <code className="contestant-tag">{row.displayName}</code>
        <em>{[row.params, profile.archetype].filter(Boolean).join(' · ')}</em>
        {/* What it is for, in its makers' words: the one line from its Ollama
            page, which the catalog has carried all along without showing. */}
        {row.description && <p className="contestant-description">{row.description}</p>}
        <p>{getSelectedContestantBlurb(row, profile, score, hardwareFit)}</p>
        {/* What the letters after the colon mean, next to the letters
            themselves. The line above says "e2b · Small-footprint helper",
            which is the family's archetype and identical for every variant —
            so without this the tag is the only thing telling two rows apart
            and the one thing nothing explains. */}
        {variantFacts.length > 0 && (
          <ul className="contestant-variant-facts" aria-label="What this version means">
            {variantFacts.map((fact) => (
              <li key={fact.kind}>
                <strong>{fact.label}</strong>
                <span>{fact.plain}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <dl className="contestant-facts" aria-label="Selected model details">
        <div><dt>Match</dt><dd>{matchLabel}</dd></div>
        <div className="says"><dt>Fit</dt><dd>{describeFitPlainly(row, vramGb)}</dd></div>
        {abilities.length > 0 && <div className="says"><dt>Can do</dt><dd>{abilities.join(' · ')}</dd></div>}
        <div title={`${origin.organization} · ${origin.country}`}><dt>Maker</dt><dd>{origin.organization}</dd></div>
        <div><dt>Download</dt><dd className="figure">{quantization ? `${sizeLabel} · ${quantization}` : sizeLabel}</dd></div>
        <div><dt>Status</dt><dd>{statusLabel}</dd></div>
      </dl>
      {score && (
        <div className="contestant-radar-row">
          <ScoreRadar speed={score.speed} sobriety={score.sobriety} fit={score.fit} />
          <div className="contestant-radar-scores">
            {/* These are 0–100 sub-scores, not measurements. The title says so, and
                "Speed score" is the name of My PC's RigScore page. */}
            {/* Speed is the rate the run measured. Its 0-100 score is full at
                50 tok/s, so it only stands in when no rate was saved. */}
            {/* A model Ollama runs with draft decoding writes faster than it would
                alone, more so for code: say so beside its speed (lib/draftCheck.ts). */}
            {score.tokensPerSecond != null ? (
              <div title={draftsNow(row?.installedModel?.drafting)
                ? 'Generation speed actually measured during the run. Ollama runs this model with draft decoding, which speeds it up; the Draft decoding check on My PC > Speed score measures by how much.'
                : 'Generation speed actually measured during the run'}
              >
                <span>Speed</span><strong className="rate">{formatThroughput(score)}</strong>
                {draftsNow(row?.installedModel?.drafting) && <small className="contestant-drafted">with draft decoding</small>}
              </div>
            ) : (
              <div title="0–100 speed sub-score (not tokens/sec)"><span>Speed score</span><strong>{score.speed}</strong></div>
            )}
            <div title="0–100 answer-quality sub-score"><span>Accuracy</span><strong>{score.sobriety}</strong></div>
            <div title="0–100 hardware-fit sub-score"><span>Fit</span><strong>{score.fit}</strong></div>
            {trend.length >= 2 && (
              <div className="contestant-sparkline-cell">
                <span>Trend</span>
                <ScoreSparkline values={trend} />
              </div>
            )}
            {delta && <ScoreDeltaCell delta={delta} />}
          </div>
        </div>
      )}
      {vramHint && <p className="contestant-vram-hint">{vramHint}</p>}
      <div className="contestant-spotlight-actions">
        {fitCaution && <span>{fitCaution}</span>}
        <div>
          {installed && makesMedia ? (
            // Test, Quick check, the lineup and Top Match are chat-model
            // things, and each one refused a ComfyUI model after the click.
            <span>{row.displayName} makes {row.generationKind === 'video' ? 'videos' : row.generationKind === 'audio' ? 'audio' : 'pictures'}. Test it with Test on its row in the list.</span>
          ) : installed ? (
            <button
              type="button"
              className="btn btn-gold"
              onClick={() => onScoreModel(row)}
              disabled={isBenchmarking}
              title={!hardwareFit.recommend ? (hardwareFit.tone === 'unknown' ? 'Size unknown: RigMatch cannot gauge the fit yet. Test anyway?' : 'Too big for your graphics memory, so it will be slow. Test anyway?') : undefined}
            >
              Test this model
            </button>
          ) : (
            <button
              type="button"
              className={queued || blockedLabel ? 'btn btn-line' : 'btn btn-gold'}
              onClick={() => onQueueModel(row)}
              disabled={Boolean(blockedLabel)}
              title={blockedLabel ? hardwareFit.detail : queued ? 'Remove this model from the download queue' : 'Add this model to the download queue'}
            >
              {queued ? 'Remove from the queue' : blockedLabel ?? `Download${row.sizeGb ? ` · ${sizeLabel}` : ''}`}
            </button>
          )}
          {installed && !makesMedia && (
            <button
              type="button"
              className="btn btn-line btn-sm"
              onClick={() => onQuickCheck(row)}
              disabled={isBenchmarking}
              title={!hardwareFit.recommend ? (hardwareFit.tone === 'unknown' ? 'Size unknown. Quick check anyway?' : 'Too big for your graphics memory. Quick check anyway?') : 'Three questions: coding, accuracy and format'}
            >
              Quick check
            </button>
          )}
          {!makesMedia && (!speedDateLineupFull || shortlisted) && (
            <button
              type="button"
              className={shortlisted ? 'btn btn-line btn-sm contestant-date-button active' : 'btn btn-line btn-sm contestant-date-button'}
              onClick={() => onToggleShortlist(row)}
              disabled={isBenchmarking || !canChangeSpeedDateSlot}
              aria-pressed={shortlisted}
            >
              {shortlisted ? 'In the lineup · remove' : 'Add to lineup'}
            </button>
          )}
          <button type="button" className="btn btn-line btn-sm" onClick={onOpenSpeedDate}>
            Open Comparison
          </button>
          {installed && !makesMedia && (
            <button
              type="button"
              className="btn btn-line btn-sm"
              onClick={() => onChooseModel(row.displayName)}
              title={`Set ${row.displayName} as your Top Match`}
            >
              Set as Top Match
            </button>
          )}
        </div>
        {showDownloadProgress && (
          <DownloadProgressInline
            model={row.displayName}
            queued={queued}
            isActive={isPulling}
            isStopping={isPullStopping}
            progress={pullProgress}
            onCancel={() => {
              const action = downloadCloseAction(isPulling, queued);
              if (action === 'stop') onCancelQueue();
              else if (action === 'unqueue') onQueueModel(row);
              else onDismissDownload(row.displayName);
            }}
          />
        )}
      </div>
      <div className="contestant-notes">
        <label htmlFor={`note-${row.displayName}`}>Your notes</label>
        <textarea
          id={`note-${row.displayName}`}
          className="contestant-notes-area"
          placeholder="Add private notes about this model..."
          value={noteValue}
          onChange={(e) => onSaveModelNote(row.displayName, e.target.value)}
          rows={2}
        />
      </div>
    </section>
  );
}
