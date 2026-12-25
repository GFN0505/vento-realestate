import { os as baseOs } from '@orpc/server'
import { ASK_PER_MINUTE } from '@vento/shared'
import type { AuthUser } from '@/access/context'
import { requirePermission } from '@/access/middleware'
import { serviceContext } from '@/access/service-context'
import type { BaseContext } from '@/context'
import { tooManyRequests } from '@/lib/errors'
import { member } from '@/orpc'
import { askQuestion } from './ask.service'
import { getConversation } from './conversation'

// Ask (decision 0069). `member.ask.*` rides `ai.ask`, so the gate answers NOT_FOUND before any
// permission; then AI view (decision 0070). Ask has its own router and error handling, so
// nothing else in the app waits on it.

const view = requirePermission('ai', 'view', 'use Ask')

/** 12 questions a minute per person, with Ask's own wording. */
const askRate = baseOs
  .$context<BaseContext & { user: AuthUser }>()
  .middleware(async ({ context, next }) => {
    const wait = context.rateLimiter.hit(`ask:${context.user.id}`, ASK_PER_MINUTE)
    if (wait > 0) {
      throw tooManyRequests("You're asking quickly. Wait a minute and try again.", wait)
    }
    return next()
  })

export const askRouter = {
  ask: member.ask.ask
    .use(view)
    .use(askRate)
    .handler(({ input, context }) =>
      askQuestion(serviceContext(context), input, { now: context.now }),
    ),
  conversation: member.ask.conversation
    .use(view)
    .handler(({ input, context }) => getConversation(serviceContext(context), input)),
}
