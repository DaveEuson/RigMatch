// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
import type { SkillRunStatus, SkillTestSelection } from '../types';

type AskedSkills = Pick<SkillTestSelection, 'appBuilder' | 'code' | 'recognize' | 'listen' | 'image' | 'video'>;

/**
 * What to say when a skill round found nothing it could run — or null, when
 * no skill was asked for and there is nothing to say.
 *
 * The skill round follows every single test and Speed Dating run, and most of
 * those tick no skill test at all. Announcing "None of these models can be
 * tested that way" after each of them put a sentence about something nobody
 * asked for in place of the run's own result in Activity. It is news only when
 * a skill was asked for, which is also the case where silence stranded the
 * wizard waiting for a round that never started.
 */
export function nothingToRunNote(selection: AskedSkills): string | null {
  if (selection.recognize) return 'None of these models can read pictures.';
  if (selection.listen) return 'None of these models can listen to audio.';
  if (selection.appBuilder || selection.code || selection.image || selection.video) {
    return 'None of these models can be tested that way.';
  }
  return null;
}

/**
 * Where a skill round stands once its last test has run or Stop was pressed.
 *
 * Every path ends here. Stop pressed on the last test used to set nothing, and
 * the round stayed "running" until a restart. A round with no result is
 * `failed`: Simple Mode's Compare screen then says why and offers another go,
 * where "complete" left it on "Warming up".
 */
export function finishedSkillRun({ stopped, done, total, saved, reason }: {
  stopped: boolean; done: number; total: number; saved: number; reason: string;
}): SkillRunStatus {
  if (saved > 0) {
    return { phase: 'complete', label: stopped ? 'Skill tests stopped' : 'Skill tests finished', completed: done, total };
  }
  if (stopped) return { phase: 'failed', label: 'Skill tests stopped before any result', completed: done, total, stopped: true };
  return { phase: 'failed', label: reason ? `No skill test finished: ${reason}` : 'No skill test finished', completed: done, total };
}
