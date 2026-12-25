// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { Marked } from '../rigmatch-chat/node_modules/marked/lib/marked.esm.js';
import { mathsExtension } from '../rigmatch-chat/src/lib/maths.ts';

const render = (text) => new Marked({ breaks: true, gfm: true }, mathsExtension).parse(text);
const count = (html, tag) => html.split(`<${tag}`).length - 1;

test('the four ways models write a formula are all drawn', () => {
  for (const [text, display] of [
    ['The area is $\\pi r^2$.', false],
    ['The area is \\(\\pi r^2\\).', false],
    ['$$\\pi r^2$$', true],
    ['\\[\\pi r^2\\]', true],
    ['The area is $$\\pi r^2$$ here.', true],
  ]) {
    const html = render(text);
    assert.equal(count(html, 'math'), 1, text);
    assert.match(html, /<mi>π<\/mi>/, text);
    assert.equal(html.includes('rm-maths'), display, text);
    assert.doesNotMatch(html, /\$|\\/, text);
  }
});

test('a formula over several lines is one formula, not a heading or a list', () => {
  const html = render('So:\n\\[\n\\begin{aligned}\nx &= 2\n- 1 \\\\\n&= 1\n\\end{aligned}\n\\]\nDone.');
  assert.equal(count(html, 'math'), 1);
  assert.equal(count(html, 'mtr'), 2);
  assert.doesNotMatch(html, /<h[12]|<li/);
  assert.match(html, /<p>So:<\/p>/);
  assert.match(html, /<p>Done\.<\/p>/);
  // = under a line of text makes a heading in Markdown.
  assert.doesNotMatch(render('$$\na\n=\nb\n$$'), /<h1/);
});

test('money, shell variables and code are left alone', () => {
  for (const text of [
    'It costs $5 and $10.',
    'Between $5-$10, or US$20.',
    'Set $HOME/$USER and $PATH:$HOME.',
    'I paid $ 5 $ for it.',
    'It costs $ 5 and $ 10.',
    'Pay $ 5 or $ 6, not $ 5 - $ 6.',
    'That is $5 + tax, or $ 6 + tax.',
    'Just one $ here.',
    'Escaped \\$5 and \\$6.',
  ]) {
    const html = render(text);
    assert.equal(count(html, 'math'), 0, text);
    assert.equal(html, `<p>${text.replaceAll('\\$', '$')}</p>\n`, text);
  }
  assert.match(render('Run `echo $a$` now.'), /<code>echo \$a\$<\/code>/);
  assert.match(render('```sh\n$$ x $$\n```'), /<code class="language-sh">\$\$ x \$\$\n<\/code>/);
});

test('escaped brackets, a price after its number and words in \\( \\) are not formulas', () => {
  // Seen in real answers, 2026-12-24: each was drawn as maths.
  for (const [text, shown] of [
    ['Use arr\\[0\\] and arr\\[1\\] here.', 'Use arr[0] and arr[1] here.'],
    ['Plans: 5$/month and 10$/month.', 'Plans: 5$/month and 10$/month.'],
    ['Read \\(the docs\\) first.', 'Read (the docs) first.'],
    ['See \\[Note\\] and \\(a longer aside\\).', 'See [Note] and (a longer aside).'],
  ]) {
    const html = render(text);
    assert.equal(count(html, 'math'), 0, text);
    assert.equal(html, `<p>${shown}</p>\n`, text);
  }
  // Its own line too: a lone escaped bracket is not a display block.
  assert.equal(count(render('Steps:\n\\[Note\\]\nDone.'), 'math'), 0);
  // Digits with a sign between them, a letter, a power or a TeX command are still maths in every delimiter.
  for (const [text, formulas] of [
    ['So $2 + 2 = 4$ and \\(1+1=2\\) and \\[10 = 5 + 5\\].', 3],
    ['Let \\(x\\) be \\(2^{10}\\), and $n_i$ with \\(\\alpha\\).', 4],
    ['Then \\[f(x) = 2x\\] holds.', 1],
  ]) {
    const html = render(text);
    assert.equal(count(html, 'math'), formulas, text);
    assert.doesNotMatch(html, /\$|\\[[(]/, text);
  }
});

test('TeX it cannot read is shown as written, and cannot carry HTML', () => {
  assert.equal(render('Look: $\\notacommand{x}$.'), '<p>Look: $\\notacommand{x}$.</p>\n');
  const html = render('$\\notacommand{<img src=x onerror=alert(1)>}$');
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /&lt;img/);
  // Links and pictures are commands in TeX too; they are not followed.
  assert.doesNotMatch(render('$\\href{javascript:alert(1)}{x}$'), /href=/);
});

test('formulas with spaces inside the dollar signs are drawn, as qwen3 writes them', () => {
  // Its own words, 2026-12-23. All of these were left as text.
  for (const [text, formulas] of [
    ['Evaluating the Gaussian integral of $ e^{-x^2} $ over the whole real line is a classic problem.', 1],
    ["This integral is known to be equal to $ \\sqrt{\\pi} $, but let's go through the steps.", 1],
    ['Let $ u = r^2 $, then $ du = 2r \\, dr $, or $ r \\, dr = \\frac{1}{2} du $', 3],
    ['When $ r = 0 $, $ u = 0 $, and as $ r \\to \\infty $, $ u \\to \\infty $', 4],
    ['- Top-left: $ 1 \\cdot 5 + 2 \\cdot 7 = 5 + 14 = 19 $', 1],
    ['- **Matrix multiplication**: $ AB = \\begin{bmatrix} 19 & 22 \\\\ 43 & 50 \\end{bmatrix} $', 1],
    ['Take a matrix $ A $ and a number $ x > 0 $.', 2],
  ]) {
    const html = render(text);
    assert.equal(count(html, 'math'), formulas, text);
    assert.doesNotMatch(html, /\$/, text);
  }
});

test('a formula still being written shows as text until it closes', () => {
  assert.equal(count(render('So $$\\frac{a}{'), 'math'), 0);
  assert.equal(count(render('So \\(\\frac{a}{'), 'math'), 0);
});

test('formulas sit in lists, tables and bold text', () => {
  assert.equal(count(render('1. First $a+b$\n2. Then \\(c\\)'), 'math'), 2);
  assert.equal(count(render('| Name | Formula |\n|---|---|\n| Area | $\\pi r^2$ |'), 'math'), 1);
  assert.match(render('**Area $a$**'), /<strong>Area <math/);
});

test('the window lets MathML through its cleaner, and loads the styles it needs', () => {
  const app = readFileSync(new URL('../rigmatch-chat/src/App.tsx', import.meta.url), 'utf8');
  const main = readFileSync(new URL('../rigmatch-chat/src/main.tsx', import.meta.url), 'utf8');
  assert.match(app, /marked\.use\(\{ breaks: true, gfm: true \}, mathsExtension\)/);
  assert.match(app, /USE_PROFILES: \{ html: true, mathMl: true \}/);
  // The one attribute it would drop, seen by running it on Temml's output:
  // it tells the minus in (−1) from the one in 2 − 1.
  assert.match(app, /ADD_ATTR: \(attribute, tag\) => attribute === "form" && tag === "mo"/);
  assert.match(render('$(-1)$'), /<mo form="prefix"[^>]*>−<\/mo>/);
  assert.match(main, /temml\/dist\/Temml-Local\.css/);
  // The reset zeroes every element's padding, which squashed matrix rows together.
  const css = readFileSync(new URL('../rigmatch-chat/src/styles.css', import.meta.url), 'utf8');
  const reset = css.search(/^\*, \*::before, \*::after \{[^}]*padding: 0/m);
  assert.ok(reset >= 0);
  assert.ok(css.indexOf(':where(math, math *) { box-sizing: revert; margin: revert; padding: revert; }') > reset);
});
