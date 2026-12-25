import type { AskInput, AskOutput, AskStoredReply, AskTurn } from '@vento/shared'
import type { ServiceContext } from '@/access/context'
import { lagosIsoDate } from '@/lib/format'
import { logger } from '@/lib/logger'
import { ANSWER_JSON_SCHEMA, modelAnswer, parseAnswer, storedReplyOf } from './answer'
import { historyFor } from './history'
import {
  type AskHistoryTurn,
  type AskModel,
  AskModelError,
  type AskRoundRecord,
  type AskToolResult,
  type AskUsage,
  addUsage,
  NO_USAGE,
} from './model/model'
import { selectModel } from './model/select'
import { contextLines, SYSTEM_PROMPT } from './prompt'
import { fixedReply, replyFromStored } from './reply'
import { type AskMetering, failQuestion, finishQuestion, reserveQuestion } from './store'
import { ASK_TOOL_SPECS, ASK_TOOLS, runTool } from './tools'
import { LinkBook, type ToolContext } from './tools/parts'
import { recordPageOf } from './tools/records'

// One question (spec "How it works", plan ask-brick-1 §2): reserve it (the daily limit and the
// conversation's 10), rebuild history and context on the server, then let the model look things
// up with the tools (each part in a read-only transaction, inside the person's own limits) for
// at most 4 rounds and 25 seconds. The answer is checked (schema, basis, links) and stored; a
// failure is stored as failed, doesn't count, and answers "Ask isn't answering right now".

export type AskDeps = {
  /** The model; default `selectModel()` (Claude with a key, the scripted mock without). */
  model?: AskModel | null
  /** The request's clock (`context.now`), so tests can pin the Lagos day. */
  now?: () => Date
}

/** Rounds per question; the last one must answer (no tools). */
export const MAX_ROUNDS = 4
/** Tool calls run per round; more get an error result the model can recover from. */
export const MAX_CALLS_PER_ROUND = 6
/** The whole question's budget, model and tools together (spec: over 25 s fails). */
export const ASK_BUDGET_MS = 25_000

const TOO_MANY = JSON.stringify({ error: 'Too many lookups at once; ask for parts together.' })

type Loop = { reply: AskStoredReply; usage: AskUsage; rounds: number; toolCalls: number }

/** Basis lines tools gave this question: an answer's basis must be one of them. */
function basesIn(content: string, into: Set<string>) {
  for (const m of content.matchAll(/"basis":("(?:[^"\\]|\\.)*")/g)) {
    try {
      into.add(JSON.parse(m[1] ?? '""') as string)
    } catch {
      // A malformed fragment can't be a basis; skip it.
    }
  }
}

export type AskProgress = { usage: AskUsage; rounds: number; toolCalls: number }

/**
 * The model loop for one question, storing nothing (the eval runner calls it too). Throws
 * AskModelError on any failure; `progress` holds what was spent so far either way.
 */
export async function runQuestion(
  ctx: ServiceContext,
  model: AskModel,
  input: Pick<AskInput, 'question' | 'page'>,
  history: readonly AskHistoryTurn[],
  now: Date,
  signal: AbortSignal,
  progress: AskProgress,
): Promise<Loop> {
  const context = await contextLines(ctx, input.page, now)
  const links = new LinkBook()
  // The page pointer as the tools may use it ("this sale"): re-read in the person's limits.
  const page = await recordPageOf(ctx, input.page)
  const toolCtx: ToolContext = { ...ctx, today: lagosIsoDate(now), now, links, page }
  const bases = new Set<string>()
  const rounds: AskRoundRecord[] = []
  // Now and then (live check: about 1 in 6) Haiku ends round 1 with an empty answer instead of
  // calling a tool. One retry of the same request (its prefix is cached) recovers it.
  let retried = false
  for (let i = 0; i < MAX_ROUNDS; i++) {
    const response = await model.round(
      {
        system: SYSTEM_PROMPT,
        tools: ASK_TOOL_SPECS,
        answerSchema: ANSWER_JSON_SCHEMA,
        history,
        context,
        question: input.question,
        rounds,
        final: i === MAX_ROUNDS - 1,
      },
      signal,
    )
    progress.usage = addUsage(progress.usage, response.usage)
    progress.rounds += 1
    if (response.type === 'answer') {
      if (!retried && i < MAX_ROUNDS - 1 && !modelAnswer.safeParse(response.answer).success) {
        retried = true
        i--
        continue
      }
      // Usage is already counted in progress; the error carries only a round's own (model errors).
      const answer = parseAnswer(response.answer, null)
      const reply = await storedReplyOf(ctx, links, bases, answer)
      return { reply, ...progress }
    }
    const results: AskToolResult[] = []
    for (const [n, call] of response.calls.entries()) {
      if (n >= MAX_CALLS_PER_ROUND) {
        results.push({ id: call.id, content: TOO_MANY, isError: true })
        continue
      }
      const out = await runTool(toolCtx, call.name, call.input, ASK_TOOLS)
      basesIn(out.content, bases)
      results.push({ id: call.id, ...out })
    }
    progress.toolCalls += response.calls.length
    if (signal.aborted) throw new AskModelError('timeout', 'over budget')
    rounds.push({ assistant: response.assistant, calls: response.calls, results })
  }
  throw new AskModelError('invalid_output', 'no answer within the rounds')
}

function meteringOf(
  model: AskModel | null,
  progress: AskProgress,
  startedAt: number,
): Partial<AskMetering> {
  return {
    model: model?.id ?? null,
    ...progress.usage,
    rounds: progress.rounds,
    toolCalls: progress.toolCalls,
    durationMs: Date.now() - startedAt,
  }
}

/**
 * One question from the signed-in member. Limit reached and a full conversation store nothing
 * and call no model; every reply has the same shape (`turn.reply.kind`).
 */
export async function askQuestion(
  ctx: ServiceContext,
  input: AskInput,
  deps: AskDeps = {},
): Promise<AskOutput> {
  const now = deps.now?.() ?? new Date()
  const reservation = await reserveQuestion(
    ctx,
    { question: input.question, conversationId: input.conversationId, pageKey: input.page.key },
    now,
  )
  const unsaved = (reply: AskTurn['reply']): AskTurn => ({
    id: null,
    position: null,
    askedAt: now.toISOString(),
    question: input.question,
    reply,
  })
  if (reservation.kind === 'limit_reached') {
    return {
      conversationId: reservation.conversationId,
      turn: unsaved(fixedReply('limit_reached', reservation.limit)),
      full: false,
    }
  }
  // Today's failures reached the daily number (lane A fix pass): try again, no model call.
  if (reservation.kind === 'unavailable') {
    return {
      conversationId: reservation.conversationId,
      turn: unsaved(fixedReply('unavailable')),
      full: false,
    }
  }
  if (reservation.kind === 'conversation_full') {
    return {
      conversationId: reservation.conversationId,
      turn: unsaved(fixedReply('conversation_full')),
      full: true,
    }
  }
  const saved = (reply: AskTurn['reply']): AskOutput => ({
    conversationId: reservation.conversationId,
    turn: {
      id: reservation.questionId,
      position: reservation.position,
      askedAt: reservation.askedAt.toISOString(),
      question: input.question,
      reply,
    },
    full: reservation.full,
  })

  const model = deps.model === undefined ? selectModel() : deps.model
  if (!model) {
    await failQuestion(ctx, reservation.questionId, 'no_model', {}, now)
    return saved(fixedReply('unavailable'))
  }

  const startedAt = Date.now()
  const progress: AskProgress = { usage: NO_USAGE, rounds: 0, toolCalls: 0 }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), ASK_BUDGET_MS)
  try {
    const history = await historyFor(ctx, reservation.conversationId, reservation.position)
    const done = await runQuestion(ctx, model, input, history, now, controller.signal, progress)
    await finishQuestion(
      ctx,
      reservation.questionId,
      done.reply,
      meteringOf(model, progress, startedAt),
      now,
    )
    return saved(replyFromStored(ctx, done.reply))
  } catch (error) {
    const failure = error instanceof AskModelError ? error.failure : 'api_error'
    // A failed round's own tokens (a refusal, an over-long answer) are still metered.
    if (error instanceof AskModelError) progress.usage = addUsage(progress.usage, error.usage)
    // Never the question or an SDK error's text: either could carry personal data. An
    // AskModelError's message is always a fixed phrase (checked by a test), so it's the reason.
    const reason = error instanceof AskModelError ? error.message : undefined
    logger.warn('ask_failed', { failure, reason, rounds: progress.rounds, model: model.id })
    await failQuestion(
      ctx,
      reservation.questionId,
      failure,
      meteringOf(model, progress, startedAt),
      now,
    )
    return saved(fixedReply('unavailable'))
  } finally {
    clearTimeout(timer)
  }
}
