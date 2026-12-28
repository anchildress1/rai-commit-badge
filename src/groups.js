import { isKnownAiIdentity } from './ai-identities.js';
import { parseFooterLine, WEIGHTS } from './keys.js';

// GitHub starts each squashed commit with `* ` in its own paragraph. Requiring the blank
// line keeps an ordinary Markdown list from reading as a squash.
const SQUASH_BULLET = /^\* \S/;
const startsSubCommit = (lines, index) => SQUASH_BULLET.test(lines[index]) && (index === 0 || !lines[index - 1].trim());

const sum = (values) => values.reduce((total, value) => total + value, 0);

const TRAILER = /^[A-Za-z][A-Za-z-]*: \S/;

const FENCE = /^ {0,3}(`{3,}|~{3,})/;

/**
 * Drop fenced code blocks, so a commit that documents footers isn't scored by them.
 *
 * An unclosed fence is kept: dropping it would lose the real trailers below it.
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
    // closes on the same character, at least as long, with nothing after it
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
 * Drop the trailers GitHub appends for the whole pull request, which would otherwise
 * count toward the last sub-commit.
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
 * Split a message into one unit per squashed sub-commit; a plain commit is one unit.
 *
 * Text above the first bullet, and GitHub's own trailers, count only when they hold
 * attribution that would otherwise be lost.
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
 * A bullet that matches no original is a list item from a commit body, unless a human
 * original is missing from the list: then it may be that commit, renamed. The title of a
 * nested squash doesn't count either; its own sub-commits carry the footers.
 *
 * @param {string} subject the sub-commit's subject
 * @param {Array<{subject: string}>} units every sub-commit in the squash
 * @param {Array<{subject: string, human: boolean, bot: boolean, nested: boolean}>} originals the
 *   pull request's commits
 * @returns {boolean} true when it scores as a human commit
 */
function isHuman(subject, units, originals) {
  if (originals.length === 0) return true;
  const matches = originals.filter((original) => original.subject === subject);
  if (matches.length > 0) return matches.some(({ human, bot, nested }) => human || !(bot || nested));
  return originals.some((original) => original.human && !units.some((unit) => unit.subject === original.subject));
}

/**
 * Pair each sub-commit with the churn of its original commit.
 *
 * Joined on subject because a stacked branch also holds commits the squash never listed.
 *
 * @param {Array<{subject: string, weight: number | null}>} listed the sub-commits, null
 *   weight marking a footerless bot commit
 * @param {Array<{subject: string, churn: number, bot: boolean}>} originals the pull
 *   request's commits
 * @returns {number[] | null} one churn per sub-commit, or null when they can't all be matched
 */
function matchChurn(listed, originals) {
  const churns = [];
  for (const { subject, weight } of listed) {
    const matches = originals.filter((original) => original.subject === subject);
    const repeats = listed.filter((unit) => unit.subject === subject);
    // repeated subjects can share churn only when all are listed at the same weight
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
 * Max within a sub-commit, then a mean across them, weighted by churn when `originals`
 * match. No footer counts as human, at 0; footerless bot commits are left out.
 *
 * @param {string} message the full commit message body
 * @param {Array<{subject: string, churn: number, human: boolean, bot: boolean, nested: boolean}>}
 *   [originals] the commits a squash collapsed
 * @returns {{weight: number | null, subCommits: number, averaged: boolean, counted: number}}
 *   null weight when nothing is attributed; `averaged` when churn was needed but unknown;
 *   `counted` is the fraction of the commit's churn that is not a bot's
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
    .map(({ subject, weight }) => ({ subject, weight: weight ?? (isHuman(subject, units, originals) ? 0 : null) }))
    .filter(({ subject, weight }) => weight !== null || isBot(subject));
  const weights = listed.map(({ weight }) => weight).filter((weight) => weight !== null);

  // equal weights need no churn
  const needsChurn = listed.some(({ weight }) => weight !== listed[0].weight);
  const churns = needsChurn ? matchChurn(listed, originals) : null;
  const known = churns?.filter((_, index) => listed[index].weight !== null) ?? [];
  const shares = sum(known) > 0 ? known : weights.map(() => 1);

  return {
    weight: sum(weights.map((weight, index) => weight * shares[index])) / sum(shares),
    subCommits,
    averaged: needsChurn && churns === null,
    counted: churns ? sum(known) / sum(churns) : 1,
  };
}
