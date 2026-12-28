export const START_MARKER = '<!--START_SECTION:rai-badge-->';
export const END_MARKER = '<!--END_SECTION:rai-badge-->';

export const MARKER_SNIPPET = `${START_MARKER}\n${END_MARKER}`;

const LABEL = 'AI attribution';

export const STYLES = ['flat', 'flat-square', 'plastic', 'for-the-badge', 'social'];

const NO_ATTRIBUTION = 'no attribution';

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
  // falls back to the top band, because a wrong shade beats a crash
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

const MARKER_PAIR = new RegExp(`${START_MARKER}([^]*?)${END_MARKER}`);

// Never crosses a blank line, so one stray backtick can't hide the rest of the file.
const CODE_SPAN = /(?<![`\\])(`+)(?!`)(?:(?!\n\s*\n)[^])*?(?<!`)\1(?!`)/g;

// Blockquote and list markers at the start of a line.
const CONTAINER = /^(?:[ \t]*(?:>|(?:[-*+]|\d{1,9}[.)])[ \t]))*[ \t]*/;

// A backtick after the opening run makes it a code span, not a fence.
const FENCE = /^(?:`{3,}(?!.*`)|~{3,})/;

/** Blank out closed code fences, keeping every index valid. */
function blankFences(content) {
  const lines = content.split(/(?<=\n)/);
  let fence = null;
  let start = 0;

  for (const [index, line] of lines.entries()) {
    if (fence === null) {
      fence = FENCE.exec(line.replace(CONTAINER, ''))?.[0] ?? null;
      start = index;
      continue;
    }
    const text = line.replace(/^[ \t>]+/, '').trimEnd();
    if (text.length >= fence.length && text === fence[0].repeat(text.length)) {
      for (let i = start; i <= index; i += 1) lines[i] = lines[i].replaceAll(/[^\r\n]/g, ' ');
      fence = null;
    }
  }
  return lines.join('');
}

/**
 * Replace the body of the marker pair with `block`.
 *
 * @param {string} content the file's current contents
 * @param {string} block the markdown to place between the markers
 * @returns {{content: string, replaced: number}} rewritten content and 1 when a pair was found
 */
export function replaceMarkers(content, block) {
  // skip markers quoted in code; equal-length blanks keep the indexes valid
  const match = MARKER_PAIR.exec(blankFences(content).replaceAll(CODE_SPAN, (span) => ' '.repeat(span.length)));
  if (!match) return { content, replaced: 0 };

  const start = match.index + START_MARKER.length;
  const body = content.slice(start, start + match[1].length);
  const linePrefix = content.slice(content.lastIndexOf('\n', match.index) + 1, match.index);
  // GitHub shows a badge as literal text on a line that opens with an HTML comment.
  // Anywhere else it stays inline, so table rows and sentences survive.
  const container = CONTAINER.exec(linePrefix)[0];
  const opensHtmlBlock = (linePrefix + START_MARKER).startsWith('<!--', container.length);

  let replacement = block;
  if (body.includes('\n') || opensHtmlBlock) {
    // match the nearest newline, so a mixed-ending file gets no stray diffs
    const newline = /\r?\n/.exec(content.slice(match.index))?.[0] ?? '\n';
    // quotes repeat their marker on every line; list items only indent
    const prefix = container.replaceAll(/[^>\s]/g, ' ');
    const endPrefix = /\n([ \t>]*)$/.exec(body)?.[1] ?? prefix;
    replacement = `${newline}${prefix}${block}${newline}${endPrefix}`;
  }

  return { content: content.slice(0, start) + replacement + content.slice(start + body.length), replaced: 1 };
}
