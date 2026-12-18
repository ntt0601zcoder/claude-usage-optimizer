# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.0.0] - 2026-12-18

First stable release. The four plugins and their settings are now considered stable.

### Added

- Release workflow: pushing a `v*` tag checks that every version matches and publishes a GitHub release from this changelog.

## [0.1.0] - 2026-12-18

First release.

### Added

- **read-router**:
  - Large file reads and large MCP connector results are condensed by Haiku (or Sonnet) into line-numbered notes.
  - The full connector result is saved to a file Claude can read by range without a permission prompt.
  - Notes are reused for unchanged files.
  - Very long lines are split into numbered pieces, so the helper sees every character.
  - Browsers, design tools and results with images always pass through verbatim; the `skipConnectors` setting adds more.
- **model-router**: a cheap judge rates each sub-agent's task and runs simple jobs on Haiku and everyday jobs on Sonnet. It never moves a job to a costlier model.
- **effort-optimizer**:
  - A cheap judge reads each prompt and lowers the effort for that turn when the work is easy.
  - It has `auto` and `suggest` modes, and an optional `allowRaise`.
- **savings**: `/savings` side pane showing tokens saved and helper tokens spent, today and in all.
- Each plugin writes a per-session ledger under `~/.claude/claude-usage-optimizer/`.
- Plugin marketplace manifest, tests for every plugin, and the MIT license.

[Unreleased]: https://github.com/ntt0601zcoder/claude-usage-optimizer/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/ntt0601zcoder/claude-usage-optimizer/compare/v0.1.0...v1.0.0
[0.1.0]: https://github.com/ntt0601zcoder/claude-usage-optimizer/releases/tag/v0.1.0
