# References

These projects shaped the ideas in this repository. All code here was written from scratch.

## usage-mods (MIT)

A marketplace of five mods built as hooks modules (`register.tsx`):

- **read-router** condenses large reads with these limits:
  - files over about 2,000 tokens;
  - connector results over about 16,000 characters;
  - ranged reads under 100 lines stay whole, so Edit still works;
  - text is cut into chunks of 120k characters, at most 8 chunks;
  - tools of the app, the browser and other mods are skipped.
- **subagent-router**:
  - a judge model (Sonnet by default, or Haiku at about 1/20 the cost) picks fast, balanced or deep;
  - it needs a confidence of 0.3 to raise a model and 0.6 to lower one;
  - after an 8 s timeout the agent runs unchanged.
- **effort-optimizer**: Haiku reads the prompt and the previous reply, then shows a Switch/Keep dialog that runs the real `/effort` command.
- **mods**: a pane to enable or disable mods through `claude plugin enable/disable`.
- **savings**: reads a log at `~/.claude/usage-mods/savings.jsonl`.

## Community plugins in the Anthropic Directory (descriptions only)

- **Frugal**:
  - a router that sends each sub-task to the cheapest setup likely to succeed, and escalates only after a verified failure;
  - it ships builder, extractor, mechanic, sage and scout agents;
  - it adds UserPromptSubmit, PreToolUse and SubagentStop hooks.
- **Effort Optimizer**: a skill that sets effort by real risk. It is fast on mechanical, reversible steps, and slow with verification on auth, security and production.
- **Wave Planning**: a `model-routing` skill for sub-agents run in parallel waves.
- **token-usage**: attributes tokens to commands, skills, agents and models, with an MCP server and Stop/SubagentStop hooks.
