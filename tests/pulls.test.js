import { afterAll, describe, expect, it } from 'vitest';
import { git, readCommits } from '../src/git.js';
import { attachOriginals } from '../src/pulls.js';
import { score } from '../src/score.js';
import { cleanup, commit, initBareRepo, initRepo, run } from './helpers.js';

const AI = 'Claude Opus 5 <noreply@anthropic.com>';
const BIG = `feat: big\n\nGenerated-by: ${AI}`;
const SMALL = `fix: small\n\nAssisted-by: ${AI}`;

afterAll(cleanup);

/** Clone of a remote whose main holds PR #7 squashed, with the PR ref published on demand. */
function squashedRepo({ subject = 'feat: pr (#7)', publishRef = true, extra } = {}) {
  const remote = initBareRepo();
  const author = initRepo();
  run(['remote', 'add', 'origin', remote], author);
  commit(author, { message: 'chore: base', files: { 'README.md': 'hi\n' } });
  run(['checkout', '-q', '-b', 'feature'], author);
  commit(author, { message: BIG, files: { 'src/a.js': 'a\n'.repeat(90), 'package-lock.json': 'x\n'.repeat(500) } });
  commit(author, { message: SMALL, files: { 'src/b.js': 'b\n'.repeat(10) } });
  if (extra) commit(author, extra);
  if (publishRef) run(['push', '-q', 'origin', 'feature:refs/pull/7/head'], author);
  run(['checkout', '-q', 'main'], author);
  run(['merge', '-q', '--squash', 'feature'], author);
  commit(author, { message: `${subject}\n\n* ${BIG}\n\n* ${SMALL}\n` });
  run(['push', '-q', 'origin', 'main'], author);

  const local = initRepo();
  run(['remote', 'add', 'origin', remote], local);
  run(['fetch', '-q', 'origin', 'main'], local);
  run(['reset', '-q', '--hard', 'origin/main'], local);
  return local;
}

describe('attachOriginals', () => {
  it('weighs a squash by the churn of the commits behind it', () => {
    const local = squashedRepo();
    const before = git(['for-each-ref'], local);
    const commits = attachOriginals(local, readCommits(local));

    // the lockfile is excluded per sub-commit, as it is everywhere else
    expect(commits[0].originals).toEqual([
      { subject: 'fix: small', churn: 10, human: false, bot: false, nested: false },
      { subject: 'feat: big', churn: 90, human: false, bot: false, nested: false },
    ]);
    const result = score(commits, { since: '2026-01-01' });
    expect(result.averagedCommits).toBe(0);
    expect(result.percent).toBeCloseTo((100 * (0.9 * 90 + 0.25 * 10)) / 101, 6);
    expect(git(['for-each-ref'], local)).toBe(before);
  });

  it.each([
    ['origin has no ref for the pull request', { publishRef: false }],
    ['the subject names no pull request', { subject: 'feat: pr' }],
  ])('leaves the squash on its mean when %s', (_, options) => {
    const local = squashedRepo(options);
    const commits = attachOriginals(local, readCommits(local));

    expect(commits[0].originals).toBeUndefined();
    expect(score(commits).averagedCommits).toBe(1);
  });

  it('leaves only the unpublished squash on its mean when another resolves', () => {
    const local = squashedRepo();
    commit(local, {
      message: `feat: gone (#8)\n\n* ${BIG}\n\n* ${SMALL}\n`,
      files: { 'src/c.js': 'c\n' },
    });
    const commits = attachOriginals(local, readCommits(local));

    expect(commits[0].originals).toBeUndefined();
    expect(commits[1].originals).toHaveLength(2);
  });

  it.each([
    ['a person', undefined, { human: true, bot: false }],
    ['a known bot', 'dependabot[bot] <49699333+dependabot[bot]@users.noreply.github.com>', { human: false, bot: true }],
    [
      'Mergify for a known bot',
      'mergify[bot] <37929162+mergify[bot]@users.noreply.github.com>',
      { human: false, bot: true },
      '\n\nCo-authored-by: dependabot[bot] <support@github.com>',
    ],
  ])('marks a footerless commit by %s', (_, author, kind, trailers = '') => {
    const message = `chore: bare${trailers}`;
    const local = squashedRepo({ extra: { message, files: { 'src/z.js': 'z\n' }, author } });
    const [{ originals }] = attachOriginals(local, readCommits(local));

    expect(originals[0]).toEqual({ subject: 'chore: bare', churn: 1, nested: false, ...kind });
  });

  it('marks an original that is itself a squash', () => {
    const message = `feat: inner (#5)\n\n* a\n\nGenerated-by: ${AI}\n\n* b\n\nGenerated-by: ${AI}`;
    const local = squashedRepo({ extra: { message, files: { 'src/z.js': 'z\n' } } });
    const [{ originals }] = attachOriginals(local, readCommits(local));

    expect(originals.map(({ nested }) => nested)).toEqual([true, false, false]);
  });

  it('never contacts origin when no squash mixes weights', () => {
    const local = initRepo();
    commit(local, { message: `${BIG} (#3)`, files: { 'a.js': 'a\n' } });
    const commits = readCommits(local);

    // the fixture has no remote, so any lookup would throw
    expect(attachOriginals(local, commits)).toBe(commits);
  });

  it('fails rather than averaging when origin cannot be read', () => {
    const local = squashedRepo();
    run(['remote', 'set-url', 'origin', '/nonexistent/repo.git'], local);
    expect(() => attachOriginals(local, readCommits(local))).toThrow();
  });
});
