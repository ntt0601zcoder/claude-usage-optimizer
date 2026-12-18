# savings

Type `/savings` to open a side pane showing what the plugins in this marketplace did, **today** and **in all**:

- **Read Router**: tokens kept out of Claude's context (original text → notes) and the number of hand-offs to the helper.
- **Model Router**: sub-agents moved to Haiku or Sonnet, out of all that were judged.
- **Effort Optimizer**: turns run at a lower effort, with each kind of change (for example `high → low ×3`).
- **Helpers**: tokens the helper models (the reader and the judges) used, to weigh against what was saved.

The pane refreshes after every turn, and the **Refresh** button updates it at once. Figures are in tokens only, not money.

## Install

```bash
/plugin marketplace add ntt0601zcoder/claude-usage-optimizer
/plugin install savings@claude-usage-optimizer
```

## Details

- **Source:** the figures come from the ledgers the other three plugins write, `~/.claude/claude-usage-optimizer/<plugin>/ledger/<session>.jsonl`, plus the single `ledger.jsonl` of their first version.
- **Real savings are larger:** Read Router's figure counts each text once. Without the plugin, that text would be sent again with every later message.
- **Surfaces without a side pane:** there, `/savings` answers with a few lines of text.

## Test

```bash
claude plugin validate plugins/savings
claude plugin test plugins/savings
```
