// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
import { useEffect, useState } from 'react';
import { AlertTriangle, Check, Code2, Coffee, ExternalLink, Heart, MessageSquare, Share2, Terminal, Trash2, X } from 'lucide-react';
import type { ModelRow, NetworkHost, SystemProfile, TestedModelScore } from '../types';
import { formatGb } from '../lib/format';
import { sumModelRowGb, getShortModelName } from '../lib/modelCatalog';
import { sweepNames } from '../lib/modelCleanup';
import { BUY_ME_A_COFFEE_URL } from '../lib/appConfig';
import { playJingle } from '../lib/sound';
import { AvatarBust, MachineAvatar } from './Avatars';
import { ShareScorecard } from './ShareScorecard';
import { useDialog } from '../lib/useDialog';
import { UiIcon } from './icons/UiIcon';

export function DeleteModelModal({
  row,
  host,
  ollamaUrl,
  isDeleting,
  onCancel,
  onConfirm,
}: {
  row: ModelRow;
  host?: NetworkHost;
  /** Where the delete goes. The selected host can carry LM Studio's address. */
  ollamaUrl: string;
  isDeleting: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const dialogRef = useDialog<HTMLElement>(isDeleting ? undefined : onCancel);
  const modelName = row.installedModel?.model ?? row.displayName;
  const sizeLabel = row.sizeGb ? formatGb(row.sizeGb) : 'size unknown';
  const hostName = host?.hostname ?? 'selected computer';

  return (
    <div className="modal-backdrop" role="presentation">
      <section ref={dialogRef} className="run-warning-modal destructive-modal" role="dialog" aria-modal="true" aria-labelledby="delete-model-title">
        <div className="modal-title danger">
          <Trash2 aria-hidden="true" />
          <div>
            <span>Delete a model</span>
            <strong id="delete-model-title">{modelName}</strong>
          </div>
        </div>
        <div className="modal-body">
          <p>
            This removes <strong>{modelName}</strong> from Ollama on <strong>{hostName}</strong>. It can free about
            <strong> {sizeLabel}</strong>, but the model must be downloaded again before RigMatch can test or chat with it.
          </p>
          <div className="modal-warning-grid">
            <div>
              <span>Computer</span>
              <strong>{hostName}</strong>
              <em>{ollamaUrl}</em>
            </div>
            <div>
              <span>Size</span>
              <strong>{sizeLabel}</strong>
              <em>Disk space returns after Ollama removes the model files.</em>
            </div>
            <div>
              <span>Scores</span>
              <strong>Also removed</strong>
              <em>Its saved match scores are deleted. Its past results stay in the timeline.</em>
            </div>
          </div>
        </div>
        <div className="modal-actions">
          <button type="button" className="mini-button outline" onClick={onCancel} disabled={isDeleting}>
            <X aria-hidden="true" />
            Cancel
          </button>
          <button type="button" className="danger-button compact" onClick={onConfirm} disabled={isDeleting}>
            <Trash2 aria-hidden="true" />
            {isDeleting ? 'Deleting' : 'Delete model'}
          </button>
        </div>
      </section>
    </div>
  );
}

export function CloseCleanupModal({
  installedRows,
  unscoredRows,
  lowScoredRows,
  exceptTopPickRows,
  topPickName,
  isDeleting,
  message,
  onDeleteUnscored,
  onDeleteLowScored,
  onDeleteExceptTopPick,
  onDeleteEverything,
  onCancel,
  onUnderstand,
  askAgain,
  onAskAgainChange,
}: {
  installedRows: ModelRow[];
  unscoredRows: ModelRow[];
  lowScoredRows: ModelRow[];
  /** Everything deletable except the current Top Pick. */
  exceptTopPickRows: ModelRow[];
  /** The model being spared, when one has been crowned. */
  topPickName?: string;
  isDeleting: boolean;
  message: string | null;
  onDeleteUnscored: () => void;
  onDeleteLowScored: () => void;
  onDeleteExceptTopPick: () => void;
  onDeleteEverything: () => void;
  onCancel: () => void;
  onUnderstand: () => void;
  /** Whether this offer appears on the next close. */
  askAgain: boolean;
  onAskAgainChange: (ask: boolean) => void;
}) {
  const cleanupDialogRef = useDialog<HTMLElement>(isDeleting ? undefined : onCancel);
  const installedGb = sumModelRowGb(installedRows);
  const unscoredGb = sumModelRowGb(unscoredRows);
  const lowScoredGb = sumModelRowGb(lowScoredRows);
  const exceptTopPickGb = sumModelRowGb(exceptTopPickRows);
  // "Everything, including X" only when X is one of the models it deletes.
  const topPickDeletable = Boolean(topPickName && installedRows.some((row) => row.displayName === topPickName));
  // Wiping everything is the one action here with nothing left to fall back
  // on, so it arms before it fires. The other sweeps all leave something
  // behind; this one does not, and it is sitting next to Cancel on the way out
  // of the app where people click quickly.
  const [armedForEverything, setArmedForEverything] = useState(false);

  return (
    <div className="modal-backdrop" role="presentation">
      <section ref={cleanupDialogRef} className="run-warning-modal destructive-modal model-cleanup-modal" role="dialog" aria-modal="true" aria-labelledby="close-cleanup-title">
        <div className="modal-title danger">
          <Trash2 aria-hidden="true" />
          <div>
            <span>Before you close</span>
            <strong id="close-cleanup-title">Free up disk space?</strong>
          </div>
        </div>
        <div className="modal-body">
          <p>
            {installedRows.length} models are on this computer, about {formatGb(installedGb)}.
            RigMatch keeps them so you can test or chat later. Delete what you are not using, or close and keep them all.
          </p>
          {/* One row per choice: what it deletes, what it frees, and the button
              that does it. The four counts used to sit in a grid of cards above
              a row of four red buttons that described the same four things, and
              reading the dialog meant matching them up. */}
          <ul className="model-cleanup-choices">
            <li>
              <div>
                <strong>Models RigMatch never scored</strong>
                <em>{unscoredRows.length} of {installedRows.length} · frees {formatGb(unscoredGb)}</em>
                {unscoredRows.length > 0 && <em>{sweepNames(unscoredRows)}</em>}
              </div>
              <button
                type="button"
                className="danger-button compact"
                onClick={onDeleteUnscored}
                disabled={isDeleting || unscoredRows.length === 0}
              >
                <Trash2 aria-hidden="true" />
                {isDeleting ? 'Deleting…' : 'Delete'}
              </button>
            </li>
            <li>
              <div>
                <strong>Models that scored 80 or below</strong>
                <em>{lowScoredRows.length} of {installedRows.length} · frees {formatGb(lowScoredGb)}</em>
                {lowScoredRows.length > 0 && <em>{sweepNames(lowScoredRows)}</em>}
              </div>
              <button
                type="button"
                className="danger-button compact"
                onClick={onDeleteLowScored}
                disabled={isDeleting || lowScoredRows.length === 0}
              >
                <Trash2 aria-hidden="true" />
                {isDeleting ? 'Deleting…' : 'Delete'}
              </button>
            </li>
            <li>
              <div>
                <strong>{topPickName ? `Everything except ${getShortModelName(topPickName)}` : 'Every installed model'}</strong>
                <em>
                  {topPickName
                    ? `${exceptTopPickRows.length} of ${installedRows.length} · frees ${formatGb(exceptTopPickGb)}, keeping your match`
                    : `${exceptTopPickRows.length} of ${installedRows.length} · frees ${formatGb(exceptTopPickGb)} — no Top Match is installed, so there is none to keep`}
                </em>
              </div>
              <button
                type="button"
                className="danger-button compact"
                onClick={onDeleteExceptTopPick}
                disabled={isDeleting || exceptTopPickRows.length === 0}
              >
                <Trash2 aria-hidden="true" />
                {isDeleting ? 'Deleting…' : 'Delete'}
              </button>
            </li>
            {topPickDeletable && topPickName && (
              <li>
                <div>
                  <strong>Everything, including {getShortModelName(topPickName)}</strong>
                  <em>{installedRows.length} of {installedRows.length} · frees {formatGb(installedGb)}, leaving nothing behind</em>
                </div>
                <button
                  type="button"
                  className={`danger-button compact${armedForEverything ? ' armed' : ''}`}
                  onClick={() => {
                    // Two taps, on purpose: this is the only option that leaves
                    // nothing behind, including the model just crowned.
                    if (!armedForEverything) { setArmedForEverything(true); return; }
                    onDeleteEverything();
                  }}
                  disabled={isDeleting || installedRows.length === 0}
                  title={`Delete all ${installedRows.length} installed models, including ${topPickName}`}
                >
                  <Trash2 aria-hidden="true" />
                  {isDeleting ? 'Deleting…' : armedForEverything ? 'Really?' : 'Delete'}
                </button>
              </li>
            )}
          </ul>
          {message && (
            <div className="run-download-warning model-cleanup-message">
              <AlertTriangle size={14} aria-hidden="true" />
              <span>{message}</span>
            </div>
          )}
        </div>
        <div className="model-cleanup-actions" aria-label="Model cleanup options">
          {/* Asked once is an offer; asked on every close is an obstacle. */}
          <label className="model-cleanup-remember">
            <input
              type="checkbox"
              checked={!askAgain}
              onChange={(event) => onAskAgainChange(!event.target.checked)}
              disabled={isDeleting}
            />
            <span>Don't ask me again</span>
          </label>
          <button type="button" className="mini-button outline model-cleanup-cancel" onClick={onCancel} disabled={isDeleting}>
            <X aria-hidden="true" />
            Back to RigMatch
          </button>
          <button type="button" className="primary-button compact" onClick={onUnderstand} disabled={isDeleting}>
            <Check aria-hidden="true" />
            Close and keep them
          </button>
        </div>
      </section>
    </div>
  );
}

export function SupportModal({ onClose }: { onClose: () => void }) {
  const dialogRef = useDialog<HTMLElement>(onClose);
  return (
    <div className="modal-backdrop" role="presentation" onClick={onClose}>
      <section
        ref={dialogRef}
        className="run-warning-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="support-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-title">
          <UiIcon name="coffee" size={24} />
          <div>
            <span>Donationware</span>
            <strong id="support-modal-title">RigMatch is free. All of it.</strong>
          </div>
        </div>
        <div className="modal-body">
          <p>
            If RigMatch found you a model worth keeping, a coffee helps me keep building it. If you can't, or would
            rather not, nothing changes.
          </p>
          <div className="modal-warning-grid">
            <div>
              <span>Free</span>
              <strong>Every feature</strong>
              <em>Simple and Advanced, Chat, the labs and every show. No trial, no account and no ads.</em>
            </div>
            <div>
              <span>Donating</span>
              <strong>Optional</strong>
              <em>It unlocks nothing, because nothing is locked.</em>
            </div>
          </div>
        </div>
        <div className="modal-actions">
          <button type="button" className="btn btn-line" onClick={onClose}>Close</button>
          <a className="btn btn-gold" href={BUY_ME_A_COFFEE_URL} target="_blank" rel="noopener noreferrer">
            Buy me a coffee
            <ExternalLink aria-hidden="true" />
          </a>
        </div>
      </section>
    </div>
  );
}

export function ClearDataModal({
  onCancel,
  onConfirm,
}: {
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const clearDialogRef = useDialog<HTMLElement>(onCancel);
  return (
    <div className="modal-backdrop" role="presentation">
      <section ref={clearDialogRef} className="run-warning-modal destructive-modal" role="dialog" aria-modal="true" aria-labelledby="clear-data-title">
        <div className="modal-title danger">
          <Trash2 aria-hidden="true" />
          <div>
            <span>Clear data</span>
            <strong id="clear-data-title">Reset RigMatch data?</strong>
          </div>
        </div>
        <div className="modal-body">
          <p>
            This clears everything RigMatch has saved on this computer: logs, scores, Speed Dating results, chat,
            queued downloads, model notes, goals, saved theme, custom benchmark questions, and your grading
            settings — including any saved OpenRouter API key and ComfyUI folder. It keeps your Simple or
            Advanced choice and will not replay the getting-started guide, and it does <strong>not</strong>{' '}
            delete Ollama models.
          </p>
          <div className="modal-warning-grid">
            <div>
              <span>Clears</span>
              <strong>App history</strong>
              <em>Scores, logs, comparison rankings, and chat reset immediately.</em>
            </div>
            <div>
              <span>Restores</span>
              <strong>Defaults</strong>
              <em>Question suite, theme, goals, grading setup, shortlist, and run state return to first-run defaults.</em>
            </div>
            <div>
              <span>Keeps</span>
              <strong>Models and your mode</strong>
              <em>Downloaded Ollama models stay, and so does Simple or Advanced. Use the trash button in Contestants to delete model files.</em>
            </div>
          </div>
        </div>
        <div className="modal-actions">
          <button type="button" className="mini-button outline" onClick={onCancel}>
            <X aria-hidden="true" />
            Cancel
          </button>
          <button type="button" className="danger-button compact" onClick={onConfirm}>
            <Trash2 aria-hidden="true" />
            Clear all data
          </button>
        </div>
      </section>
    </div>
  );
}

const CONFETTI_PIECES = [
  { x: '8%',  col: '#ff6b9d', delay: '0s',    dur: '2.1s', rot: '15deg',  size: '9px' },
  { x: '17%', col: '#ffd93d', delay: '0.3s',  dur: '2.5s', rot: '-20deg', size: '7px' },
  { x: '25%', col: '#6bcb77', delay: '0.1s',  dur: '1.9s', rot: '40deg',  size: '8px' },
  { x: '33%', col: '#4d96ff', delay: '0.5s',  dur: '2.3s', rot: '-10deg', size: '6px' },
  { x: '42%', col: '#ff6b9d', delay: '0.7s',  dur: '2.0s', rot: '30deg',  size: '10px' },
  { x: '50%', col: '#ffd93d', delay: '0.2s',  dur: '2.6s', rot: '-35deg', size: '7px' },
  { x: '58%', col: '#c77dff', delay: '0.9s',  dur: '1.8s', rot: '20deg',  size: '9px' },
  { x: '66%', col: '#6bcb77', delay: '0.4s',  dur: '2.2s', rot: '-25deg', size: '8px' },
  { x: '74%', col: '#ff6b9d', delay: '0.6s',  dur: '2.4s', rot: '45deg',  size: '6px' },
  { x: '83%', col: '#ffd93d', delay: '0.1s',  dur: '2.0s', rot: '-15deg', size: '10px' },
  { x: '91%', col: '#4d96ff', delay: '0.8s',  dur: '2.7s', rot: '10deg',  size: '7px' },
  { x: '12%', col: '#c77dff', delay: '1.1s',  dur: '2.1s', rot: '-30deg', size: '8px' },
  { x: '38%', col: '#ff6b9d', delay: '1.3s',  dur: '1.9s', rot: '25deg',  size: '9px' },
  { x: '62%', col: '#ffd93d', delay: '1.0s',  dur: '2.3s', rot: '-40deg', size: '6px' },
  { x: '78%', col: '#6bcb77', delay: '1.4s',  dur: '2.5s', rot: '35deg',  size: '7px' },
  { x: '95%', col: '#c77dff', delay: '0.5s',  dur: '2.0s', rot: '-20deg', size: '8px' },
];

export function ChoiceCruiseModal({
  model,
  inLmStudio = false,
  onOpenChat,
  host,
  score,
  system,
  onClose,
}: {
  model: string;
  /**
   * The match lives in LM Studio. Every instruction below was Ollama's, so an
   * LM Studio match was told to run `ollama run qwen/qwen3-4b`, which would
   * try to download it from Ollama's library.
   */
  inLmStudio?: boolean;
  onOpenChat: () => void;
  host?: NetworkHost;
  score?: TestedModelScore | null;
  system: SystemProfile;
  onClose: () => void;
}) {
  const cruiseDialogRef = useDialog<HTMLElement>(onClose);
  const [shareOpen, setShareOpen] = useState(false);
  const hostName = host?.hostname ?? 'This computer';
  const shortModelName = getShortModelName(model);

  useEffect(() => {
    playJingle('its-a-match');
  }, []);

  return (
    <div className="modal-backdrop cruise-backdrop" role="presentation">
      <section ref={cruiseDialogRef} className="choice-cruise-modal" role="dialog" aria-modal="true" aria-labelledby="choice-cruise-title">
        <div className="cruise-confetti" aria-hidden="true">
          {CONFETTI_PIECES.map((p, i) => (
            <span
              key={i}
              className="cruise-confetti-piece"
              style={{
                left: p.x,
                background: p.col,
                animationDelay: p.delay,
                animationDuration: p.dur,
                transform: `rotate(${p.rot})`,
                width: p.size,
                height: p.size,
              } as React.CSSProperties}
            />
          ))}
        </div>

        <div className="cruise-title">
          <div>
            <span>It&apos;s a match</span>
            <strong id="choice-cruise-title">{model}</strong>
            <em>Saved as your Top Match for {hostName}. Your {inLmStudio ? 'LM Studio' : 'Ollama'} setup is untouched.</em>
          </div>
          {score && (
            <button
              type="button"
              className="primary-button compact cruise-share-btn"
              onClick={() => setShareOpen(true)}
              title="Share your match as an image — GPU, model, and score"
            >
              <Share2 aria-hidden="true" />
              Share match
            </button>
          )}
          <button type="button" className="mini-button outline" onClick={onClose}>
            <X aria-hidden="true" />
            Close
          </button>
        </div>

        <div className="cruise-scene" aria-hidden="true">
          <span className="cruise-sun" />
          <span className="cruise-heart heart-one">
            <Heart aria-hidden="true" />
          </span>
          <span className="cruise-heart heart-two">
            <Heart aria-hidden="true" />
          </span>
          <span className="cruise-wave wave-two" />
          {/* The love boat: a white cruiser with a pink band, gold-rimmed
              portholes, a heart on the bow, a string of lights from the mast,
              and a funnel that puffs hearts. The couple stands on the sun
              deck. */}
          <div className="cruise-boat">
            <svg className="cruise-ship" viewBox="0 0 260 142" aria-hidden="true">
              <defs>
                <linearGradient id="cruise-white" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0" stopColor="#fffaf2" />
                  <stop offset="1" stopColor="#e8d9c6" />
                </linearGradient>
              </defs>
              <ellipse cx="131" cy="134" rx="108" ry="6" fill="rgba(18, 40, 62, 0.28)" />
              {/* The string of lights, behind everything it hangs from. */}
              <path d="M212 24 Q238 40 244 88 M212 24 Q150 6 90 30" fill="none" stroke="rgba(255, 249, 239, 0.7)" strokeWidth="0.8" />
              <g className="cruise-lights" fill="#ffd66f">
                {[[224, 34], [233, 48], [240, 66], [187, 18.5], [163, 16.3], [138, 17.5], [114, 22]].map(([cx, cy]) => (
                  <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r="2.2" />
                ))}
              </g>
              <line x1="212" y1="22" x2="212" y2="90" stroke="#8a6a52" strokeWidth="2" />
              <path d="M212 22 L234 27 L212 33 Z" fill="#e37185" />
              <path d="M74 30 L90 30 L88 58 L76 58 Z" fill="#e37185" />
              <rect x="74.6" y="35" width="14.8" height="5" fill="#fffaf2" />
              <rect x="73" y="27" width="18" height="4" rx="1" fill="#3a2f3a" />
              <rect x="70" y="58" width="120" height="32" rx="6" fill="url(#cruise-white)" stroke="#c9a888" />
              {[80, 100, 120, 140, 160].map((x) => (
                <rect key={x} x={x} y="66" width="14" height="10" rx="3" fill="#3b6f8f" />
              ))}
              <path d="M72 54.5 L188 54.5" stroke="#fffaf2" strokeWidth="5" strokeDasharray="1 11" />
              <path d="M72 52 L188 52" stroke="#fffaf2" strokeWidth="1.2" />
              <path d="M16 94 L246 88 Q240 110 216 130 L46 130 Q26 118 16 94 Z" fill="url(#cruise-white)" stroke="#c9a888" />
              <path d="M17 97 L245 91 L243 99 L19 105 Z" fill="#e37185" />
              <path d="M40 124 L220 124 L216 130 L46 130 Z" fill="#2c3e63" />
              <g fill="#2c4f6e" stroke="#efbc5a" strokeWidth="2">
                {[64, 92, 120, 148, 176].map((cx) => <circle key={cx} cx={cx} cy="114" r="3.6" />)}
              </g>
              <path d="M226 104c-1.2-1.8-4.4-1.2-4.4 1.3 0 1.9 2.6 3.7 4.4 4.9 1.8-1.2 4.4-3 4.4-4.9 0-2.5-3.2-3.1-4.4-1.3z" fill="#e37185" />
              <path d="M20 93 L242 87" stroke="#fffaf2" strokeWidth="6" strokeDasharray="1.2 14" />
              <path d="M20 90 L242 84" stroke="#fffaf2" strokeWidth="1.2" />
            </svg>
            <span className="cruise-puff puff-one"><Heart aria-hidden="true" /></span>
            <span className="cruise-puff puff-two"><Heart aria-hidden="true" /></span>
            <span className="cruise-puff puff-three"><Heart aria-hidden="true" /></span>
            <div className="cruise-passengers">
              <MachineAvatar host={host} size="small" />
              <AvatarBust model={model} size="small" />
            </div>
          </div>
          <span className="cruise-wave wave-one" />
        </div>

        <div className="cruise-caption">
          <span>Romantic cruise launched</span>
          <strong>{hostName} + {shortModelName}</strong>
          <em>This is just the victory animation. Your installed models and {inLmStudio ? 'LM Studio' : 'Ollama'} settings are unchanged.</em>
        </div>

        <div className="cruise-what-next">
          <span>Your chosen model is ready — here&apos;s how to use it</span>
          <div className="whats-next-grid">
            <button
              type="button"
              className="whats-next-item whats-next-action"
              onClick={onOpenChat}
            >
              <MessageSquare aria-hidden="true" />
              <div>
                <strong>{inLmStudio ? 'Chat here' : 'RigMatch Chat'}</strong>
                <em>{inLmStudio
                  ? `Opens the chat panel in RigMatch. ${shortModelName} is in LM Studio, which RigMatch Chat cannot reach yet.`
                  : `Open RigMatch Chat — your AIM-style local AI messenger. ${shortModelName} is already online.`}</em>
              </div>
            </button>
            <div className="whats-next-item">
              <Terminal aria-hidden="true" />
              <div>
                <strong>Terminal</strong>
                <code>{inLmStudio ? `lms load ${model}` : `ollama run ${model}`}</code>
              </div>
            </div>
            <div className="whats-next-item">
              <Code2 aria-hidden="true" />
              <div>
                <strong>VS Code (Continue.dev)</strong>
                <em>Install the Continue extension{inLmStudio ? ', choose LM Studio as the provider' : ''}, then select {shortModelName} as your Autocomplete or Chat model. No API key needed.</em>
              </div>
            </div>
            <div className="whats-next-item">
              <ExternalLink aria-hidden="true" />
              <div>
                <strong>Open WebUI</strong>
                <em>{inLmStudio
                  ? 'A full ChatGPT-style browser interface. Run it with Docker, then add an OpenAI connection to localhost:1234/v1 in its settings.'
                  : 'A full ChatGPT-style browser interface. Run it with Docker and it auto-connects to Ollama at localhost:11434.'}</em>
              </div>
            </div>
            <div className="whats-next-item">
              <Code2 aria-hidden="true" />
              <div>
                <strong>Python / JavaScript</strong>
                <code>{inLmStudio
                  ? 'import lmstudio as lms\nmodel = lms.llm("' + model + '")\nmodel.respond("Hi")'
                  : 'import ollama\nollama.chat("' + model + '",\n  [{"role":"user","content":"Hi"}])'}</code>
              </div>
            </div>
            <div className="whats-next-item">
              <ExternalLink aria-hidden="true" />
              <div>
                <strong>Any app via REST</strong>
                <em>Anything that speaks OpenAI format works. Point it at <code>{inLmStudio ? 'localhost:1234/v1' : 'localhost:11434/v1'}</code> with no API key.</em>
              </div>
            </div>
            <a
              className="whats-next-item whats-next-action whats-next-support"
              href={BUY_ME_A_COFFEE_URL}
              target="_blank"
              rel="noopener noreferrer"
            >
              <Coffee aria-hidden="true" />
              <div>
                <strong>Support RigMatch</strong>
                <em>Donationware: every feature is free, and nothing is locked if you don't donate. If it saved you time, a coffee keeps it going.</em>
              </div>
            </a>
          </div>
        </div>
      </section>

      {shareOpen && score && (
        <ShareScorecard model={model} score={score} system={system} onClose={() => setShareOpen(false)} />
      )}
    </div>
  );
}
