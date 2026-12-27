import { isKnownAiIdentity } from './ai-identities.js';
import { parseFooterLine, WEIGHTS } from './keys.js';

// GitHub's squash body prefixes each collapsed commit with `* `. It is the only
// in-message signal that one commit holds several, and it is what separates a
// squash from a plain commit whose trailers happen to sit in two paragraphs.
//
// The bullet alone is not enough: a prose commit listing two changes as a tight
// Markdown list matches it twice and reads as a squash, which invents a sub-commit
// in the summary and turns that commit's max back into a mean. GitHub writes each
// squash bullet as its own paragraph, so a blank line has to come first — which a
// tight list never has.
const SQUASH_BULLET = /^\* \S/;
const startsSubCommit = (lines, index) => SQUASH_BULLET.test(lines[index]) && (index === 0 || !lines[index - 1].trim());

const sum = (values) => values.reduce((total, value) => total + value, 0);

const TRAILER = /^[A-Za-z][A-Za-z-]*: \S/;

// CommonMark allows up to three leading spaces and any run of three or more.
const FENCE = /^ {0,3}(`{3,}|~{3,})/;

/**
 * Drop fenced code blocks from a message.
 *
 * A commit that documents the footer format carries a trailer inside a fence, and
 * `^Key: value` matches there exactly as it does in a real trailer block — so a
 * human-written docs commit scores as AI work.
 *
 * An unterminated fence is put back rather than swallowing the rest of the message.
 * Trailers live in the last paragraph, so treating a stray ``` as an open block
 * drops the whole attribution and scores real AI work as human — the failure this
 * scorer exists to avoid. Counting a trailer quoted inside a fence someone forgot
 * to close is the rarer and smaller error.
 *
 * @param {string[]} lines the message, already split on line endings
 * @returns {string[]} the lines outside any closed fence
 */
function stripFencedBlocks(lines) {
  const kept = [];
  let fence = null;
  let pending = [];

  for (const line of lines) {
    const match = FENCE.exec(line);
    if (fence === null) {
      if (match) {
        fence = match[1];
        pending = [line];
      } else {
        kept.push(line);
      }
      continue;
    }
    // a closing fence is the same character, at least as long, and nothing else
    if (match?.[1].startsWith(fence[0]) && match[1].length >= fence.length && !line.slice(match[0].length).trim()) {
      fence = null;
      pending = [];
      continue;
    }
    pending.push(line);
  }

  return fence === null ? kept : [...kept, ...pending];
}

/**
 * Weigh one sub-commit: the highest RAI footer it carries, ignoring human co-authors.
 *
 * @param {string[]} lines the sub-commit's lines
 * @returns {number | null} the weight, or null when it holds no attribution
 */
function subCommitWeight(lines) {
  let best = null;
  for (const line of lines) {
    const footer = parseFooterLine(line);
    if (!footer) continue;
    if (footer.key === 'co-authored-by' && !isKnownAiIdentity(footer.value)) continue;
    best = best === null ? WEIGHTS[footer.key] : Math.max(best, WEIGHTS[footer.key]);
  }
  return best;
}

/**
 * Drop the trailers GitHub appends below a squash body for the whole pull request.
 *
 * They follow the last bullet, so left in place they credit that sub-commit with every
 * co-author the pull request had.
 *
 * @param {string[]} lines the message, fences already stripped
 * @returns {string[]} the lines above the separator, or all of them when there is none
 */
function dropPullTrailers(lines) {
  const separator = lines.lastIndexOf('---------');
  const appended = separator !== -1 && lines.slice(separator + 1).every((line) => !line.trim() || TRAILER.test(line));
  return appended ? lines.slice(0, separator) : lines;
}

/**
 * Split a message into one unit per squashed sub-commit.
 *
 * Fewer than two paragraph-leading bullets is a plain commit, which is one unit
 * whatever its paragraph shape — splitting on blank lines instead meant a trailer
 * block broken in two scored a mean where one block scored a max, so a blank line
 * moved the number.
 *
 * The text above the first bullet is the squash subject and is dropped, unless it
 * carries attribution of its own: a hand-edited squash message can hold a trailer
 * there, and discarding it would lose real churn.
 *
 * GitHub's own trailers are dropped too, unless they are the only attribution there is.
 *
 * @param {string[]} lines the message, fences already stripped
 * @returns {string[][]} one entry per sub-commit, never empty
 */
function splitSubCommits(lines) {
  const starts = [];
  for (let index = 0; index < lines.length; index += 1) {
    if (startsSubCommit(lines, index)) starts.push(index);
  }
  if (starts.length < 2) return [lines];

  const split = (body) => starts.map((start, i) => body.slice(start, starts[i + 1] ?? body.length));
  let units = split(dropPullTrailers(lines));

  const preamble = lines.slice(0, starts[0]);
  if (subCommitWeight(preamble) !== null) units.unshift(preamble);
  else if (units.every((unit) => subCommitWeight(unit) === null)) units = split(lines);

  return units;
}

/**
 * Decide whether a footerless sub-commit is human work.
 *
 * Without originals there is only the bullet to go on, and no footer means human. With
 * them, a bullet that names no original is a list item from some commit's own body, and
 * one whose original is a bot or carries a footer deeper in its message is not
 * unattributed human work either.
 *
 * @param {string} subject the sub-commit's subject
 * @param {Array<{subject: string, human: boolean}>} originals the pull request's commits
 * @returns {boolean} true when it scores as a human commit
 */
function isHuman(subject, originals) {
  return originals.length === 0 || originals.some((original) => original.human && original.subject === subject);
}

/**
 * Pair each sub-commit with the churn of the commit it was squashed from.
 *
 * Joined on subject, not position: a stacked branch holds commits the squash never
 * listed, so the two lists need not line up.
 *
 * @param {Array<{subject: string, weight: number | null}>} listed the sub-commits, null
 *   weight marking a footerless bot commit
 * @param {Array<{subject: string, churn: number, bot: boolean}>} originals the pull
 *   request's commits
 * @returns {number[] | null} one churn per sub-commit, or null when any has no unambiguous
 *   match or none has countable churn — partial evidence would weigh the matched ones alone
 */
function matchChurn(listed, originals) {
  const churns = [];
  for (const { subject, weight } of listed) {
    const matches = originals.filter((original) => original.subject === subject);
    const repeats = listed.filter((unit) => unit.subject === subject);
    // repeated subjects ("fix tests") are interchangeable only when all of them are listed
    // and all weigh the same; otherwise nothing says whose lines are whose
    if (matches.length === 0 || matches.length !== repeats.length) return null;
    if (repeats.some((unit) => unit.weight !== weight)) return null;
    if (weight !== null && matches.some(({ bot }) => bot)) return null;
    churns.push(sum(matches.map(({ churn }) => churn)) / repeats.length);
  }
  return churns.some((churn) => churn > 0) ? churns : null;
}

/**
 * Resolve one commit message to a single attribution weight.
 *
 * Max within a sub-commit, then a mean across them: weighted by the lines each changed
 * when `originals` accounts for them all, plain otherwise. A sub-commit with no footer is
 * human work at weight 0, the same as an unattributed commit outside a squash, and a
 * footerless bot commit is left out, as it is there.
 *
 * @param {string} message the full commit message body
 * @param {Array<{subject: string, churn: number, human: boolean, bot: boolean}>} [originals]
 *   the commits a squash collapsed
 * @returns {{weight: number | null, subCommits: number, averaged: boolean, counted: number}}
 *   null weight when nothing is attributed; `averaged` when the churn of each sub-commit was
 *   needed and unknown; `counted` is the fraction of the commit's churn that is not a bot's
 */
export function resolveWeight(message, originals = []) {
  const units = splitSubCommits(stripFencedBlocks(message.split(/\r?\n/))).map((lines) => ({
    subject: lines[0].replace(/^\* /, '').trim(),
    weight: subCommitWeight(lines),
  }));
  const subCommits = units.length;

  if (units.every(({ weight }) => weight === null)) return { weight: null, subCommits, averaged: false, counted: 1 };

  const isBot = (subject) => originals.some((original) => original.bot && original.subject === subject);
  const listed = units
    .map(({ subject, weight }) => ({ subject, weight: weight ?? (isHuman(subject, originals) ? 0 : null) }))
    .filter(({ subject, weight }) => weight !== null || isBot(subject));
  const isScored = (_, index) => listed[index].weight !== null;
  const weights = listed.map(({ weight }) => weight).filter(isScored);

  // equal weights average to themselves whatever the churn, so nothing needs looking up
  const needsChurn = listed.some(({ weight }) => weight !== listed[0].weight);
  const churns = needsChurn ? matchChurn(listed, originals) : null;
  const known = churns?.filter(isScored) ?? [];
  const shares = sum(known) > 0 ? known : weights.map(() => 1);

  return {
    weight: sum(weights.map((weight, index) => weight * shares[index])) / sum(shares),
    subCommits,
    averaged: needsChurn && churns === null,
    counted: churns ? sum(known) / sum(churns) : 1,
  };
}
