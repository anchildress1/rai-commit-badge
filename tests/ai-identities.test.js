import { describe, expect, it } from 'vitest';
import { isBotCommit, isKnownAiIdentity, isKnownBotIdentity, parseIdentity } from '../src/ai-identities.js';

describe('parseIdentity', () => {
  it('splits an addressed identity', () => {
    expect(parseIdentity('Claude Opus 5 <noreply@anthropic.com>')).toEqual({
      raw: 'Claude Opus 5 <noreply@anthropic.com>',
      name: 'Claude Opus 5',
      domain: 'anthropic.com',
    });
  });

  it('keeps a name-only identity whole', () => {
    expect(parseIdentity('Claude Opus 4.8')).toEqual({
      raw: 'Claude Opus 4.8',
      name: 'Claude Opus 4.8',
      domain: '',
    });
  });

  it('finds the address when the value carries trailing text', () => {
    expect(parseIdentity('Nameless <noreply@anthropic.com> (v2)').domain).toBe('anthropic.com');
  });

  it('lowercases the domain', () => {
    expect(parseIdentity('Bot <BOT@Anthropic.COM>').domain).toBe('anthropic.com');
  });

  it('strips trailing backslashes from a URL pasted into the address slot', () => {
    // the hand-rolled trim exists because /\\+$/ backtracks quadratically here
    expect(parseIdentity('Tool <https://example.com\\\\\\\\>').domain).toBe('');
    expect(parseIdentity('Claude <noreply@anthropic.com\\\\>').domain).toBe('anthropic.com');
  });

  it('yields no domain for an address with no @', () => {
    expect(parseIdentity('Bot <not-an-email>').domain).toBe('');
  });
});

describe('isKnownAiIdentity', () => {
  it.each([
    'Claude Opus 5 <noreply@anthropic.com>',
    'Claude Opus 4.8',
    'Claude',
    'Claude Code <noreply@github.com>',
    'Claude Opus 5 <bot@example.com>',
    'Claude 3.5 Sonnet <bot@example.com>',
    'Some Bot <bot@eng.anthropic.com>',
    'Nameless <noreply@anthropic.com>',
  ])('matches %s', (value) => {
    expect(isKnownAiIdentity(value)).toBe(true);
  });

  it.each([
    'Ashley Childress <6563688+anchildress1@users.noreply.github.com>',
    'dependabot[bot] <49699333+dependabot[bot]@users.noreply.github.com>',
    'Claude <claude@example.com>',
    'Claude Martin <claude@example.com>',
    'Jane Doe <jane@example.com>',
    'Jane Doe',
    'Claudette Fontaine <claudette@example.com>',
    'Impostor <a@notanthropic.com>',
  ])('rejects %s', (value) => {
    expect(isKnownAiIdentity(value)).toBe(false);
  });

  it('matches an unambiguous tool name on a shared email domain', () => {
    expect(isKnownAiIdentity('Copilot <jane@example.com>')).toBe(true);
  });

  // also human names, so an address has to be the vendor's
  it.each(['Junie', 'Kiro', 'Ona', 'Kiro <hello@kiro.dev>', 'Ona <bot@ona.com>'])(
    'matches the ambiguous name %s',
    (value) => {
      expect(isKnownAiIdentity(value)).toBe(true);
    }
  );

  it.each([
    'Junie Fischer <junie@example.com>',
    'Kiro Tanaka <kiro@example.com>',
    'Ona Petrauskaite <ona.p@gmail.com>',
  ])('reads the ambiguous name %s on a non-vendor address as a person', (value) => {
    expect(isKnownAiIdentity(value)).toBe(false);
  });

  // these also look like AI, so they fail if the denylist stops being checked first
  it.each([
    'github-actions[bot] <noreply@anthropic.com>',
    'Copilot <github-actions[bot]@users.noreply.github.com>',
    'renovate[bot] <bot@cursor.com>',
  ])('lets the non-AI denylist beat an AI signal in %s', (value) => {
    expect(isKnownAiIdentity(value)).toBe(false);
  });

  it('does not read tool names from the address', () => {
    expect(isKnownAiIdentity('Jane Doe <jane@claude.example.com>')).toBe(false);
  });
});

describe('isKnownBotIdentity', () => {
  it.each([
    'github-actions[bot] <41898282+github-actions[bot]@users.noreply.github.com>',
    'dependabot[bot] <49699333+dependabot[bot]@users.noreply.github.com>',
    'release-please[bot] <example@example.com>',
  ])('matches %s', (value) => {
    expect(isKnownBotIdentity(value)).toBe(true);
  });

  it.each(['Jane Doe <jane@example.com>', 'Claude Opus 5 <noreply@anthropic.com>', 'Ashley Childress <a@example.com>'])(
    'rejects %s',
    (value) => {
      expect(isKnownBotIdentity(value)).toBe(false);
    }
  );
});

describe('identities seen in 2026 commits', () => {
  it.each([
    'claude[bot] <209825114+claude[bot]@users.noreply.github.com>',
    'coderabbitai[bot] <136622811+coderabbitai[bot]@users.noreply.github.com>',
    'cubic-dev-ai[bot] <191113872+cubic-dev-ai[bot]@users.noreply.github.com>',
    'ellipsis-dev[bot] <65095814+ellipsis-dev[bot]@users.noreply.github.com>',
    'greptile-apps[bot] <165735046+greptile-apps[bot]@users.noreply.github.com>',
    'kilo-code-bot[bot] <240665456+kilo-code-bot[bot]@users.noreply.github.com>',
    'kiloconnect[bot] <240665456+kiloconnect[bot]@users.noreply.github.com>',
    'kiro-agent[bot] <245459735+kiro-agent[bot]@users.noreply.github.com>',
    'seer-by-sentry[bot] <157164994+seer-by-sentry[bot]@users.noreply.github.com>',
    'Crush <crush@charm.land>',
    'Mastra Code <noreply@mastra.ai>',
    'Mistral Vibe <vibe@mistral.ai>',
    'Qwen-Coder <qwen-coder@alibabacloud.com>',
    'amazon-q-developer[bot] <208079219+amazon-q-developer[bot]@users.noreply.github.com>',
    'augmentcode[bot] <185243770+augmentcode[bot]@users.noreply.github.com>',
    'capy-ai[bot] <230910855+capy-ai[bot]@users.noreply.github.com>',
    'codegen-sh[bot] <131295404+codegen-sh[bot]@users.noreply.github.com>',
    'gpt-engineer-app[bot] <159125892+gpt-engineer-app[bot]@users.noreply.github.com>',
    'lovable-dev[bot] <159125892+lovable-dev[bot]@users.noreply.github.com>',
    'open-swe[bot] <open-swe@users.noreply.github.com>',
    'sourcery-ai[bot] <sourcery-ai[bot]@users.noreply.github.com>',
    'tembo[bot] <208362400+tembo[bot]@users.noreply.github.com>',
  ])('reads %s as an AI tool', (value) => {
    expect(isKnownAiIdentity(value)).toBe(true);
    expect(isKnownBotIdentity(value)).toBe(false);
  });

  it.each([
    'allcontributors[bot] <46447321+allcontributors[bot]@users.noreply.github.com>',
    'autofix-ci[bot] <114827586+autofix-ci[bot]@users.noreply.github.com>',
    'changeset-bot[bot] <49419645+changeset-bot[bot]@users.noreply.github.com>',
    'Dependabot <support@dependabot.com>',
    'fossabot <badges@fossa.io>',
    'GitHub Action <action@github.com>',
    'GitHub Actions <actions@github.com>',
    'GitHub Actions <github-actions@github.com>',
    'greenkeeper[bot] <23040076+greenkeeper[bot]@users.noreply.github.com>',
    'ImgBotApp <ImgBotHelp@gmail.com>',
    'mend-bolt-for-github[bot] <42819689+mend-bolt-for-github[bot]@users.noreply.github.com>',
    'mend-for-github-com[bot] <50673670+mend-for-github-com[bot]@users.noreply.github.com>',
    'pyup-bot <16239342+pyup-bot@users.noreply.github.com>',
    'Renovate Bot <bot@renovateapp.com>',
    'Scala Steward <scala_steward@virtuslab.com>',
    'snyk-io[bot] <141718529+snyk-io[bot]@users.noreply.github.com>',
    'StepSecurity Bot <bot@stepsecurity.io>',
    'stepsecurity-app[bot] <188008098+stepsecurity-app[bot]@users.noreply.github.com>',
  ])('reads %s as a non-AI bot', (value) => {
    expect(isKnownBotIdentity(value)).toBe(true);
    expect(isKnownAiIdentity(value)).toBe(false);
  });

  it.each([
    'Hosted Weblate <hosted@weblate.org>',
    'copybara-service[bot] <56741989+copybara-service[bot]@users.noreply.github.com>',
    'github-merge-queue <118344674+github-merge-queue@users.noreply.github.com>',
    'mergify[bot] <37929162+mergify[bot]@users.noreply.github.com>',
  ])('keeps the human work landed by %s', (value) => {
    expect(isKnownBotIdentity(value)).toBe(false);
  });
});

describe('isBotCommit', () => {
  const PERSON = 'Jane Doe <jane@example.com>';
  const DEPENDABOT = 'dependabot[bot] <49699333+dependabot[bot]@users.noreply.github.com>';
  const MERGIFY = 'mergify[bot] <37929162+mergify[bot]@users.noreply.github.com>';
  const squash = (...coAuthors) =>
    ['chore: bump x (backport #1) (#2)', '', ...coAuthors.map((who) => `Co-authored-by: ${who}`)].join('\n');

  it.each([
    ['a bot', DEPENDABOT, squash()],
    ["a backport of a bot's commit", MERGIFY, squash(DEPENDABOT)],
    ['a chained backport, which also credits Mergify', MERGIFY, squash(MERGIFY, DEPENDABOT)],
  ])('drops %s', (_, author, message) => {
    expect(isBotCommit({ author, message })).toBe(true);
  });

  it.each([
    ["a backport of a person's commit", MERGIFY, squash(PERSON)],
    ['a bot backport a person had to fix up', MERGIFY, squash(DEPENDABOT, PERSON)],
    ['a backport that credits nobody', MERGIFY, squash()],
    ['a backport that credits only Mergify', MERGIFY, squash(MERGIFY)],
    ["a person's commit with a bot co-author", PERSON, squash(DEPENDABOT)],
  ])('keeps %s', (_, author, message) => {
    expect(isBotCommit({ author, message })).toBe(false);
  });
});
