import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { at, inLagosAt } from '@/modules/payments/reminders/reminders.test-world'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { createCustomRole, createMember } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { owedScenario } from './owed.test-world'

// Send reminder from Buyers who owe (Finance slice 1, Q1): Finance create sends through payments'
// own manual reminders, so the once-a-day rule is shared with Sales' page and nothing goes out
// from 20:00 to 08:00 Lagos.

describe('finance.reminders', { timeout: 60_000 }, () => {
  inLagosAt()

  it('sends what the preview showed, once a day across Finance’s and Sales’ pages', () =>
    withRollback(async (tx) => {
      const w = await owedScenario(tx)
      const { client, mailer } = w.client(w.aisha.user)
      const ids = [w.sales.late]
      const [item] = (await client.finance.reminders.preview({ subscriptionIds: ids })).items
      expect(item).toMatchObject({ skip: null, maskedEmail: 'a•••@example.com' })
      const input = { subscriptionIds: ids, requestKey: randomUUID() }
      expect(await client.finance.reminders.send(input)).toEqual({
        sent: 1,
        failed: 0,
        unknown: 0,
        skipped: [],
      })
      expect(mailer.to('adaeze.okonkwo@example.com')[0]?.subject).toBe(item?.subject)
      // The same key answers as the first time; nothing goes twice.
      expect((await client.finance.reminders.send(input)).sent).toBe(1)
      expect(mailer.to('adaeze.okonkwo@example.com')).toHaveLength(1)
      const [r] = await w.reminders(w.sales.late)
      expect(r).toMatchObject({ kind: 'manual', status: 'sent', sentByUserId: w.aisha.user.id })
      const [event] = await w.audits('sales.reminder.sent')
      expect(event?.metadata).toMatchObject({ requestKey: input.requestKey, via: 'finance' })
      // Sales' page sees today's reminder.
      const sales = w.client(w.grace.user).client
      expect((await sales.sales.reminders.preview({ subscriptionIds: ids })).items[0]?.skip).toBe(
        'reminded_today',
      )
      expect(
        (await client.finance.reminders.preview({ subscriptionIds: ids })).items[0]?.skip,
      ).toBe('reminded_today')
    }))

  it('refuses to send between 8pm and 8am Lagos time', () =>
    withRollback(async (tx) => {
      const w = await owedScenario(tx)
      // The request's clock (the e2e seam) says 20:30 Lagos.
      const { client, mailer } = clientAs(tx, w.aisha.user, {
        activeOrganizationId: w.org.id,
        now: at(TODAY, '20:30'),
      })
      await expect(
        client.finance.reminders.send({
          subscriptionIds: [w.sales.late],
          requestKey: randomUUID(),
        }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'quiet_hours' } })
      expect(mailer.messages).toEqual([])
    }))

  it('answers not found for the whole call when any sale is outside the member’s companies', () =>
    withRollback(async (tx) => {
      const w = await owedScenario(tx)
      const { client, mailer } = w.client(w.funmi.user)
      const subscriptionIds = [w.sales.pvLate, w.sales.late]
      await expect(client.finance.reminders.preview({ subscriptionIds })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      await expect(
        client.finance.reminders.send({ subscriptionIds, requestKey: randomUUID() }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      expect(mailer.messages).toEqual([])
      expect(await w.reminders()).toEqual([])
    }))

  it('shows a promise to pay only to people who see Sales', () =>
    withRollback(async (tx) => {
      const w = await owedScenario(tx)
      const subscriptionIds = [w.sales.late]
      await w.client(w.grace.user).client.sales.calls.log({
        subscriptionId: w.sales.late,
        outcome: 'promised_to_pay',
        promiseOn: w.day(5),
      })
      const collector = await createCustomRole(tx, w.org, {
        name: 'Collections clerk',
        permissions: { finance: ['view', 'create'] },
      })
      const clerk = await createMember(tx, w.org, { role: 'viewer', roleId: collector.id })
      const theirs = await w
        .client(clerk.user)
        .client.finance.reminders.preview({ subscriptionIds })
      expect(theirs.items[0]).toMatchObject({ skip: null, promiseOn: null })
      const aisha = await w
        .client(w.aisha.user)
        .client.finance.reminders.preview({ subscriptionIds })
      expect(aisha.items[0]).toMatchObject({ skip: null, promiseOn: w.day(5) })
    }))
})
