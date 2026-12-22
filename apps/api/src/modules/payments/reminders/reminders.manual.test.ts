import { randomUUID } from 'node:crypto'
import { addDays, dueDateText as dueText } from '@vento/shared'
import { describe, expect, it, vi } from 'vitest'
import { paymentSettings } from '@/db/schema'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { createBuyer, createKyc, createMember, setOverride } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { tippingOffIn } from '@/test/tipping-off'
import { at, inLagosAt, remindersWorld, reverseForAml } from './reminders.test-world'

// Send reminder (Sales slice 7 plan §8): the preview is what goes; at most one a sale a Lagos
// day, automatic ones included; up to 50; idempotent on the request key; an id outside the
// member's limits fails the whole call; the audit holds ids and counts only; a promise doesn't
// stop a manual reminder; the history and Overdue buyers show it.

const ADAEZE = 'adaeze.okonkwo@example.com'

describe('sales.reminders', { timeout: 30_000 }, () => {
  inLagosAt()
  it('sends exactly what the preview showed, to the buyer only, and audits ids and counts', () =>
    withRollback(async (tx) => {
      const w = await remindersWorld(tx)
      const sale = await w.activeSale('A-02', { dueOn: w.day(-10) })
      const { client, mailer } = w.client(w.grace.user)
      const preview = await client.sales.reminders.preview({ subscriptionIds: [sale.id] })
      const [item] = preview.items
      expect(item).toMatchObject({ skip: null, maskedEmail: 'a•••@example.com' })
      expect(item?.lines[0]).toMatch(
        /^Hello Adaeze, ₦2,479,167\.00 for Unit A-02, .* overdue since/,
      )
      const requestKey = randomUUID()
      const out = await client.sales.reminders.send({ subscriptionIds: [sale.id], requestKey })
      expect(out).toEqual({ sent: 1, failed: 0, unknown: 0, skipped: [] })
      const sent = mailer.to(ADAEZE)
      expect(sent).toHaveLength(1)
      expect(sent[0]?.subject).toBe(item?.subject)
      expect(sent[0]?.text.split('\n').slice(0, item?.lines.length)).toEqual(item?.lines)
      expect(mailer.messages.map((m) => m.to)).toEqual([ADAEZE])
      const [r] = await w.reminders(sale.id)
      expect(r).toMatchObject({ kind: 'manual', status: 'sent', sentByUserId: w.grace.user.id })
      expect(await w.stages(sale.id)).toEqual([])
      const [event] = await w.audits('sales.reminder.sent')
      expect(event).toMatchObject({ targetType: 'subscription', targetId: sale.id })
      expect(event?.metadata).toEqual({
        requestKey,
        reminderId: r?.id,
        retry: false,
        entityId: w.vg.entityId,
        projectId: w.vg.id,
      })
      expect(JSON.stringify(event)).not.toMatch(/example\.com|Hello/)
    }))

  it('answers a repeated request key as the first time, sending nothing twice', () =>
    withRollback(async (tx) => {
      const w = await remindersWorld(tx)
      const sale = await w.activeSale('A-02', { dueOn: w.day(-10) })
      const { client, mailer } = w.client(w.grace.user)
      const input = { subscriptionIds: [sale.id], requestKey: randomUUID() }
      const first = await client.sales.reminders.send(input)
      expect(await client.sales.reminders.send(input)).toEqual(first)
      expect(mailer.messages).toHaveLength(1)
    }))

  it('skips a sale reminded today, automatic and manual together', () =>
    withRollback(async (tx) => {
      const w = await remindersWorld(tx)
      const auto = await w.activeSale('A-02', { dueOn: TODAY })
      const manual = await w.activeSale('A-03', { dueOn: w.day(-10) })
      await w.turnOn()
      const { client } = w.client(w.grace.user)
      await client.sales.reminders.send({ subscriptionIds: [manual.id], requestKey: randomUUID() })
      expect(await w.run()).toMatchObject({ sent: 1, skipped: { remindedToday: 0 } })
      const preview = await client.sales.reminders.preview({
        subscriptionIds: [auto.id, manual.id],
      })
      expect(preview.items.map((i) => i.skip)).toEqual(['reminded_today', 'reminded_today'])
      expect(
        await client.sales.reminders.send({
          subscriptionIds: [auto.id, manual.id],
          requestKey: randomUUID(),
        }),
      ).toEqual({
        sent: 0,
        failed: 0,
        unknown: 0,
        skipped: [
          { subscriptionId: auto.id, reason: 'reminded_today' },
          { subscriptionId: manual.id, reason: 'reminded_today' },
        ],
      })
      // The automatic stage wasn't recorded for the sale reminded by hand: it comes tomorrow.
      expect(await w.stages(manual.id)).toEqual([])
    }))

  it('skips a buyer without an email and a sale with nothing due within 7 days', () =>
    withRollback(async (tx) => {
      const w = await remindersWorld(tx)
      const bayo = await createBuyer(tx, w.org, { name: 'Bayo Ade', email: null })
      await createKyc(tx, w.org, bayo, { savedBy: w.grace.user, status: 'verified' })
      const noEmail = await w.activeSale('A-02', { contactId: bayo.id, dueOn: w.day(-10) })
      const later = await w.activeSale('A-03', { dueOn: w.day(8) })
      const soon = await w.activeSale('C-01', { dueOn: w.day(7) })
      const { client } = w.client(w.grace.user)
      const preview = await client.sales.reminders.preview({
        subscriptionIds: [noEmail.id, later.id, soon.id],
      })
      expect(preview.items.map((i) => [i.skip, i.maskedEmail])).toEqual([
        ['no_email', null],
        ['not_overdue_or_due', 'a•••@example.com'],
        [null, 'a•••@example.com'],
      ])
      expect(preview.items[2]?.lines[0]).toContain(`is due on ${dueText(addDays(TODAY, 7))}`)
    }))

  it('still sends by hand through a promise, and shows it', () =>
    withRollback(async (tx) => {
      const w = await remindersWorld(tx)
      const sale = await w.activeSale('A-02', { dueOn: w.day(-10) })
      const { client } = w.client(w.grace.user)
      await client.sales.calls.log({
        subscriptionId: sale.id,
        outcome: 'promised_to_pay',
        promiseOn: w.day(5),
      })
      const preview = await client.sales.reminders.preview({ subscriptionIds: [sale.id] })
      expect(preview.items[0]).toMatchObject({ skip: null, promiseOn: w.day(5) })
      const out = await client.sales.reminders.send({
        subscriptionIds: [sale.id],
        requestKey: randomUUID(),
      })
      expect(out.sent).toBe(1)
    }))

  it('refuses more than 50 sales at a time', () =>
    withRollback(async (tx) => {
      const w = await remindersWorld(tx)
      const { client } = w.client(w.grace.user)
      const ids = Array.from({ length: 51 }, () => randomUUID())
      await expect(
        client.sales.reminders.send({ subscriptionIds: ids, requestKey: randomUUID() }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
      await expect(client.sales.reminders.preview({ subscriptionIds: ids })).rejects.toMatchObject({
        code: 'BAD_REQUEST',
      })
    }))

  it('fails the whole call when one sale is outside a company-limited member’s reach', () =>
    withRollback(async (tx) => {
      const w = await remindersWorld(tx)
      const vg = await w.activeSale('A-02', { dueOn: w.day(-10) })
      const limited = await createMember(tx, w.org, {
        role: 'sales',
        name: 'Ola Parkview',
        entityIds: [w.parkview.id],
      })
      const { client, mailer } = w.client(limited.user)
      await expect(
        client.sales.reminders.preview({ subscriptionIds: [vg.id] }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await expect(
        client.sales.reminders.send({ subscriptionIds: [vg.id], requestKey: randomUUID() }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      expect(await w.reminders()).toEqual([])
      expect(mailer.messages).toEqual([])
    }))

  it('lets a project-limited member remind buyers on their project only', () =>
    withRollback(async (tx) => {
      const w = await remindersWorld(tx)
      const vg = await w.activeSale('A-02', { dueOn: w.day(-10) })
      const onVg = await createMember(tx, w.org, {
        role: 'sales',
        name: 'Ife Victoria',
        projectIds: [w.vg.id],
      })
      const onPv = await createMember(tx, w.org, {
        role: 'sales',
        name: 'Uche Parkview',
        projectIds: [w.pv.id],
      })
      const send = (user: typeof onVg.user) =>
        w
          .client(user)
          .client.sales.reminders.send({ subscriptionIds: [vg.id], requestKey: randomUUID() })
      await expect(send(onPv.user)).rejects.toMatchObject({ code: 'NOT_FOUND' })
      expect(await send(onVg.user)).toMatchObject({ sent: 1 })
    }))

  it('is unavailable without finance', () =>
    withRollback(async (tx) => {
      const w = await remindersWorld(tx)
      const sale = await w.activeSale('A-02', { dueOn: w.day(-10) })
      await setOverride(tx, w.org, { kind: 'release', key: 'finance', enabled: false })
      const { client } = w.client(w.grace.user)
      await expect(
        client.sales.reminders.preview({ subscriptionIds: [sale.id] }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))

  it('shows the reminder in the sale’s history and as the last contact on Overdue buyers', () =>
    withRollback(async (tx) => {
      const w = await remindersWorld(tx)
      const sale = await w.activeSale('A-02', { dueOn: w.day(-10) })
      const { client } = w.client(w.grace.user)
      await client.sales.calls.log({ subscriptionId: sale.id, outcome: 'no_answer' })
      await client.sales.reminders.send({ subscriptionIds: [sale.id], requestKey: randomUUID() })
      const history = await w.client(w.viewer.user).client.sales.calls.history({
        subscriptionId: sale.id,
      })
      expect(history.items.map((i) => i.kind)).toEqual(['reminder', 'call'])
      expect(history.items[0]).toMatchObject({
        kind: 'reminder',
        reminderKind: 'manual',
        status: 'sent',
        sentOn: TODAY,
        sentBy: { id: w.grace.user.id, name: 'Grace Umeh' },
      })
      const list = await client.sales.overdue.list({})
      const row = list.items.find((i) => i.subscriptionId === sale.id)
      expect(row?.lastContact).toMatchObject({ kind: 'reminder' })
    }))

  it('merges calls and reminders before keeping the newest 10', () =>
    withRollback(async (tx) => {
      const w = await remindersWorld(tx)
      const sale = await w.activeSale('A-02', { dueOn: w.day(-10) })
      const { client } = w.client(w.grace.user)
      await client.sales.reminders.send({ subscriptionIds: [sale.id], requestKey: randomUUID() })
      for (let i = 0; i < 10; i++) {
        await client.sales.calls.log({ subscriptionId: sale.id, outcome: 'no_answer' })
      }
      const history = await client.sales.calls.history({ subscriptionId: sale.id })
      expect(history.items).toHaveLength(10)
      expect(history.items.every((i) => i.kind === 'call')).toBe(true)
    }))

  it('never mentions money under review in the preview', () =>
    withRollback(async (tx) => {
      const w = await remindersWorld(tx)
      const sale = await w.activeSale('A-02', { n: 3, dueOn: w.day(-1) })
      await w.record(w.tunde.user, sale.id, '6000000.00', {
        method: 'cash',
        reference: 'CASH-1',
        email: false,
      })
      const preview = await clientAs(tx, w.grace.user).client.sales.reminders.preview({
        subscriptionIds: [sale.id],
      })
      const item = preview.items[0]
      expect(tippingOffIn([item?.subject ?? '', ...(item?.lines ?? [])].join('\n'))).toEqual([])
    }))

  it('sends today’s failed reminder again by hand, the same message, up to 3 attempts', () =>
    withRollback(async (tx) => {
      const w = await remindersWorld(tx)
      const sale = await w.activeSale('A-02', { dueOn: w.day(-10) })
      const { client, mailer } = w.client(w.grace.user)
      const send = () =>
        client.sales.reminders.send({ subscriptionIds: [sale.id], requestKey: randomUUID() })
      mailer.failNext('transient', 2, 503)
      expect(await send()).toMatchObject({ sent: 0, failed: 1 })
      const preview = await client.sales.reminders.preview({ subscriptionIds: [sale.id] })
      expect(preview.items[0]).toMatchObject({ skip: null })
      expect(await send()).toMatchObject({ sent: 0, failed: 1 })
      expect(await send()).toMatchObject({ sent: 1, failed: 0, skipped: [] })
      expect(await w.reminders(sale.id)).toMatchObject([{ status: 'sent', attempts: 3 }])
      expect(mailer.to(ADAEZE)).toHaveLength(1)
      const events = await w.audits('sales.reminder.sent')
      expect(events.map((e) => (e.metadata as { retry: boolean }).retry)).toEqual([
        false,
        true,
        true,
      ])
    }))

  it('says today’s reminder couldn’t be sent when it may not go again', () =>
    withRollback(async (tx) => {
      const w = await remindersWorld(tx)
      const sale = await w.activeSale('A-02', { dueOn: w.day(-10) })
      const { client, mailer } = w.client(w.grace.user)
      mailer.failNext('rejected', 1, 422)
      await client.sales.reminders.send({ subscriptionIds: [sale.id], requestKey: randomUUID() })
      const preview = await client.sales.reminders.preview({ subscriptionIds: [sale.id] })
      expect(preview.items[0]).toMatchObject({ skip: 'failed_today', lines: [] })
      expect(
        await client.sales.reminders.send({ subscriptionIds: [sale.id], requestKey: randomUUID() }),
      ).toMatchObject({ sent: 0, skipped: [{ subscriptionId: sale.id, reason: 'failed_today' }] })
    }))

  it('refuses a request key used for other sales, and remembers one where all were skipped', () =>
    withRollback(async (tx) => {
      const w = await remindersWorld(tx)
      const later = await w.activeSale('A-02', { dueOn: w.day(20) })
      const other = await w.activeSale('A-03', { dueOn: w.day(-10) })
      const { client, mailer } = w.client(w.grace.user)
      const requestKey = randomUUID()
      const first = await client.sales.reminders.send({ subscriptionIds: [later.id], requestKey })
      expect(first).toMatchObject({ sent: 0, skipped: [{ reason: 'not_overdue_or_due' }] })
      expect(
        await client.sales.reminders.send({ subscriptionIds: [later.id], requestKey }),
      ).toEqual(first)
      await expect(
        client.sales.reminders.send({ subscriptionIds: [later.id, other.id], requestKey }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'request_key_reused' } })
      expect(mailer.messages).toEqual([])
    }))

  it('sends nothing from 20:00 to 08:00 Lagos, and says when it can', () =>
    withRollback(async (tx) => {
      const w = await remindersWorld(tx)
      const sale = await w.activeSale('A-02', { dueOn: w.day(-10) })
      vi.setSystemTime(at(TODAY, '20:00'))
      const { client, mailer } = w.client(w.grace.user)
      await expect(
        client.sales.reminders.send({ subscriptionIds: [sale.id], requestKey: randomUUID() }),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'quiet_hours' },
        message: 'Reminders aren’t sent between 8pm and 8am Lagos time. Send them after 8am.',
      })
      expect(mailer.messages).toEqual([])
      expect(await w.reminders()).toEqual([])
    }))

  it('goes by the request’s clock (the e2e seam), not the server’s', () =>
    withRollback(async (tx) => {
      const w = await remindersWorld(tx)
      const sale = await w.activeSale('A-02', { dueOn: w.day(-10) })
      // The server's clock says 09:00 Lagos; the request's says 21:00.
      const { client, mailer } = clientAs(tx, w.grace.user, {
        activeOrganizationId: w.org.id,
        now: at(TODAY, '21:00'),
      })
      await expect(
        client.sales.reminders.send({ subscriptionIds: [sale.id], requestKey: randomUUID() }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'quiet_hours' } })
      expect(mailer.messages).toEqual([])
    }))

  it('shows only “Paused by finance” for a sale with a receipt reversed for AML review', () =>
    withRollback(async (tx) => {
      const w = await remindersWorld(tx)
      const sale = await w.activeSale('A-02', { dueOn: w.day(-10) })
      await reverseForAml(w, sale.id)
      const { client, mailer } = w.client(w.grace.user)
      const preview = await client.sales.reminders.preview({ subscriptionIds: [sale.id] })
      expect(preview.items[0]).toMatchObject({ skip: 'paused_by_finance', subject: null })
      expect(JSON.stringify(preview)).not.toMatch(/aml|review|suspic/i)
      const out = await client.sales.reminders.send({
        subscriptionIds: [sale.id],
        requestKey: randomUUID(),
      })
      expect(out.skipped).toEqual([{ subscriptionId: sale.id, reason: 'paused_by_finance' }])
      expect(mailer.messages).toEqual([])
    }))

  it('pauses for the organization’s days after the AML reversal, then not', () =>
    withRollback(async (tx) => {
      const w = await remindersWorld(tx)
      const sale = await w.activeSale('A-02', { dueOn: w.day(-10) })
      await reverseForAml(w, sale.id)
      await tx.insert(paymentSettings).values({ organizationId: w.org.id, reminderAmlPauseDays: 0 })
      const preview = await w
        .client(w.grace.user)
        .client.sales.reminders.preview({ subscriptionIds: [sale.id] })
      expect(preview.items[0]).toMatchObject({ skip: null })
    }))
})
