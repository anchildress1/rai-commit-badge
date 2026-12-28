import { describe, expect, it } from 'vitest';
import { resolveWeight } from '../src/groups.js';

const AI = 'Claude Opus 5 <noreply@anthropic.com>';
const HUMAN = 'Jane Doe <jane@example.com>';
const FENCE = '```';

// GitHub's squash body, one `* ` bullet per collapsed commit
const squash = (...bodies) => bodies.map((body) => `* ${body}`).join('\n\n');

describe('resolveWeight', () => {
  it('returns null when nothing is attributed', () => {
    expect(resolveWeight('feat: add a thing\n\nNo footers here.')).toMatchObject({ weight: null, subCommits: 1 });
  });

  it('takes the max weight within a commit', () => {
    const message = ['feat: thing', '', `Assisted-by: ${AI}`, `Generated-by: ${AI}`].join('\n');
    expect(resolveWeight(message)).toMatchObject({ weight: 0.9, subCommits: 1 });
  });

  it('takes the max across paragraphs of one commit rather than the mean', () => {
    // still one commit's attribution
    const message = ['feat: thing', '', `Generated-by: ${AI}`, '', `Assisted-by: ${AI}`].join('\n');
    expect(resolveWeight(message)).toMatchObject({ weight: 0.9, subCommits: 1 });
  });

  it('takes the mean across squashed sub-commits', () => {
    const message = squash(`a\n\nGenerated-by: ${AI}`, `b\n\nAssisted-by: ${AI}`);
    expect(resolveWeight(message)).toMatchObject({ weight: (0.9 + 0.25) / 2, subCommits: 2 });
  });

  it('splits sub-commits on a CRLF message as it does on LF', () => {
    const message = ['* a', '', `Generated-by: ${AI}`, '', '* b', '', `Assisted-by: ${AI}`].join('\r\n');
    expect(resolveWeight(message)).toMatchObject({ weight: (0.9 + 0.25) / 2, subCommits: 2 });
  });

  it('counts a footerless sub-commit as human', () => {
    const { weight, subCommits, averaged } = resolveWeight(squash(`a\n\nGenerated-by: ${AI}`, 'b', 'c'));
    expect(weight).toBeCloseTo(0.3, 10);
    expect(subCommits).toBe(3);
    expect(averaged).toBe(true);
  });

  it('stays unattributed when no sub-commit carries a footer', () => {
    expect(resolveWeight(squash('a', 'b', 'c'))).toMatchObject({ weight: null, subCommits: 3 });
  });

  it('ignores a trailer quoted inside a fenced block', () => {
    const message = ['docs: explain the format', '', FENCE, `Generated-by: ${AI}`, FENCE, '', `Authored-by: ${HUMAN}`];
    expect(resolveWeight(message.join('\n'))).toMatchObject({ weight: 0, subCommits: 1 });
  });

  it('ignores a bullet inside a fenced block', () => {
    const message = ['feat: thing', '', FENCE, '* not a sub-commit', FENCE, '', `Generated-by: ${AI}`];
    expect(resolveWeight(message.join('\n'))).toMatchObject({ weight: 0.9, subCommits: 1 });
  });

  it('keeps a trailer below an unterminated fence', () => {
    // dropping the rest would lose the real trailers
    const message = ['fix: paste a snippet', '', FENCE, 'foo.bar()', '', `Generated-by: ${AI}`];
    expect(resolveWeight(message.join('\n'))).toMatchObject({ weight: 0.9, subCommits: 1 });
  });

  it('still finds sub-commits below an unterminated fence', () => {
    const message = ['* a', '', FENCE, 'snippet', '', '* b', '', `Generated-by: ${AI}`];
    expect(resolveWeight(message.join('\n'))).toMatchObject({ weight: 0.45, subCommits: 2 });
  });

  it('closes a fence only on its own marker character', () => {
    const message = ['docs: thing', '', '~~~', `Generated-by: ${AI}`, FENCE, `Generated-by: ${AI}`, '~~~'];
    expect(resolveWeight(message.join('\n'))).toMatchObject({ weight: null, subCommits: 1 });
  });

  it('keeps attribution a hand-edited squash puts above the first bullet', () => {
    const message = ['feat: pr title (#9)', '', `Generated-by: ${AI}`, '', '* a', '', '* b'].join('\n');
    expect(resolveWeight(message).weight).toBeCloseTo(0.3, 10);
    expect(resolveWeight(message).subCommits).toBe(3);
  });

  it('does not count the squash subject as a sub-commit when it holds no footer', () => {
    const message = ['feat: pr title (#9)', '', '* a', '', `Generated-by: ${AI}`, '', '* b'].join('\n');
    expect(resolveWeight(message)).toMatchObject({ weight: 0.45, subCommits: 2 });
  });

  it('reads a tight Markdown list as prose, not as squash bullets', () => {
    const message = ['feat: thing', '', 'Changes:', '', '* first', '* second', '', `Generated-by: ${AI}`];
    expect(resolveWeight(message.join('\n'))).toMatchObject({ weight: 0.9, subCommits: 1 });
  });

  it('takes the max when a tight list carries attribution in two items', () => {
    const message = ['feat: thing', '', '* one', `Generated-by: ${AI}`, '* two', `Assisted-by: ${AI}`];
    expect(resolveWeight(message.join('\n'))).toMatchObject({ weight: 0.9, subCommits: 1 });
  });

  it('reads a single bullet as a plain commit, not a squash', () => {
    const message = ['* feat: only one', '', `Generated-by: ${AI}`, '', `Assisted-by: ${AI}`].join('\n');
    expect(resolveWeight(message)).toMatchObject({ weight: 0.9, subCommits: 1 });
  });

  it('counts a sub-commit whose only RAI line is a human Co-authored-by as human', () => {
    const message = squash(`a\n\nGenerated-by: ${AI}`, `b\n\nCo-authored-by: ${HUMAN}`);
    expect(resolveWeight(message)).toMatchObject({ weight: 0.45, subCommits: 2 });
  });

  it('counts a known-AI Co-authored-by at 0.50', () => {
    expect(resolveWeight(`feat: thing\n\nCo-authored-by: ${AI}`)).toMatchObject({ weight: 0.5, subCommits: 1 });
  });

  it('discards a human co-author whose name matches an ambiguous tool', () => {
    expect(resolveWeight('feat: thing\n\nCo-authored-by: Claude Martin <claude@example.com>')).toMatchObject({
      weight: null,
      subCommits: 1,
    });
  });

  it('counts an Authored-by-only commit at 0.00', () => {
    expect(resolveWeight(`feat: thing\n\nAuthored-by: ${HUMAN}`)).toMatchObject({ weight: 0, subCommits: 1 });
  });

  it('averages an Authored-by sub-commit against a Generated-by one', () => {
    expect(resolveWeight(squash(`a\n\nAuthored-by: ${HUMAN}`, `b\n\nGenerated-by: ${AI}`))).toMatchObject({
      weight: 0.45,
      subCommits: 2,
    });
  });

  it('keeps a human Co-authored-by from lowering a commit that has other footers', () => {
    const message = ['feat: thing', '', `Assisted-by: ${AI}`, `Co-authored-by: ${HUMAN}`].join('\n');
    expect(resolveWeight(message)).toMatchObject({ weight: 0.25, subCommits: 1 });
  });

  it('does not read Commit-generated-by as Generated-by', () => {
    expect(resolveWeight(`chore: thing\n\nCommit-generated-by: ${AI}`)).toMatchObject({ weight: 0.05, subCommits: 1 });
  });

  it('matches mixed-case footers', () => {
    expect(resolveWeight(`feat: thing\n\nCo-Authored-By: ${AI}`)).toMatchObject({ weight: 0.5, subCommits: 1 });
  });

  describe('with the trailers GitHub appends for the whole pull request', () => {
    const appended = `\n\n---------\n\nSigned-off-by: ${HUMAN}\nCo-authored-by: ${AI}`;

    it('does not credit them to the last sub-commit', () => {
      const message = squash(`small\n\nCo-authored-by: ${AI}`, 'by hand') + appended;
      const originals = [
        { subject: 'small', churn: 10, human: false },
        { subject: 'by hand', churn: 90, human: true },
      ];
      expect(resolveWeight(message, originals).weight).toBeCloseTo(0.05, 10);
    });

    it('keeps them when no sub-commit carries attribution', () => {
      expect(resolveWeight(squash('a', 'b') + appended)).toMatchObject({ weight: 0.25, subCommits: 2 });
    });

    it('keeps a footer below a rule the author wrote', () => {
      const message = squash('a', `b\n\n---------\n\nmore prose\n\nGenerated-by: ${AI}`);
      expect(resolveWeight(message)).toMatchObject({ weight: 0.45, subCommits: 2 });
    });
  });

  describe('with the original commits', () => {
    const message = squash(`big\n\nGenerated-by: ${AI}`, `small\n\nAssisted-by: ${AI}`);

    it('weighs each sub-commit by the lines it changed', () => {
      const originals = [
        { subject: 'small', churn: 10 },
        { subject: 'big', churn: 90 },
      ];
      const { weight, averaged } = resolveWeight(message, originals);
      expect(weight).toBeCloseTo((0.9 * 90 + 0.25 * 10) / 100, 10);
      expect(averaged).toBe(false);
    });

    it('ignores original commits the squash never listed', () => {
      // a stacked branch carries its parent branch's commits as well
      const originals = [
        { subject: 'from the parent branch', churn: 5000 },
        { subject: 'big', churn: 90 },
        { subject: 'small', churn: 10 },
      ];
      expect(resolveWeight(message, originals).weight).toBeCloseTo(0.835, 10);
    });

    it.each([
      ['no originals', []],
      ['an unmatched sub-commit', [{ subject: 'big', churn: 90 }]],
      [
        'an ambiguous subject',
        [
          { subject: 'big', churn: 90 },
          { subject: 'big', churn: 1 },
          { subject: 'small', churn: 10 },
        ],
      ],
      [
        'no countable churn',
        [
          { subject: 'big', churn: 0 },
          { subject: 'small', churn: 0 },
        ],
      ],
    ])('falls back to the plain mean on %s', (_, originals) => {
      const { weight, averaged } = resolveWeight(message, originals);
      expect(weight).toBeCloseTo(0.575, 10);
      expect(averaged).toBe(true);
    });

    it('shares the churn of a repeated subject across all its sub-commits', () => {
      const repeated = squash(`fix\n\nGenerated-by: ${AI}`, `fix\n\nGenerated-by: ${AI}`, `b\n\nAssisted-by: ${AI}`);
      const originals = [
        { subject: 'fix', churn: 70 },
        { subject: 'fix', churn: 20 },
        { subject: 'b', churn: 10 },
      ];
      expect(resolveWeight(repeated, originals).weight).toBeCloseTo(0.835, 10);
    });

    it('weighs a footerless human commit by its lines, at zero', () => {
      const originals = [
        { subject: 'big', churn: 90, human: false },
        { subject: 'by hand', churn: 10, human: true },
      ];
      const { weight, averaged } = resolveWeight(squash(`big\n\nGenerated-by: ${AI}`, 'by hand'), originals);
      expect(weight).toBeCloseTo(0.81, 10);
      expect(averaged).toBe(false);
    });

    it('does not count a list item from a commit body as human', () => {
      const originals = [{ subject: 'big', churn: 90, human: false }];
      expect(resolveWeight(squash('other', `big\n\nGenerated-by: ${AI}`), originals)).toEqual({
        weight: 0.9,
        subCommits: 2,
        averaged: false,
        counted: 1,
      });
    });

    it('counts a commit as human when its footer was removed in the squash', () => {
      const originals = [
        { subject: 'small', churn: 10, human: false, bot: false },
        { subject: 'big', churn: 90, human: false, bot: false },
      ];
      const { weight, averaged } = resolveWeight(squash(`small\n\nGenerated-by: ${AI}`, 'big'), originals);
      expect(weight).toBeCloseTo(0.09, 10);
      expect(averaged).toBe(false);
    });

    it('does not count the title of a squash inside the squash as human', () => {
      const originals = [
        { subject: 'inner pr (#8)', churn: 90, human: false, bot: false, nested: true },
        { subject: 'big', churn: 10, human: false, bot: false, nested: false },
      ];
      const message = squash(`big\n\nGenerated-by: ${AI}`, 'inner pr (#8)', `inner\n\nGenerated-by: ${AI}`);
      expect(resolveWeight(message, originals)).toMatchObject({ weight: 0.9, averaged: false });
    });

    it('falls back to the plain mean when a human commit was renamed in the squash', () => {
      const originals = [
        { subject: 'big', churn: 90, human: false },
        { subject: 'by hand', churn: 10, human: true },
      ];
      expect(resolveWeight(squash(`big\n\nGenerated-by: ${AI}`, 'renamed'), originals)).toEqual({
        weight: 0.45,
        subCommits: 2,
        averaged: true,
        counted: 1,
      });
    });

    it('still skips a list item when every human commit is listed', () => {
      const originals = [
        { subject: 'big', churn: 90, human: false },
        { subject: 'by hand', churn: 10, human: true },
      ];
      const { weight, averaged } = resolveWeight(squash('a note', `big\n\nGenerated-by: ${AI}`, 'by hand'), originals);
      expect(weight).toBeCloseTo(0.81, 10);
      expect(averaged).toBe(false);
    });

    describe('when one is a footerless bot commit', () => {
      const withBot = squash('bump', `big\n\nGenerated-by: ${AI}`);
      const bump = { subject: 'bump', churn: 30, human: false, bot: true };

      it('leaves its lines out of the count', () => {
        const originals = [bump, { subject: 'big', churn: 90, human: false }];
        const { weight, averaged, counted } = resolveWeight(withBot, originals);
        expect(weight).toBeCloseTo(0.9, 10);
        expect(averaged).toBe(false);
        expect(counted).toBeCloseTo(0.75, 10);
      });

      it('counts nothing when every countable line is its own', () => {
        const originals = [bump, { subject: 'big', churn: 0, human: false }];
        expect(resolveWeight(withBot, originals)).toMatchObject({ weight: 0.9, averaged: false, counted: 0 });
      });

      it.each([
        ['another sub-commit has no match', withBot, [bump]],
        [
          'a person used the same subject',
          squash('bump', 'bump', `big\n\nGenerated-by: ${AI}`),
          [bump, { subject: 'bump', churn: 5, human: true }, { subject: 'big', churn: 90, human: false }],
        ],
      ])('counts every line and reports it when %s', (_, body, originals) => {
        expect(resolveWeight(body, originals)).toMatchObject({ averaged: true, counted: 1 });
      });
    });

    it('falls back to the plain mean when a repeated subject carries different weights', () => {
      // an even split would give the small commit half the big one's lines
      const repeated = squash(`fix\n\nGenerated-by: ${AI}`, `fix\n\nAssisted-by: ${AI}`);
      const originals = [
        { subject: 'fix', churn: 90, human: false },
        { subject: 'fix', churn: 10, human: false },
      ];
      const { weight, averaged } = resolveWeight(repeated, originals);
      expect(weight).toBeCloseTo(0.575, 10);
      expect(averaged).toBe(true);
    });

    it('does not report equal weights as averaged', () => {
      const equal = squash(`a\n\nGenerated-by: ${AI}`, `b\n\nGenerated-by: ${AI}`);
      expect(resolveWeight(equal)).toEqual({ weight: 0.9, subCommits: 2, averaged: false, counted: 1 });
    });
  });
});
