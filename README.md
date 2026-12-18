# claude-usage-optimizer

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
![Claude Code](https://img.shields.io/badge/Claude%20Code-plugin%20marketplace-d97757)

A plugin marketplace of four [Claude Code](https://claude.com/claude-code) mods that make your usage last longer. They hand cheap work to cheaper models and keep large text out of Claude's context, without changing your own settings.

| Plugin | What it does |
|---|---|
| [**read-router**](plugins/read-router) | Large file reads and large MCP connector results are read by Haiku first. Claude gets line-numbered notes and the path to the full text. |
| [**model-router**](plugins/model-router) | Before a sub-agent starts, a cheap judge rates its task and runs simple jobs on Haiku and everyday jobs on Sonnet. It never moves a job to a costlier model. |
| [**effort-optimizer**](plugins/effort-optimizer) | A cheap judge reads each prompt you send and lowers the effort for that one turn when the work is easy. |
| [**savings**](plugins/savings) | `/savings` opens a side pane showing what the other three saved, today and in all. |

Each plugin works on its own; install only the ones you want.

## Installation

Add the marketplace, then install the plugins you want:

```bash
/plugin marketplace add ntt0601zcoder/claude-usage-optimizer
/plugin install read-router@claude-usage-optimizer
/plugin install model-router@claude-usage-optimizer
/plugin install effort-optimizer@claude-usage-optimizer
/plugin install savings@claude-usage-optimizer
```

Or from a shell:

```bash
claude plugin install read-router --marketplace ntt0601zcoder/claude-usage-optimizer
```

Run `/reload-plugins` (or start a new session) to load them.

## Usage

The plugins work on their own once installed. Each one adds a slash command to check on it and change its mode:

| Command | Options |
|---|---|
| `/read-router` | `status`, `on`, `off`, `full`, `haiku`, `sonnet`, `reset` |
| `/model-router` | `status`, `on`, `off`, `haiku`, `sonnet`, `reset` |
| `/effort-optimizer` | `status`, `auto`, `suggest`, `off`, `haiku`, `sonnet`, `reset` |
| `/savings` | opens the savings pane |

Settings for each plugin are listed in its own README, and can be changed in Claude Code's plugin settings.

## How it works

The plugins are Claude Code *mods*: TypeScript hooks modules loaded by the engine (`hooks/register.ts`). They hook these events:

- **read-router**: `tool.run` for `Read` and MCP tools.
- **model-router**: `agent.spawn`.
- **effort-optimizer**: `prompt.submit` and `turn.step`.

Each plugin falls back to normal behavior whenever its helper model fails, is too slow, or is not confident enough.

Every decision is appended to a per-session ledger under `~/.claude/claude-usage-optimizer/<plugin>/ledger/`, which `savings` reads. Nothing leaves your machine except the helper-model calls, which go through your own Claude Code session.

## Repository layout

```
.claude-plugin/marketplace.json   marketplace manifest
plugins/<name>/
  .claude-plugin/plugin.json      plugin manifest and settings (userConfig)
  hooks/hooks.json                points to the hooks module
  hooks/register.ts(x)            the mod itself
  tests/*.test.ts(x)              tests run by `claude plugin test`
docs/REFERENCES.md                prior art that inspired the design
scripts/                          release checks and notes
.github/workflows/release.yml     publishes a release when a tag is pushed
```

## Development

```bash
git clone https://github.com/ntt0601zcoder/claude-usage-optimizer
cd claude-usage-optimizer
claude plugin validate .                  # marketplace manifest
claude plugin validate plugins/read-router
claude plugin test plugins/read-router
```

To try a local change, add the clone as a marketplace (`claude plugin marketplace add .`) and install from it. A plugin installed from a folder is read from that folder, so `/reload-plugins` picks up your edits.

## Releasing

Releases are made by pushing a tag. All plugins share one version.

1. Set the new version in each `plugins/*/.claude-plugin/plugin.json` and in every entry of `.claude-plugin/marketplace.json`.
2. In `CHANGELOG.md`, rename `## [Unreleased]` to `## [X.Y.Z] - YYYY-MM-DD`, add a fresh `## [Unreleased]` above it, and update the links at the bottom.
3. Check, commit, tag and push:

   ```bash
   scripts/check-release.sh X.Y.Z
   git commit -am "Release vX.Y.Z"
   git tag vX.Y.Z
   git push origin main vX.Y.Z
   ```

The [Release workflow](.github/workflows/release.yml) checks again that every version matches the tag, then publishes a GitHub release with that version's changelog section.

## Contributing

Issues and pull requests are welcome. Please run `claude plugin validate` and `claude plugin test` on any plugin you change.

## Changelog

See [CHANGELOG.md](CHANGELOG.md) and the [releases](https://github.com/ntt0601zcoder/claude-usage-optimizer/releases).

## License

[MIT](LICENSE)
