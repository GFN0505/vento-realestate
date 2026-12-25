import { type AskPage, addDays, askInput, dueDateText, subscriptionRef } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { ServiceContext } from '@/access/context'
import { subscriptions, units } from '@/db/schema'
import { INSTALMENT } from '@/modules/payments/reschedule/reschedule.test-world'
import {
  type SalesRescheduleWorld,
  salesRescheduleWorld,
} from '@/modules/sales/reschedule/reschedule.test-world'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { contextFor, createOrganization } from '@/test/factories'
import { askQuestion } from './ask.service'
import { getConversation } from './conversation'
import { scriptedAskModel } from './model/scripted'

// Ask brick 2 through the service with the scripted model (plan ask-brick-2 §11 *E2E*): the
// record questions Playwright asks (why rescheduled, a follow-up, this sale, not found) and the
// record page's first example. No test calls Claude.

const T = { timeout: 60_000 }

function ask(ctx: ServiceContext, question: string, page: AskPage, conversationId?: string) {
  return askQuestion(ctx, askInput.parse({ question, page, conversationId }), {
    model: scriptedAskModel(),
  })
}

async function rescheduledSale(w: SalesRescheduleWorld) {
  await w.rule()
  const { sub } = await w.partPaid('A-02', [INSTALMENT])
  const asked = await w.ask(sub, {
    months: 18,
    nextDueOn: addDays(TODAY, 30),
    note: 'Lost a contract in November, can pay from February',
  })
  await w.approved(asked.requestId)
  const [row] = await w.tx
    .select({ n: subscriptions.number })
    .from(subscriptions)
    .where(eq(subscriptions.id, sub))
  return { sub, ref: subscriptionRef(row?.n ?? 0) }
}

describe('Ask about one sale, with the scripted model', T, () => {
  it('says why a sale was rescheduled, then how much it still owes', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      const { sub, ref } = await rescheduledSale(w)
      const ctx = await w.ctxOf(w.org.owner)
      const why = await ask(ctx, `Why was ${ref} rescheduled?`, { key: 'home' })
      expect(why.turn.reply).toMatchObject({
        kind: 'answered',
        answer: expect.stringContaining(
          `${ref} was rescheduled on ${dueDateText(TODAY)}, from 24 to 18 months. Reason: Buyer asked for more time (“Lost a contract in November, can pay from February”). Grace Umeh asked and Aisha Bello approved.`,
        ),
        basis: `Based on 1 reschedule on ${ref}.`,
        links: [
          {
            key: 'subscription',
            label: `${ref} · Activity`,
            href: `/sales/subscriptions/${sub}?activity=1`,
          },
        ],
      })
      const owe = await ask(
        ctx,
        'And how much does it still owe?',
        { key: 'home' },
        why.conversationId ?? undefined,
      )
      expect(owe.turn.reply).toMatchObject({
        kind: 'answered',
        answer: expect.stringMatching(
          new RegExp(`^${ref} has ₦[\\d,]+ left to pay, \\d+% paid\\.$`),
        ),
        basis: `Based on ${ref}'s page.`,
        links: [{ key: 'subscription', label: ref, href: `/sales/subscriptions/${sub}` }],
      })
    }))

  it('answers "this sale" from the sale’s page, and a limited member’s not found', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      const { sub, ref } = await rescheduledSale(w)
      const owner = await w.ctxOf(w.org.owner)
      const page: AskPage = { key: 'subscription', recordId: sub }
      const here = await ask(owner, 'What happened on this sale?', page)
      expect(here.turn.reply).toMatchObject({
        kind: 'answered',
        answer: expect.stringMatching(
          new RegExp(`^\\d+ things happened on ${ref}\\. The latest: `),
        ),
        links: [{ key: 'subscription', href: `/sales/subscriptions/${sub}?activity=1` }],
      })
      const funmi = await w.ctxOf(w.funmi.user)
      const theirs = await ask(funmi, `Why was ${ref} rescheduled?`, { key: 'home' })
      expect(theirs.turn.reply).toEqual({
        kind: 'answered',
        answer: `I can't find ${ref} among the sales you can open. Check the number and ask again.`,
        basis: null,
        suggestions: [],
        links: [],
      })
    }))
})

describe('the record page’s first example', T, () => {
  it('names the sale or unit the panel is open on, and ignores one the person can’t open', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      const sub = await w.offer('A-02')
      const [unit] = await tx
        .select({ id: units.id })
        .from(units)
        .where(and(eq(units.organizationId, w.org.id), eq(units.number, 'A-02')))
      if (!unit) throw new Error('no A-02')
      const owner = await w.ctxOf(w.org.owner)
      const general = (await getConversation(owner, {})).examples
      const onSale = await getConversation(owner, { page: { key: 'subscription', recordId: sub } })
      expect(onSale.examples[0]).toMatch(/^What happened on SUB-\d{4}\?$/)
      expect(onSale.examples).toHaveLength(5)
      expect(onSale.examples.slice(1)).toEqual(general.slice(0, 4))
      const onUnit = await getConversation(owner, { page: { key: 'unit', recordId: unit.id } })
      expect(onUnit.examples[0]).toBe("Who changed A-02's price?")
      // Funmi can't open Victoria Gardens; another organization's owner can't either.
      const funmi = await w.ctxOf(w.funmi.user)
      const theirs = await getConversation(funmi, { page: { key: 'unit', recordId: unit.id } })
      expect(theirs.examples).toEqual((await getConversation(funmi, {})).examples)
      const other = await createOrganization(tx)
      const outsider = await contextFor(tx, other.owner, other)
      const forged = await getConversation(outsider, {
        page: { key: 'subscription', recordId: sub },
      })
      expect(forged.examples.join(' ')).not.toMatch(/SUB-/)
    }))
})
