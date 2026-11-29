// RigMatch — Copyright (c) 2026 Dave Euson. All Rights Reserved. See LICENSE.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
  CLOUD_JUDGE_MODEL_STORAGE_KEY,
  DEFAULT_CLOUD_JUDGE_MODEL,
  JUDGE_MODEL_STORAGE_KEY,
  JUDGE_SOURCE_STORAGE_KEY,
  QUALITY_MODE_STORAGE_KEY,
} from '../lib/appConfig';
import { textJudgeCandidates } from '../lib/modelCatalog';
import { loadOpenRouterKey, saveOpenRouterKey, type OpenRouterKeyPlace } from '../lib/openRouterKey';
import type { ModelRow } from '../types';

export type JudgeConfig = { provider: 'local' | 'openrouter'; model: string; apiKey?: string };

/**
 * Who grades the answers, and with what.
 *
 * Five stored settings and the four derived values every run reads. The
 * derivations are the substance — each one encodes a decision about not lying
 * to the user with a score:
 *
 *  - a cloud judge with no API key produces null, so the run falls back to the
 *    heuristic rather than silently to some other judge they did not pick;
 *  - autoJudgeModels is never the cloud judge, because auto-engaging something
 *    that costs money and leaves the machine would be wrong however good the
 *    score;
 *  - it returns the whole ordered list, so the main process can drop whichever
 *    model is under test — a model marking its own answers grades itself
 *    generously, and that score then crowns a Match.
 *
 * installedRowsForCleanup comes in as a parameter: the candidate list is
 * whatever is installed, which this hook has no business working out for
 * itself. So does vramGb, which puts a judge that fits this computer ahead of
 * one that does not.
 */
export function useJudgeSettings({ installedRows, vramGb }: { installedRows: ModelRow[]; vramGb: number }) {
  const [qualityMode, setQualityMode] = useState<'heuristic' | 'judge'>(() => {
    try { return localStorage.getItem(QUALITY_MODE_STORAGE_KEY) === 'judge' ? 'judge' : 'heuristic'; }
    catch { return 'heuristic'; }
  });
  const [judgeModel, setJudgeModel] = useState<string>(() => {
    try { return localStorage.getItem(JUDGE_MODEL_STORAGE_KEY) ?? ''; }
    catch { return ''; }
  });
  // Judge source: 'local' grades with an installed Ollama model (default, 100% on-
  // device); 'openrouter' grades with a cloud model — strictly opt-in because it
  // sends graded content off this computer and costs API credits.
  const [judgeSource, setJudgeSource] = useState<'local' | 'openrouter'>(() => {
    try { return localStorage.getItem(JUDGE_SOURCE_STORAGE_KEY) === 'openrouter' ? 'openrouter' : 'local'; }
    catch { return 'local'; }
  });
  const [cloudJudgeModel, setCloudJudgeModel] = useState<string>(() => {
    try { return localStorage.getItem(CLOUD_JUDGE_MODEL_STORAGE_KEY) ?? DEFAULT_CLOUD_JUDGE_MODEL; }
    catch { return DEFAULT_CLOUD_JUDGE_MODEL; }
  });
  // Encrypted by the system where it can be (openRouterKey.ts), so it arrives
  // a moment after the first render; nothing is saved before it has.
  const [openRouterKey, setOpenRouterKey] = useState<string>('');
  const keyPlace = useRef<OpenRouterKeyPlace | null>(null);
  useEffect(() => {
    let live = true;
    const storage = (() => { try { return localStorage; } catch { return null; } })();
    void loadOpenRouterKey(window.agentArcade?.secrets, storage).then(({ value, place }) => {
      if (!live) return;
      keyPlace.current = place;
      setOpenRouterKey(value);
    });
    return () => { live = false; };
  }, []);

  // Text-capable models only, the ones that fit this computer first, then
  // largest first — not simply the biggest file: an embedding or OCR model is
  // often the largest thing installed and grades prose as confident nonsense.
  const judgeModelOptions = useMemo(
    () => textJudgeCandidates(installedRows, vramGb),
    [installedRows, vramGb],
  );

  // The judge model actually sent with a run: the user's pick if it's still
  // installed, otherwise the largest installed model. Empty when judging is off
  // or nothing is installed (backend then falls back to the heuristic).
  // Whether the local judge is the person's own pick. One picked for them steps
  // aside when it is the contestant (labJudgeFor); one they picked does not.
  const judgeChosen = Boolean(judgeModel) && judgeModelOptions.includes(judgeModel);
  const effectiveJudgeModel = useMemo(() => {
    if (qualityMode !== 'judge') return '';
    if (judgeChosen) return judgeModel;
    return judgeModelOptions[0] ?? '';
  }, [qualityMode, judgeChosen, judgeModel, judgeModelOptions]);

  const effectiveJudge = useMemo<JudgeConfig | null>(() => {
    if (qualityMode !== 'judge') return null;
    if (judgeSource === 'openrouter') {
      const model = cloudJudgeModel.trim();
      const apiKey = openRouterKey.trim();
      return model && apiKey ? { provider: 'openrouter', model, apiKey } : null;
    }
    return effectiveJudgeModel ? { provider: 'local', model: effectiveJudgeModel } : null;
  }, [qualityMode, judgeSource, cloudJudgeModel, openRouterKey, effectiveJudgeModel]);

  /**
   * A local model to mark the answers the rules cannot, whenever no judge is
   * in use: judging off, or a judge picked that cannot run (OpenRouter with no
   * key, a local judge with nothing installed).
   *
   * Chat and writing questions have no shape for the heuristic to match, so
   * 0.6 stopped them crowning anyone — which left those goals graded but
   * uncrownable unless the user found the judge setting. Keyed on judging
   * being switched on, a cloud judge with no key left them unmarked while
   * the run sheet promised "this run uses the built-in checks".
   */
  const autoJudgeModels = useMemo(
    () => (effectiveJudge ? [] : judgeModelOptions),
    [effectiveJudge, judgeModelOptions],
  );

  useEffect(() => {
    try { localStorage.setItem(QUALITY_MODE_STORAGE_KEY, qualityMode); } catch { /* ignore */ }
  }, [qualityMode]);
  useEffect(() => {
    try { localStorage.setItem(JUDGE_MODEL_STORAGE_KEY, judgeModel); } catch { /* ignore */ }
  }, [judgeModel]);
  useEffect(() => {
    try { localStorage.setItem(JUDGE_SOURCE_STORAGE_KEY, judgeSource); } catch { /* ignore */ }
  }, [judgeSource]);
  useEffect(() => {
    try { localStorage.setItem(CLOUD_JUDGE_MODEL_STORAGE_KEY, cloudJudgeModel); } catch { /* ignore */ }
  }, [cloudJudgeModel]);
  useEffect(() => {
    const place = keyPlace.current;
    if (!place) return;
    const storage = (() => { try { return localStorage; } catch { return null; } })();
    void saveOpenRouterKey(window.agentArcade?.secrets, storage, place, openRouterKey).then((now) => { keyPlace.current = now; });
  }, [openRouterKey]);

  /**
   * Back to first-run defaults, for "Clear Data".
   *
   * The API key is the reason this exists rather than the wipe setting five
   * values itself: the sweep removes the stored key, but the value also lives
   * in state and in a visible field, and the save effect above would write it
   * straight back on the next edit.
   */
  const resetJudgeSettings = useCallback(() => {
    setQualityMode('heuristic');
    setJudgeModel('');
    setJudgeSource('local');
    setCloudJudgeModel(DEFAULT_CLOUD_JUDGE_MODEL);
    setOpenRouterKey('');
    // The sweep clears local storage only; the encrypted copy is cleared here,
    // even when the field was already empty. If the store cannot, a marker in
    // local storage says so (openRouterKey.ts), or the old key would come back.
    const storage = (() => { try { return localStorage; } catch { return null; } })();
    void saveOpenRouterKey(window.agentArcade?.secrets, storage, 'secure', '').then((now) => { keyPlace.current = now; });
  }, []);

  return {
    qualityMode,
    setQualityMode,
    judgeModel,
    setJudgeModel,
    judgeSource,
    setJudgeSource,
    cloudJudgeModel,
    setCloudJudgeModel,
    openRouterKey,
    setOpenRouterKey,
    judgeModelOptions,
    judgeChosen,
    effectiveJudgeModel,
    autoJudgeModels,
    effectiveJudge,
    resetJudgeSettings,
  };
}
