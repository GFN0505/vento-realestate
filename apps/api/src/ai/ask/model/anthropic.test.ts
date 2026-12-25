import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { anthropicAskModel } from './anthropic'
import type { AskRoundRecord, AskRoundRequest } from './model'

// The Claude adapter with a stubbed fetch (no network, no key): the request it builds (cache
// breakpoints, strict tools in order, the answer format and effort, context after the cached
// prefix, no tools on the last round, thinking passed back) and how each stop reason and error
// becomes Ask's failure.

type Body = Record<string, unknown> & {
  system: { text: string; cache_control?: unknown }[]
  tools: { name: string; strict: boolean }[]
  messages: { role: string; content: string | { type: string; cache_control?: unknown }[] }[]
  tool_choice: { type: string }
  output_config: { effort: string; format: { type: string } }
  thinking: { type: string }
}

const usage = {
  input_tokens: 120,
  output_tokens: 40,
  cache_read_input_tokens: 3000,
  cache_creation_input_tokens: 0,
}

function message(stop: string | null, content: unknown[]) {
  return {
    id: 'msg_1',
    type: 'message',
    role: 'assistant',
    model: 'claude-haiku-5-5',
    content,
    stop_reason: stop,
    stop_sequence: null,
    usage,
  }
}

const ANSWER = { kind: 'answered', answer: 'Done.', basis: '', suggestions: [], links: [] }
const text = (t: string) => ({ type: 'text', text: t, citations: null })

function stub(respond: () => Response | Promise<Response>) {
  const bodies: Body[] = []
  const fetch = (async (_url: unknown, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)) as Body)
    return respond()
  }) as typeof globalThis.fetch
  return { fetch, bodies }
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

function model(fetch: typeof globalThis.fetch, timeoutMs?: number) {
  return anthropicAskModel({
    apiKey: 'x',
    model: 'claude-haiku-5-5',
    maxRetries: 0,
    fetch,
    timeoutMs,
  })
}

const thinking = { type: 'thinking', thinking: '', signature: 'sig' }
const round: AskRoundRecord = {
  assistant: [
    thinking,
    { type: 'tool_use', id: 'tu_1', name: 'land_figures', input: { parts: ['title_stages'] } },
  ],
  calls: [{ id: 'tu_1', name: 'land_figures', input: { parts: ['title_stages'] } }],
  results: [{ id: 'tu_1', content: '{"title_stages":{}}', isError: false }],
}

function request(over: Partial<AskRoundRequest> = {}): AskRoundRequest {
  return {
    system: 'SYSTEM',
    tools: [
      { name: 'land_figures', description: 'Land', inputSchema: { type: 'object' } },
      { name: 'project_figures', description: 'Projects', inputSchema: { type: 'object' } },
    ],
    answerSchema: { type: 'object' },
    history: [{ question: 'Earlier?', answer: '{"kind":"answered"}' }],
    context: 'Today in Lagos: 25 Dec 2026.',
    question: 'How much is overdue?',
    rounds: [],
    final: false,
    ...over,
  }
}

const signal = () => new AbortController().signal

describe('anthropicAskModel: the request', () => {
  it('caches tools and system, sends strict tools in order, the format and effort', async () => {
    const { fetch, bodies } = stub(() =>
      json(200, message('end_turn', [text(JSON.stringify(ANSWER))])),
    )
    const out = await model(fetch).round(request(), signal())
    expect(out).toEqual({
      type: 'answer',
      answer: ANSWER,
      usage: { inputTokens: 120, outputTokens: 40, cacheReadTokens: 3000, cacheWriteTokens: 0 },
    })
    const body = bodies[0]
    if (!body) throw new Error('no request')
    expect(body.system).toEqual([
      { type: 'text', text: 'SYSTEM', cache_control: { type: 'ephemeral' } },
    ])
    expect(body.tools.map((t) => [t.name, t.strict])).toEqual([
      ['land_figures', true],
      ['project_figures', true],
    ])
    expect(body.output_config).toEqual({
      effort: 'medium',
      format: { type: 'json_schema', schema: { type: 'object' } },
    })
    expect(body.thinking).toEqual({ type: 'adaptive' })
    expect(body.tool_choice).toEqual({ type: 'auto' })
    // History, then the context and question after the cached prefix; no second breakpoint yet.
    expect(body.messages.slice(0, 2)).toEqual([
      { role: 'user', content: 'Earlier?' },
      { role: 'assistant', content: '{"kind":"answered"}' },
    ])
    expect(body.messages[2]).toEqual({
      role: 'user',
      content: [
        { type: 'text', text: '<context>\nToday in Lagos: 25 Dec 2026.\n</context>' },
        { type: 'text', text: '<question>\nHow much is overdue?\n</question>' },
      ],
    })
    expect(JSON.stringify(body.messages)).not.toContain('cache_control')
  })

  it('passes thinking back, marks the loop for caching, and offers no tools on the last round', async () => {
    const { fetch, bodies } = stub(() =>
      json(200, message('end_turn', [text(JSON.stringify(ANSWER))])),
    )
    await model(fetch).round(request({ rounds: [round], final: true }), signal())
    const body = bodies[0]
    if (!body) throw new Error('no request')
    expect(body.tool_choice).toEqual({ type: 'none' })
    expect(body.messages[3]).toEqual({ role: 'assistant', content: round.assistant })
    expect(body.messages[4]).toEqual({
      role: 'user',
      content: [
        {
          type: 'tool_result',
          tool_use_id: 'tu_1',
          content: '{"title_stages":{}}',
          is_error: false,
          cache_control: { type: 'ephemeral' },
        },
      ],
    })
  })
})

describe('anthropicAskModel: stop reasons', () => {
  it('returns tool calls with the model’s own blocks', async () => {
    const blocks = [
      thinking,
      { type: 'tool_use', id: 'tu_9', name: 'land_figures', input: { parts: ['x'] } },
    ]
    const { fetch } = stub(() => json(200, message('tool_use', blocks)))
    const out = await model(fetch).round(request(), signal())
    expect(out).toMatchObject({
      type: 'tools',
      assistant: blocks,
      calls: [{ id: 'tu_9', name: 'land_figures', input: { parts: ['x'] } }],
    })
  })

  it.each([
    ['refusal', [text('')], 'refusal'],
    ['max_tokens', [text('{"kind"')], 'invalid_output'],
    ['schema_enforcement_failed', [text('{}')], 'invalid_output'],
    ['model_context_window_exceeded', [text('')], 'invalid_output'],
    ['pause_turn', [], 'invalid_output'],
    ['end_turn', [text('not json')], 'invalid_output'],
    ['end_turn', [], 'invalid_output'],
  ])('maps %s to %s, keeping the round’s usage', async (stop, content, failure) => {
    const { fetch } = stub(() => json(200, message(stop, content)))
    await expect(model(fetch).round(request(), signal())).rejects.toMatchObject({
      failure,
      usage: { inputTokens: 120 },
    })
  })

  it('fails a tool call on the last round', async () => {
    const blocks = [{ type: 'tool_use', id: 'tu_9', name: 'land_figures', input: {} }]
    const { fetch } = stub(() => json(200, message('tool_use', blocks)))
    await expect(model(fetch).round(request({ final: true }), signal())).rejects.toMatchObject({
      failure: 'invalid_output',
    })
  })
})

describe('anthropicAskModel: errors', () => {
  const error = (type: string) => ({ type: 'error', error: { type, message: 'x' } })

  it('maps 429 to rate_limited and other API errors to api_error', async () => {
    await expect(
      model(stub(() => json(429, error('rate_limit_error'))).fetch).round(request(), signal()),
    ).rejects.toMatchObject({ failure: 'rate_limited' })
    for (const status of [400, 500, 529]) {
      await expect(
        model(stub(() => json(status, error('api_error'))).fetch).round(request(), signal()),
      ).rejects.toMatchObject({ failure: 'api_error' })
    }
  })

  it('maps the question’s abort and the request’s own timeout to timeout', async () => {
    const aborted = new AbortController()
    aborted.abort()
    const never = (_url: unknown, init?: RequestInit) =>
      new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener('abort', () =>
          reject(Object.assign(new Error('aborted'), { name: 'AbortError' })),
        )
      })
    await expect(
      model(never as typeof globalThis.fetch).round(request(), aborted.signal),
    ).rejects.toMatchObject({ failure: 'timeout' })
    await expect(
      model(never as typeof globalThis.fetch, 20).round(request(), signal()),
    ).rejects.toMatchObject({ failure: 'timeout' })
  })

  it('maps a network failure to api_error', async () => {
    const broken = (async () => {
      throw new TypeError('fetch failed')
    }) as typeof globalThis.fetch
    await expect(model(broken).round(request(), signal())).rejects.toMatchObject({
      failure: 'api_error',
    })
  })
})

describe('cache TTL guard (plan ask-brick-2 §9)', () => {
  it('writes the cache with the default 5-minute TTL only, the one the price list prices', () => {
    // Ask's cost is priced with the 5-minute cache-write rate (cacheWrite5mPerMTok). A longer
    // `ttl` costs more per write: add its price field before setting one here.
    const source = readFileSync(join(import.meta.dirname, 'anthropic.ts'), 'utf8')
    expect(source).toContain("{ type: 'ephemeral' }")
    expect(source).not.toMatch(/\bttl\b/)
  })
})
