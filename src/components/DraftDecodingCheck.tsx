// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
import { useState } from 'react';
import {
  DRAFT_AHEAD,
  DRAFT_PROMPT_NAMES,
  DRAFTING_WORDS,
  SAME_SPEED_MARGIN,
  speedupText,
  tpsText,
  type DraftProgress,
  type DraftResult,
} from '../lib/draftCheck';
import { formatDateTime, formatGb } from '../lib/format';
import { gpuWord } from '../lib/machineWords';
import { rigScoreBusy, rigScoreSession as session, useRigScoreSession } from '../lib/rigScoreLive';
import type { OllamaModel } from '../types';
import './ContextEndurance.css';
import './DraftDecodingCheck.css';

function progressText(progress: DraftProgress | null): string {
  if (!progress || progress.phase === 'checking') return 'Checking Ollama…';
  if (progress.phase === 'unloading') return 'Unloading the model…';
  const way = progress.drafting === 'off' ? 'off' : 'on';
  const what = progress.prompt === 'chat' ? 'a chat reply' : 'some code';
  const loading = progress.prompt === 'code' ? `Loading it with drafting ${way}, then writing ${what}` : `Writing ${what} with drafting ${way}`;
  return `${loading} (${progress.index} of ${progress.of})…`;
}

function Measured({ result }: { result: DraftResult }) {
  return (
    <table className="rigscore-table draft-table">
      <thead>
        <tr>
          <th scope="col">Task</th>
          <th scope="col">Drafting on</th>
          <th scope="col">Drafting off</th>
          <th scope="col">Difference</th>
        </tr>
      </thead>
      <tbody>
        {result.prompts.map((prompt) => (
          <tr key={prompt.id}>
            <th scope="row">{DRAFT_PROMPT_NAMES[prompt.id]}</th>
            <td>{tpsText(prompt.on)}</td>
            <td>{tpsText(prompt.off)}</td>
            <td>
              <strong className={prompt.speedup !== null && prompt.speedup >= 1 + SAME_SPEED_MARGIN ? 'draft-gain' : undefined}>
                {speedupText(prompt.speedup)}
              </strong>
              {!prompt.same && prompt.speedup !== null && <small>The two answers were not word for word the same.</small>}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * The draft decoding check, on the Speed score screen below the coding-agent
 * check: how much faster one installed model writes with draft decoding on
 * than off, for code and for chat. The state lives in the app's one session
 * (lib/rigScoreSession.ts), as the other checks' does.
 */
export function DraftDecodingCheck({ models, ready, busy, sharedMemory = false }: {
  models: OllamaModel[];
  ready: boolean;
  busy: boolean;
  sharedMemory?: boolean;
}) {
  const gpu = gpuWord(sharedMemory);
  const state = useRigScoreSession();
  const able = models.filter((entry) => entry.provider !== 'lm-studio' && entry.drafting);
  const [picked, setPicked] = useState('');
  const withResult = able.find((entry) => state.draftResults.some((result) => result.model === entry.name));
  const model = able.find((entry) => entry.name === picked) ?? withResult ?? able[0];
  const result = state.draftResults.find((entry) => entry.model === model?.name);
  const running = state.draft;
  const message = model ? state.draftMessages[model.name] : undefined;
  const canRun = ready && !busy && !rigScoreBusy(state) && Boolean(model);

  return (
    <section className="endurance draft-check" aria-label="Draft decoding check">
      <h3 className="mypc-heading">Draft decoding</h3>
      <p className="endurance-lede">
        Some models come with a small draft model, or a draft built into their own weights, that guesses the next few words
        for the model to check all at once. The answer is the same, and it comes faster, more so for code than for chat.
        RigMatch times the same two answers with drafting on and off, so a speed measured with it is not mistaken for the
        model's own.
      </p>

      {able.length === 0 ? (
        <p className="endurance-status">
          {ready
            ? 'None of the installed models has a draft model or a built-in draft, so there is nothing to compare.'
            : 'Ollama is not running, so RigMatch cannot tell which models draft.'}
        </p>
      ) : (
        <>
          <div className="endurance-controls">
            <label className="endurance-pick">
              <span>Model</span>
              <select value={model?.name ?? ''} onChange={(event) => setPicked(event.target.value)} disabled={Boolean(running)}>
                {able.map((entry) => (
                  <option key={entry.name} value={entry.name}>{entry.name} · {formatGb(entry.sizeGb)}</option>
                ))}
              </select>
            </label>
            {running ? (
              <button type="button" className="btn btn-line" onClick={session.stop}>Stop</button>
            ) : (
              <button type="button" className="btn btn-line" disabled={!canRun} onClick={() => { if (model) void session.checkDraft(model.name); }}>
                {result ? 'Check again' : 'Check it'}
              </button>
            )}
            {!running && <span className="endurance-cost">Two loads and four short answers: a minute or two once the model is on the {gpu}.</span>}
          </div>
          {model?.drafting && !running && <p className="draft-now">As Ollama runs it now, {model.name} {DRAFTING_WORDS[model.drafting]}.</p>}

          <div className="endurance-status" role="status">
            {running && <p><strong>Checking {running.model}.</strong> {progressText(state.draftProgress)}</p>}
            {!running && message && <p>{message}</p>}
            {!ready && <p>Ollama is not running, so the check cannot start.</p>}
            {ready && busy && !running && <p>A test is running. The check waits until it has finished, so the two do not share the {gpu}.</p>}
          </div>
        </>
      )}

      {result && (
        <>
          <div className="endurance-verdict">
            <p className="endurance-headline">{result.summary}</p>
          </div>
          <Measured result={result} />
          <p className="rigscore-footnote">
            {[
              `Checked ${formatDateTime(result.completedAt)} on ${result.stamp.gpu ?? `an unread ${gpu}`}${result.stamp.ollamaVersion ? `, Ollama ${result.stamp.ollamaVersion}` : ''}.`,
              `Drafting on is the model as Ollama runs it, or ${DRAFT_AHEAD} words ahead where Ollama leaves it off; off is draft_num_predict 0. Each answer is the same prompt at temperature 0, so the words should match and only the speed differ.`,
              'Ollama does not say how many drafted words it kept, so the speeds are the measure. Not part of the Match Score. The result stays on this computer.',
            ].join(' ')}
          </p>
        </>
      )}
    </section>
  );
}
