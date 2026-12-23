// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
import { useMemo, useState } from 'react';
import { Share2, X } from 'lucide-react';
import { agentArcadeApi } from '../api';
import type { RigResult } from '../lib/rigScoreRun';
import { shareRows } from '../lib/rigScoreShare';
import { boardFilter, submissionFor } from '../lib/rigScoreSubmit';
import { useDialog } from '../lib/useDialog';

const PRIVACY_URL = 'https://github.com/DaveEuson/RigMatch/blob/main/scoreboard/PRIVACY.md';

type Phase =
  | { kind: 'ask' }
  | { kind: 'sending' }
  | { kind: 'failed'; error: string }
  | { kind: 'shared'; duplicate: boolean };

/**
 * Asks before one Speed score result goes to the scoreboard, showing every
 * field that will be sent with this result's values, and sends it on yes.
 * Nothing is sent until Share is pressed here.
 */
export function RigShareDialog({
  result,
  boardUrl,
  onClose,
  onShared,
}: {
  result: RigResult;
  boardUrl: string;
  onClose: () => void;
  onShared: (id: string) => void;
}) {
  const dialogRef = useDialog<HTMLElement>(onClose);
  // The random id is made once, when the dialog opens, so the id shown is the one sent.
  const check = useMemo(() => submissionFor(result, crypto.randomUUID()), [result]);
  const [phase, setPhase] = useState<Phase>({ kind: 'ask' });
  const rows = useMemo(() => (check.ok ? shareRows(check.submission) : []), [check]);
  const onBoard = useMemo(() => {
    if (!check.ok) return false;
    const filter = boardFilter(check.submission.tier);
    return (!filter.modelDigest || filter.modelDigest === check.submission.modelDigest)
      && (!filter.quantization || filter.quantization === check.submission.quantization);
  }, [check]);

  const send = async () => {
    if (!check.ok || phase.kind === 'sending') return;
    setPhase({ kind: 'sending' });
    const reply = await agentArcadeApi.shareRigScore?.(check.submission)
      .catch(() => ({ ok: false as const, error: 'RigMatch couldn\'t send it. Try again.' }));
    if (!reply) {
      setPhase({ kind: 'failed', error: 'Sharing isn\'t available in this copy of RigMatch.' });
    } else if (reply.ok) {
      onShared(result.id);
      setPhase({ kind: 'shared', duplicate: reply.duplicate });
    } else {
      setPhase({ kind: 'failed', error: reply.error });
    }
  };

  const sending = phase.kind === 'sending';
  return (
    <div className="modal-backdrop" role="presentation">
      <section ref={dialogRef} className="run-warning-modal rig-share-modal" role="dialog" aria-modal="true" aria-labelledby="rig-share-title">
        <div className="modal-title">
          <Share2 aria-hidden="true" />
          <div>
            <span>Scoreboard</span>
            <strong id="rig-share-title">{phase.kind === 'shared' ? 'Shared' : 'Share this result?'}</strong>
          </div>
        </div>
        <div className="modal-body">
          {!check.ok && <p>{check.error}</p>}
          {check.ok && phase.kind === 'shared' && (
            <p>
              {phase.duplicate ? 'This result was already on the scoreboard.' : 'Thanks. The board updates within five minutes.'}
              {!onBoard && ' It is kept, but not ranked yet: the board ranks only the model file the reference machine ran.'}
            </p>
          )}
          {check.ok && phase.kind !== 'shared' && (
            <>
              <p>
                The scoreboard puts speeds from many computers side by side, by graphics card, so anyone can see what a card
                really does before they buy one. It is anonymous, and it takes only this one result.
              </p>
              {!onBoard && (
                <p className="rig-share-note">
                  This run used a different model file from the reference machine (the download has changed since), so it is
                  kept but not ranked on the board.
                </p>
              )}
              <p className="rig-share-heading">What is sent</p>
              <dl className="rig-share-fields">
                {rows.map((row) => (
                  <div key={row.key}>
                    <dt>{row.label}</dt>
                    <dd>
                      {row.value}
                      {row.note && <small>{row.note}</small>}
                    </dd>
                  </div>
                ))}
              </dl>
              <p className="rig-share-note">
                Not sent: your name, account, computer name, files, prompts, answers or the time of day. Your internet address
                reaches the scoreboard, as it reaches any website, and is not stored.{' '}
                <a href={PRIVACY_URL} target="_blank" rel="noopener noreferrer">How the scoreboard handles results</a>
              </p>
              {phase.kind === 'failed' && <p className="rig-share-error" role="alert">{phase.error}</p>}
            </>
          )}
        </div>
        <div className="modal-actions">
          {phase.kind === 'shared' ? (
            <>
              <a className="mini-button outline" href={boardUrl} target="_blank" rel="noopener noreferrer">See the board</a>
              <button type="button" className="primary-button compact" onClick={onClose}>Done</button>
            </>
          ) : (
            <>
              <button type="button" className="mini-button outline" onClick={onClose} disabled={sending}>
                <X aria-hidden="true" />
                {check.ok ? 'Cancel' : 'Close'}
              </button>
              {check.ok && (
                <button type="button" className="primary-button compact" onClick={() => { void send(); }} disabled={sending}>
                  <Share2 aria-hidden="true" />
                  {sending ? 'Sending…' : phase.kind === 'failed' ? 'Try again' : 'Share'}
                </button>
              )}
            </>
          )}
        </div>
      </section>
    </div>
  );
}
