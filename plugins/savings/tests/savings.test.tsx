import type { On } from 'claude-code'
import { expect, test } from 'claude-code/testing'

const NOW = Date.UTC(2026, 11, 18, 12, 0, 0)
const LONG_AGO = NOW - 10 * 24 * 3600 * 1000

const ROOT = '/home/tester/.claude/claude-usage-optimizer'

// The first version's single ledger file and the per-session files that followed are both read.
const LEDGERS: Record<string, string> = {
  [`${ROOT}/read-router/ledger.jsonl`]: JSON.stringify({ at: LONG_AGO, mod: 'read-router', tokensIn: 3000, tokensOut: 1000, helperInput: 4000, helperOutput: 300 }),
  [`${ROOT}/read-router/ledger/s1.jsonl`]: [
    { at: NOW, mod: 'read-router', kind: 'file', tokensIn: 5000, tokensOut: 1000, helperInput: 6000, helperOutput: 500 },
    // A failed hand-off: its helper tokens count, it is no hand-off.
    { at: NOW, mod: 'read-router', kind: 'failed', tokensIn: 0, tokensOut: 0, helperInput: 1000, helperOutput: 0 },
  ]
    .map(r => JSON.stringify(r))
    .join('\n'),
  [`${ROOT}/model-router/ledger/s1.jsonl`]: JSON.stringify({ at: NOW, mod: 'model-router', to: 'haiku', judgeInput: 700, judgeOutput: 50 }),
  [`${ROOT}/model-router/ledger/s2.jsonl`]: JSON.stringify({ at: NOW, mod: 'model-router', to: 'kept', judgeInput: 700, judgeOutput: 50 }),
  // A torn last line is skipped, not fatal.
  [`${ROOT}/effort-optimizer/ledger/s1.jsonl`]: `${JSON.stringify({ at: NOW, mod: 'effort-optimizer', from: 'high', to: 'low', applied: true, judgeInput: 1500, judgeOutput: 40 })}\n{"at":`,
}

const PANE = {
  plugin: 'savings',
  component: 'Pane',
  requestId: 'savings',
  props: {
    title: 'Usage savings',
    isFocused: false,
    bodyColumns: 80,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 30 },
    view: {},
  },
} as const

function engine(on: On, ledgers: Record<string, string>) {
  on('command.register', () => ({ value: { command: 'savings' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('env.get', (_, e) => ({ value: e.name === 'HOME' ? '/home/tester' : undefined }))
  on('clock.now', () => ({ value: NOW }))
  on('fs.list', (_, e) => {
    const dir = `${e.path ?? ''}/`
    const names = Object.keys(ledgers)
      .filter(p => p.startsWith(dir) && !p.slice(dir.length).includes('/'))
      .map(p => p.slice(dir.length))
    if (names.length === 0) throw new Error('ENOENT')

    return { value: names.map(name => ({ name, kind: 'file' as const, size: 1, mtimeMs: NOW, isLink: false })) }
  })
  on('fs.read', (_, e) => {
    const text = ledgers[e.path]
    if (text === undefined) throw new Error('ENOENT')

    return { value: text }
  })
}

const RUN = { command: 'savings', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } } as const

test('the pane sums every ledger, today and in all, on every surface', async ($, on) => {
  engine(on, LEDGERS)
  await $.command.run(RUN)

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })

    const reads = await ui.findAll({ type: 'Text', text: /Read Router/ })
    expect(reads[0]?.text).toContain('~4,000 tokens kept out of context (1 hand-offs')
    expect(reads[1]?.text).toContain('~6,000 tokens kept out of context (2 hand-offs')

    const agents = await ui.find({ type: 'Text', text: /Model Router/ })
    expect(agents?.text).toContain('1 to Haiku, 0 to Sonnet, of 2 sub-agents')

    // Today's helper tokens include the failed hand-off's: 6,000 + 1,000 + 700 + 700 + 1,500.
    const helpers = await ui.findAll({ type: 'Text', text: /Helpers used/ })
    expect(helpers[0]?.text).toContain('9,900 input')
    expect((await ui.find({ type: 'Text', text: /All time \(since/ }))?.text).toContain('since 2026-12-08')

    const turns = await ui.find({ type: 'Text', text: /Effort Optimizer/ })
    expect(turns?.text).toContain('1 of 1 turns lowered')
    expect((await ui.find({ type: 'Text', text: /high → low ×1/ }))?.text).toContain('high → low ×1')
    await ui.unmount()
  }
})

test('with no ledgers yet, the pane says so', async ($, on) => {
  engine(on, {})
  await $.command.run(RUN)

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const kept = await ui.find({ type: 'Text', text: /Read Router/ })
  expect(kept?.text).toContain('~0 tokens kept out of context (0 hand-offs')
  await ui.unmount()
})

test('before any refresh, the pane offers one', async $ => {
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  expect((await ui.find({ type: 'Text', text: /Nothing recorded yet/ }))?.text).toContain('Press Refresh')
  await ui.unmount()
})
