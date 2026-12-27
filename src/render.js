export const START_MARKER = '<!--START_SECTION:rai-badge-->';
export const END_MARKER = '<!--END_SECTION:rai-badge-->';

export const MARKER_SNIPPET = `${START_MARKER}\n${END_MARKER}`;

const LABEL = 'AI attribution';

export const STYLES = ['flat', 'flat-square', 'plastic', 'for-the-badge', 'social'];

const NO_ATTRIBUTION = 'no attribution';

// Bands are keyed off the displayed integer, so the colour never disagrees with
// the number printed on the badge.
const BANDS = [
  { max: 33, color: '0875AE' },
  { max: 66, color: '7C3AED' },
  { max: 100, color: 'C03070' },
];
const NO_ATTRIBUTION_COLOR = '9F9F9F';

/**
 * Apply shields static-badge escaping.
 *
 * @param {string} text raw label or message
 * @returns {string} escaped for a shields path segment
 */
export function shieldsEscape(text) {
  return text.replaceAll('-', '--').replaceAll('_', '__').replaceAll('%', '%25').replaceAll(' ', '%20');
}

/**
 * @param {number} displayed the displayed integer percentage
 * @returns {string} hex colour without the leading `#`
 */
export function bandColor(displayed) {
  // the top band is the fallback, not a match: no weight reaches 100 today, so an
  // out-of-range value means WEIGHTS grew — and a badge that renders the wrong
  // shade beats one that throws on the way to the README
  return (BANDS.find((band) => displayed <= band.max) ?? BANDS.at(-1)).color;
}

/**
 * Build the shields URL for a scored result.
 *
 * @param {{attributed: boolean, displayed: number, windowStart: string | null}} result
 * @param {string} style a shields badge style
 * @returns {string} the full shields.io URL
 */
export function badgeUrl(result, style) {
  const message = result.attributed ? `${result.displayed}% since ${result.windowStart.slice(0, 7)}` : NO_ATTRIBUTION;
  const color = result.attributed ? bandColor(result.displayed) : NO_ATTRIBUTION_COLOR;
  return `https://img.shields.io/badge/${shieldsEscape(LABEL)}-${shieldsEscape(message)}-${color}?style=${style}`;
}

/**
 * @param {{attributed: boolean, displayed: number, windowStart: string | null}} result
 * @param {string} style a shields badge style
 * @returns {string} the badge image markdown
 */
export function badgeMarkdown(result, style) {
  return `![${LABEL}](${badgeUrl(result, style)})`;
}

// The lookbehinds skip markers quoted as inline code: prose that names the pair is not
// the pair, and matching it would overwrite documentation instead of the badge.
const MARKER_PAIR = new RegExp(`(?<!\`)${START_MARKER}([^]*?)(?<!\`)${END_MARKER}`);

/**
 * Replace the body of the marker pair with `block`.
 *
 * @param {string} content the file's current contents
 * @param {string} block the markdown to place between the markers
 * @returns {{content: string, replaced: number}} rewritten content and 1 when a pair was found
 */
export function replaceMarkers(content, block) {
  const match = MARKER_PAIR.exec(content);
  if (!match) return { content, replaced: 0 };

  const body = match[1];
  const linePrefix = content.slice(content.lastIndexOf('\n', match.index) + 1, match.index);
  // A line opening with an HTML comment is an HTML block to CommonMark, so a badge left
  // on that line shows up as literal text. Anywhere else the pair stays inline, because a
  // newline would break a table row or a list item.
  const opensHtmlBlock = /^\s*<!--/.test(linePrefix + START_MARKER);

  let replacement = block;
  if (body.includes('\n') || opensHtmlBlock) {
    // the nearest newline, not one guessed for the file: a mixed-ending README must not
    // come back with lines it never changed in the diff
    const newline = /\r?\n/.exec(content.slice(match.index))?.[0] ?? '\n';
    const endIndent = /\n([ \t]*)$/.exec(body)?.[1] ?? '';
    replacement = `${newline}${block}${newline}${endIndent}`;
  }

  const start = match.index + START_MARKER.length;
  return { content: content.slice(0, start) + replacement + content.slice(start + body.length), replaced: 1 };
}
