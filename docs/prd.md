# PRD — rai-commit-badge 📊

**Status:** Draft · **Date:** 2026-07-26 · **Owner:** Ashley Childress

---

## Problem

[rai-lint](https://github.com/anchildress1/rai-lint) enforces AI attribution footers on every commit. Nothing reads them back.

## Goal

A GitHub Marketplace Action that scores a repo's footers and commits a shields.io badge.

### Non-goals

| Not doing                          | Why                             |
| ---------------------------------- | ------------------------------- |
| Enforcement                        | rai-lint gates at commit time   |
| Hosted `?repo=org/name` service    | Line stats need a clone         |
| Incremental scoring / cached state | Recompute stays inside the job  |
| npm package or CLI                 | Nobody asked                    |
| Semantic AI-detection              | Scores what the author declared |
| Python twin                        | Runs in CI                      |

---

## Scoring

| Footer                | Weight |
| --------------------- | ------ |
| `Authored-by`         | 0.00   |
| `Commit-generated-by` | 0.05   |
| `Assisted-by`         | 0.25   |
| `Co-authored-by`      | 0.50   |
| `Generated-by`        | 0.90   |

```
aiPercent = Σ(weight × churn) / Σ(churn)
```

A fully AI-generated history tops out at 90%, the heaviest weight in the table.

`Co-authored-by` scores 0.50 when the identity matches a known AI tool. Otherwise the line is ignored.

**Churn** = lines added + deleted, from `--numstat`.

- Binary files (`-\t-`) contribute 0
- Walks every non-merge commit reachable from HEAD

Footer keys match **case-insensitively, anchored to line start**, as in rai-lint. Unanchored, `Commit-generated-by` would score as `Generated-by`.

### Exclusions

Machine-written files don't count as churn. The list ships **with this action** as `.churnignore`, in gitignore syntax. Consumers configure nothing.

|                  |                                                                                                                                                                                |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Lockfiles        | `package-lock.json` `npm-shrinkwrap.json` `yarn.lock` `pnpm-lock.yaml` `bun.lockb` `uv.lock` `poetry.lock` `Pipfile.lock` `Cargo.lock` `composer.lock` `Gemfile.lock` `go.sum` |
| Dependency trees | `node_modules/` `vendor/`                                                                                                                                                      |
| Build output     | `dist/` `build/`                                                                                                                                                               |
| Minified         | `*.min.js` `*.min.css` `*.map`                                                                                                                                                 |

Measured across 24 repos, exclusions account for a **median 33% of churn**, ranging 0% to 97%.

### Window

Scoring starts at the earliest RAI footer. Everything before is excluded.

- Unattributed commits inside the window score 0 and stay in the denominator
- Commits by a known bot (release-please, this action's own committer) aren't counted at all, unless they carry a footer. Squash merges can land under a merge bot's name
- `since` input overrides auto-detection
- Zero footers and zero `since` → badge reads `no attribution` in grey
- No countable churn → `no attribution` too. `0%` would claim a measurement that never happened

---

## Merge strategies

| Strategy     | Attribution           |
| ------------ | --------------------- |
| Merge commit | Per-commit, intact    |
| Rebase       | Per-commit, intact    |
| Squash       | Recovered from the PR |

A squash holds several footers but only one churn number.

**Sub-commit resolution.** Split the message on the `* ` bullets GitHub writes, each in its own paragraph. Fewer than two is a plain commit. Fenced code blocks are ignored.

- Within a sub-commit → **max** weight
- Across sub-commits → **mean**, weighted by the churn of each original commit
- A sub-commit with no RAI footer is **human**, at 0.00
- Footerless bot commits are excluded, along with their share of the squash's churn
- A squash with no RAI footer anywhere stays unattributed
- Trailers GitHub adds below `---------` describe the whole PR. They count only when nothing else in the squash is attributed
- `Authored-by` counts as attribution, at 0.00

**Original churn.** GitHub keeps a PR's commits at `refs/pull/<n>/head` after the branch is gone. The number comes from the `(#n)` in the squash subject, and commits are matched by subject. Weights still come from the squash body.

- A footerless bullet matching no original is a list item from a commit body, and is ignored. With no originals to check, it counts as human
- Any scored sub-commit without an unambiguous match → plain mean for the whole squash, counted in the job summary
- All sub-commits at one weight → no lookup needed
- `origin` unreachable → the run fails, so the score never depends on the network

### Known gaps

- Conflict-resolution edits living only in a merge commit are invisible
- Rebase and cherry-pick can double-count churn
- A filename containing `=>` looks like a rename, so the wrong path may be tested for exclusion

---

## Outputs

The action writes one thing: badge markdown between markers in the consumer's README.

It commits to its own branch, `rai-badge--branches--<base>`, rebuilt from the base and force-pushed each run, then opens or retitles a pull request. The checkout goes back to the base afterwards.

```markdown
<!--START_SECTION:rai-badge-->
![AI attribution](https://img.shields.io/badge/AI%20attribution-42%25%20since%202026--03-7C3AED?style=flat)
<!--END_SECTION:rai-badge-->
```

The score is in the URL, so a new score is a new image and GitHub's image cache can't serve a stale badge.

Shields static-badge escaping applies: `-` → `--`, `_` → `__`, space → `%20`, `%` → `%25`. The window date's hyphen doubles.

Three colors, on the bands the RAI scale already uses:

| Score            | Color             |           |
| ---------------- | ----------------- | --------- |
| 0–33%            | `#0875AE` blue    | human-led |
| 34–66%           | `#7C3AED` violet  | shared    |
| 67–100%          | `#C03070` magenta | AI-led    |
| `no attribution` | `#9F9F9F` grey    |           |

All three clear 4.5:1 against the white text shields forces.

Setup is one paste, into any file the `readme` input points at:

```markdown
<!--START_SECTION:rai-badge-->
<!--END_SECTION:rai-badge-->
```

When the target file lacks markers, the action leaves it untouched and the job summary prints the snippet.

### Job summary

Written to `$GITHUB_STEP_SUMMARY` every run, computed in-memory: score, window start, granularity, commit counts, and excluded bot-commit count. Plus the marker snippet when the README lacks them.

---

## Action

| Input    | Default        | Accepts                                                     |
| -------- | -------------- | ----------------------------------------------------------- |
| `since`  | auto           | `YYYY-MM-DD` window start                                   |
| `readme` | `README.md`    | path to the file holding the markers                        |
| `style`  | `flat`         | `flat`, `flat-square`, `plastic`, `for-the-badge`, `social` |
| `token`  | `github.token` | token used to open the badge pull request                   |

`label` and the color bands stay fixed — they carry the meaning that makes one repo's badge comparable to another's.

```yaml
branding:
  icon: edit-2
  color: purple
```

- Hard-fail on shallow clones; requires `fetch-depth: 0`
- Skip the commit when output is byte-identical
- Its own commit carries no RAI footer and isn't scored
- Job-level `contents: write` and `pull-requests: write`
- The colour follows the number printed on the badge

### Refusals

The action would rather fail than publish a number it cannot stand behind:

- Sync with `origin` before scoring, and refuse on a dirty tree or a checkout holding commits `origin` lacks
- Score a detached `HEAD` as-is, but refuse to publish from one
- Refuse commits containing NUL, because git cuts the message short there and footers could be lost
- Refuse an empty `token` before anything is pushed
- Fail when the base checkout can't be restored, even after the badge has pushed, because later steps would run on the wrong branch

### Marketplace

- Single action, `action.yml` at repo root, public repo
- Listing name: **RAI Commit Attribution Badge**
- JavaScript action (`using: node24`); commit the ncc `dist/` bundle, with `check-dist` in CI

### Cross-repo key parity

CI fetches rai-lint's `rules.py` and asserts the footer key sets match.

---

## Phasing

**Phase 1** — scoring, badge, Marketplace listing, squash warning. Shipped as v1.0.0.

**Phase 2** — scope undefined. Agreed requirement: "assume human" needs to get smarter.

- Footerless bot-authored commits (release-please, this action's own committer) are excluded from both sides of the ratio — done.

## Success criteria

- Output matches a hand-computed score on rai-lint's own history
- Badge renders on shields.io
- A repo with zero footers badges `no attribution`
- Pre-adoption history excluded; `since` overrides a stray footer
- Squashed history flagged in the job summary
- Badge markdown lands between the markers, and a score change changes the URL
- A file lacking markers gets the snippet printed in the job summary
- Each `style` value renders on shields
