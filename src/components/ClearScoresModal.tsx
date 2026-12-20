// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
import type { PendingScoreClear } from '../types';

import { useDialog } from '../lib/useDialog';
import { Trash2, X } from 'lucide-react';

export function ClearScoresModal({
  pending,
  scoreCount,
  blindPicks = 0,
  onCancel,
  onConfirm,
}: {
  pending: PendingScoreClear;
  scoreCount: number;
  /**
   * The saved blind picks this clear changes (countBlindPicks). Said only to
   * someone who has made them; to anyone else it is a term for a feature
   * they have not met.
   */
  blindPicks?: number;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const clearScoresRef = useDialog<HTMLElement>(onCancel);
  const isAll = pending.mode === 'all';
  const title = isAll ? 'Clear all scores?' : `Clear the ${pending.model} score?`;
  const actionLabel = isAll ? 'Clear all scores' : 'Clear score';

  return (
    <div className="modal-backdrop" role="presentation">
      <section ref={clearScoresRef} className="run-warning-modal destructive-modal" role="dialog" aria-modal="true" aria-labelledby="clear-scores-title">
        <div className="modal-title danger">
          <Trash2 aria-hidden="true" />
          <div>
            <span>Scores</span>
            <strong id="clear-scores-title">{title}</strong>
          </div>
        </div>
        <div className="modal-body">
          <p>
            {isAll ? (
              <>
                This clears <strong>{scoreCount}</strong> saved score{scoreCount === 1 ? '' : 's'}, Speed Dating rankings,
                {blindPicks > 0 && <> your <strong>{blindPicks}</strong> blind pick{blindPicks === 1 ? '' : 's'},</>}
                {' '}and test transcripts.
              </>
            ) : (
              <>
                This clears the saved scorecard and test transcript for <strong>{pending.model}</strong>.
                {/* A pick it won is dropped, and the rest are re-rated without it:
                    Your taste changes for every model it met. */}
                {blindPicks > 0 && (
                  <>
                    {' '}It also comes out of <strong>{blindPicks}</strong> blind pick{blindPicks === 1 ? '' : 's'}, so Your taste is re-rated without it.
                  </>
                )}
              </>
            )}{' '}
            It does <strong>not</strong> delete any installed Ollama model.
          </p>
          <div className="modal-warning-grid">
            <div>
              <span>Clears</span>
              <strong>{isAll ? 'Scores + transcripts' : 'One scorecard'}</strong>
              <em>{isAll ? 'Match scores, test reports and score history reset. Skill test results and the picture, video and sound races stay; Clear all data removes those.' : 'This model returns to an untested state.'}</em>
            </div>
            <div>
              <span>Keeps</span>
              <strong>Ollama models</strong>
              <em>Downloaded model files are left alone.</em>
            </div>
            <div>
              <span>Keeps</span>
              <strong>Questions + theme</strong>
              <em>Your test suite, UI settings, chat, and queue stay as-is.</em>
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
            {actionLabel}
          </button>
        </div>
      </section>
    </div>
  );
}
