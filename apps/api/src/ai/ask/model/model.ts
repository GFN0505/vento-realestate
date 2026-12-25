import type { AskFailure } from '@vento/shared'

// The provider seam for Ask (spec "How it works" 1, decision 0069): the service runs the loop
// (rounds, tools in a read-only transaction, the 25 s budget) and a model answers one round at a
// time. Two implementations: the Anthropic SDK (anthropic.ts) and the scripted mock (scripted.ts)
// that Vitest and Playwright use. Nothing outside this folder imports the SDK.

/** A tool as the model sees it: strict JSON schema, the same list for every person. */
export type AskToolSpec = {
  name: string
  description: string
  inputSchema: Record<string, unknown>
}

/** An earlier question and its stored answer, rebuilt on the server (never tool results). */
export type AskHistoryTurn = { question: string; answer: string }

export type AskToolCall = { id: string; name: string; input: unknown }
export type AskToolResult = { id: string; content: string; isError: boolean }

/**
 * One finished round inside this question: what the model sent (opaque: the SDK keeps its own
 * blocks so thinking passes back unchanged) and the results the service ran for it.
 */
export type AskRoundRecord = { assistant: unknown; calls: AskToolCall[]; results: AskToolResult[] }

export type AskRoundRequest = {
  /** The frozen system prompt: first, byte-identical on every request, so it caches. */
  system: string
  tools: readonly AskToolSpec[]
  /** The answer's JSON schema (output_config.format). */
  answerSchema: Record<string, unknown>
  history: readonly AskHistoryTurn[]
  /** The context lines: after the cached prefix, re-read by the server for every question. */
  context: string
  question: string
  /** Rounds already run for this question, oldest first. */
  rounds: readonly AskRoundRecord[]
  /** The last round allowed: the model must answer now, no more tools. */
  final: boolean
}

export type AskUsage = {
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
}

export type AskRoundResponse =
  | { type: 'tools'; assistant: unknown; calls: AskToolCall[]; usage: AskUsage }
  /** `answer` is the parsed JSON, validated by the service (answer.ts). */
  | { type: 'answer'; answer: unknown; usage: AskUsage }

export interface AskModel {
  /** Recorded with the question's metering (its `model` column). */
  readonly id: string
  round(request: AskRoundRequest, signal: AbortSignal): Promise<AskRoundResponse>
}

/** A model failure the service stores as `failed` (it doesn't count) with the try-again reply. */
export class AskModelError extends Error {
  constructor(
    readonly failure: AskFailure,
    message: string,
    /** Tokens spent before it failed (a refusal, an invalid answer), still metered. */
    readonly usage: AskUsage | null = null,
  ) {
    super(message)
    this.name = 'AskModelError'
  }
}

export const NO_USAGE: AskUsage = {
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
}

export function addUsage(a: AskUsage, b: AskUsage | null): AskUsage {
  if (!b) return a
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    cacheReadTokens: a.cacheReadTokens + b.cacheReadTokens,
    cacheWriteTokens: a.cacheWriteTokens + b.cacheWriteTokens,
  }
}
