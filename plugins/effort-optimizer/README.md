# effort-optimizer

Each time you send a message, a cheap judge reads it and picks the effort this turn needs. The judge is Haiku by default. It also reads Claude's last reply, so it understands short messages such as "ok" or "go ahead".

| Level | Examples |
|---|---|
| `low` | thanks, yes/no, a quick question, approving an easy step, a one-line fix, running a known command |
| `medium` | everyday work with a clear ask: a small feature, a simple bug fix, explaining code |
| `high` | multi-step work, debugging an unknown cause, reviews, multi-file plans |
| `xhigh` | architecture, subtle concurrency or security bugs, hard algorithms |
| `max` | the hardest reasoning, where mistakes are costly and hard to spot |

Every model request in that turn runs at the chosen level. **Your effort setting is never changed:** the level applies to this turn only, and the next turn is judged again.

By default the plugin only **lowers** effort, so it can only save. Turn on `allowRaise` to let hard work run above your setting, which costs more.

## Install

```bash
/plugin marketplace add ntt0601zcoder/claude-usage-optimizer
/plugin install effort-optimizer@claude-usage-optimizer
```

## When it steps aside

- Messages you did not type, such as notifications, messages from other sessions and plugins, and slash commands.
- A message you type into a running turn is not judged on its own. The rest of that turn goes back to your own level.
- Sub-agents, which model-router handles.
- Models without effort levels, or effort set as a number.
- The judge is not confident enough (below `minConfidence`), fails, or takes longer than `maxWaitMs`. The default wait is 3 s, capped at 8 s. Judging starts the moment you send, so it rarely delays the turn.

Each judged turn adds a line to `~/.claude/claude-usage-optimizer/effort-optimizer/ledger/<session>.jsonl`, for the `savings` plugin.

## Command

`/effort-optimizer` shows the status and the last 5 turns. Options:

| Option | Effect |
|---|---|
| `auto` | Apply the judge's level (the default) |
| `suggest` | Only show the suggestion in the status line |
| `off` | Turn the plugin off |
| `haiku` | Use Haiku as the judge |
| `sonnet` | Use Sonnet as the judge |
| `reset` | Clear the counts |

## Settings

| Setting | Default | Meaning |
|---|---|---|
| `judgeModel` | `haiku` | The judge: `haiku` or `sonnet` |
| `minLevel` | `low` | The lowest level ever picked |
| `allowRaise` | `false` | Let a hard prompt run above your setting |
| `minConfidence` | `0.6` | How sure (0 to 1) the judge must be |
| `maxWaitMs` | `3000` | How long the turn waits for the judge (at most 8000) |

## Test

```bash
claude plugin validate plugins/effort-optimizer
claude plugin test plugins/effort-optimizer
```
