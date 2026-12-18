// effort-optimizer: a cheap judge reads each prompt the person sends (with Claude's
// last reply for context) and picks the effort the turn needs. The turn's model
// requests then run at that level. The person's own effort setting never changes:
// the level is set per request, for this turn alone.
import type { EngineInterface, Register } from 'claude-code'

type Level = 'low' | 'medium' | 'high' | 'xhigh' | 'max'
type Judge = 'haiku' | 'sonnet'
type Mode = 'auto' | 'suggest' | 'off'

type Verdict = { level: Level; confidence: number; reason: string }
type Judged = { verdict: Verdict; input: number; output: number } | null

type Pending = { promise: Promise<Judged>; prompt: string; createdAt: number; turnId?: string; isDone: boolean }

type Pick = { at: number; prompt: string; from: Level; to: Level; applied: boolean; confidence: number; reason: string }

type Totals = { judged: number; lowered: number; raised: number; kept: number; judgeInput: number; judgeOutput: number }

const EMPTY: Totals = { judged: 0, lowered: 0, raised: 0, kept: 0, judgeInput: 0, judgeOutput: 0 }

const LEVELS: readonly Level[] = ['low', 'medium', 'high', 'xhigh', 'max']

const PROMPT_CHARS = 3_000
const REPLY_CHARS = 1_500
const PICKS_KEPT = 30

const JUDGE_SYSTEM = [
  "You set how hard an AI coding assistant should think on its next turn, from the user's message and the assistant's previous reply.",
  '"low": chit-chat, thanks, yes/no, a quick factual answer, "continue" on an easy mechanical step, a one-line or formatting change, running a given command.',
  '"medium": routine work with a clear spec: a small feature, a simple fix, explaining code, a short write-up, a straightforward refactor.',
  '"high": multi-step implementation, debugging with an unclear cause, reviewing changes, planning work across several files.',
  '"xhigh": hard problems: architecture, subtle concurrency or security issues, tricky algorithms, a fix that failed before.',
  '"max": the hardest reasoning, where a wrong answer is costly and hard to notice.',
  'A short message like "ok", "go on" or "do it" takes the level of the work it approves, which the previous reply shows.',
  'When unsure, choose the higher level and a lower confidence.',
  'Answer only with JSON: {"level": "low" | "medium" | "high" | "xhigh" | "max", "confidence": 0 to 1, "reason": "at most 12 words"}.',
].join('\n')

const VERDICT_SCHEMA = {
  type: 'object',
  properties: {
    level: { type: 'string', enum: [...LEVELS] },
    confidence: { type: 'number' },
    reason: { type: 'string' },
  },
  required: ['level', 'confidence', 'reason'],
  additionalProperties: false,
}

// Module variables start over on a reload.
// The prompt being judged, until its turn's first request takes the verdict.
let pending: Pending | null = null
// The level picked on a turn's first request, kept for the rest of that turn.
let applied: { turnId: string; level: Level } | null = null
// Ledger and totals writes of this process run one after another.
let writes: Promise<unknown> = Promise.resolve()

// A verdict no turn took within this long belongs to no turn.
const PENDING_STALE_MS = 60_000
// A hook's wait counts against its budget: never wait longer than this.
const MAX_WAIT_CAP_MS = 8_000

const isLevel = (value: unknown): value is Level => typeof value === 'string' && (LEVELS as readonly string[]).includes(value)

const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)} …[cut]` : text)

function parseVerdict(text: string): Verdict | null {
  try {
    const start = text.indexOf('{')
    const end = text.lastIndexOf('}')
    if (start === -1 || end <= start) return null
    const raw = JSON.parse(text.slice(start, end + 1)) as Partial<Verdict>
    if (!isLevel(raw.level)) return null
    const confidence = typeof raw.confidence === 'number' && Number.isFinite(raw.confidence) ? Math.min(1, Math.max(0, raw.confidence)) : 0

    return { level: raw.level, confidence, reason: typeof raw.reason === 'string' ? raw.reason.slice(0, 120) : '' }
  } catch {
    return null
  }
}

async function settings($: EngineInterface, defaultJudge: Judge) {
  const stored = await $.store.get('mode')
  const mode: Mode = stored === 'suggest' || stored === 'off' ? stored : 'auto'
  const judge = ((await $.store.get('judge')) as Judge | undefined) ?? defaultJudge

  return { mode, judge }
}

async function lastReply($: EngineInterface) {
  try {
    const rows = await $.session.messages({ last: 8 })
    if (!Array.isArray(rows)) return ''
    for (let i = rows.length - 1; i >= 0; i -= 1) {
      const row = rows[i]
      if (row !== undefined && row.role === 'assistant' && row.text.trim() !== '') return row.text
    }
  } catch {
    // No history to read: judge the prompt alone.
  }

  return ''
}

async function judgePrompt($: EngineInterface, judge: Judge, prompt: string, timeoutMs: number): Promise<Judged> {
  try {
    const reply = await lastReply($)
    const r = await $.model.complete({
      model: judge,
      system: JUDGE_SYSTEM,
      prompt: `${reply === '' ? '' : `Previous assistant reply:\n${cut(reply, REPLY_CHARS)}\n\n`}User message:\n${cut(prompt, PROMPT_CHARS)}`,
      schema: VERDICT_SCHEMA,
      maxTokens: 200,
      timeoutMs,
    })
    if (!r.isAnswered) return null
    const verdict = parseVerdict(r.text)

    return verdict === null ? null : { verdict, input: r.usage.input_tokens, output: r.usage.output_tokens }
  } catch {
    return null
  }
}

async function ledgerPath($: EngineInterface) {
  const set = ((await $.env.get('CLAUDE_CONFIG_DIR')) ?? '').trim()
  const home = ((await $.env.get('HOME')) ?? (await $.env.get('USERPROFILE')) ?? '').trim()
  let sid = 'session'
  try {
    sid = await $.session.id()
  } catch {
    // One file for every session that cannot name itself.
  }

  return `${set !== '' ? set : `${home}/.claude`}/claude-usage-optimizer/effort-optimizer/ledger/${sid}.jsonl`
}

async function remember($: EngineInterface, pick: Pick, judgeInput: number, judgeOutput: number) {
  const run = writes.then(() => rememberNow($, pick, judgeInput, judgeOutput))
  writes = run.catch(() => undefined)
  await run
}

async function rememberNow($: EngineInterface, pick: Pick, judgeInput: number, judgeOutput: number) {
  const t = ((await $.store.get('totals')) as Totals | undefined) ?? EMPTY
  const lower = LEVELS.indexOf(pick.to) < LEVELS.indexOf(pick.from)
  const higher = LEVELS.indexOf(pick.to) > LEVELS.indexOf(pick.from)
  const sum: Totals = {
    judged: t.judged + 1,
    lowered: t.lowered + (pick.applied && lower ? 1 : 0),
    raised: t.raised + (pick.applied && higher ? 1 : 0),
    kept: t.kept + (pick.applied ? 0 : 1),
    judgeInput: t.judgeInput + judgeInput,
    judgeOutput: t.judgeOutput + judgeOutput,
  }
  await $.store.set('totals', sum)

  const picks = ((await $.store.get('picks')) as Pick[] | undefined) ?? []
  await $.store.set('picks', [...picks, pick].slice(-PICKS_KEPT))

  // One JSON line per turn judged, in this session's own file: no other session writes it.
  try {
    const path = await ledgerPath($)
    let before = ''
    try {
      before = await $.fs.read(path)
    } catch {
      before = ''
    }
    const kept = before.split('\n').filter(Boolean).slice(-4999)
    await $.fs.write(path, `${[...kept, JSON.stringify({ mod: 'effort-optimizer', ...pick, judgeInput, judgeOutput })].join('\n')}\n`)
  } catch {
    // The ledger is a nicety; a failed write changes nothing for the turn.
  }
}

// Waits for the judge, at most `ms`; null when it is late or failed.
async function verdictWithin($: EngineInterface, promise: Promise<Judged>, ms: number) {
  return Promise.race([promise, $.clock.sleep(ms).then(() => null)])
}

export const register: Register = (on, options) => {
  const defaultJudge: Judge = options.judgeModel === 'sonnet' ? 'sonnet' : 'haiku'
  const floor: Level = isLevel(options.minLevel) ? options.minLevel : 'low'
  const allowRaise = options.allowRaise === true
  const rawConfidence = Number(options.minConfidence)
  const minConfidence = Number.isFinite(rawConfidence) && rawConfidence >= 0 && rawConfidence <= 1 ? rawConfidence : 0.6
  const rawWait = Number(options.maxWaitMs)
  const maxWaitMs = Number.isFinite(rawWait) && rawWait > 0 ? Math.min(rawWait, MAX_WAIT_CAP_MS) : 3000

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'effort-optimizer',
      description: 'Effort Optimizer: status | auto | suggest | off | haiku | sonnet (judge) | reset',
    })

    return next(e)
  })

  on('command.run', { command: 'effort-optimizer' }, async ($, e) => {
    const arg = e.args.trim().toLowerCase()

    if (arg === 'auto' || arg === 'suggest' || arg === 'off' || arg === 'on') {
      const mode: Mode = arg === 'on' ? 'auto' : arg
      await $.store.set('mode', mode)
      if (mode === 'off') $.ui.status(undefined)
      const said: Record<Mode, string> = {
        auto: 'Effort Optimizer is on: each turn runs at the level the judge picks.',
        suggest: 'Effort Optimizer only suggests: the status line shows its pick, your level stays.',
        off: 'Effort Optimizer is off.',
      }

      return { text: said[mode] }
    }
    if (arg === 'haiku' || arg === 'sonnet') {
      await $.store.set('judge', arg)

      return { text: `Effort Optimizer's judge is now ${arg}.` }
    }
    if (arg === 'reset') {
      await $.store.set('totals', EMPTY)
      await $.store.set('picks', [])
      $.ui.status(undefined)

      return { text: 'Effort Optimizer totals reset.' }
    }

    const { mode, judge } = await settings($, defaultJudge)
    const t = ((await $.store.get('totals')) as Totals | undefined) ?? EMPTY
    const picks = ((await $.store.get('picks')) as Pick[] | undefined) ?? []
    const recent = picks
      .slice(-5)
      .reverse()
      .map(p => `  ${p.from} → ${p.to}${p.applied ? '' : ' (not applied)'} (${p.confidence.toFixed(2)}): "${p.prompt}"${p.reason ? `: ${p.reason}` : ''}`)

    return {
      text: [
        `Effort Optimizer is ${mode}, judge ${judge}, lowest level ${floor}, raising ${allowRaise ? 'allowed' : 'off'}.`,
        `Turns judged: ${t.judged}. Lowered ${t.lowered}, raised ${t.raised}, kept ${t.kept}.`,
        `Judge used ${t.judgeInput.toLocaleString('en-US')} input and ${t.judgeOutput.toLocaleString('en-US')} output tokens.`,
        ...(recent.length > 0 ? ['Recent:', ...recent] : []),
        'Options: /effort-optimizer auto | suggest | off | haiku | sonnet | reset',
      ].join('\n'),
    }
  })

  // Starts the judge as the prompt goes in; the turn's first request waits for it.
  on('prompt.submit', async ($, e, next) => {
    const isPersonTyped = e.origin.kind === 'composer' && e.command === undefined && e.isMeta !== true
    if (!isPersonTyped || e.text.trim() === '') return next(e)

    // Typed into a running turn: the person is steering it, so the rest of that
    // turn goes back to their own level rather than keep a level picked before.
    if (e.turnId !== undefined) {
      if (applied !== null && applied.turnId === e.turnId) {
        applied = null
        $.ui.status('effort-optimizer: back to your level for the rest of this turn')
      }

      return next(e)
    }

    const { mode, judge } = await settings($, defaultJudge)
    if (mode === 'off') return next(e)

    const mine: Pending = {
      promise: judgePrompt($, judge, e.text, maxWaitMs + 2000),
      prompt: e.text.slice(0, 80),
      createdAt: await $.clock.now(),
      isDone: false,
    }
    pending = mine

    const entered = await next(e)
    // A prompt another hook dropped starts no turn: its verdict must not wait for the next one.
    if ('drop' in entered && pending === mine) pending = null

    return entered
  }).catch(($, e, next) => next(e)) // never holds a prompt back

  on('turn.step', async function* ($, e, next) {
    if (e.agentId !== undefined) return yield* next(e)

    const keep = applied
    if (keep !== null && keep.turnId === e.turnId) {
      return yield* next(isLevel(e.effort) && e.effort !== keep.level ? { ...e, effort: keep.level } : e)
    }

    const mine = pending
    if (mine === null || mine.isDone || (mine.turnId !== undefined && mine.turnId !== e.turnId)) return yield* next(e)
    if ((await $.clock.now()) - mine.createdAt > PENDING_STALE_MS) {
      pending = null

      return yield* next(e)
    }
    mine.turnId = e.turnId
    mine.isDone = true

    const current = e.effort
    if (!isLevel(current)) return yield* next(e)

    const judged = await verdictWithin($, mine.promise, maxWaitMs)
    if (judged === null) return yield* next(e)

    const { verdict } = judged
    const wanted = LEVELS[Math.max(LEVELS.indexOf(verdict.level), LEVELS.indexOf(floor))] ?? current
    const goesDown = LEVELS.indexOf(wanted) < LEVELS.indexOf(current)
    const goesUp = LEVELS.indexOf(wanted) > LEVELS.indexOf(current)
    const { mode } = await settings($, defaultJudge)
    const applies = mode === 'auto' && verdict.confidence >= minConfidence && (goesDown || (goesUp && allowRaise))

    await remember(
      $,
      { at: await $.clock.now(), prompt: mine.prompt, from: current, to: wanted, applied: applies, confidence: verdict.confidence, reason: verdict.reason },
      judged.input,
      judged.output,
    )
    $.ui.status(
      wanted === current
        ? `effort-optimizer: ${current} fits`
        : `effort-optimizer: ${current} → ${wanted}${applies ? '' : ' (suggested)'}: ${verdict.reason}`,
    )

    if (!applies) return yield* next(e)
    applied = { turnId: e.turnId, level: wanted }

    return yield* next({ ...e, effort: wanted })
  })

  on('turn.complete', async ($, e, next) => {
    if (e.agentId === undefined) {
      // A verdict no request took (the turn ended before its first one) ends with it too.
      if (pending !== null && (pending.turnId === e.turnId || pending.turnId === undefined)) pending = null
      if (applied !== null && applied.turnId === e.turnId) applied = null
    }

    return next(e)
  })
}
