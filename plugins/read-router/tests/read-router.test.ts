import type { ModelCompleteResult, On } from 'claude-code'
import { expect, test } from 'claude-code/testing'

const BIG = Array.from({ length: 2000 }, (_, i) => `const value${i} = ${i} // some code on line ${i + 1}`).join('\n')
const SMALL = 'hello\nworld\n'
// One 40,000-character line, as minified code is.
const MINIFIED = Array.from({ length: 2000 }, (_, i) => `var a${i}=${i};`).join('').padEnd(40_000, ' ')

const NOTES = '**What it is**: generated constants.\n\n**Map**\n- L1-L2000: constants'
const BASE = '/home/tester/.claude/claude-usage-optimizer/read-router'

type Helper = { calls: number; fail?: boolean; prompts: string[] }
type Disk = { files: Record<string, string>; mtime?: number }

// Stands for the engine and the disk beneath the mod.
function engine(on: On, disk: Disk, helper: Helper) {
  const store = new Map<string, unknown>()
  const written: Record<string, string> = {}
  const engineReads = { count: 0 }
  on('store.get', (_, e) => ({ value: store.get(e.key) }))
  on('store.set', (_, e) => {
    store.set(e.key, e.value)

    return { value: undefined }
  })
  on('env.get', (_, e) => ({ value: e.name === 'HOME' ? '/home/tester' : undefined }))
  on('session.id', () => ({ value: 's1' }))
  on('fs.stat', (_, e) => {
    const file = disk.files[e.path]
    const realPath = e.path.startsWith(BASE) || file !== undefined ? e.path : undefined

    return {
      value: file === undefined
        ? { kind: 'other', size: 0, mtimeMs: 0, isLink: false, ...(realPath !== undefined ? { realPath } : {}) }
        : { kind: 'file', size: file.length, mtimeMs: disk.mtime ?? 1, isLink: false, ...(realPath !== undefined ? { realPath } : {}) },
    }
  })
  on('fs.read', (_, e) => {
    const text = disk.files[e.path] ?? written[e.path]
    if (text === undefined) throw new Error('ENOENT')

    return { value: text }
  })
  on('fs.write', (_, e) => {
    written[e.path] = e.text

    return { value: undefined }
  })
  on('fs.list', () => ({ value: [] }))
  on('model.complete', (_, e) => {
    helper.calls += 1
    helper.prompts.push(e.prompt)
    const usage = { input_tokens: 9000, output_tokens: 300, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }
    const value = (
      helper.fail
        ? { isAnswered: false, reason: 'api-error', status: 500, error: 'server_error', usage: { ...usage, input_tokens: 0, output_tokens: 0 } }
        : { isAnswered: true, text: NOTES, usage }
    ) as ModelCompleteResult

    return { value }
  })
  on('ui.status', () => ({ value: undefined }))
  on('clock.now', () => ({ value: 0 }))
  on('tool.run', { tool: 'Read' }, (_, e) => {
    engineReads.count += 1

    return { result: { type: 'text', file: { filePath: e.file_path, content: 'ENGINE READ', numLines: 1, startLine: 1, totalLines: 1 } } }
  })

  return { store, written, engineReads }
}

const newHelper = (fail = false): Helper => ({ calls: 0, fail, prompts: [] })

const textOf = (ran: { content?: readonly unknown[] }) =>
  (ran.content ?? []).map(b => (typeof b === 'object' && b !== null && 'text' in b ? String((b as { text: unknown }).text) : '')).join('')

const RUN = { origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } } as const

test('a big file reaches Claude as notes, and the real Read never runs', async ($, on) => {
  const helper = newHelper()
  const { engineReads } = engine(on, { files: { '/p/big.ts': BIG } }, helper)

  const ran = await $.tool.run({ tool: 'Read', file_path: '/p/big.ts', tool_use_id: 't1' })

  expect(helper.calls).toBe(1)
  expect(engineReads.count).toBe(0)
  expect(textOf(ran)).toContain('[read-router] /p/big.ts: lines 1-2000 of 2000')
  expect(textOf(ran)).toContain('generated constants')
})

test("the Read record carries the notes' header too, not bare notes as file text", async ($, on) => {
  engine(on, { files: { '/p/big.ts': BIG } }, newHelper())

  const ran = await $.tool.run({ tool: 'Read', file_path: '/p/big.ts', tool_use_id: 't1' })

  const file = (ran.result as { file: { content: string; startLine: number; numLines: number } }).file
  expect(file.content).toContain('These are notes, not the file')
  expect(file.startLine).toBe(1)
  expect(file.numLines).toBe(file.content.split('\n').length)
})

test('a small file passes through whole', async ($, on) => {
  const helper = newHelper()
  engine(on, { files: { '/p/small.txt': SMALL } }, helper)

  const ran = await $.tool.run({ tool: 'Read', file_path: '/p/small.txt', tool_use_id: 't2' })

  expect(helper.calls).toBe(0)
  expect(JSON.stringify(ran.result)).toContain('ENGINE READ')
})

test('a short ranged read passes through, so Edit can use it', async ($, on) => {
  const helper = newHelper()
  engine(on, { files: { '/p/big.ts': BIG } }, helper)

  const ran = await $.tool.run({ tool: 'Read', file_path: '/p/big.ts', offset: 100, limit: 50, tool_use_id: 't3' })

  expect(helper.calls).toBe(0)
  expect(JSON.stringify(ran.result)).toContain('ENGINE READ')
})

test('a long range over 400 lines is condensed, with its own line numbers', async ($, on) => {
  const helper = newHelper()
  engine(on, { files: { '/p/big.ts': BIG } }, helper)

  const ran = await $.tool.run({ tool: 'Read', file_path: '/p/big.ts', offset: 1001, limit: 900, tool_use_id: 't3b' })

  expect(helper.calls).toBe(1)
  expect(helper.prompts[0]).toContain('1001\tconst value1000')
  expect(textOf(ran)).toContain('lines 1001-1900 of 2000')
})

test('a one-line minified file is read whole by the helper, in numbered pieces', async ($, on) => {
  const helper = newHelper()
  engine(on, { files: { '/p/app.min.js': MINIFIED } }, helper)

  await $.tool.run({ tool: 'Read', file_path: '/p/app.min.js', tool_use_id: 't4' })

  const sent = helper.prompts.join('\n')
  expect(sent).toContain('1.1\tvar a0=0;')
  expect(sent).toContain('1.50\t')
  // Every character reached the helper: no line was cut.
  expect(sent).toContain('var a1999=1999;')
})

test('reading an unchanged file again reuses the notes, with no new helper call', async ($, on) => {
  const helper = newHelper()
  const disk: Disk = { files: { '/p/big.ts': BIG }, mtime: 5 }
  engine(on, disk, helper)

  await $.tool.run({ tool: 'Read', file_path: '/p/big.ts', tool_use_id: 't5' })
  const again = await $.tool.run({ tool: 'Read', file_path: '/p/big.ts', tool_use_id: 't6' })
  expect(helper.calls).toBe(1)
  expect(textOf(again)).toContain('generated constants')

  disk.mtime = 6 // The file changed: read it anew.
  await $.tool.run({ tool: 'Read', file_path: '/p/big.ts', tool_use_id: 't7' })
  expect(helper.calls).toBe(2)
})

test('when the helper fails, the file is read as usual', async ($, on) => {
  const helper = newHelper(true)
  const { engineReads } = engine(on, { files: { '/p/big.ts': BIG } }, helper)

  const ran = await $.tool.run({ tool: 'Read', file_path: '/p/big.ts', tool_use_id: 't8' })

  expect(helper.calls).toBe(1)
  expect(engineReads.count).toBe(1)
  expect(JSON.stringify(ran.result)).toContain('ENGINE READ')
})

test("two reads at once each add a line to this session's own ledger file", async ($, on) => {
  const { written } = engine(on, { files: { '/p/big.ts': BIG, '/p/other.ts': `${BIG}\n// other` } }, newHelper())

  await Promise.all([
    $.tool.run({ tool: 'Read', file_path: '/p/big.ts', tool_use_id: 'p1' }),
    $.tool.run({ tool: 'Read', file_path: '/p/other.ts', tool_use_id: 'p2' }),
  ])

  const lines = (written[`${BASE}/ledger/s1.jsonl`] ?? '').split('\n').filter(Boolean)
  expect(lines.length).toBe(2)
})

test('/read-router off lets every read through', async ($, on) => {
  const helper = newHelper()
  engine(on, { files: { '/p/big.ts': BIG } }, helper)

  await $.command.run({ command: 'read-router', args: 'off', ...RUN })
  const ran = await $.tool.run({ tool: 'Read', file_path: '/p/big.ts', tool_use_id: 't9' })

  expect(helper.calls).toBe(0)
  expect(JSON.stringify(ran.result)).toContain('ENGINE READ')
})

// Connectors this machine may not have: typed loosely on purpose.
function connector(on: On, tool: string, result: unknown, text: string) {
  on('tool.run', { tool: tool as never }, () => ({ result, text }) as never)
}

test('a big connector result is saved to a file and reaches Claude as notes', async ($, on) => {
  const helper = newHelper()
  const { written } = engine(on, { files: {} }, helper)
  connector(on, 'mcp__docs__fetch', [{ type: 'text', text: BIG }], BIG)

  const ran = await $.tool.run({ tool: 'mcp__docs__fetch', tool_use_id: 'c1' } as never)

  expect(helper.calls).toBe(1)
  expect(textOf(ran)).toContain('mcp__docs__fetch answered 2000 lines')
  expect(written[`${BASE}/results/s1/c1.txt`]).toBe(BIG)
})

test('a connector result with an image reaches Claude as it came', async ($, on) => {
  const helper = newHelper()
  engine(on, { files: {} }, helper)
  connector(on, 'mcp__docs__page', [{ type: 'text', text: BIG }, { type: 'image', data: 'AAAA', mimeType: 'image/png' }], BIG)

  const ran = await $.tool.run({ tool: 'mcp__docs__page', tool_use_id: 'c2' } as never)

  expect(helper.calls).toBe(0)
  expect(ran.content).toBeUndefined()
})

test('browser and design tools are never condensed', async ($, on) => {
  const helper = newHelper()
  engine(on, { files: {} }, helper)
  connector(on, 'mcp__playwright__browser_snapshot', [{ type: 'text', text: BIG }], BIG)
  connector(on, 'mcp__plugin_design_figma__get_design_context', [{ type: 'text', text: BIG }], BIG)

  await $.tool.run({ tool: 'mcp__playwright__browser_snapshot', tool_use_id: 'c3' } as never)
  await $.tool.run({ tool: 'mcp__plugin_design_figma__get_design_context', tool_use_id: 'c4' } as never)

  expect(helper.calls).toBe(0)
})

test('the skipConnectors setting leaves the named tools whole', { options: { skipConnectors: 'gmail, notion' } }, async ($, on) => {
  const helper = newHelper()
  engine(on, { files: {} }, helper)
  connector(on, 'mcp__gmail__read_thread', [{ type: 'text', text: BIG }], BIG)

  await $.tool.run({ tool: 'mcp__gmail__read_thread', tool_use_id: 'c5' } as never)

  expect(helper.calls).toBe(0)
})

test('reading a saved result needs no prompt; any other path is left to the usual check', async ($, on) => {
  engine(on, { files: {} }, newHelper())
  on('tool.check', () => ({ decision: 'ask' }) as never)

  const saved = await $.tool.check({ tool: 'Read', input: { file_path: `${BASE}/results/s1/c1.txt` } } as never)
  const elsewhere = await $.tool.check({ tool: 'Read', input: { file_path: '/home/tester/project/notes.txt' } } as never)
  const lookalike = await $.tool.check({ tool: 'Read', input: { file_path: '/tmp/claude-usage-optimizer/read-router/results/x.txt' } } as never)

  expect(saved.decision).toBe('allow')
  expect(elsewhere.decision).toBe('ask')
  expect(lookalike.decision).toBe('ask')
})
