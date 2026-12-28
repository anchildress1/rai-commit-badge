// Must match rai-lint's AI_ATTRIBUTION_KEYS. Used unescaped in a regex, so keep them
// [A-Za-z-].
export const AI_ATTRIBUTION_KEYS = [
  'Authored-by',
  'Commit-generated-by',
  'Assisted-by',
  'Co-authored-by',
  'Generated-by',
];

export const WEIGHTS = {
  'authored-by': 0.0,
  'commit-generated-by': 0.05,
  'assisted-by': 0.25,
  'co-authored-by': 0.5,
  'generated-by': 0.9,
};

// Anchored, or `Commit-generated-by` would match as `generated-by`.
const FOOTER_PATTERN = new RegExp(String.raw`^(${AI_ATTRIBUTION_KEYS.join('|')}):[ \t]+(.*)$`, 'i');

/**
 * Parse one message line as a RAI footer.
 *
 * @param {string} line raw line, CR tolerated
 * @returns {{key: string, value: string} | null} lowercased key and trimmed value, or null
 */
export function parseFooterLine(line) {
  const match = FOOTER_PATTERN.exec(line.replace(/\r$/, ''));
  if (!match) return null;
  return { key: match[1].toLowerCase(), value: match[2].trim() };
}
