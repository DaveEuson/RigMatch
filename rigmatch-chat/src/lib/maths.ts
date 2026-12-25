// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
import temml from "temml";
import type { MarkedExtension, Tokens } from "marked";

/**
 * Formulas in answers, drawn as MathML, which every window Chat runs in can
 * show without a font of ours for each symbol.
 *
 * Models write TeX four ways: `$x$` and `\(x\)` inside a sentence, `$$x$$` and
 * `\[x\]` on their own. A single `$` is also money and shell variables, so it
 * opens a formula only when a character follows it straight away, and closes
 * one only after a character and not before a letter or digit. "$5 and $10" and
 * "$HOME/$USER" stay as they are. Some models put spaces inside the signs
 * (qwen3 writes `$ u = 0 $`), and then what is between them has to look like a
 * formula: "$ 5 and $ 10" does not. `\[` and `\(` are also how Markdown
 * escapes a bracket ("arr\[0\]", "\(the docs\)"), and "5$/month and 10$/month"
 * closes a `$`, so those three take a word inside them as text too.
 */
const INLINE: { rule: RegExp; display: boolean; only: (tex: string) => boolean }[] = [
  { rule: /^\$\$((?:\\[\s\S]|[^\\$])+?)\$\$/, display: true, only: () => true },
  { rule: /^\\\[([\s\S]+?)\\\]/, display: true, only: hasNoWord },
  { rule: /^\\\(([\s\S]+?)\\\)/, display: false, only: hasNoWord },
  { rule: /^\$(?![\s$])((?:\\[^\n]|[^\\$\n])*?(?:\\[^\n]|[^\\$\s]))\$(?![\p{L}\p{N}$])/u, display: false, only: hasNoWord },
  { rule: /^\$((?:\\[^\n]|[^\\$\n])+?)\$(?![\p{L}\p{N}$])/u, display: false, only: looksLikeMaths },
];

/** A TeX command, a power or an index; or else no word in it, and a letter on its own or with a sign. */
function looksLikeMaths(tex: string): boolean {
  if (/[\\^_]/.test(tex)) return true;
  if (/\p{L}{3}/u.test(tex)) return false;
  return /^\s*\p{L}\s*$/u.test(tex) || (/\p{L}/u.test(tex) && /[=<>+]/.test(tex));
}

/** A TeX command, a power or an index; or else no word in it, and a letter or a sign between digits ("0" on its own is an index into arr\[0\]). */
function hasNoWord(tex: string): boolean {
  if (/[\\^_]/.test(tex)) return true;
  if (/\p{L}{3}/u.test(tex)) return false;
  return /\p{L}/u.test(tex) || /[=<>+*/×÷-]/.test(tex);
}
const BLOCK = /^ {0,3}(?:\$\$((?:\\[\s\S]|[^\\$])+?)\$\$|\\\[([\s\S]+?)\\\])[ \t]*(?:\n+|$)/;

const escapeHtml = (text: string): string =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Drawn once each: an answer is rendered again for every word that arrives. */
const drawn = new Map<string, string>();
const DRAWN_LIMIT = 2000;

function draw(tex: string, display: boolean, raw: string): string {
  const key = `${display ? "block" : "inline"} ${raw}`;
  const known = drawn.get(key);
  if (known !== undefined) return known;
  let html: string;
  try {
    const math = temml.renderToString(tex.trim(), { displayMode: display, throwOnError: true });
    html = display ? `<span class="rm-maths">${math}</span>` : math;
  } catch {
    // TeX it cannot read is shown as the model wrote it.
    html = escapeHtml(raw);
  }
  if (drawn.size >= DRAWN_LIMIT) drawn.clear();
  drawn.set(key, html);
  return html;
}

type MathsToken = Tokens.Generic & { tex: string; display: boolean };
const renderer = (token: Tokens.Generic): string => {
  const { tex, display, raw } = token as MathsToken;
  return draw(tex, display, raw.trim());
};

export const mathsExtension: MarkedExtension = {
  extensions: [
    {
      // Its own block, or a line of a formula starting with = or - would be
      // read as a heading or a list.
      name: "mathsBlock",
      level: "block",
      start: (src) => src.match(/\n {0,3}(?:\$\$|\\\[)/)?.index,
      tokenizer(src) {
        const match = BLOCK.exec(src);
        if (!match) return undefined;
        // An escaped bracket on a line of its own ("\[Note\]") is not a formula either.
        if (match[1] === undefined && !hasNoWord(match[2])) return undefined;
        return { type: "mathsBlock", raw: match[0], tex: match[1] ?? match[2], display: true };
      },
      renderer,
    },
    {
      name: "mathsInline",
      level: "inline",
      start: (src) => src.match(/\$|\\[[(]/)?.index,
      tokenizer(src) {
        for (const { rule, display, only } of INLINE) {
          const match = rule.exec(src);
          if (match && only(match[1])) return { type: "mathsInline", raw: match[0], tex: match[1], display };
        }
        return undefined;
      },
      renderer,
    },
  ],
};
