import * as core from '@actions/core';
import { git } from './git.js';

export const COMMITTER_NAME = 'github-actions[bot]';
export const COMMITTER_EMAIL = '41898282+github-actions[bot]@users.noreply.github.com';

const PR_BODY = [
  'Scored from the commit history by [rai-commit-badge](https://github.com/anchildress1/rai-commit-badge).',
  '',
  'The branch is cut fresh from the base on every run, so this PR always holds exactly one commit.',
  '',
].join('\n');

/**
 * Build the commit message for a badge update.
 *
 * Subject only: the bot has no AI involvement to declare.
 *
 * @param {number} displayed the displayed integer percentage
 * @param {boolean} attributed whether the window held countable churn
 * @returns {string} the commit subject, newline-terminated
 */
export function commitMessage(displayed, attributed) {
  const subject = attributed
    ? `docs: update AI attribution badge to ${displayed}%`
    : 'docs: update AI attribution badge';
  return `${subject}\n`;
}

/**
 * Name the machine-owned branch that badge updates land on.
 *
 * @param {string} base the branch the badge is measured from
 * @returns {string} the badge branch name
 */
export function badgeBranchName(base) {
  return `rai-badge--branches--${base}`;
}

/**
 * Commit the badge onto a branch cut from the checked-out base and force-push it.
 *
 * @param {object} params
 * @param {string} params.cwd repository directory
 * @param {string} params.path repository-relative path to the rewritten file
 * @param {string} params.message the commit message
 * @param {string} params.base the branch the badge is measured from
 * @param {boolean} params.wasTracked whether git knew the badge path before it was rewritten,
 *   read by the caller ahead of its own write
 * @param {(args: string[], cwd: string) => string} [params.run] git runner, injected for tests
 * @returns {{branch: string}} the branch the badge landed on
 */
export function commitToBadgeBranch({ cwd, path, message, base, wasTracked, run = git }) {
  const branch = badgeBranchName(base);
  let operationError = null;
  let committed = false;

  run(['checkout', '-B', branch], cwd);
  try {
    run(['add', '--', path], cwd);
    // not written to git config, or later steps would commit as the bot and go unscored
    const identity = ['-c', `user.name=${COMMITTER_NAME}`, '-c', `user.email=${COMMITTER_EMAIL}`];
    run([...identity, 'commit', '--only', '-m', message, '--', path], cwd);
    committed = true;
    // rebuilt from base every run, so the push has to overwrite the last one
    run(['push', '--force', 'origin', `HEAD:refs/heads/${branch}`], cwd);
  } catch (error) {
    operationError = error;
    if (!committed) {
      try {
        const restore = wasTracked
          ? ['restore', '--source=HEAD', '--staged', '--worktree', '--', path]
          : ['restore', '--staged', '--', path];
        run(restore, cwd);
      } catch (cleanupError) {
        core.warning(`Could not restore ${path} after the failed badge commit: ${cleanupError.message}`);
      }
    }
  }

  // later steps share this checkout, so return it to base even after a failure
  let checkoutError = null;
  try {
    run(['checkout', base], cwd);
  } catch (error) {
    checkoutError = error;
  }

  if (operationError) {
    if (checkoutError) {
      // warn only, so the original error is the one thrown
      core.warning(`Could not restore the ${base} checkout: ${checkoutError.message}`);
    }
    throw operationError;
  }
  if (checkoutError) throw checkoutError;

  return { branch };
}

/**
 * Call the GitHub REST API and return the parsed body.
 *
 * @param {typeof fetch} fetchImpl fetch implementation
 * @param {string} url absolute request URL
 * @param {RequestInit} init fetch options
 * @returns {Promise<any>} the parsed response body, or null when empty
 * @throws {Error} on any non-2xx response, carrying the status and body
 */
async function request(fetchImpl, url, init) {
  const response = await fetchImpl(url, init);
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`GitHub API ${init.method ?? 'GET'} ${url} failed: ${response.status} ${text}`);
  }
  return text ? JSON.parse(text) : null;
}

/**
 * Open a pull request from the badge branch, reusing one that is already open.
 *
 * @param {object} params
 * @param {string} params.owner repository owner
 * @param {string} params.repo repository name
 * @param {string} params.base branch the pull request merges into
 * @param {string} params.branch the badge branch
 * @param {string} params.title pull request title
 * @param {string} params.token token carrying `pull-requests: write`
 * @param {string} [params.apiUrl] GitHub API root
 * @param {typeof fetch} [params.fetchImpl] fetch, injected for tests
 * @returns {Promise<number>} the pull request number
 */
export async function ensurePullRequest({
  owner,
  repo,
  base,
  branch,
  title,
  token,
  apiUrl = 'https://api.github.com',
  fetchImpl = fetch,
}) {
  const headers = {
    accept: 'application/vnd.github+json',
    authorization: `Bearer ${token}`,
    'x-github-api-version': '2022-11-28',
  };
  const query = new URLSearchParams({
    state: 'open',
    head: `${owner}:${branch}`,
    base,
  });

  const json = { ...headers, 'content-type': 'application/json' };

  const open = await request(fetchImpl, `${apiUrl}/repos/${owner}/${repo}/pulls?${query}`, { headers });
  if (open?.length) {
    const [existing] = open;
    // the old title may show an outdated score
    if (existing.title !== title) {
      await request(fetchImpl, `${apiUrl}/repos/${owner}/${repo}/pulls/${existing.number}`, {
        method: 'PATCH',
        headers: json,
        body: JSON.stringify({ title }),
      });
    }
    return existing.number;
  }

  const created = await request(fetchImpl, `${apiUrl}/repos/${owner}/${repo}/pulls`, {
    method: 'POST',
    headers: json,
    body: JSON.stringify({ title, head: branch, base, body: PR_BODY }),
  });
  if (!created?.number) {
    throw new Error(`GitHub accepted the pull request for ${branch} but returned no number — the branch is pushed.`);
  }
  return created.number;
}
