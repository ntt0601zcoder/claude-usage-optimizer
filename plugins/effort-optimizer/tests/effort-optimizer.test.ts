import type { Engine } from 'claude-code/testing'
import type { ModelCompleteResult, On, TurnStepInput } from 'claude-code'
import { expect, test } from 'claude-code/testing'

type Seen = { judgeCalls: number; efforts: (TurnStepInput['effort'] | undefined)[]; written: Record<string, string> }

// Stands for the engine beneath the mod; the judge answers `verdict`, or fails when null.
// With `dropPrompts`, the engine (or a hook beneath) drops every prompt.
function engine(on: On, verdict: string | null, dropPrompts = false) {
  const seen: Seen = { judgeCalls: 0, efforts: [], written: {} }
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
  // The judge always answers before the wait runs out.
  on('clock.sleep', () => new Promise<never>(() => {}))
  on('ui.status', () => ({ value: undefined }))
  on('session.messages', () => ({ value: [{ role: 'assistant', text: 'Shall I rename the variable?', toolUses: [] }] }) as never)
  on('model.complete', () => {
    seen.judgeCalls += 1
    const usage = { input_tokens: 300, output_tokens: 20, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }
    const value = (
      verdict === null
        ? { isAnswered: false, reason: 'api-error', status: 529, error: 'overloaded', usage: { ...usage, input_tokens: 0, output_tokens: 0 } }
        : { isAnswered: true, text: verdict, usage }
    ) as ModelCompleteResult

    return { value }
  })
  on('prompt.submit', (_, e) => (dropPrompts ? { drop: 'held back' } : { text: e.text }) as never)
  on('turn.step', async function* (_, e) {
    seen.efforts.push(e.effort)

    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [] } as never
  })
  on('turn.complete', () => ({ text: '' }) as never)

  return seen
}

// `turnId` set: typed into that running turn.
async function submit($: Engine, text: string, turnId?: string) {
  await $.prompt.submit({ text, wait: false, origin: { kind: 'composer' }, ...(turnId ? { turnId } : {}) } as never)
}

async function step($: Engine, index: number, effort: TurnStepInput['effort'], agentId?: string, turnId = 'turn-1') {
  const stream = $.turn.step({ turnId, index, model: 'claude-opus-5-5', effort, messageCount: 3, ...(agentId ? { agentId } : {}) })
  for await (const _ of stream) {
    // Drain the stream.
  }
}

async function complete($: Engine, turnId: string) {
  await $.turn.complete({ turnId, reason: 'interrupted' } as never)
}

const LOW = '{"level":"low","confidence":0.9,"reason":"yes to a rename"}'

test('an easy prompt runs the whole turn at a lower effort', async ($, on) => {
  const seen = engine(on, LOW)

  await submit($, 'yes, rename it')
  await step($, 0, 'high')
  await step($, 1, 'high')

  expect(seen.judgeCalls).toBe(1)
  expect(seen.efforts).toEqual(['low', 'low'])
})

test('a prompt that needs your level keeps it', async ($, on) => {
  const seen = engine(on, '{"level":"high","confidence":0.9,"reason":"multi-file change"}')

  await submit($, 'implement the savings mod')
  await step($, 0, 'high')

  expect(seen.efforts).toEqual(['high'])
})

test('a hard prompt is not raised unless raising is allowed', async ($, on) => {
  const seen = engine(on, '{"level":"xhigh","confidence":0.9,"reason":"race condition"}')

  await submit($, 'find the race condition')
  await step($, 0, 'high')

  expect(seen.efforts).toEqual(['high'])
})

test('with raising allowed, a hard prompt goes up', { options: { allowRaise: true } }, async ($, on) => {
  const seen = engine(on, '{"level":"xhigh","confidence":0.9,"reason":"race condition"}')

  await submit($, 'find the race condition')
  await step($, 0, 'high')

  expect(seen.efforts).toEqual(['xhigh'])
})

test('the lowest level setting is a floor', { options: { minLevel: 'medium' } }, async ($, on) => {
  const seen = engine(on, LOW)

  await submit($, 'yes, rename it')
  await step($, 0, 'high')

  expect(seen.efforts).toEqual(['medium'])
})

test('suggest mode leaves the level alone', async ($, on) => {
  const seen = engine(on, LOW)

  await $.command.run({ command: 'effort-optimizer', args: 'suggest', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } })
  await submit($, 'yes, rename it')
  await step($, 0, 'high')

  expect(seen.judgeCalls).toBe(1)
  expect(seen.efforts).toEqual(['high'])
})

test("a sub-agent's requests are left alone", async ($, on) => {
  const seen = engine(on, LOW)

  await submit($, 'yes, rename it')
  await step($, 0, 'high', 'agent-1')

  expect(seen.efforts).toEqual(['high'])
})

test('when the judge fails, the turn runs at your level', async ($, on) => {
  const seen = engine(on, null)

  await submit($, 'yes, rename it')
  await step($, 0, 'high')

  expect(seen.judgeCalls).toBe(1)
  expect(seen.efforts).toEqual(['high'])
})

test('a message typed into the running turn puts the rest of it back at your level', async ($, on) => {
  const seen = engine(on, LOW)

  await submit($, 'yes, rename it')
  await step($, 0, 'high')
  await submit($, 'wait, this is a subtle race, think hard', 'turn-1')
  await step($, 1, 'high')

  expect(seen.judgeCalls).toBe(1) // The steering message is not judged on its own.
  expect(seen.efforts).toEqual(['low', 'high'])
})

test('a verdict whose turn ended before its first request does not reach the next turn', async ($, on) => {
  const seen = engine(on, LOW)

  await submit($, 'yes, rename it')
  await complete($, 'turn-1') // Interrupted before any request was sent.
  await step($, 0, 'high', undefined, 'turn-2') // A later turn no prompt of the person started.

  expect(seen.efforts).toEqual(['high'])
})

test('a dropped prompt leaves no verdict behind', async ($, on) => {
  const seen = engine(on, LOW, true)

  await submit($, 'yes, rename it')
  await step($, 0, 'high', undefined, 'turn-9')

  expect(seen.efforts).toEqual(['high'])
})

test("each judged turn adds a line to this session's own ledger file", async ($, on) => {
  const seen = engine(on, LOW)

  await submit($, 'yes, rename it')
  await step($, 0, 'high')

  const lines = (seen.written['/home/tester/.claude/claude-usage-optimizer/effort-optimizer/ledger/s1.jsonl'] ?? '').split('\n').filter(Boolean)
  expect(lines.length).toBe(1)
})
