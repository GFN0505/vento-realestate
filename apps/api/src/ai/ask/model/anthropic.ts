import Anthropic from '@anthropic-ai/sdk'
import {
  type AskModel,
  AskModelError,
  type AskRoundRecord,
  type AskRoundRequest,
  type AskRoundResponse,
  type AskUsage,
} from './model'

// Ask on the Claude API (decision 0069), with the TypeScript SDK as the claude-api skill
// documents it: `client.messages.create`, strict tools, `output_config.format`, typed errors.
//
// Checked against the live docs (platform.claude.com, 24 Dec 2026) before writing:
// 1. Strict tools and JSON outputs in one request: "You can use JSON outputs and strict tool use
//    independently or together in the same request. With both, Claude might call the tool first
//    (a tool_use block) or respond with the JSON (a text block), so check each block's type."
//    (structured-outputs). Claude Haiku 5.5 is on the supported list; it never returns
//    `schema_enforcement_failed` (structured-outputs/earlier-models), so the service validates
//    the answer with zod and treats a mismatch as `invalid_output`. Enum values may come back
//    with different capitalisation there: answer.ts compares them case-insensitively.
// 2. Caching: Claude Haiku 5.5's minimum cacheable prefix is 512 tokens (prompt-caching,
//    minimum-length table). The prefix order is tools → system → messages, and a breakpoint
//    caches everything up to and including its block, so one `cache_control` on the frozen
//    system block caches the 8 tools and the prompt together (measured 24 Dec: 6.8K characters
//    of tool JSON, 3.5K of prompt, 1.3K of answer schema; roughly 3,000-3,500 tokens with the
//    API's own tool preamble, well above 512). Changing tool_choice to `none` on a 4th round
//    re-reads the messages uncached (tools and system stay cached); it's rare.
//    The context lines, history and question come after it in `messages`; a second breakpoint
//    on the last block, from round 2 on, lets rounds 3–4 read the loop so far. Max 4 breakpoints.
//    Cache reads $0.01/MTok, 5-minute writes $0.125/MTok on Haiku 5.5 (≤100K-token prompts).
// 3. Strict schema limits on Claude 5.5 and earlier (structured-outputs/earlier-models,
//    "Complexity limits", across every strict tool AND the JSON output schema of a request):
//    20 strict tools, 24 optional parameters, 16 parameters with union types (anyOf or
//    ["string","null"]). Every object needs `additionalProperties: false`; no numeric or string
//    length constraints; `minItems` only 0 or 1. Ask keeps every parameter required and uses no
//    unions (an empty string means "none"), so it uses 0 of 24 and 0 of 16; MAX_STRICT_TOOLS
//    (16) stays under 20. Over the limits the API answers 400 "Schema is too complex for
//    compilation."
// Haiku 5.5 accepts forced tool_choice, but Ask doesn't rely on it: `auto` with the prompt
// steering, and `none` on the last round so it must answer. Effort is explicit (`high`, the
// owner's choice of 25 Dec 2026: 52/52 in the eval against 49/52 at Haiku 5.5's default `medium`,
// about 19% dearer and a second slower), thinking adaptive (its default, stated).

/** Room for adaptive thinking at high effort (low skipped tool calls in the live check, 25 Dec 2026) plus a short JSON answer. */
const MAX_TOKENS = 4096

export type AnthropicAskModelOptions = {
  apiKey: string
  model: string
  /** One retry on 429/5xx/network; the 25 s budget's abort still bounds the whole question. */
  maxRetries?: number
  /** Tests only: a stubbed fetch, so no request leaves the process. */
  fetch?: typeof fetch
  /** Tests only: the SDK's own per-request timeout (its default otherwise). */
  timeoutMs?: number
}

function usageOf(u: Anthropic.Usage): AskUsage {
  return {
    inputTokens: u.input_tokens,
    outputTokens: u.output_tokens,
    cacheReadTokens: u.cache_read_input_tokens ?? 0,
    cacheWriteTokens: u.cache_creation_input_tokens ?? 0,
  }
}

const CACHE = { type: 'ephemeral' } as const

/** The earlier turns, then this question with its context lines, then this question's rounds. */
function messagesOf(req: AskRoundRequest): Anthropic.MessageParam[] {
  const messages: Anthropic.MessageParam[] = []
  for (const turn of req.history) {
    messages.push({ role: 'user', content: turn.question })
    messages.push({ role: 'assistant', content: turn.answer })
  }
  messages.push({
    role: 'user',
    content: [
      { type: 'text', text: `<context>\n${req.context}\n</context>` },
      { type: 'text', text: `<question>\n${req.question}\n</question>` },
    ],
  })
  for (const round of req.rounds) messages.push(...roundMessages(round))
  // The second breakpoint only once there is a loop to reuse: on the first round the context
  // lines and question are new every time, so writing them to the cache would be paid for nothing.
  if (req.rounds.length > 0) markLastForCache(messages)
  return messages
}

function roundMessages(round: AskRoundRecord): Anthropic.MessageParam[] {
  return [
    // The model's own blocks, unchanged (thinking included), as the tool loop requires.
    { role: 'assistant', content: round.assistant as Anthropic.ContentBlockParam[] },
    {
      role: 'user',
      content: round.results.map((r) => ({
        type: 'tool_result' as const,
        tool_use_id: r.id,
        content: r.content,
        is_error: r.isError,
      })),
    },
  ]
}

/** The second breakpoint: the last block of the last (user) message. */
function markLastForCache(messages: Anthropic.MessageParam[]): void {
  const last = messages.at(-1)
  if (!last || typeof last.content === 'string') return
  const block = last.content.at(-1)
  if (block && (block.type === 'text' || block.type === 'tool_result')) {
    block.cache_control = CACHE
  }
}

function toolsOf(req: AskRoundRequest): Anthropic.Tool[] {
  return req.tools.map((t) => ({
    name: t.name,
    description: t.description,
    input_schema: t.inputSchema as Anthropic.Tool.InputSchema,
    strict: true,
  }))
}

/** The answer: the last text block's JSON (tool calls come as their own blocks). */
function answerOf(message: Anthropic.Message): unknown {
  const text = message.content.findLast((b): b is Anthropic.TextBlock => b.type === 'text')
  if (!text) {
    throw new AskModelError('invalid_output', 'no text block', usageOf(message.usage))
  }
  try {
    return JSON.parse(text.text)
  } catch {
    throw new AskModelError('invalid_output', 'answer is not JSON', usageOf(message.usage))
  }
}

function responseOf(message: Anthropic.Message, final: boolean): AskRoundResponse {
  const usage = usageOf(message.usage)
  switch (message.stop_reason) {
    case 'refusal':
      throw new AskModelError('refusal', 'the model declined', usage)
    case 'max_tokens':
      throw new AskModelError('invalid_output', 'answer cut off at max_tokens', usage)
    case 'schema_enforcement_failed':
      // Later models report it; Claude 5.5 models don't (answer.ts validates either way).
      throw new AskModelError('invalid_output', 'the answer broke its schema', usage)
    case 'model_context_window_exceeded':
      throw new AskModelError('invalid_output', 'the context window ran out', usage)
    case 'pause_turn':
      // Only server tools pause a turn and Ask has none: treat it as no usable answer.
      throw new AskModelError('invalid_output', 'the turn paused', usage)
    case 'tool_use': {
      if (final) throw new AskModelError('invalid_output', 'tool call on the last round', usage)
      const calls = message.content.flatMap((b) =>
        b.type === 'tool_use' ? [{ id: b.id, name: b.name, input: b.input }] : [],
      )
      return { type: 'tools', assistant: message.content, calls, usage }
    }
    case 'end_turn':
    case 'stop_sequence':
    case null:
      return { type: 'answer', answer: answerOf(message), usage }
    default:
      throw new AskModelError('invalid_output', 'an unknown stop reason', usage)
  }
}

/** SDK errors as Ask's failures, most specific first (shared/error-codes.md). */
function failureOf(error: unknown): AskModelError {
  if (error instanceof AskModelError) return error
  if (error instanceof Anthropic.APIUserAbortError) {
    return new AskModelError('timeout', 'the 25 s budget ran out')
  }
  if (error instanceof Anthropic.APIConnectionTimeoutError) {
    return new AskModelError('timeout', 'the request timed out')
  }
  if (error instanceof Anthropic.RateLimitError) {
    return new AskModelError('rate_limited', 'rate limited')
  }
  if (error instanceof Anthropic.APIError) {
    return new AskModelError('api_error', `API error ${error.status ?? 'network'}`)
  }
  return new AskModelError('api_error', 'unexpected error calling the model')
}

export function anthropicAskModel(options: AnthropicAskModelOptions): AskModel {
  const client = new Anthropic({
    apiKey: options.apiKey,
    maxRetries: options.maxRetries ?? 1,
    ...(options.fetch ? { fetch: options.fetch } : {}),
    ...(options.timeoutMs ? { timeout: options.timeoutMs } : {}),
  })
  return {
    id: options.model,
    async round(req, signal) {
      try {
        const message = await client.messages.create(
          {
            model: options.model,
            max_tokens: MAX_TOKENS,
            thinking: { type: 'adaptive' },
            output_config: {
              effort: 'high',
              format: { type: 'json_schema', schema: req.answerSchema },
            },
            tools: toolsOf(req),
            tool_choice: req.final ? { type: 'none' } : { type: 'auto' },
            system: [{ type: 'text', text: req.system, cache_control: CACHE }],
            messages: messagesOf(req),
          },
          { signal },
        )
        return responseOf(message, req.final)
      } catch (error) {
        throw failureOf(error)
      }
    },
  }
}
