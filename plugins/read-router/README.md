# read-router

Keeps large text out of Claude's context. When Claude reads a large text file, or gets a large result from an MCP connector, a cheaper helper model (Haiku, or Sonnet if you choose) reads it first and writes notes:

- a short description;
- a map by line number;
- the key items;
- anything worth noting.

Claude gets those notes plus the path to the full text. The long text never enters the conversation, so it is not re-sent with every later message.

## Install

```bash
/plugin marketplace add ntt0601zcoder/claude-usage-optimizer
/plugin install read-router@claude-usage-optimizer
```

## When it steps aside

- Files under the threshold, images, PDFs, notebooks, binary files, and files over about 3.5 MB.
- `Read` calls with a `limit` of 400 lines or less. Claude needs the exact text then, for example to `Edit`.
- `Read` calls with `allow_large: true` or `pages`.
- Sub-agents, unless `inSubagents` is on.
- Connectors whose output Claude needs verbatim:
  - the app's own servers;
  - browsers and Playwright;
  - terminals, artifacts, Figma and simulators;
  - screenshots, and any result that contains an image.
- The helper fails or times out: the read happens as usual.

## Details

- **Full results:** a connector's full result is saved to `~/.claude/claude-usage-optimizer/read-router/results/<session>/<tool_use_id>.txt`.
  - Claude can read these files by range without a permission prompt. This holds only for files truly inside that folder.
  - Files older than 7 days are removed when a session starts.
- **Unchanged files:** re-reading an unchanged file reuses its notes, with no new helper call.
- **Very long lines:** minified code or one-line JSON is split into numbered pieces (`12.1`, `12.2`, …), so the helper sees every character.
- **Ledger:** each hand-off adds a line to `~/.claude/claude-usage-optimizer/read-router/ledger/<session>.jsonl`, for the `savings` plugin.

## Command

`/read-router` shows the status and the tokens saved. Options:

| Option | Effect |
|---|---|
| `on` | Turn the plugin on |
| `off` | Turn the plugin off |
| `full` | Send the next large result verbatim |
| `haiku` | Use Haiku as the helper |
| `sonnet` | Use Sonnet as the helper |
| `reset` | Clear the counts |

## Settings

| Setting | Default | Meaning |
|---|---|---|
| `helperModel` | `haiku` | The model that reads first: `haiku` or `sonnet` |
| `minTokens` | `3000` | Files under about this many tokens reach Claude whole |
| `minConnectorTokens` | `5000` | MCP results under about this many tokens reach Claude whole |
| `routeConnectors` | `true` | Also condense large MCP results |
| `skipConnectors` | `""` | Comma-separated parts of MCP tool names to always pass verbatim |
| `inSubagents` | `false` | Condense reads made by sub-agents too |

## Test

```bash
claude plugin validate plugins/read-router
claude plugin test plugins/read-router
```
