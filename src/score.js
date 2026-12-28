import { isKnownBotIdentity } from './ai-identities.js';
import { countChurn } from './churn.js';
import { resolveWeight } from './groups.js';

/**
 * Score a repository's commits.
 *
 * The window opens at `since`, or at the earliest attributed commit. Unattributed
 * commits inside it score 0. Footerless bot commits are dropped; a bot commit with a
 * footer stays, because squash merges can land under a merge bot's name.
 *
 * @param {Array<{sha: string, date: string, author: string, message: string, files: Array,
 *   originals?: Array<{subject: string, churn: number, human: boolean, bot: boolean}>}>} commits
 * @param {{since?: string}} [options] `since` as `YYYY-MM-DD`
 * @returns {{attributed: boolean, percent: number, displayed: number, windowStart: string | null,
 *   commits: number, botCommits: number, windowCommits: number, attributedCommits: number,
 *   squashedCommits: number, averagedCommits: number, churn: number}}
 */
export function score(commits, { since } = {}) {
  const scored = commits
    .map((commit) => {
      const { counted, ...resolved } = resolveWeight(commit.message, commit.originals);
      const churn = Math.round(countChurn(commit.files) * counted);
      return { date: commit.date, author: commit.author, ...resolved, churn };
    })
    .filter((commit) => commit.weight !== null || !isKnownBotIdentity(commit.author));
  const botCommits = commits.length - scored.length;

  let earliest = null;
  for (const { weight, date } of scored) {
    if (weight !== null && (earliest === null || date < earliest)) earliest = date;
  }
  const windowStart = since ?? earliest;
  const window = windowStart === null ? [] : scored.filter((c) => c.date >= windowStart);
  const churn = window.reduce((sum, c) => sum + c.churn, 0);

  const counts = {
    commits: scored.length,
    botCommits,
    windowCommits: window.length,
    attributedCommits: window.filter((c) => c.weight !== null).length,
    squashedCommits: window.filter((c) => c.subCommits > 1).length,
    averagedCommits: window.filter((c) => c.averaged).length,
    churn,
  };

  // No churn means nothing was measured, which is not the same as 0%. windowStart is
  // kept so the summary can say why.
  if (churn === 0) {
    return { attributed: false, percent: 0, displayed: 0, windowStart, ...counts };
  }

  const weighted = window.reduce((sum, c) => sum + (c.weight ?? 0) * c.churn, 0);
  const percent = (100 * weighted) / churn;

  return { attributed: true, percent, displayed: Math.round(percent), windowStart, ...counts };
}
