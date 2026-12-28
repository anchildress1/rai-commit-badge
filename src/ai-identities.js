// Known non-AI bots. Checked first, so no name or domain match can override it.
const NON_AI_IDENTITIES = [
  'all-contributors-bot',
  'codecov[bot]',
  'dependabot-preview[bot]',
  'dependabot[bot]',
  'depfu[bot]',
  'github-actions[bot]',
  'imgbot[bot]',
  'mergify[bot]',
  'pre-commit-ci[bot]',
  'release-please[bot]',
  'renovate[bot]',
  'semantic-release-bot',
  'snyk-bot',
  'stale[bot]',
];

// Tool names. Bare `Amp`, `Oz`, `Cody`, `Devin`, `Jules`, and `Continue` are left out
// because they are also common words or people's names; their bot handles and domains
// cover them.
const AI_NAMES = [
  'aider',
  'ampcode',
  'anthropic-code-agent',
  'Antigravity',
  'Augment Agent',
  'ChatGPT',
  'Claude',
  'Cline',
  'CodeRabbit',
  'Codeium',
  'Codex',
  'Copilot',
  'Cursor',
  'Devin AI',
  'devin-ai-integration',
  'factory-droid',
  'Gemini',
  'github-advanced-security',
  'github-code-quality',
  'google-labs-jules',
  'GPT',
  'Junie',
  'Kilo Code',
  'Kiro',
  'Ona',
  'opencode',
  'OpenHands',
  'oz-agent',
  'Qodo',
  'Roo Code',
  'SWE-agent',
  'Tabnine',
  'Verdent',
  'Windsurf',
  'Zencoder',
];

// Vendor domains, for trailers whose name isn't recognised. A vendor's human employees
// will match too. Never add a general host such as `gmail.com`.
const AI_EMAIL_DOMAINS = new Set([
  'aider.chat',
  'all-hands.dev',
  'ampcode.com',
  'anthropic.com',
  'antigravity.ai',
  'antigravity.dev',
  'cursor.com',
  'jules.com',
  'kiro.ai',
  'kiro.dev',
  'ona.com',
  'opencode.ai',
  'verdent.ai',
  // signs as `Oz <oz-agent@warp.dev>`
  'warp.dev',
]);

const escape = (text) => text.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);

// Not \b, which fails next to the brackets in `[bot]`.
const matcher = (term) => new RegExp(`(?<![a-z0-9])${escape(term)}(?![a-z0-9])`, 'i');

// Tools that share a human name. With an address present, the domain has to match too:
// `Ona Petrauskaite <ona.p@gmail.com>` is a person.
const AMBIGUOUS_AI_NAMES = new Set(['Claude', 'Junie', 'Kiro', 'Ona']);

const NON_AI_MATCHERS = NON_AI_IDENTITIES.map(matcher);
const AI_NAME_MATCHERS = AI_NAMES.map(matcher);
const ADDRESSED_AI_NAME_MATCHERS = AI_NAMES.filter((name) => !AMBIGUOUS_AI_NAMES.has(name)).map(matcher);
const CLAUDE_PREFIX = /^Claude(?=[^a-z0-9]|$)/i;
// `Claude Opus 5` is a tool; a bare `Claude` with an address may be a person.
const CLAUDE_TOOL_MATCHERS = ['Code', 'Fable', 'Haiku', 'Opus', 'Sonnet'].map(matcher);

// anchored, with `<` excluded, to avoid quadratic backtracking
const ADDRESS = /<([^<>]*)>[^<>]*$/;
const EMAIL = /^[^\s@]+@[^\s@]+$/;

function trimTrailingBackslashes(text) {
  let end = text.length;
  while (end > 0 && text[end - 1] === '\\') end -= 1;
  return text.slice(0, end);
}

/**
 * Split a footer value into its display name and email domain. Real trailers often have
 * no address, or a URL in its place.
 *
 * @param {string} value the footer value
 * @returns {{raw: string, name: string, domain: string}} the trimmed value, the
 *   text before the address, and the lowercased domain — empty unless the
 *   address slot held a well-formed email
 */
export function parseIdentity(value) {
  const raw = value.trim();
  const found = ADDRESS.exec(raw);

  // a pasted URL can leave trailing backslashes; `/\\+$/` would backtrack quadratically
  const address = found ? trimTrailingBackslashes(found[1].trim()) : '';
  const domain = EMAIL.test(address) ? address.split('@').pop().toLowerCase() : '';
  const name = found ? raw.slice(0, found.index).trim() : raw;

  return { raw, name, domain };
}

/**
 * Decide whether an identity belongs to a known non-AI bot, so its footerless commits can
 * be left out of the score.
 *
 * @param {string} value the identity, as `Name <email>`
 * @returns {boolean} true when the identity is on the bot denylist
 */
export function isKnownBotIdentity(value) {
  const { raw } = parseIdentity(value);
  return NON_AI_MATCHERS.some((m) => m.test(raw));
}

/**
 * Decide whether a footer value names a known AI tool.
 *
 * Precedence: the non-AI denylist, then tool names, then vendor domains.
 *
 * @param {string} value the footer value, in any shape
 * @returns {boolean} true when the identity is a known AI tool
 */
export function isKnownAiIdentity(value) {
  const { raw, name, domain } = parseIdentity(value);

  if (NON_AI_MATCHERS.some((m) => m.test(raw))) return false;

  // without a valid address the name could be anywhere, so search the whole value
  const subject = domain ? name : raw;
  const nameMatchers = domain ? ADDRESSED_AI_NAME_MATCHERS : AI_NAME_MATCHERS;
  if (nameMatchers.some((m) => m.test(subject))) return true;
  if (domain && CLAUDE_PREFIX.test(name) && CLAUDE_TOOL_MATCHERS.some((m) => m.test(name))) return true;

  // a parent domain counts, so `bot.example.com` resolves through `example.com`
  const labels = domain.split('.');
  for (let i = 0; i < labels.length - 1; i += 1) {
    if (AI_EMAIL_DOMAINS.has(labels.slice(i).join('.'))) return true;
  }

  return false;
}
