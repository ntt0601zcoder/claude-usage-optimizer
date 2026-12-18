// read-router: when Claude reads a big text file or gets a big connector result,
// a cheaper helper model reads it first and Claude receives line-numbered notes
// plus the path to the full text, so the big text never enters the context.
import type { EngineInterface, Register } from 'claude-code'

type Helper = 'haiku' | 'sonnet'
type Mode = 'on' | 'off'

type Totals = {
  handoffs: number
  tokensIn: number // tokens Claude would have read
  tokensOut: number // tokens Claude read instead (the notes)
  helperInput: number
  helperOutput: number
}

type Entry = {
  kind: 'file' | 'connector' | 'failed'
  source: string
  tokensIn: number
  tokensOut: number
  helperInput: number
  helperOutput: number
  helper: Helper
  isCached?: true
}

type Condensed = { notes: string | null; input: number; output: number }

const EMPTY: Totals = { handoffs: 0, tokensIn: 0, tokensOut: 0, helperInput: 0, helperOutput: 0 }

// A ranged Read up to this many lines is exact text Claude asked for on purpose.
const RANGE_PASS_LINES = 400
// $.fs.read answers at most 4 MiB; stay under it.
const MAX_FILE_BYTES = 3_500_000
// One helper request holds this much numbered text (about 40k tokens).
const CHUNK_CHARS = 160_000
// A longer text than this many chunks reaches Claude as usual.
const MAX_CHUNKS = 6
// A longer line (minified code, one-line JSON) is split into numbered pieces of this size.
const LINE_PIECE = 800
const HELPER_TIMEOUT_MS = 120_000
// Notes kept for re-reads of an unchanged file.
const CACHE_KEPT = 40
// Saved connector results older than this are removed at session start.
const RESULTS_KEEP_MS = 7 * 24 * 3600 * 1000
// Ledger lines kept per session file.
const LEDGER_LINES = 5000

// Kinds Read handles itself (images, PDFs, notebooks): never condensed.
const NOT_TEXT = /\.(png|jpe?g|gif|webp|bmp|ico|svg|tiff?|heic|heif|avif|pdf|ipynb)$/i

// Connectors whose output Claude must have verbatim: the app's own servers, browsers,
// page and design tools (ids to click, exact code), simulators and editors.
const KEEP_SERVER =
  /^mcp__(ccd_[a-z_]+|claude-artifacts|claude-code-remote|plugin-authoring|scheduled-tasks|mcp-registry|terminal|visualize|[^_]*(browser|chrome|playwright|puppeteer|selenium|computer|simulator|figma|ide)[^_]*)__/i
const KEEP_TOOL = /__(snapshot|screenshot|read_page|find|get_page_text|browser_[a-z_]+|get_design_context|get_code|get_screenshot|read_me|guide|show_widget)$/i

const HELPER_SYSTEM = [
  'You condense text so another assistant can work without reading all of it.',
  'Each input line starts with its line number and a tab. A very long line is split into pieces numbered like 12.1, 12.2: cite it as line 12.',
  'Cite those numbers; never invent one.',
  'Write plain Markdown, at most about 500 words, in this order:',
  '1. **What it is**: two or three sentences.',
  '2. **Map**: one bullet per section or block, as `L<from>-L<to>: what is there`.',
  '3. **Key items**: names that matter (functions, classes, settings, headings, ids, figures) with their line, as `L<n> name: one line`.',
  '4. **Watch out**: anything odd, broken, unfinished or surprising, with lines. Leave it out when there is none.',
  'Quote short exact strings (names, keys, values) where they help someone search the file later.',
].join('\n')

// Module variables start over on a reload; what must last lives in $.store.
const fullNextIn = new Set<string>()
const noteCache = new Map<string, { notes: string; tokens: number }>()
// Ledger and totals writes of this process run one after another.
let writes: Promise<unknown> = Promise.resolve()

// Roughly four characters per token.
const tokensOf = (text: string) => Math.ceil(text.length / 4)

const helperName = (helper: Helper) => (helper === 'haiku' ? 'Haiku' : 'Sonnet')

const splitLines = (text: string) => {
  const lines = text.split(/\r\n|\n|\r/)
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()

  return lines
}

// Numbers each line; a long line becomes pieces `n.1`, `n.2`, ... so nothing is dropped.
function numbered(lines: string[], from: number) {
  const rows: string[] = []
  lines.forEach((line, i) => {
    const n = from + i
    if (line.length <= LINE_PIECE) {
      rows.push(`${n}\t${line}`)

      return
    }
    for (let at = 0, part = 1; at < line.length; at += LINE_PIECE, part += 1) {
      rows.push(`${n}.${part}\t${line.slice(at, at + LINE_PIECE)}`)
    }
  })

  return rows
}

// Splits numbered rows into chunks the helper can take in one request each.
function chunk(rows: string[]) {
  const out: { first: string; last: string; text: string }[] = []
  let buf: string[] = []
  let size = 0
  const label = (row: string) => row.slice(0, row.indexOf('\t'))
  const flush = () => {
    const head = buf[0]
    const tail = buf[buf.length - 1]
    if (head !== undefined && tail !== undefined) out.push({ first: label(head), last: label(tail), text: buf.join('\n') })
    buf = []
    size = 0
  }
  for (const row of rows) {
    if (size + row.length > CHUNK_CHARS && buf.length > 0) flush()
    buf.push(row)
    size += row.length + 1
  }
  flush()

  return out
}

async function sessionId($: EngineInterface) {
  try {
    return await $.session.id()
  } catch {
    return 'session'
  }
}

// ~/.claude (or CLAUDE_CONFIG_DIR)/claude-usage-optimizer/read-router
async function baseDir($: EngineInterface) {
  const set = ((await $.env.get('CLAUDE_CONFIG_DIR')) ?? '').trim()
  const home = ((await $.env.get('HOME')) ?? (await $.env.get('USERPROFILE')) ?? '').trim()
  const config = set !== '' ? set : `${home}/.claude`

  return `${config}/claude-usage-optimizer/read-router`
}

async function settings($: EngineInterface, defaultHelper: Helper) {
  const mode = ((await $.store.get('mode')) as Mode | undefined) ?? 'on'
  const helper = ((await $.store.get('helper')) as Helper | undefined) ?? defaultHelper

  return { mode, helper }
}

// True, once, when the person asked for the next result whole.
async function takeFullPass($: EngineInterface) {
  const sid = await sessionId($)
  if (!fullNextIn.has(sid)) return false
  fullNextIn.delete(sid)

  return true
}

// Asks the helper for notes on each chunk, in parallel. Notes are null when the text
// is too big or any part fails; the tokens spent are counted either way.
async function condense($: EngineInterface, label: string, rows: string[], helper: Helper): Promise<Condensed> {
  const parts = chunk(rows)
  if (parts.length === 0 || parts.length > MAX_CHUNKS) return { notes: null, input: 0, output: 0 }

  const replies = await Promise.all(
    parts.map(part =>
      $.model.complete({
        model: helper,
        system: HELPER_SYSTEM,
        prompt: parts.length === 1 ? `${label}\n\n${part.text}` : `${label}, lines ${part.first}-${part.last}\n\n${part.text}`,
        maxTokens: 1_500,
        timeoutMs: HELPER_TIMEOUT_MS,
      }),
    ),
  )

  let input = 0
  let output = 0
  let isWhole = true
  const notes: string[] = []
  for (const [i, r] of replies.entries()) {
    input += r.usage.input_tokens
    output += r.usage.output_tokens
    const part = parts[i]
    if (part === undefined || !r.isAnswered || r.text.trim() === '') {
      isWhole = false
      continue
    }
    notes.push(parts.length === 1 ? r.text.trim() : `### Lines ${part.first}-${part.last}\n\n${r.text.trim()}`)
  }

  return { notes: isWhole ? notes.join('\n\n') : null, input, output }
}

// Adds a hand-off to the totals and to this session's ledger file, one write at a time.
async function record($: EngineInterface, entry: Entry) {
  const run = writes.then(async () => {
    const totals = ((await $.store.get('totals')) as Totals | undefined) ?? EMPTY
    const isHandoff = entry.kind !== 'failed'
    const sum: Totals = {
      handoffs: totals.handoffs + (isHandoff ? 1 : 0),
      tokensIn: totals.tokensIn + entry.tokensIn,
      tokensOut: totals.tokensOut + entry.tokensOut,
      helperInput: totals.helperInput + entry.helperInput,
      helperOutput: totals.helperOutput + entry.helperOutput,
    }
    await $.store.set('totals', sum)

    // One file per session: no other session ever writes it, so nothing is lost.
    try {
      const sid = await sessionId($)
      const path = `${await baseDir($)}/ledger/${sid}.jsonl`
      let before = ''
      try {
        before = await $.fs.read(path)
      } catch {
        before = ''
      }
      const line = JSON.stringify({ at: await $.clock.now(), mod: 'read-router', session: sid, ...entry })
      const kept = before.split('\n').filter(Boolean).slice(-(LEDGER_LINES - 1))
      await $.fs.write(path, `${[...kept, line].join('\n')}\n`)
    } catch {
      // The ledger is a nicety; a failed write changes nothing for Claude.
    }

    const saved = sum.tokensIn - sum.tokensOut
    $.ui.status(`read-router: ${sum.handoffs} hand-offs, ~${Math.round(saved / 1000)}k tokens kept out`)
  })
  writes = run.catch(() => undefined)
  await run
}

// Removes saved connector results older than RESULTS_KEEP_MS.
async function pruneResults($: EngineInterface) {
  const root = `${await baseDir($)}/results`
  const now = await $.clock.now()
  let sessions: Awaited<ReturnType<EngineInterface['fs']['list']>> = []
  try {
    sessions = await $.fs.list(root)
  } catch {
    return
  }
  for (const dir of sessions) {
    if (dir.kind !== 'dir') continue
    try {
      for (const file of await $.fs.list(`${root}/${dir.name}`)) {
        if (file.kind === 'file' && now - file.mtimeMs > RESULTS_KEEP_MS) await $.fs.remove(`${root}/${dir.name}/${file.name}`)
      }
    } catch {
      // Leave what cannot be listed or removed.
    }
  }
}

// The text of an MCP result when it holds text alone; null when it holds anything else.
function textOnly(result: unknown, text: string | undefined): string | null {
  const blocks = Array.isArray(result)
    ? result
    : typeof result === 'object' && result !== null && Array.isArray((result as { content?: unknown }).content)
      ? ((result as { content: unknown[] }).content)
      : null
  if (blocks !== null && blocks.some(b => typeof b !== 'object' || b === null || (b as { type?: unknown }).type !== 'text')) return null

  return text ?? null
}

export const register: Register = (on, options) => {
  const defaultHelper: Helper = options.helperModel === 'sonnet' ? 'sonnet' : 'haiku'
  const positive = (value: unknown, fallback: number) => {
    const n = Number(value)

    return Number.isFinite(n) && n > 0 ? n : fallback
  }
  const minFileTokens = positive(options.minTokens, 3000)
  const minConnectorTokens = positive(options.minConnectorTokens, 5000)
  const routeConnectors = options.routeConnectors !== false
  const inSubagents = options.inSubagents === true
  const skipConnectors = String(options.skipConnectors ?? '')
    .split(',')
    .map(s => s.trim().toLowerCase())
    .filter(Boolean)

  const keepsVerbatim = (tool: string) =>
    KEEP_SERVER.test(tool) || KEEP_TOOL.test(tool) || skipConnectors.some(part => tool.toLowerCase().includes(part))

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'read-router',
      description: 'Read Router: status | on | off | full (next result whole) | haiku | sonnet | reset',
    })
    try {
      await pruneResults($)
    } catch {
      // Old results stay until the next start.
    }

    return next(e)
  })

  on('command.run', { command: 'read-router' }, async ($, e) => {
    const arg = e.args.trim().toLowerCase()

    if (arg === 'on' || arg === 'off') {
      await $.store.set('mode', arg)
      if (arg === 'off') $.ui.status(undefined)

      return { text: arg === 'on' ? 'Read Router is on.' : 'Read Router is off: every read reaches Claude whole.' }
    }
    if (arg === 'haiku' || arg === 'sonnet') {
      await $.store.set('helper', arg)

      return { text: `Read Router's helper is now ${arg}.` }
    }
    if (arg === 'full') {
      fullNextIn.add(await sessionId($))

      return { text: 'The next big read or connector result in this chat reaches Claude whole.' }
    }
    if (arg === 'reset') {
      await $.store.set('totals', EMPTY)
      noteCache.clear()
      $.ui.status(undefined)

      return { text: 'Read Router totals reset.' }
    }

    const { mode, helper } = await settings($, defaultHelper)
    const t = ((await $.store.get('totals')) as Totals | undefined) ?? EMPTY
    const saved = t.tokensIn - t.tokensOut

    return {
      text: [
        `Read Router is ${mode}, helper ${helper}.`,
        `Hand-offs so far: ${t.handoffs}. Claude read ~${t.tokensOut.toLocaleString('en-US')} tokens of notes instead of ~${t.tokensIn.toLocaleString('en-US')} (~${saved.toLocaleString('en-US')} kept out).`,
        `Helper used ${t.helperInput.toLocaleString('en-US')} input and ${t.helperOutput.toLocaleString('en-US')} output tokens.`,
        'Options: /read-router on | off | full | haiku | sonnet | reset',
      ].join('\n'),
    }
  })

  // Claude may read the connector results this mod saved without being asked each time:
  // only files whose real path is inside the results folder.
  on('tool.check', { tool: 'Read' }, async ($, e, next) => {
    const input = e.input as { file_path?: unknown } | undefined
    const path = typeof input?.file_path === 'string' ? input.file_path : ''
    if (path === '' || !path.includes('/claude-usage-optimizer/read-router/results/')) return next(e)

    const root = (await $.fs.stat(`${await baseDir($)}/results`, { resolve: true })).realPath
    const real = (await $.fs.stat(path, { resolve: true })).realPath
    if (root === undefined || real === undefined || !real.startsWith(`${root}/`)) return next(e)

    return { decision: 'allow', reason: 'read-router: a connector result this mod saved' }
  }).catch(($, e, next) => next(e))

  // ---------- file reads ----------

  on('tool.run', { tool: 'Read' }, async ($, e, next) => {
    if (e.tool !== 'Read') return next(e)
    if (e.agentId !== undefined && !inSubagents) return next(e)

    const { mode, helper } = await settings($, defaultHelper)
    if (mode === 'off') return next(e)
    if (e.allow_large === true || e.pages !== undefined) return next(e)
    if (e.limit !== undefined && e.limit <= RANGE_PASS_LINES) return next(e)
    if (NOT_TEXT.test(e.file_path)) return next(e)

    const stat = await $.fs.stat(e.file_path)
    if (stat.kind !== 'file' || stat.size < minFileTokens * 4 || stat.size > MAX_FILE_BYTES) return next(e)

    const text = await $.fs.read(e.file_path)
    if (text.includes('\u0000')) return next(e)

    const all = splitLines(text)
    const from = Math.max(1, e.offset ?? 1)
    const lines = all.slice(from - 1, e.limit !== undefined ? from - 1 + e.limit : undefined)
    const shown = lines.join('\n')
    if (tokensOf(shown) < minFileTokens) return next(e)
    if (await takeFullPass($)) return next(e)

    const last = from + lines.length - 1
    const key = `${e.file_path}|${stat.mtimeMs}|${stat.size}|${from}|${lines.length}|${helper}`
    const cached = noteCache.get(key)
    let notes = cached?.notes ?? null
    let spent = { input: 0, output: 0 }

    if (notes === null) {
      $.ui.status(`read-router: ${helper} is reading ${e.file_path.split('/').pop()}…`)
      const done = await condense($, `File: ${e.file_path}`, numbered(lines, from), helper)
      spent = { input: done.input, output: done.output }
      if (done.notes === null) {
        $.ui.status(undefined)
        if (spent.input > 0) {
          await record($, { kind: 'failed', source: e.file_path, tokensIn: 0, tokensOut: 0, helperInput: spent.input, helperOutput: spent.output, helper })
        }

        return next(e)
      }
      notes = done.notes
      noteCache.delete(key)
      noteCache.set(key, { notes, tokens: tokensOf(notes) })
      while (noteCache.size > CACHE_KEPT) {
        const oldest = noteCache.keys().next().value
        if (oldest === undefined) break
        noteCache.delete(oldest)
      }
    }

    const header = [
      `[read-router] ${e.file_path}: lines ${from}-${last} of ${all.length}, about ${tokensOf(shown).toLocaleString('en-US')} tokens.`,
      `${helperName(helper)} read it and wrote the notes below in place of the full text. These are notes, not the file: line numbers in them are the file's own.`,
      `For exact text (to quote it or to Edit), Read a range of at most ${RANGE_PASS_LINES} lines, e.g. offset=${from} limit=100; that also lets Edit work on the file.`,
      'Only if the whole text is truly needed at once: Read with allow_large: true.',
    ].join('\n')
    const body = `${header}\n\n${notes}`

    await record($, {
      kind: 'file',
      source: e.file_path,
      tokensIn: tokensOf(shown),
      tokensOut: tokensOf(body),
      helperInput: spent.input,
      helperOutput: spent.output,
      helper,
      ...(cached !== undefined ? { isCached: true as const } : {}),
    })

    // The record carries the notes with their header too, for any reader that skips `content`.
    return {
      result: {
        type: 'text',
        file: { filePath: e.file_path, content: body, numLines: splitLines(body).length, startLine: 1, totalLines: all.length },
      },
      content: [{ type: 'text', text: body }],
    }
  }).catch(($, e, next) => next(e))

  // ---------- connector (MCP) results ----------

  on('tool.run', { tool: /^mcp__/ }, async ($, e, next) => {
    const tool = String(e.tool)
    if (!routeConnectors || keepsVerbatim(tool)) return next(e)
    if (e.agentId !== undefined && !inSubagents) return next(e)

    const ran = await next(e)
    if (ran.deny !== undefined || ran.isError === true) return ran

    // A result with images or other blocks reaches Claude as it came.
    const text = textOnly(ran.result, ran.text)
    if (text === null || tokensOf(text) < minConnectorTokens) return ran

    const { mode, helper } = await settings($, defaultHelper)
    if (mode === 'off') return ran
    if (await takeFullPass($)) return ran

    const lines = splitLines(text)
    $.ui.status(`read-router: ${helper} is reading a ${tool} result…`)
    const done = await condense($, `Result of the tool ${tool}`, numbered(lines, 1), helper)
    if (done.notes === null) {
      $.ui.status(undefined)
      if (done.input > 0) {
        await record($, { kind: 'failed', source: tool, tokensIn: 0, tokensOut: 0, helperInput: done.input, helperOutput: done.output, helper })
      }

      return ran
    }

    // Saved only once the notes exist, so a failed hand-off leaves no file behind.
    const path = `${await baseDir($)}/results/${await sessionId($)}/${e.tool_use_id}.txt`
    await $.fs.write(path, text)

    const header = [
      `[read-router] ${tool} answered ${lines.length} lines, about ${tokensOf(text).toLocaleString('en-US')} tokens.`,
      `${helperName(helper)} read it and wrote the notes below. The full result is saved at ${path}; line numbers below are that file's.`,
      `For exact text, Read that file with offset and limit (at most ${RANGE_PASS_LINES} lines).`,
    ].join('\n')
    const body = `${header}\n\n${done.notes}`

    await record($, {
      kind: 'connector',
      source: tool,
      tokensIn: tokensOf(text),
      tokensOut: tokensOf(body),
      helperInput: done.input,
      helperOutput: done.output,
      helper,
    })

    return { result: ran.result, content: [{ type: 'text', text: body }], context: ran.context }
  }).catch(($, e, next) => next(e))
}
