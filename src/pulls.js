import { isKnownBotIdentity } from './ai-identities.js';
import { countChurn } from './churn.js';
import { git, readCommits } from './git.js';
import { resolveWeight } from './groups.js';

// GitHub appends the pull request number to every squash subject.
const PULL_NUMBER = /\(#(\d+)\)$/;

const subjectOf = (message) => message.split(/\r?\n/, 1)[0].trim();

/**
 * Attach the original pull request commits to every squash that averaging could distort.
 *
 * A squash keeps every footer but only one line count. GitHub never deletes
 * `refs/pull/<n>/head`, so the commits behind it, and the churn of each, outlive the
 * branch. A squash whose ref is absent (another host, an imported repository) comes back
 * without `originals`, which leaves the scorer on its plain mean.
 *
 * @param {string} cwd repository directory
 * @param {Array<{sha: string, message: string}>} commits as returned by `readCommits`
 * @returns {Array<object>} the same commits, squashes carrying
 *   `originals: Array<{subject: string, churn: number, human: boolean, bot: boolean}>`
 * @throws {Error} when origin cannot be read — a score that moves with the network is
 *   worse than a failed run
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

  // stdin rather than arguments: a long history names enough refs to overflow argv.
  // No destination refs, so the caller's checkout gains objects and nothing else.
  git(['fetch', '--quiet', '--no-tags', '--stdin', 'origin'], cwd, `${refs.join('\n')}\n`);

  return commits.map((commit) => {
    const head = heads.get(pulls.get(commit.sha));
    if (!head) return commit;
    // the squash's own parent bounds the range; its history is what the PR was merged onto
    const originals = readCommits(cwd, [head, `^${commit.sha}^@`]).map(({ author, message, files }) => {
      const footerless = resolveWeight(message).weight === null;
      const bot = isKnownBotIdentity(author);
      return {
        subject: subjectOf(message),
        churn: countChurn(files),
        human: footerless && !bot,
        bot: footerless && bot,
      };
    });
    return { ...commit, originals };
  });
}
