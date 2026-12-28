import { readFileSync } from 'node:fs';
import ignore from 'ignore';

// Read at module scope on purpose: ncc renames the file to a hash if the read is deferred.
const RULES = readFileSync(new URL('../.churnignore', import.meta.url), 'utf8');

const matcher = ignore().add(RULES);

/**
 * @param {string} path repository-relative path
 * @returns {boolean} true when the path carries no attribution signal
 */
export function isExcluded(path) {
  return matcher.ignores(path);
}

/**
 * Total a commit's countable churn.
 *
 * @param {Array<{added: number, deleted: number, path: string}>} files
 * @returns {number} lines added plus deleted, excluded paths omitted
 */
export function countChurn(files) {
  return files.reduce((total, file) => (isExcluded(file.path) ? total : total + file.added + file.deleted), 0);
}
