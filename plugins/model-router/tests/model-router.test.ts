import type { AgentSpawnInput, ModelCompleteResult, On } from 'claude-code'
import { expect, test } from 'claude-code/testing'

type Seen = { judgeCalls: number; spawnedWith: (string | undefined)[]; written: Record<string, string> }

// Stands for the engine beneath the mod; the judge answers `verdict`, or fails when null.
function engine(on: On, verdict: string | null) {
  const seen: Seen = { judgeCalls: 0, spawnedWith: [], written: {} }
  const store = new Map<string, unknown>()
  on('store.get', (_, e) => ({ value: store.get(e.key) }))
  on('store.set', (_, e) => {
    store.set(e.key, e.value)

    return { value: undefined }
  })
  on('env.get', (_, e) => ({ value: e.name === 'HOME' ? '/home/tester' : undefined }))
  on('session.id', () => ({ value: 's1' }))
  on('fs.read', (_, e) => {
    const text = seen.written[e.path]
    if (text === undefined) throw new Error('ENOENT')

    return { value: text }
  })
  on('fs.write', (_, e) => {
    seen.written[e.path] = e.text

    return { value: undefined }
  })
  on('clock.now', () => ({ value: 0 }))
  on('ui.status', () => ({ value: undefined }))
  on('model.complete', () => {
    seen.judgeCalls += 1
    const usage = { input_tokens: 400, output_tokens: 30, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }
    const value = (
      verdict === null
        ? { isAnswered: false, reason: 'api-error', status: 529, error: 'overloaded', usage: { ...usage, input_tokens: 0, output_tokens: 0 } }
        : { isAnswered: true, text: verdict, usage }
    ) as ModelCompleteResult

    return { value }
  })
  on('agent.spawn', (_, e) => {
    seen.spawnedWith.push(e.model)

    return { model: e.model ?? 'claude-opus-5-5', agentId: 'a1' }
  })

  return seen
}

const SPAWN = {
  tool_use_id: 't1',
  prompt: 'Find every file under src/ that imports lodash and list their paths.',
  description: 'Find lodash imports',
  subagentType: 'general-purpose',
  provider: { plugin: 'engine', tier: 'core' },
  parentModel: 'claude-opus-5-5',
  background: false,
  fork: false,
} as unknown as AgentSpawnInput

test('a simple job moves to Haiku', async ($, on) => {
  const seen = engine(on, '{"tier":"fast","confidence":0.9,"reason":"plain search"}')

  const r = await $.agent.spawn(SPAWN)

  expect(seen.judgeCalls).toBe(1)
  expect(seen.spawnedWith).toEqual(['haiku'])
  expect(r.model).toBe('haiku')
})

test('an everyday job moves to Sonnet', async ($, on) => {
  const seen = engine(on, '{"tier":"balanced","confidence":0.8,"reason":"write tests"}')

  await $.agent.spawn(SPAWN)

  expect(seen.spawnedWith).toEqual(['sonnet'])
})

test('a hard job stays on the main model', async ($, on) => {
  const seen = engine(on, '{"tier":"deep","confidence":0.9,"reason":"unknown bug"}')

  await $.agent.spawn(SPAWN)

  expect(seen.spawnedWith).toEqual([undefined])
})

test('a judge that is not sure enough changes nothing', async ($, on) => {
  const seen = engine(on, '{"tier":"fast","confidence":0.3,"reason":"maybe"}')

  await $.agent.spawn(SPAWN)

  expect(seen.spawnedWith).toEqual([undefined])
})

test('a main model that is already Haiku is not judged at all', async ($, on) => {
  const seen = engine(on, '{"tier":"balanced","confidence":0.95,"reason":"ordinary"}')

  await $.agent.spawn({ ...SPAWN, parentModel: 'claude-haiku-5-5' })

  expect(seen.judgeCalls).toBe(0)
  expect(seen.spawnedWith).toEqual([undefined])
})

test('a pick no cheaper than the main model changes nothing', async ($, on) => {
  const seen = engine(on, '{"tier":"balanced","confidence":0.95,"reason":"ordinary"}')

  // The judge says Sonnet, and the main model is Sonnet already.
  await $.agent.spawn({ ...SPAWN, parentModel: 'claude-sonnet-5-5' })

  expect(seen.judgeCalls).toBe(1)
  expect(seen.spawnedWith).toEqual([undefined])
})

test("two spawns at once each add a line to this session's own ledger file", async ($, on) => {
  const seen = engine(on, '{"tier":"fast","confidence":0.9,"reason":"plain search"}')

  await Promise.all([$.agent.spawn(SPAWN), $.agent.spawn({ ...SPAWN, tool_use_id: 't2' })])

  const lines = (seen.written['/home/tester/.claude/claude-usage-optimizer/model-router/ledger/s1.jsonl'] ?? '').split('\n').filter(Boolean)
  expect(lines.length).toBe(2)
})

test('a model the call names, a fork, or another agent type is left alone', async ($, on) => {
  const seen = engine(on, '{"tier":"fast","confidence":0.9,"reason":"plain search"}')

  await $.agent.spawn({ ...SPAWN, model: 'opus' })
  await $.agent.spawn({ ...SPAWN, fork: true })
  await $.agent.spawn({ ...SPAWN, subagentType: 'Explore' })

  expect(seen.judgeCalls).toBe(0)
  expect(seen.spawnedWith).toEqual(['opus', undefined, undefined])
})

test('when the judge fails, the agent starts unchanged', async ($, on) => {
  const seen = engine(on, null)

  await $.agent.spawn(SPAWN)

  expect(seen.judgeCalls).toBe(1)
  expect(seen.spawnedWith).toEqual([undefined])
})

test('/model-router off stops all routing', async ($, on) => {
  const seen = engine(on, '{"tier":"fast","confidence":0.9,"reason":"plain search"}')

  await $.command.run({ command: 'model-router', args: 'off', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } })
  await $.agent.spawn(SPAWN)

  expect(seen.judgeCalls).toBe(0)
  expect(seen.spawnedWith).toEqual([undefined])
})
