# model-router

Before a sub-agent starts, a cheap judge reads its task and rates it. The judge is Haiku by default, or Sonnet if you choose.

| Tier | Examples | Runs on |
|---|---|---|
| `fast` | find files, grep, read and report, summarize a page, look something up | Haiku |
| `balanced` | a well-defined change, writing tests, fixing a bug with a known cause | Sonnet |
| `deep` | design, debugging an unknown cause, security, large refactors | the main model, unchanged |

The chat's own model is never changed. A job only moves to a model cheaper than the main model, never to a costlier one.

## Install

```bash
/plugin marketplace add ntt0601zcoder/claude-usage-optimizer
/plugin install model-router@claude-usage-optimizer
```

## When it steps aside

- The sub-agent call already names a `model`, chosen by Claude or by you.
- Forks, teammates, and agents started by a workflow.
- Agent types not listed in `agentTypes`. By default that list holds only `general-purpose` and `claude`; types such as Explore usually have a model of their own.
- The main model is already Haiku.
- The judge is not confident enough (below `minConfidence`), fails, or exceeds `timeoutMs`.

Each decision adds a line to `~/.claude/claude-usage-optimizer/model-router/ledger/<session>.jsonl`, for the `savings` plugin.

## Command

`/model-router` shows the status, how many jobs were moved, and the last 5 decisions. Options:

| Option | Effect |
|---|---|
| `on` | Turn routing on |
| `off` | Turn routing off |
| `haiku` | Use Haiku as the judge |
| `sonnet` | Use Sonnet as the judge |
| `reset` | Clear the counts |

## Settings

| Setting | Default | Meaning |
|---|---|---|
| `judgeModel` | `haiku` | The judge: `haiku` or `sonnet` |
| `minConfidence` | `0.6` | How sure (0 to 1) the judge must be before a job moves |
| `agentTypes` | `general-purpose,claude` | Sub-agent types the router may move |
| `timeoutMs` | `8000` | Past this, the sub-agent starts on the model it would have had |

## Test

```bash
claude plugin validate plugins/model-router
claude plugin test plugins/model-router
```
