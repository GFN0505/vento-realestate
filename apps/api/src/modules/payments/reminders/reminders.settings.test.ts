import { describe, expect, it } from 'vitest'
import { withRollback } from '@/test/db'
import { createBuyer, createKyc, createMember, setOverride } from '@/test/factories'
import { remindersWorld } from './reminders.test-world'

// Automatic reminders' switch (Sales slice 7 plan §6): off by default; Finance edit with every
// company turns it on or off, audited; the same state again is a no-op; read-only otherwise;
// unavailable without `finance`.

describe('finance.settings', { timeout: 30_000 }, () => {
  it('starts off, and counts active buyers without an email', () =>
    withRollback(async (tx) => {
      const w = await remindersWorld(tx)
      const bayo = await createBuyer(tx, w.org, { name: 'Bayo Ade', email: null })
      await createKyc(tx, w.org, bayo, { savedBy: w.grace.user, status: 'verified' })
      await w.activeSale('A-02', { contactId: bayo.id, dueOn: w.day(10) })
      await w.activeSale('A-03', { dueOn: w.day(10) })
      expect(await w.client(w.aisha.user).client.finance.settings.get({})).toEqual({
        remindersOn: false,
        changedByName: null,
        changedAt: null,
        buyersWithoutEmail: 1,
        canChange: true,
      })
    }))

  it('turns on and off with an audit each time, and ignores the same state again', () =>
    withRollback(async (tx) => {
      const w = await remindersWorld(tx)
      const { client } = w.client(w.aisha.user)
      const on = await client.finance.settings.setReminders({ on: true })
      expect(on).toMatchObject({ remindersOn: true, changedByName: 'Aisha Bello' })
      await client.finance.settings.setReminders({ on: true })
      expect(await w.audits('finance.reminders.turned_on')).toHaveLength(1)
      await client.finance.settings.setReminders({ on: false })
      const [off] = await w.audits('finance.reminders.turned_off')
      expect(off).toMatchObject({
        actorUserId: w.aisha.user.id,
        before: { remindersOn: true },
        after: { remindersOn: false },
      })
    }))

  it('refuses people without Finance edit, or limited to a company or project', () =>
    withRollback(async (tx) => {
      const w = await remindersWorld(tx)
      const limited = await createMember(tx, w.org, {
        role: 'finance',
        name: 'Kemi Parkview',
        entityIds: [w.parkview.id],
      })
      const project = await createMember(tx, w.org, {
        role: 'finance',
        name: 'Seun Victoria',
        projectIds: [w.vg.id],
      })
      for (const user of [w.grace.user, limited.user, project.user]) {
        await expect(
          w.client(user).client.finance.settings.setReminders({ on: true }),
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
      }
      expect((await w.client(limited.user).client.finance.settings.get({})).canChange).toBe(false)
      expect(await w.audits('finance.reminders.turned_on')).toEqual([])
    }))

  it('is unavailable without finance', () =>
    withRollback(async (tx) => {
      const w = await remindersWorld(tx)
      await setOverride(tx, w.org, { kind: 'release', key: 'finance', enabled: false })
      await expect(w.client(w.aisha.user).client.finance.settings.get({})).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
    }))
})
