import { describe, expect, it } from 'vitest';
import {
  badgeMarkdown,
  badgeUrl,
  bandColor,
  END_MARKER,
  replaceMarkers,
  shieldsEscape,
  START_MARKER,
} from '../src/render.js';

const scored = (displayed, windowStart = '2026-03-14') => ({ attributed: true, displayed, windowStart });

describe('shieldsEscape', () => {
  it('doubles hyphens and underscores, then percent-encodes', () => {
    expect(shieldsEscape('42% since 2026-03')).toBe('42%25%20since%202026--03');
  });

  it('doubles underscores', () => {
    expect(shieldsEscape('a_b')).toBe('a__b');
  });

  it('encodes the label', () => {
    expect(shieldsEscape('AI attribution')).toBe('AI%20attribution');
  });
});

describe('bandColor', () => {
  it.each([
    [0, '0875AE'],
    [33, '0875AE'],
    [34, '7C3AED'],
    [66, '7C3AED'],
    [67, 'C03070'],
    [100, 'C03070'],
  ])('maps %i to %s', (displayed, color) => {
    expect(bandColor(displayed)).toBe(color);
  });

  it('falls back to the top band above the last threshold', () => {
    // only reachable if WEIGHTS grows
    expect(bandColor(101)).toBe('C03070');
  });
});

describe('badgeUrl', () => {
  it('matches the documented shape', () => {
    expect(badgeUrl(scored(42, '2026-03-01'), 'flat')).toBe(
      'https://img.shields.io/badge/AI%20attribution-42%25%20since%202026--03-7C3AED?style=flat'
    );
  });

  it('renders no attribution in grey', () => {
    expect(badgeUrl({ attributed: false, displayed: 0, windowStart: null }, 'flat')).toBe(
      'https://img.shields.io/badge/AI%20attribution-no%20attribution-9F9F9F?style=flat'
    );
  });

  it('colours by the displayed integer, not the raw percent', () => {
    expect(badgeUrl(scored(67), 'flat')).toContain('-C03070?');
    expect(badgeUrl(scored(66), 'flat')).toContain('-7C3AED?');
  });

  it('honours the style input', () => {
    expect(badgeUrl(scored(10), 'for-the-badge')).toMatch(/\?style=for-the-badge$/);
  });

  it('shows month granularity', () => {
    expect(badgeUrl(scored(10, '2025-10-31'), 'flat')).toContain('2025--10-');
  });
});

describe('badgeMarkdown', () => {
  it('wraps the URL in an image', () => {
    expect(badgeMarkdown(scored(42), 'flat')).toMatch(/^!\[AI attribution]\(https:\/\/img\.shields\.io\/.+\)$/);
  });
});

describe('replaceMarkers', () => {
  const block = '![badge](url)';

  it('fills an empty marker pair', () => {
    const { content, replaced } = replaceMarkers(`# Title\n\n${START_MARKER}\n${END_MARKER}\n`, block);
    expect(replaced).toBe(1);
    expect(content).toBe(`# Title\n\n${START_MARKER}\n${block}\n${END_MARKER}\n`);
  });

  it('replaces an existing badge', () => {
    const before = `${START_MARKER}\n![badge](old)\nstray\n${END_MARKER}\n`;
    expect(replaceMarkers(before, block).content).toBe(`${START_MARKER}\n${block}\n${END_MARKER}\n`);
  });

  it('is a no-op when the block already matches', () => {
    const before = `${START_MARKER}\n${block}\n${END_MARKER}\n`;
    expect(replaceMarkers(before, block).content).toBe(before);
  });

  it('preserves CRLF line endings instead of rewriting the whole file', () => {
    const before = `# Title\r\n${START_MARKER}\r\n![badge](old)\r\n${END_MARKER}\r\n`;
    const { content, replaced } = replaceMarkers(before, block);

    expect(replaced).toBe(1);
    expect(content).toBe(`# Title\r\n${START_MARKER}\r\n${block}\r\n${END_MARKER}\r\n`);
    expect(content).not.toMatch(/[^\r]\n/);
  });

  it('finds the markers when one unrelated line is CRLF', () => {
    const before = `| a | b |\r\n${START_MARKER}\n${END_MARKER}\n`;
    const { content, replaced } = replaceMarkers(before, block);

    expect(replaced).toBe(1);
    expect(content).toBe(`| a | b |\r\n${START_MARKER}\n${block}\n${END_MARKER}\n`);
  });

  it('leaves every other line ending exactly as it found it', () => {
    const before = `a\r\nb\n${START_MARKER}\r\nold\r\n${END_MARKER}\nc\r\n`;
    const { content } = replaceMarkers(before, block);

    expect(content).toBe(`a\r\nb\n${START_MARKER}\r\n${block}\r\n${END_MARKER}\nc\r\n`);
  });

  it('leaves a START with no END untouched', () => {
    const before = `# Title\n${START_MARKER}\nbody\n`;
    expect(replaceMarkers(before, block)).toEqual({ content: before, replaced: 0 });
  });

  it('reports zero when the file has no markers', () => {
    expect(replaceMarkers('# Title\n', block)).toEqual({ content: '# Title\n', replaced: 0 });
  });

  it('replaces a pair sharing its line with other badges', () => {
    const wrap = (body) =>
      `[![CI](ci)](ci) <!-- prettier-ignore-start -->${START_MARKER}${body}${END_MARKER}<!-- prettier-ignore-end -->\n`;

    expect(replaceMarkers(wrap('![badge](old)'), block)).toEqual({ content: wrap(block), replaced: 1 });
    expect(replaceMarkers(wrap(' ![badge](old) '), block)).toEqual({ content: wrap(block), replaced: 1 });
    expect(replaceMarkers(wrap(''), block)).toEqual({ content: wrap(block), replaced: 1 });
  });

  it.each(['', '<!-- prettier-ignore-start -->'])(
    'moves the badge off a line that opens with a comment: %j',
    (prefix) => {
      // GitHub treats the whole line as raw HTML, so the image wouldn't render
      const { content, replaced } = replaceMarkers(`${prefix}${START_MARKER}${END_MARKER}`, block);

      expect(replaced).toBe(1);
      expect(content).toBe(`${prefix}${START_MARKER}\n${block}\n${END_MARKER}`);
      expect(replaceMarkers(content, block).content).toBe(content);
    }
  );

  it('skips markers quoted as inline code', () => {
    const prose = `Put the badge between \`${START_MARKER}\` and \`${END_MARKER}\`.\n\n`;

    expect(replaceMarkers(prose, block)).toEqual({ content: prose, replaced: 0 });
    expect(replaceMarkers(`${prose}${START_MARKER}\n${END_MARKER}\n`, block).content).toBe(
      `${prose}${START_MARKER}\n${block}\n${END_MARKER}\n`
    );
  });

  it.each([
    ['text inside the span', `\`example ${START_MARKER}old${END_MARKER} here\``],
    ['a double-backtick span', `\`\` a \` ${START_MARKER}old${END_MARKER} \`\``],
  ])('skips a pair quoted with %s and fills the real one', (_, span) => {
    const real = (body) => `${span}\n\n${START_MARKER}\n${body}\n${END_MARKER}\n`;
    expect(replaceMarkers(real('old'), block)).toEqual({ content: real(block), replaced: 1 });
  });

  it.each([
    ['a backtick fence', '```md', '```'],
    ['a tilde fence', '~~~', '~~~'],
    ['a longer closing fence', '```', '`````'],
    ['a fence holding a shorter one', '````md\n```', '````'],
    ['a quoted fence', '> ```md', '> ```'],
    ['a fence in a list', '- ```md', '  ```'],
  ])('skips a pair inside %s and fills the real one', (_, open, close) => {
    const fence = `${open}\nintro\n\nExample: ${START_MARKER}old${END_MARKER}\n${close}\n`;
    const real = (body) => `${fence}\n[x] ${START_MARKER}${body}${END_MARKER}\n`;
    expect(replaceMarkers(real('old'), block)).toEqual({ content: real(block), replaced: 1 });
  });

  it('skips a pair inside a CRLF fence', () => {
    const fence = `\`\`\`md\r\n\r\nExample: ${START_MARKER}old${END_MARKER}\r\n\`\`\`\r\n`;
    const real = (body) => `${fence}\r\n[x] ${START_MARKER}${body}${END_MARKER}\r\n`;
    expect(replaceMarkers(real('old'), block)).toEqual({ content: real(block), replaced: 1 });
  });

  it('is not hidden by a fence that never closes', () => {
    const wrap = (body) => `\`\`\`\n\n[x] ${START_MARKER}${body}${END_MARKER}\n`;
    expect(replaceMarkers(wrap('old'), block)).toEqual({ content: wrap(block), replaced: 1 });
  });

  it.each(['a stray ` backtick\n\n', 'an escaped \\` backtick '])('is not hidden by %j', (before) => {
    const wrap = (body) => `${before}and ${START_MARKER}${body}${END_MARKER} another \` one\n`;
    expect(replaceMarkers(wrap('old'), block)).toEqual({ content: wrap(block), replaced: 1 });
  });

  it.each([
    ['> ', '> '],
    ['- ', '  '],
    ['1. ', '   '],
    ['> - ', '>   '],
  ])('keeps the badge inside a container opened by %j', (open, rest) => {
    const filled = `${open}${START_MARKER}\n${rest}${block}\n${rest}${END_MARKER}\n`;

    expect(replaceMarkers(`${open}${START_MARKER}${END_MARKER}\n`, block).content).toBe(filled);
    expect(replaceMarkers(filled.replace(block, 'old'), block).content).toBe(filled);
    expect(replaceMarkers(filled, block).content).toBe(filled);
  });

  it('leaves a pair inline after emphasis, which is not a list bullet', () => {
    const wrap = (body) => `**Stats** ${START_MARKER}${body}${END_MARKER}\n`;
    expect(replaceMarkers(wrap(''), block).content).toBe(wrap(block));
  });

  it('keeps the indentation of the end marker', () => {
    const before = `  ${START_MARKER}\n  ${END_MARKER}\n`;
    expect(replaceMarkers(before, block).content).toBe(`  ${START_MARKER}\n  ${block}\n  ${END_MARKER}\n`);
  });

  it('tolerates indented markers', () => {
    const { replaced } = replaceMarkers(`  ${START_MARKER}\n  ${END_MARKER}\n`, block);
    expect(replaced).toBe(1);
  });
});
