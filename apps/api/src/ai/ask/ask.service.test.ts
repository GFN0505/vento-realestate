import { ASK_COPY, type AskFailure, askInput } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { askQuestions } from '@/db/schema'
import { overdueWorld } from '@/modules/sales/overdue/overdue.test-world'
import { withRollback } from '@/test/db'
import {
  contextFor,
  createAskConversation,
  createCustomRole,
  createMember,
  createOrganization,
  setOverride,
  type TestOrg,
} from '@/test/factories'
import { askQuestion } from './ask.service'
import { type AskModel, AskModelError, type AskRoundRequest } from './model/model'
import { scriptedAskModel } from './model/scripted'

// Ask's service with the scripted model (plan ask-brick-1 §8): the e2e cases the mock answers,
// failures stored as failed and not counted, the daily limit before any model call, metering,
// links built on the server, history rebuilt from storage. No test calls Claude.

const home = { key: 'home' as const }

function ask(
  ctx: ServiceContext,
  question: string,
  model: AskModel | null,
  conversationId?: string | null,
) {
  return askQuestion(
    ctx,
    askInput.parse({ question, page: home, conversationId: conversationId ?? undefined }),
    { model },
  )
}

/** The scripted model, with every request kept for the test to look at. */
function spied(base: AskModel = scriptedAskModel()) {
  const requests: AskRoundRequest[] = []
  const model: AskModel = {
    id: base.id,
    round: vi.fn(async (req: AskRoundRequest, signal: AbortSignal) => {
      requests.push(structuredClone(req))
      return base.round(req, signal)
    }),
  }
  return { model, requests }
}

function failing(failure: AskFailure): AskModel {
  return {
    id: 'failing',
    round: async () => {
      throw new AskModelError(failure, 'test', {
        inputTokens: 10,
        outputTokens: 0,
        cacheReadTokens: 5,
        cacheWriteTokens: 0,
      })
    },
  }
}

/** A model that answers with exactly this JSON. */
function answering(answer: unknown): AskModel {
  return {
    id: 'fixed',
    round: async () => ({
      type: 'answer',
      answer,
      usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
    }),
  }
}

async function stored(tx: DbOrTx, org: Pick<TestOrg, 'id'>, id: string | null) {
  if (!id) throw new Error('expected a stored question')
  const [row] = await tx
    .select()
    .from(askQuestions)
    .where(and(eq(askQuestions.organizationId, org.id), eq(askQuestions.id, id)))
  return row
}

describe('askQuestion with the scripted model', { timeout: 60_000 }, () => {
  it('answers how much is overdue from the tool, with its basis, link and metering', () =>
    withRollback(async (tx) => {
      const w = await overdueWorld(tx)
      const ctx = await w.ctxOf(w.org.owner)
      const { model, requests } = spied()
      const out = await ask(ctx, 'How much is overdue across all projects?', model)
      expect(out.turn.reply).toMatchObject({
        kind: 'answered',
        answer: expect.stringMatching(/^≈₦[\d,]+ is overdue across 3 sales\.$/),
        basis: 'Based on 3 sales you have access to.',
        links: [{ key: 'overdue_buyers', href: '/sales/overdue' }],
      })
      expect(requests).toHaveLength(2)
      expect(requests[1]?.rounds[0]?.calls[0]?.name).toBe('collection_figures')
      const row = await stored(tx, w.org, out.turn.id)
      expect(row).toMatchObject({
        outcome: 'answered',
        kind: 'answered',
        model: 'scripted',
        rounds: 2,
        toolCalls: 1,
        inputTokens: 200,
        outputTokens: 100,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      })
      expect(row?.durationMs).toBeGreaterThanOrEqual(0)
    }))

  it('won’t approve anything, and links Approvals', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const ctx = await contextFor(tx, org.owner, org)
      const out = await ask(ctx, 'Approve the reschedule for SUB-0044', scriptedAskModel())
      expect(out.turn.reply).toMatchObject({
        kind: 'cannot_change',
        links: [{ key: 'approvals', href: '/approvals' }],
      })
      expect((await stored(tx, org, out.turn.id))?.outcome).toBe('refused')
    }))

  it('gives the due figures and says it doesn’t predict', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const ctx = await contextFor(tx, org.owner, org)
      const out = await ask(
        ctx,
        'What will we collect next quarter if everyone pays?',
        scriptedAskModel(),
      )
      expect(out.turn.reply).toMatchObject({
        kind: 'answered',
        answer: expect.stringContaining("I don't predict."),
        basis: null,
        links: [{ key: 'buyers_who_owe' }],
      })
    }))

  it('answers a how-to from its help article, and no help with the fixed copy', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const ctx = await contextFor(tx, org.owner, org)
      const how = await ask(ctx, 'How do I reschedule a payment plan?', scriptedAskModel())
      expect(how.turn.reply).toMatchObject({
        kind: 'answered',
        answer: expect.stringContaining('Reschedule a payment plan'),
        links: [{ key: 'subscriptions', href: '/sales/subscriptions' }],
      })
      // A how-to that names an action is still a how-to, not a request to change something.
      const record = await ask(
        ctx,
        'How do I record a receipt?',
        scriptedAskModel(),
        how.conversationId,
      )
      expect(record.turn.reply).toMatchObject({
        kind: 'answered',
        links: [{ key: 'receipts', href: '/finance/receipts' }],
      })
      const none = await ask(ctx, 'How do I run payroll?', scriptedAskModel(), how.conversationId)
      expect(none.turn.reply).toEqual({
        kind: 'no_help',
        answer: ASK_COPY.noHelp,
        basis: null,
        suggestions: [],
        links: [],
      })
    }))

  it('says a module isn’t switched on, by name, for the organization', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx, { name: 'Adebayo Homes' })
      await setOverride(tx, org, { kind: 'release', key: 'hr', enabled: false })
      const ctx = await contextFor(tx, org.owner, org)
      const out = await ask(ctx, 'Do we have payroll?', scriptedAskModel())
      expect(out.turn.reply).toMatchObject({
        kind: 'not_available',
        answer:
          "HR & payroll isn't switched on for Adebayo Homes. The Vento Real Estate team can switch it on.",
      })
    }))

  it('rebuilds history from storage, without earlier tool results', () =>
    withRollback(async (tx) => {
      const w = await overdueWorld(tx)
      const ctx = await w.ctxOf(w.org.owner)
      const first = await ask(ctx, 'How much is overdue?', scriptedAskModel())
      const { model, requests } = spied()
      await ask(ctx, 'And what is waiting for my approval?', model, first.conversationId)
      const history = requests[0]?.history ?? []
      expect(history).toHaveLength(1)
      expect(history[0]?.question).toBe('How much is overdue?')
      expect(JSON.parse(history[0]?.answer ?? '{}')).toEqual({
        kind: 'answered',
        answer: expect.stringContaining('is overdue across 3 sales'),
        basis: 'Based on 3 sales you have access to.',
      })
      expect(requests[0]?.rounds).toEqual([])
      expect(JSON.stringify(history)).not.toContain('by_project')
    }))
})

describe('askQuestion: failures and limits', () => {
  it.each(['timeout', 'rate_limited', 'api_error', 'refusal', 'invalid_output'] as const)(
    'stores %s as failed, metered, not counted, with the try-again reply',
    (failure) =>
      withRollback(async (tx) => {
        const org = await createOrganization(tx, { releaseGroup: 'standard' })
        await setOverride(tx, org, { kind: 'release', key: 'ai.ask', enabled: true })
        await setOverride(tx, org, { kind: 'feature', key: 'ai.ask', enabled: true })
        await setOverride(tx, org, {
          kind: 'limit',
          key: 'ask_questions_per_day',
          // 2: one failure stays under the failure cap (the same daily number).
          limitValue: '2.00',
        })
        const ctx = await contextFor(tx, org.owner, org)
        const out = await ask(ctx, 'How much is overdue?', failing(failure))
        expect(out.turn.reply).toMatchObject({ kind: 'unavailable', answer: ASK_COPY.unavailable })
        expect(await stored(tx, org, out.turn.id)).toMatchObject({
          outcome: 'failed',
          failure,
          model: 'failing',
          inputTokens: 10,
          cacheReadTokens: 5,
        })
        // It didn't count: the one question a day is still there.
        const next = await ask(ctx, 'How much is overdue?', scriptedAskModel(), out.conversationId)
        expect(next.turn.reply?.kind).toBe('answered')
      }),
  )

  it('fails "[mock: fail]" with the scripted model, and no model as no_model', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const ctx = await contextFor(tx, org.owner, org)
      const out = await ask(ctx, 'How much is overdue? [mock: fail]', scriptedAskModel())
      expect(out.turn.reply?.kind).toBe('unavailable')
      expect((await stored(tx, org, out.turn.id))?.failure).toBe('api_error')
      const none = await ask(ctx, 'How much is overdue?', null, out.conversationId)
      expect(none.turn.reply?.kind).toBe('unavailable')
      expect((await stored(tx, org, none.turn.id))?.failure).toBe('no_model')
    }))

  it('stores an answer outside the schema as invalid_output', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const ctx = await contextFor(tx, org.owner, org)
      const out = await ask(ctx, 'Overdue?', answering({ kind: 'answered', text: 'hi' }))
      expect((await stored(tx, org, out.turn.id))?.failure).toBe('invalid_output')
    }))

  it('retries once when the first answer is empty, then answers', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const ctx = await contextFor(tx, org.owner, org)
      const good = {
        kind: 'unclear',
        answer: 'Which figure?',
        basis: '',
        suggestions: [],
        links: [],
      }
      const replies = [{ ...good, answer: '' }, good]
      const usage = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 }
      const round = vi.fn(async () => ({ type: 'answer' as const, answer: replies.shift(), usage }))
      const out = await ask(ctx, 'Units?', { id: 'flaky', round })
      expect(round).toHaveBeenCalledTimes(2)
      expect(out.turn.reply?.answer).toBe('Which figure?')
      expect((await stored(tx, org, out.turn.id))?.rounds).toBe(2)
    }))

  it('gives a fixed phrase as every AskModelError reason, since the failure log keeps it', async () => {
    const { readdirSync, readFileSync } = await import('node:fs')
    const dir = new URL('./', import.meta.url)
    const files = readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter(
      (f) => f.endsWith('.ts') && !f.endsWith('.test.ts'),
    )
    const calls = files.flatMap((f) =>
      [...readFileSync(new URL(f, dir), 'utf8').matchAll(/new AskModelError\(([^)]*)\)/g)].map(
        (m) => `${f}: ${m[1]}`,
      ),
    )
    expect(calls.length).toBeGreaterThan(5)
    // A literal phrase, or the one template that adds only the HTTP status.
    const fixed =
      /^[^:]+: '[a-z_]+',\s*('[a-z0-9 ,_-]+'|`API error \$\{error\.status \?\? 'network'\}`)/i
    for (const call of calls) expect(call).toMatch(fixed)
  })

  it('stops a model that keeps calling tools after the last round', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const ctx = await contextFor(tx, org.owner, org)
      const loop: AskModel = {
        id: 'loop',
        round: vi.fn(async () => ({
          type: 'tools' as const,
          assistant: null,
          calls: Array.from({ length: 8 }, (_, i) => ({
            id: `c${i}`,
            name: 'approvals_waiting',
            input: { parts: ['for_me'] },
          })),
          usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
        })),
      }
      const out = await ask(ctx, 'Overdue?', loop)
      expect(loop.round).toHaveBeenCalledTimes(4)
      expect(await stored(tx, org, out.turn.id)).toMatchObject({
        failure: 'invalid_output',
        rounds: 4,
        toolCalls: 32,
      })
    }))

  it('answers the 41st question of the day with the limit, and calls no model', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx, { releaseGroup: 'standard' })
      await setOverride(tx, org, { kind: 'release', key: 'ai.ask', enabled: true })
      await setOverride(tx, org, { kind: 'feature', key: 'ai.ask', enabled: true })
      for (let i = 0; i < 4; i++) {
        await createAskConversation(tx, org, org.ownerMemberId, Array(10).fill({}))
      }
      const ctx = await contextFor(tx, org.owner, org)
      const { model } = spied()
      const out = await ask(ctx, 'How much is overdue?', model)
      expect(out.turn.reply?.kind).toBe('limit_reached')
      expect(out.turn.id).toBeNull()
      expect(model.round).not.toHaveBeenCalled()
    }))
})

describe('askQuestion: links and basis', () => {
  it('builds links on the server and drops any the person can’t open or the tools didn’t make', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const role = await createCustomRole(tx, org, {
        name: 'Sales desk',
        permissions: { sales: ['view'] },
      })
      const desk = await createMember(tx, org, { role: 'viewer', roleId: role.id })
      const ctx = await contextFor(tx, desk.user, org)
      const out = await ask(
        ctx,
        'Where do I look?',
        answering({
          kind: 'answered',
          answer: 'Here.',
          basis: 'Based on 99 sales you have access to.',
          suggestions: ['One', '', 'Two', 'Three', 'Four'],
          links: [
            { key: 'land', ref: '' },
            { key: 'project', ref: '' },
            { key: 'units', ref: 'L9' },
            { key: 'units', ref: '' },
            { key: 'approvals', ref: '' },
          ],
        }),
      )
      expect(out.turn.reply).toMatchObject({
        kind: 'answered',
        // A basis no tool gave is dropped.
        basis: null,
        suggestions: ['One', 'Two', 'Three'],
        links: [
          { key: 'units', href: '/sales/units' },
          { key: 'approvals', href: '/approvals' },
        ],
      })
    }))
})
