import { execFileSync, spawnSync } from 'node:child_process';

const FIELD = '\0';
const FIELDS_PER_COMMIT = 5;

// A commit message can't inject a field, because `%B` stops at the first NUL.
// rejectNulCommitObjects catches the messages that truncates.
const LOG_FORMAT = '%x00%H%x00%ad%x00%an <%ae>%x00%B%x00';

// Read in slices so a large history doesn't overflow the buffer.
const BATCH_SIZE = 1000;

/**
 * Reject commit objects holding a raw NUL.
 *
 * `%B` stops there, silently dropping any footer after it.
 *
 * @param {string} cwd repository directory
 * @param {string[]} shas every sha parsed out of the log, in log order
 * @throws {Error} on a NUL-bearing object, or when cat-file output doesn't match `shas`
 */
export function rejectNulCommitObjects(cwd, shas) {
  for (let start = 0; start < shas.length; start += BATCH_SIZE) {
    rejectNulInBatch(cwd, shas.slice(start, start + BATCH_SIZE));
  }
}

function rejectNulInBatch(cwd, shas) {
  const batch = execFileSync('git', ['cat-file', '--batch'], {
    cwd,
    input: `${shas.join('\n')}\n`,
    maxBuffer: 512 * 1024 * 1024,
  });
  let offset = 0;

  for (const expectedSha of shas) {
    const headerEnd = batch.indexOf(0x0a, offset);
    const header = headerEnd === -1 ? '' : batch.subarray(offset, headerEnd).toString('utf8');
    const match = /^([0-9a-f]+) commit (\d+)$/.exec(header);
    if (!match || match[1] !== expectedSha) {
      throw new Error(
        `Expected a commit object for ${expectedSha} but git cat-file answered ${JSON.stringify(header)}`
      );
    }

    const bodyStart = headerEnd + 1;
    const bodyEnd = bodyStart + Number(match[2]);
    const nul = batch.indexOf(0, bodyStart);
    if (nul !== -1 && nul < bodyEnd) {
      throw new Error(`Commit ${expectedSha} contains a raw NUL byte — refusing to score truncated history.`);
    }
    if (bodyEnd >= batch.length || batch[bodyEnd] !== 0x0a) {
      throw new Error(`git cat-file gave a short object for ${expectedSha} — refusing to score partial history.`);
    }
    offset = bodyEnd + 1;
  }

  if (offset !== batch.length) {
    throw new Error(`git cat-file returned ${batch.length - offset} trailing bytes for ${shas.length} objects.`);
  }
}

/**
 * Run git and return stdout.
 *
 * @param {string[]} args git arguments
 * @param {string} cwd repository directory
 * @param {string} [input] text piped to stdin
 * @returns {string} trimmed stdout
 * @throws {Error} when git exits non-zero
 */
export function git(args, cwd, input) {
  return execFileSync('git', args, {
    cwd,
    input,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  }).trim();
}

/**
 * @param {string} cwd repository directory
 * @returns {boolean} true when the clone is shallow
 */
export function isShallow(cwd) {
  return git(['rev-parse', '--is-shallow-repository'], cwd) === 'true';
}

/**
 * Fetch the checked-out branch's upstream tip and hard-reset onto it.
 *
 * Without this, commits that landed mid-run would be missing from the score. A detached
 * HEAD has no upstream, so it is left alone.
 *
 * @param {string} cwd repository directory
 * @returns {string | null} the branch that was synced, or null when HEAD is detached
 * @throws {Error} when the working tree is dirty or HEAD has commits origin lacks
 */
export function syncWithOrigin(cwd) {
  // exit 1 is a detached HEAD; anything else is a broken repository
  const head = spawnSync('git', ['symbolic-ref', '--quiet', '--short', 'HEAD'], { cwd, encoding: 'utf8' });
  if (head.error) throw head.error;
  if (head.status === 1) return null;
  if (head.status !== 0) {
    const reason = head.stderr.trim() || `git exited ${head.status}`;
    throw new Error(`Could not resolve HEAD in ${cwd}: ${reason}`);
  }
  const branch = head.stdout.trim();

  if (git(['status', '--porcelain', '--untracked-files=no'], cwd)) {
    throw new Error('Uncommitted changes present — refusing to sync with origin and discard them.');
  }

  git(['fetch', 'origin', branch], cwd);

  if (git(['rev-list', '--count', `origin/${branch}..HEAD`], cwd) !== '0') {
    throw new Error(`HEAD has commits origin/${branch} doesn't have — refusing to reset and discard them.`);
  }

  git(['reset', '--hard', `origin/${branch}`], cwd);
  return branch;
}

/**
 * Resolve a rename path to its post-rename form.
 *
 * `--numstat` renders renames as `old => new` or `pre/{old => new}/post`.
 *
 * @param {string} path raw numstat path field
 * @returns {string} the path after the rename
 */
export function resolveRenamePath(path) {
  // negated classes avoid backtracking
  const braced = /^([^{]*)\{([^{}]*) => ([^{}]*)\}(.*)$/.exec(path);
  if (braced) return `${braced[1]}${braced[3]}${braced[4]}`.replace(/\/{2,}/g, '/');
  const arrow = /^(.*) => (.*)$/.exec(path);
  return arrow ? arrow[2] : path;
}

const C_ESCAPES = { a: '\x07', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v', '"': '"', '\\': '\\' };

/**
 * Decode a C-quoted `--numstat` path.
 *
 * Git quotes paths holding quotes, backslashes, or control characters, and a quoted path
 * matches no `.churnignore` rule. Runs after the rename split, since git quotes each side
 * separately.
 *
 * @param {string} path a numstat path, quoted or not
 * @returns {string} the decoded path, returned unchanged when it was not quoted
 */
export function unquotePath(path) {
  if (path.length < 2 || !path.startsWith('"') || !path.endsWith('"')) return path;
  return path.slice(1, -1).replaceAll(/\\([0-7]{3}|.)/g, (whole, code) =>
    // quotePath=false leaves only single control bytes in octal
    code.length === 3 ? String.fromCodePoint(Number.parseInt(code, 8)) : (C_ESCAPES[code] ?? whole)
  );
}

/**
 * Read every non-merge commit in a revision range.
 *
 * @param {string} cwd repository directory
 * @param {string[]} [revisions] git revision arguments, HEAD by default
 * @returns {Array<{sha: string, date: string, author: string, message: string,
 *   files: Array<{added: number, deleted: number, path: string}>}>}
 */
export function readCommits(cwd, revisions = ['HEAD']) {
  const out = execFileSync(
    'git',
    // by default git escapes non-ASCII paths, and then .churnignore can't match them
    [
      '-c',
      'core.quotePath=false',
      'log',
      '--no-merges',
      '--numstat',
      '--date=short',
      `--format=${LOG_FORMAT}`,
      ...revisions,
      '--',
    ],
    { cwd, encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 }
  );

  const fields = out.split(FIELD);
  if (fields[0] !== '' || (fields.length - 1) % FIELDS_PER_COMMIT !== 0) {
    throw new Error('Unparsable NUL-framed git log output.');
  }

  const commits = [];
  for (let index = 1; index < fields.length; index += FIELDS_PER_COMMIT) {
    const [sha, date, author, message, tail] = fields.slice(index, index + FIELDS_PER_COMMIT);

    const files = [];
    for (const line of tail.split('\n')) {
      const columns = line.split('\t');
      // binary files render as `-\t-\tpath` and contribute no churn
      if (columns.length !== 3 || columns[0] === '-') continue;
      files.push({
        added: Number(columns[0]),
        deleted: Number(columns[1]),
        path: unquotePath(resolveRenamePath(columns[2])),
      });
    }
    commits.push({ sha, date, author, message, files });
  }

  rejectNulCommitObjects(
    cwd,
    commits.map(({ sha }) => sha)
  );

  return commits;
}
