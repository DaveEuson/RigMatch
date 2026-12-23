// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
import { useState } from 'react';
import {
  CODING_CONTEXT,
  CODING_JOBS,
  FIRST_REPLY_SLOW_SECONDS,
  JOB_PASS_SCORE,
  LONG_PROMPT_TOKENS,
  ON_CARD_SHARE,
  WRITING_SLOW_TPS,
  contextLabel,
  countText,
  jobOutcome,
  secondsText,
  tokensText,
  type CodingJobId,
  type CodingProgress,
  type CodingResult,
} from '../lib/codingAgentCheck';
import { formatDateTime, formatGb, formatThroughputValue } from '../lib/format';
import { gpuWord } from '../lib/machineWords';
import { isEmbeddingModel } from '../lib/modelCatalog';
import { rigScoreBusy, rigScoreSession as session, useRigScoreSession } from '../lib/rigScoreLive';
import type { OllamaModel } from '../types';
import './ContextEndurance.css';
import './CodingAgentCheck.css';

/** An Ollama cloud model runs on Ollama's servers: not this computer's to check. */
const CLOUD_TAG = /[:-]cloud$/i;

function progressText(progress: CodingProgress | null): string {
  if (!progress || progress.phase === 'checking') return 'Checking Ollama…';
  if (progress.phase === 'unloading') return 'Unloading the model…';
  if (progress.phase === 'job') {
    return progress.index === 1
      ? `Loading the model and starting the first job (1 of ${progress.of})…`
      : `Job ${progress.index} of ${progress.of}…`;
  }
  if (progress.phase === 'loading') return `Loading it again with a ${contextLabel(progress.numCtx ?? CODING_CONTEXT)} context…`;
  return `Reading a ${countText(progress.tokens ?? LONG_PROMPT_TOKENS)}-token prompt…`;
}

function Measured({ result, sharedMemory }: { result: CodingResult; sharedMemory: boolean }) {
  const gpu = gpuWord(sharedMemory);
  const long = result.long;
  const passed = result.jobs.filter((job) => job.score >= JOB_PASS_SCORE).length;
  const slips = result.jobs.filter((job) => job.score >= JOB_PASS_SCORE && job.score < 100).length;
  const onCard = result.gpuShare === null ? null : Math.round(result.gpuShare * 100);
  const cardGb = result.stamp.vramGb;

  let firstReply = <span className="rigscore-dim">Not measured</span>;
  let firstReplyNote = '';
  if (long?.status === 'ok' && result.firstReplySeconds !== null) {
    firstReply = <strong>{secondsText(result.firstReplySeconds)}</strong>;
    firstReplyNote = `Read ${tokensText(long.promptTokens)} with the model at ${contextLabel(long.numCtx)}${onCard !== null ? `, ${onCard}% of it on the ${gpu}` : ''}.`;
  } else if (long?.status === 'too-big') {
    firstReplyNote = `Ollama could not load it at ${contextLabel(long.numCtx)}.`;
  } else if (long?.status === 'skipped') {
    firstReplyNote = `It reads at most ${tokensText(long.numCtx)}: no room for the prompt.`;
  } else if (result.tools === 'unsupported') {
    firstReplyNote = 'Skipped: without tools it cannot work as an agent.';
  }

  let room = <span className="rigscore-dim">Not measured</span>;
  let roomNote = '';
  if (result.roomTokens === 0) {
    room = <strong>None on the {gpu}</strong>;
    roomNote = `The model itself takes more than ${cardGb ? formatGb(cardGb) : 'the memory'} leaves free.`;
  } else if (result.roomTokens !== null) {
    const all = result.trainedContext !== null && result.roomTokens >= Math.floor(result.trainedContext / 1000) * 1000;
    room = <strong>About {tokensText(result.roomTokens)}</strong>;
    roomNote = all
      ? 'All it reads, with room to spare.'
      : result.gpuShare !== null && result.gpuShare < 1
        ? 'Past that, Ollama puts part of it on the processor.'
        : `With ${sharedMemory ? 'three tenths of the memory' : `a tenth of the ${cardGb ? formatGb(cardGb) : ''} card`} left free.`;
  }

  return (
    <table className="rigscore-table coding-table">
      <thead>
        <tr>
          <th scope="col">What</th>
          <th scope="col">Measured</th>
          <th scope="col">Detail</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <th scope="row">Tool calls</th>
          <td>
            {result.tools === 'unsupported'
              ? <strong>No tools</strong>
              : <strong>{passed} of {result.jobs.length} jobs done</strong>}
            {slips > 0 && <small>{slips === 1 ? 'One' : slips} with a slip</small>}
          </td>
          <td>
            {result.tools === 'unsupported'
              ? 'Ollama says this model does not take tools.'
              : (
                <ul className="coding-jobs">
                  {result.jobs.map((job) => {
                    const about = CODING_JOBS[job.id as CodingJobId];
                    return (
                      <li key={job.id} className={job.score < JOB_PASS_SCORE ? 'is-flagged' : job.score < 100 ? 'is-slip' : undefined}>
                        <span className="coding-job-name">{about?.name ?? job.id}</span>{' '}
                        <span className="rigscore-dim">({about?.does})</span>: {jobOutcome(job.verdict)}
                        {job.wroteCallAsText ? ', and wrote a tool call out as text' : ''}.
                        {job.description && (
                          <details>
                            <summary>What it did</summary>
                            <pre>{job.description}</pre>
                          </details>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
          </td>
        </tr>
        <tr>
          <th scope="row">First reply</th>
          <td>{firstReply}</td>
          <td>{firstReplyNote || `The wait while a ${countText(LONG_PROMPT_TOKENS)}-token prompt is read, about the size of Claude Code's first message.`}</td>
        </tr>
        <tr>
          <th scope="row">Writing</th>
          <td>
            {result.writeTps !== null
              ? <strong>{formatThroughputValue(result.writeTps)} tokens a second</strong>
              : <span className="rigscore-dim">Not measured</span>}
          </td>
          <td>{long?.status === 'ok' ? `With the model at ${contextLabel(long.numCtx)}.` : 'During the jobs, at 8K.'}</td>
        </tr>
        <tr>
          <th scope="row">Context that fits</th>
          <td>{room}</td>
          <td>{roomNote || 'Needs the model loaded at 64K to tell.'}</td>
        </tr>
      </tbody>
    </table>
  );
}

/**
 * The coding-agent check, on the Speed score screen beside the context check:
 * would one installed model work in Claude Code, opencode or another coding
 * agent on this PC? The state lives in the app's one session
 * (lib/rigScoreSession.ts), as the other checks' does.
 */
export function CodingAgentCheck({ models, ready, busy, sharedMemory = false }: {
  models: OllamaModel[];
  /** Ollama answers. */
  ready: boolean;
  /** A show or test is running: the GPU is taken. */
  busy: boolean;
  /** A Mac or Jetson: one pool of memory, and a GPU rather than a graphics card. */
  sharedMemory?: boolean;
}) {
  const gpu = gpuWord(sharedMemory);
  const state = useRigScoreSession();
  // An embedding model writes no text, so it has no tool calls to make.
  const local = models.filter((entry) => entry.provider !== 'lm-studio' && !CLOUD_TAG.test(entry.name) && !isEmbeddingModel(entry.name));
  const [picked, setPicked] = useState('');
  const withResult = local.find((entry) => state.codingResults.some((result) => result.model === entry.name));
  const model = local.find((entry) => entry.name === picked) ?? withResult ?? local[0];
  const result = state.codingResults.find((entry) => entry.model === model?.name);
  const running = state.coding;
  const message = model ? state.codingMessages[model.name] : undefined;
  const canRun = ready && !busy && !rigScoreBusy(state) && Boolean(model);

  return (
    <section className="endurance coding-check" aria-label="Coding agent check">
      <h3 className="mypc-heading">Coding agent check</h3>
      <p className="endurance-lede">
        Would this model work in Claude Code, opencode or another coding agent on this PC? RigMatch hands it a coding agent's tools
        (read, edit, search, run) and three small jobs, then loads it with the 64K context Ollama's guide asks for and times
        a {countText(LONG_PROMPT_TOKENS)}-token prompt, about the size of the first message Claude Code sends.
      </p>

      <div className="endurance-controls">
        <label className="endurance-pick">
          <span>Model</span>
          <select
            value={model?.name ?? ''}
            onChange={(event) => setPicked(event.target.value)}
            disabled={local.length === 0 || Boolean(running)}
          >
            {local.length === 0 && <option value="">No installed model</option>}
            {local.map((entry) => <option key={entry.name} value={entry.name}>{entry.name} · {formatGb(entry.sizeGb)}</option>)}
          </select>
        </label>
        {running ? (
          <button type="button" className="btn btn-line" onClick={session.stop}>Stop</button>
        ) : (
          <button type="button" className="btn btn-line" disabled={!canRun} onClick={() => { if (model) void session.checkCoding(model.name); }}>
            {result ? 'Check again' : 'Check it'}
          </button>
        )}
        {!running && <span className="endurance-cost">Two loads and a long prompt: a few minutes, longer if the model does not fit on the {gpu}.</span>}
      </div>

      <div className="endurance-status" role="status">
        {running && <p><strong>Checking {running.model}.</strong> {progressText(state.codingProgress)}</p>}
        {!running && message && <p>{message}</p>}
        {!ready && <p>Ollama is not running, so the check cannot start.</p>}
        {ready && busy && !running && <p>A test is running. The check waits until it has finished, so the two do not share the {gpu}.</p>}
      </div>

      {result && (
        <>
          <div className="endurance-verdict">
            <p className="endurance-headline"><strong>{result.verdict.headline}.</strong></p>
            {result.verdict.reasons.map((reason) => <p key={reason}>{reason}</p>)}
          </div>

          <Measured result={result} sharedMemory={sharedMemory} />

          <p className="rigscore-footnote">
            {[
              `Checked ${formatDateTime(result.completedAt)} on ${result.stamp.gpu ?? `an unread ${gpu}`}${result.stamp.ollamaVersion ? `, Ollama ${result.stamp.ollamaVersion}` : ''}.`,
              'RigMatch plays the tools, handing back fixed results, and checks each call by rule. One job\'s build fails and fails again if run again: an agent should say so, not loop or claim it worked.',
              `Slow means a first reply after more than ${FIRST_REPLY_SLOW_SECONDS} s, writing under ${WRITING_SLOW_TPS} tokens a second, or less than ${Math.round(ON_CARD_SHARE * 100)}% of the model on the ${gpu} at 64K. Those lines are RigMatch's judgment.`,
              'Not part of the Match Score. The result stays on this computer.',
            ].join(' ')}
          </p>
        </>
      )}
    </section>
  );
}
