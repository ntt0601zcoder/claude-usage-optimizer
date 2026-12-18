// model-router: before a sub-agent starts, a cheap judge reads its task and picks
// the smallest model that can do it well: Haiku for mechanical jobs, Sonnet for
// everyday ones, the main model for hard ones. It only ever moves a job down.
import type { EngineInterface, Register } from 'claude-code'

type Tier = 'fast' | 'balanced' | 'deep'
type Judge = 'haiku' | 'sonnet'
type Mode = 'on' | 'off'

type Verdict = { tier: Tier; confidence: number; reason: string }

type Pick = {
  at: number
  type: string
  description: string
  from: string
  to: string // the alias picked, or 'kept'
  tier: Tier | 'none'
  confidence: number
  reason: string
}

type Totals = { judged: number; movedToHaiku: number; movedToSonnet: number; kept: number; judgeInput: number; judgeOutput: number }

const EMPTY: Totals = { judged: 0, movedToHaiku: 0, movedToSonnet: 0, kept: 0, judgeInput: 0, judgeOutput: 0 }

// Cheapest first. A model the list does not know ranks as the most costly.
const RANK = ['haiku', 'sonnet', 'opus', 'fable']
const TIER_MODEL: Record<Tier, string | null> = { fast: 'haiku', balanced: 'sonnet', deep: null }

// The judge reads at most this much of the task.
const PROMPT_CHARS = 6_000
const PICKS_KEPT = 30

const JUDGE_SYSTEM = [
  'You sort tasks that an AI coding assistant hands to a helper agent, by how capable a model the helper needs.',
  '"fast": mechanical work with a clear recipe: find or list files, grep, read and report, fetch and summarize a page, look up a fact, rename, run a given command and report its output.',
  '"balanced": ordinary engineering and writing: implement a specified change, write tests, fix a bug with a known cause, research across several sources, review a small diff.',
  '"deep": open-ended or high-stakes work: design or architecture, debugging an unknown cause, security or auth, concurrency, data migrations, large refactors, subtle reviews, anything where a wrong answer is costly or hard to notice.',
  'When the task mixes levels, choose the highest it needs. When unsure, choose the higher tier and a lower confidence.',
  'Answer only with JSON: {"tier": "fast" | "balanced" | "deep", "confidence": 0 to 1, "reason": "at most 12 words"}.',
].join('\n')

const VERDICT_SCHEMA = {
  type: 'object',
  properties: {
    tier: { type: 'string', enum: ['fast', 'balanced', 'deep'] },
    confidence: { type: 'number' },
    reason: { type: 'string' },
  },
  required: ['tier', 'confidence', 'reason'],
  additionalProperties: false,
}

// Where a model id or alias stands among RANK.
function rankOf(model: string) {
  const at = RANK.findIndex(name => model.toLowerCase().includes(name))

  return at === -1 ? RANK.length : at
}

function parseVerdict(text: string): Verdict | null {
  try {
    const start = text.indexOf('{')
    const end = text.lastIndexOf('}')
    if (start === -1 || end <= start) return null
    const raw = JSON.parse(text.slice(start, end + 1)) as Partial<Verdict>
    if (raw.tier !== 'fast' && raw.tier !== 'balanced' && raw.tier !== 'deep') return null
    const confidence = typeof raw.confidence === 'number' && Number.isFinite(raw.confidence) ? Math.min(1, Math.max(0, raw.confidence)) : 0

    return { tier: raw.tier, confidence, reason: typeof raw.reason === 'string' ? raw.reason.slice(0, 120) : '' }
  } catch {
    return null
  }
}

async function settings($: EngineInterface, defaultJudge: Judge) {
  const mode = ((await $.store.get('mode')) as Mode | undefined) ?? 'on'
  const judge = ((await $.store.get('judge')) as Judge | undefined) ?? defaultJudge

  return { mode, judge }
}

async function judgeTask($: EngineInterface, judge: Judge, type: string, description: string, prompt: string, timeoutMs: number) {
  const task = prompt.length > PROMPT_CHARS ? `${prompt.slice(0, PROMPT_CHARS)}\n…[task cut]` : prompt
  const r = await $.model.complete({
    model: judge,
    system: JUDGE_SYSTEM,
    prompt: `Agent type: ${type}\nShort description: ${description}\n\nTask:\n${task}`,
    schema: VERDICT_SCHEMA,
    maxTokens: 200,
    timeoutMs,
  })
  if (!r.isAnswered) return null

  const verdict = parseVerdict(r.text)

  return verdict === null ? null : { verdict, input: r.usage.input_tokens, output: r.usage.output_tokens }
}

// Ledger and totals writes of this process run one after another.
let writes: Promise<unknown> = Promise.resolve()

async function ledgerPath($: EngineInterface) {
  const set = ((await $.env.get('CLAUDE_CONFIG_DIR')) ?? '').trim()
  const home = ((await $.env.get('HOME')) ?? (await $.env.get('USERPROFILE')) ?? '').trim()
  let sid = 'session'
  try {
    sid = await $.session.id()
  } catch {
    // One file for every session that cannot name itself.
  }

  return `${set !== '' ? set : `${home}/.claude`}/claude-usage-optimizer/model-router/ledger/${sid}.jsonl`
}

async function remember($: EngineInterface, pick: Pick, judgeInput: number, judgeOutput: number) {
  const run = writes.then(() => rememberNow($, pick, judgeInput, judgeOutput))
  writes = run.catch(() => undefined)
  await run
}

async function rememberNow($: EngineInterface, pick: Pick, judgeInput: number, judgeOutput: number) {
  const t = ((await $.store.get('totals')) as Totals | undefined) ?? EMPTY
  const sum: Totals = {
    judged: t.judged + 1,
    movedToHaiku: t.movedToHaiku + (pick.to === 'haiku' ? 1 : 0),
    movedToSonnet: t.movedToSonnet + (pick.to === 'sonnet' ? 1 : 0),
    kept: t.kept + (pick.to === 'kept' ? 1 : 0),
    judgeInput: t.judgeInput + judgeInput,
    judgeOutput: t.judgeOutput + judgeOutput,
  }
  await $.store.set('totals', sum)

  const picks = ((await $.store.get('picks')) as Pick[] | undefined) ?? []
  await $.store.set('picks', [...picks, pick].slice(-PICKS_KEPT))

  // One JSON line per decision, in this session's own file: no other session writes it.
  try {
    const path = await ledgerPath($)
    let before = ''
    try {
      before = await $.fs.read(path)
    } catch {
      before = ''
    }
    const kept = before.split('\n').filter(Boolean).slice(-4999)
    await $.fs.write(path, `${[...kept, JSON.stringify({ mod: 'model-router', ...pick, judgeInput, judgeOutput })].join('\n')}\n`)
  } catch {
    // The ledger is a nicety; a failed write changes nothing for the agent.
  }

  const label = pick.to === 'kept' ? `kept on ${pick.from}` : `${pick.from} → ${pick.to}`
  $.ui.status(`model-router: ${pick.description.slice(0, 30)}: ${label}`)
}

export const register: Register = (on, options) => {
  const defaultJudge: Judge = options.judgeModel === 'sonnet' ? 'sonnet' : 'haiku'
  const rawConfidence = Number(options.minConfidence)
  const minConfidence = Number.isFinite(rawConfidence) && rawConfidence >= 0 && rawConfidence <= 1 ? rawConfidence : 0.6
  const rawTimeout = Number(options.timeoutMs)
  const timeoutMs = Number.isFinite(rawTimeout) && rawTimeout > 0 ? rawTimeout : 8000
  const agentTypes = new Set(
    String(options.agentTypes ?? 'general-purpose,claude')
      .split(',')
      .map(s => s.trim())
      .filter(Boolean),
  )

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'model-router',
      description: 'Model Router: status | on | off | haiku | sonnet (judge model) | reset',
    })

    return next(e)
  })

  on('command.run', { command: 'model-router' }, async ($, e) => {
    const arg = e.args.trim().toLowerCase()

    if (arg === 'on' || arg === 'off') {
      await $.store.set('mode', arg)
      if (arg === 'off') $.ui.status(undefined)

      return { text: arg === 'on' ? 'Model Router is on.' : 'Model Router is off: sub-agents start on the model they would have had.' }
    }
    if (arg === 'haiku' || arg === 'sonnet') {
      await $.store.set('judge', arg)

      return { text: `Model Router's judge is now ${arg}.` }
    }
    if (arg === 'reset') {
      await $.store.set('totals', EMPTY)
      await $.store.set('picks', [])
      $.ui.status(undefined)

      return { text: 'Model Router totals reset.' }
    }

    const { mode, judge } = await settings($, defaultJudge)
    const t = ((await $.store.get('totals')) as Totals | undefined) ?? EMPTY
    const picks = ((await $.store.get('picks')) as Pick[] | undefined) ?? []
    const recent = picks
      .slice(-5)
      .reverse()
      .map(p => `  ${p.to === 'kept' ? `kept ${p.from}` : `${p.from} → ${p.to}`} (${p.tier}, ${p.confidence.toFixed(2)}): ${p.description}${p.reason ? `: ${p.reason}` : ''}`)

    return {
      text: [
        `Model Router is ${mode}, judge ${judge}, routes: ${[...agentTypes].join(', ')}.`,
        `Judged ${t.judged}: ${t.movedToHaiku} to Haiku, ${t.movedToSonnet} to Sonnet, ${t.kept} kept.`,
        `Judge used ${t.judgeInput.toLocaleString('en-US')} input and ${t.judgeOutput.toLocaleString('en-US')} output tokens.`,
        ...(recent.length > 0 ? ['Recent:', ...recent] : []),
        'Options: /model-router on | off | haiku | sonnet | reset',
      ].join('\n'),
    }
  })

  on('agent.spawn', async ($, e, next) => {
    // Forks inherit by design, teammates and workflows choose their own, and a
    // model the call names was asked for: none of those are the router's to change.
    if (e.fork || e.isTeammate === true || e.workflow !== undefined || e.model !== undefined) return next(e)
    if (!agentTypes.has(e.subagentType)) return next(e)

    const { mode, judge } = await settings($, defaultJudge)
    if (mode === 'off') return next(e)

    const parentRank = rankOf(e.parentModel)
    // Already on the cheapest model: nothing to save.
    if (parentRank === 0) return next(e)

    const judged = await judgeTask($, judge, e.subagentType, e.description, e.prompt, timeoutMs)
    if (judged === null) return next(e)

    const { verdict } = judged
    const target = TIER_MODEL[verdict.tier]
    const moves = target !== null && rankOf(target) < parentRank && verdict.confidence >= minConfidence

    await remember(
      $,
      {
        at: await $.clock.now(),
        type: e.subagentType,
        description: e.description,
        from: e.parentModel,
        to: moves && target !== null ? target : 'kept',
        tier: verdict.tier,
        confidence: verdict.confidence,
        reason: verdict.reason,
      },
      judged.input,
      judged.output,
    )

    return moves && target !== null ? next({ ...e, model: target }) : next(e)
  }).catch(($, e, next) => next(e))
}
