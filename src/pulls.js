import { isBotCommit } from './ai-identities.js';
import { countChurn } from './churn.js';
import { git, readCommits } from './git.js';
import { resolveWeight } from './groups.js';

const PULL_NUMBER = /\(#(\d+)\)$/;

const subjectOf = (message) => message.split(/\r?\n/, 1)[0].trim();

/**
 * Attach the original pull request commits to every squash that mixes weights.
 *
 * GitHub keeps them at `refs/pull/<n>/head` after the branch is gone. A squash without
 * that ref gets no `originals` and is scored on a plain mean.
 *
 * @param {string} cwd repository directory
 * @param {Array<{sha: string, message: string}>} commits as returned by `readCommits`
 * @returns {Array<object>} the same commits, squashes carrying
 *   `originals: Array<{subject: string, churn: number, human: boolean, bot: boolean,
 *   nested: boolean}>`
 * @throws {Error} when origin cannot be read, so the score never depends on the network
 */
export function attachOriginals(cwd, commits) {
  const pulls = new Map();
  for (const { sha, message } of commits) {
    const number = PULL_NUMBER.exec(subjectOf(message))?.[1];
    if (number && resolveWeight(message).averaged) pulls.set(sha, `refs/pull/${number}/head`);
  }
  if (pulls.size === 0) return commits;

  const heads = new Map();
  for (const line of git(['ls-remote', 'origin', 'refs/pull/*/head'], cwd).split('\n')) {
    const [head, ref] = line.split('\t');
    heads.set(ref, head);
  }

  const refs = [...new Set(pulls.values())].filter((ref) => heads.has(ref));
  if (refs.length === 0) return commits;

  // stdin because a long history can overflow argv; no destination refs, so the
  // checkout gains no branches
  git(['fetch', '--quiet', '--no-tags', '--stdin', 'origin'], cwd, `${refs.join('\n')}\n`);

  return commits.map((commit) => {
    const head = heads.get(pulls.get(commit.sha));
    if (!head) return commit;
    // everything the PR added on top of the squash's parent
    const originals = readCommits(cwd, [head, `^${commit.sha}^@`]).map(({ author, message, files }) => {
      const { weight, subCommits } = resolveWeight(message);
      const footerless = weight === null;
      const bot = isBotCommit({ author, message });
      return {
        subject: subjectOf(message),
        churn: countChurn(files),
        human: footerless && !bot,
        bot: footerless && bot,
        nested: subCommits > 1,
      };
    });
    return { ...commit, originals };
  });
}
