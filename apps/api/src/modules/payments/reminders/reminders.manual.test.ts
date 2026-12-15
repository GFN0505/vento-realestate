import { randomUUID } from 'node:crypto'
import { addDays, dueDateText as dueText } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { createBuyer, createKyc, createMember, setOverride } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { tippingOffIn } from '@/test/tipping-off'
import { remindersWorld } from './reminders.test-world'

// Send reminder (Sales slice 7 plan §8): the preview is what goes; at most one a sale a Lagos
// day, automatic ones included; up to 50; idempotent on the request key; an id outside the
// member's limits fails the whole call; the audit holds ids and counts only; a promise doesn't
// stop a manual reminder; the history and Overdue buyers show it.

const ADAEZE = 'adaeze.okonkwo@example.com'

describe('sales.reminders', { timeout: 30_000 }, () => {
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
      expect(out).toEqual({ sent: 1, failed: 0, skipped: [] })
      const sent = mailer.to(ADAEZE)
      expect(sent).toHaveLength(1)
      expect(sent[0]?.subject).toBe(item?.subject)
      expect(sent[0]?.text.split('\n').slice(0, item?.lines.length)).toEqual(item?.lines)
      expect(mailer.messages.map((m) => m.to)).toEqual([ADAEZE])
      const [r] = await w.reminders(sale.id)
      expect(r).toMatchObject({ kind: 'manual', status: 'sent', sentByUserId: w.grace.user.id })
      expect(await w.stages(sale.id)).toEqual([])
      const [event] = await w.audits('sales.reminder.sent')
      expect(event?.metadata).toEqual({
        requestKey,
        count: 1,
        subscriptionIds: [sale.id],
        reminderIds: [r?.id],
        skipped: [],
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
})
