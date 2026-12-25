import type { AskStoredReply } from '@vento/shared'
import type { ServiceContext } from '@/access/context'
import type { AskHistoryTurn } from './model/model'
import { historyOf } from './store'

// The conversation so far, rebuilt on the server from stored questions and answers (spec "How it
// works" 10), never from the client. Earlier tool results aren't resent: the model sees each
// earlier answer as it gave it, and looks figures up again when it needs them. Failed, erased and
// in-progress questions are left out. Question text is read only through `historyOf` (the guard
// test in question-text.guard.test.ts).

type Ctx = Pick<ServiceContext, 'db' | 'organizationId' | 'member' | 'features'>

export async function historyFor(
  ctx: Ctx,
  conversationId: string,
  beforePosition: number,
): Promise<AskHistoryTurn[]> {
  const turns = await historyOf(ctx, conversationId)
  return turns.flatMap((t) => {
    if (t.position === null || t.position >= beforePosition) return []
    if (t.question === null || t.answer === null) return []
    return [historyTurnOf(t.question, t.answer)]
  })
}

/**
 * One earlier turn: the answer as the model wrote it (the JSON format), minus links and
 * suggestions. Its basis line shows it came from tools at the time (the prompt says so too).
 */
export function historyTurnOf(question: string, reply: AskStoredReply): AskHistoryTurn {
  const { kind, answer, basis } = reply
  return { question, answer: JSON.stringify({ kind, answer, basis: basis ?? '' }) }
}
