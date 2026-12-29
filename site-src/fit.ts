// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
/** Draws site/what-can-my-pc-run.html. Nothing the visitor picks leaves the page. */
import type { RankedModel } from '../cli/fitCheck.ts';
import { NON_CHAT_NOTE } from '../src/lib/modelKind.ts';
import { CARDS, RAM_SIZES, aboutModel, guessCard, jobPicks, pickBest, rankFor, readChoice, searchModels, writeChoice } from './fitPicker.ts';

const PAGE = 10;
const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const cardSelect = byId<HTMLSelectElement>('card');
const ramSelect = byId<HTMLSelectElement>('ram');
const search = byId<HTMLInputElement>('search');
const more = byId<HTMLButtonElement>('more');

function el(tag: string, className: string, text = ''): HTMLElement {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

function rendererName(): string {
  try {
    const gl = document.createElement('canvas').getContext('webgl');
    const info = gl?.getExtension('WEBGL_debug_renderer_info');
    return String((info && gl?.getParameter(info.UNMASKED_RENDERER_WEBGL)) || '');
  } catch {
    return '';
  }
}

function modelRow({ row, grade, kind, command }: RankedModel, job = ''): HTMLElement {
  const item = el('li', 'model');
  const badge = el('span', `grade grade-${kind || grade.letter === '?' ? 'none' : grade.letter}`, kind ? '–' : grade.letter);
  badge.setAttribute('aria-label', kind ? 'Not graded' : `Grade ${grade.letter}`);
  badge.setAttribute('role', 'img');
  const about = el('div', 'about');
  const head = el('div', 'model-head');
  head.append(el('b', '', row.name), el('span', 'figure', `${(row.sizeGb ?? 0).toFixed(1)} GB`));
  if (job) about.append(el('p', 'job', job));
  about.append(head);
  const skills = aboutModel(row);
  if (skills && !kind) about.append(el('p', 'why', skills));
  // Nearly every model listed is strong for its size, so saying it tells nobody anything.
  const reasons = grade.reasons.filter((reason) => reason !== 'strong for its size');
  about.append(el('p', kind ? 'why' : 'why muted', kind ? NON_CHAT_NOTE[kind] : `${reasons.join(', ')}.`));
  if (grade.letter !== 'F') about.append(el('code', '', command));
  item.append(badge, about);
  return item;
}

let shown = PAGE;

function draw() {
  const choice = { card: cardSelect.value, ramGb: Number(ramSelect.value) };
  const card = CARDS.find((each) => each.id === choice.card);
  byId('results').hidden = !card;
  if (!card) return;
  const ranked = rankFor(choice);
  const best = pickBest(ranked);
  const query = search.value.trim();
  const picks = query ? [] : jobPicks(ranked);
  const list = query ? searchModels(ranked, query) : best.filter((model) => !picks.some((pick) => pick.model === model));
  const easy = best.filter((model) => model.grade.letter === 'A' || model.grade.letter === 'B').length;

  byId('results-title').textContent = query ? `Models matching “${query}”` : 'Try these first';
  byId('summary').textContent = query
    ? `${list.length || 'No'} ${list.length === 1 ? 'match' : 'matches'}.`
    : `${best.length} model families run on this setup. ${easy ? `${easy} of them get an A or a B.` : 'None get an A or a B, so expect small models and slower answers.'}`;
  byId('picks').replaceChildren(...picks.map(({ job, model }) => modelRow(model, job)));
  byId('picks').hidden = !picks.length;
  byId('rest-title').hidden = !picks.length || !list.length;
  byId('models').replaceChildren(...list.slice(0, shown).map((model) => modelRow(model)));
  more.hidden = list.length <= shown;
  history.replaceState(null, '', `?${writeChoice(choice)}`);
}

const groups = new Map<string, HTMLOptGroupElement>();
for (const card of CARDS) {
  let group = groups.get(card.group);
  if (!group) {
    group = document.createElement('optgroup');
    group.label = card.group;
    groups.set(card.group, group);
    cardSelect.append(group);
  }
  group.append(new Option(card.label, card.id));
}
for (const gb of RAM_SIZES) ramSelect.append(new Option(`${gb} GB`, String(gb)));

const linked = readChoice(location.search);
const guessed = linked.card ? null : guessCard(rendererName());
cardSelect.value = linked.card ?? guessed ?? '';
ramSelect.value = String(linked.ramGb ?? 16);
byId('guess').hidden = !guessed;

const redraw = () => { shown = PAGE; draw(); };
cardSelect.addEventListener('change', () => { byId('guess').hidden = true; redraw(); });
ramSelect.addEventListener('change', redraw);
search.addEventListener('input', redraw);
more.addEventListener('click', () => {
  const next = shown;
  shown += PAGE;
  draw();
  // The button may have gone, so the keyboard goes to the first new model.
  const first = byId('models').children[next] as HTMLElement | undefined;
  if (first) { first.tabIndex = -1; first.focus(); }
});
byId('picker').hidden = false;
draw();
