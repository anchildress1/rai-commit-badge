// Checks that the footer keys match rai-lint's. A missing key would score those commits
// as unattributed.
import { AI_ATTRIBUTION_KEYS, WEIGHTS } from '../src/keys.js';
import { sameUniqueKeys } from './key-parity.js';

const SOURCE =
  'https://raw.githubusercontent.com/anchildress1/rai-lint/main/packages/python-gitlint/gitlint_rai/rules.py';

const response = await fetch(SOURCE, { signal: AbortSignal.timeout(15_000) });
if (!response.ok) {
  console.error(`Could not fetch ${SOURCE}: HTTP ${response.status}`);
  process.exit(1);
}

const block = /AI_ATTRIBUTION_KEYS\s*=\s*\[([^\]]*)\]/.exec(await response.text());
if (!block) {
  console.error('Could not find AI_ATTRIBUTION_KEYS in rai-lint rules.py');
  process.exit(1);
}

const upstream = [...block[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
const ours = AI_ATTRIBUTION_KEYS;

// order doesn't matter
if (!sameUniqueKeys(upstream, ours)) {
  console.error('Footer key sets have drifted.');
  console.error(`  rai-lint:         ${upstream.join(', ')}`);
  console.error(`  rai-commit-badge: ${ours.join(', ')}`);
  process.exit(1);
}

// A key without a weight turns the score into NaN.
const unweighted = ours.filter((key) => typeof WEIGHTS[key.toLowerCase()] !== 'number');
if (unweighted.length) {
  console.error(`Footer keys carry no weight: ${unweighted.join(', ')}`);
  console.error('  Add them to WEIGHTS in src/keys.js.');
  process.exit(1);
}

console.log(`Footer keys match rai-lint: ${ours.join(', ')}`);
