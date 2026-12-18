// savings: /savings opens a side pane summing the ledgers the other mods of this
// set write: what read-router kept out of Claude's context, which sub-agents
// model-router moved to cheaper models, which turns effort-optimizer ran lower,
// and the tokens their helper models used to do it. Tokens only: no prices.
import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { SavingsPeriod, SavingsSummary } from '../types'

const PANE = 'savings'
const TITLE = 'Usage savings'
const MODS = ['read-router', 'model-router', 'effort-optimizer'] as const

// Change the tag when the summary's fields change: it declines what an earlier version stored.
const summary = atom({ plugin: 'savings', key: 'summary' } as const, null, { shape: 'summary-1' })

type Row = Record<string, unknown>

const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : 0)

const fmt = (n: number) => (n >= 10_000 ? `${Math.round(n / 1000)}k` : n.toLocaleString('en-US'))

function emptyPeriod(): SavingsPeriod {
  return {
    readHandoffs: 0,
    readTokensIn: 0,
    readTokensOut: 0,
    agentsJudged: 0,
    agentsToHaiku: 0,
    agentsToSonnet: 0,
    turnsJudged: 0,
    turnsLowered: 0,
    turnsRaised: 0,
    lowerings: {},
    helperInput: 0,
    helperOutput: 0,
  }
}

const LEVELS = ['low', 'medium', 'high', 'xhigh', 'max']

// Adds one ledger row to a period.
function add(p: SavingsPeriod, row: Row) {
  if (row.mod === 'read-router') {
    // A failed hand-off saved nothing, but its helper tokens were spent.
    if (row.kind !== 'failed') p.readHandoffs += 1
    p.readTokensIn += num(row.tokensIn)
    p.readTokensOut += num(row.tokensOut)
    p.helperInput += num(row.helperInput)
    p.helperOutput += num(row.helperOutput)
  } else if (row.mod === 'model-router') {
    p.agentsJudged += 1
    if (row.to === 'haiku') p.agentsToHaiku += 1
    if (row.to === 'sonnet') p.agentsToSonnet += 1
    p.helperInput += num(row.judgeInput)
    p.helperOutput += num(row.judgeOutput)
  } else if (row.mod === 'effort-optimizer') {
    p.turnsJudged += 1
    const from = LEVELS.indexOf(String(row.from))
    const to = LEVELS.indexOf(String(row.to))
    if (row.applied === true && from !== -1 && to !== -1 && to < from) {
      p.turnsLowered += 1
      const key = `${String(row.from)} → ${String(row.to)}`
      p.lowerings[key] = (p.lowerings[key] ?? 0) + 1
    }
    if (row.applied === true && to > from && from !== -1) p.turnsRaised += 1
    p.helperInput += num(row.judgeInput)
    p.helperOutput += num(row.judgeOutput)
  }
}

// Every ledger file a mod wrote: one per session under `ledger/`, and the single
// `ledger.jsonl` of the mods' first version.
async function ledgerFiles($: EngineInterface, root: string, mod: string) {
  const files = [`${root}/${mod}/ledger.jsonl`]
  try {
    for (const entry of await $.fs.list(`${root}/${mod}/ledger`)) {
      if (entry.kind === 'file' && entry.name.endsWith('.jsonl')) files.push(`${root}/${mod}/ledger/${entry.name}`)
    }
  } catch {
    // No per-session ledgers yet.
  }

  return files
}

// Reads every ledger and sums it, for today (local midnight on) and in all.
async function summarize($: EngineInterface): Promise<SavingsSummary> {
  const set = ((await $.env.get('CLAUDE_CONFIG_DIR')) ?? '').trim()
  const home = ((await $.env.get('HOME')) ?? (await $.env.get('USERPROFILE')) ?? '').trim()
  const root = `${set !== '' ? set : `${home}/.claude`}/claude-usage-optimizer`
  const now = await $.clock.now()
  const midnight = new Date(now)
  midnight.setHours(0, 0, 0, 0)
  const startOfToday = midnight.getTime()

  const today = emptyPeriod()
  const all = emptyPeriod()
  let since: number | null = null

  const texts: string[] = []
  for (const mod of MODS) {
    for (const file of await ledgerFiles($, root, mod)) {
      try {
        texts.push(await $.fs.read(file))
      } catch {
        // That file is gone or was never written.
      }
    }
  }

  for (const text of texts) {
    for (const line of text.split('\n')) {
      if (line.trim() === '') continue
      let row: Row
      try {
        row = JSON.parse(line) as Row
      } catch {
        continue
      }
      const at = num(row.at)
      add(all, row)
      if (at >= startOfToday) add(today, row)
      if (at > 0 && (since === null || at < since)) since = at
    }
  }

  return { today, all, since, updatedAt: now }
}

async function refresh($: EngineInterface) {
  const next = await summarize($)
  await update($, summary, () => next)
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'savings', description: 'Show what the usage mods saved, today and in all' })

    return next(e)
  })

  on('command.run', { command: 'savings' }, async $ => {
    await refresh($)
    const { isPlaced } = await $.ui.open({ id: PANE, title: TITLE })
    if (isPlaced) return { text: 'Savings pane opened.' }

    // No surface here draws panes: answer in text instead.
    const s = await read($, summary)
    if (s === null) return { text: 'Nothing recorded yet.' }
    const t = s.all

    return {
      text: [
        `All time: Read Router kept ~${fmt(t.readTokensIn - t.readTokensOut)} tokens out of Claude's context in ${t.readHandoffs} hand-offs.`,
        `Model Router moved ${t.agentsToHaiku} sub-agents to Haiku and ${t.agentsToSonnet} to Sonnet of ${t.agentsJudged}.`,
        `Effort Optimizer lowered ${t.turnsLowered} of ${t.turnsJudged} turns.`,
        `Helper models used ${fmt(t.helperInput)} input and ${fmt(t.helperOutput)} output tokens.`,
      ].join('\n'),
    }
  })

  // Keeps the figures fresh after each main turn, when another mod may have written.
  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    if (e.agentId === undefined) {
      try {
        await refresh($)
      } catch {
        // A stale pane is no harm.
      }
    }

    return done
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    const s = await read($, summary)

    const section = (label: string, p: SavingsPeriod) => {
      const kept = p.readTokensIn - p.readTokensOut
      const lowerings = Object.entries(p.lowerings)
        .sort((a, b) => b[1] - a[1])
        .map(([k, n]) => `${k} ×${n}`)
        .join(', ')

      return (
        <Box flexDirection="column" marginBottom={1}>
          <Text bold>{label}</Text>
          <Text>
            Read Router: ~{fmt(kept)} tokens kept out of context ({p.readHandoffs} hand-offs, {fmt(p.readTokensIn)} → {fmt(p.readTokensOut)})
          </Text>
          <Text>
            Model Router: {p.agentsToHaiku} to Haiku, {p.agentsToSonnet} to Sonnet, of {p.agentsJudged} sub-agents
          </Text>
          <Text>
            Effort Optimizer: {p.turnsLowered} of {p.turnsJudged} turns lowered{p.turnsRaised > 0 ? `, ${p.turnsRaised} raised` : ''}
          </Text>
          {lowerings !== '' && <Text dimColor>  {lowerings}</Text>}
          <Text dimColor>
            Helpers used {fmt(p.helperInput)} input, {fmt(p.helperOutput)} output tokens
          </Text>
        </Box>
      )
    }

    return (
      <Box flexDirection="column">
        {s === null ? (
          <Text dimColor>Nothing recorded yet. Press Refresh after the mods have run.</Text>
        ) : (
          <Box flexDirection="column">
            {section('Today', s.today)}
            {section(s.since === null ? 'All time' : `All time (since ${new Date(s.since).toISOString().slice(0, 10)})`, s.all)}
            <Text dimColor>
              Read Router counts each text once; without it the text would be sent again with every later message, so the real saving is larger.
            </Text>
          </Box>
        )}
        <Box marginTop={1}>
          <Button key="refresh" label="Refresh" onPress={() => refresh($)} />
        </Box>
      </Box>
    )
  })
}
