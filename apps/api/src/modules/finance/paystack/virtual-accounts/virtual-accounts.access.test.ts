import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { getChecklist } from '@/modules/checklist/checklist.service'
import { withRollback } from '@/test/db'
import { contextFor, createMember } from '@/test/factories'
import { vaOf, vaWorld } from './virtual-accounts.test-world'

// The buyers' accounts panel, Try again, the sale page's line and the Connect Paystack checklist
// item (plan §4, §6): Finance view reads, Finance edit retries, Sales view reads a sale's own
// account; another organization's or an out-of-scope company's ids are NOT_FOUND.

/** Adaeze has an account; Chika (no usable phone) needs attention. */
async function panelWorld(tx: Parameters<Parameters<typeof withRollback>[0]>[0]) {
  const w = await vaWorld(tx)
  const chika = await w.buyer('Chika Obi', { phone: null })
  const adaezeSale = await w.sell('A-02', w.adaeze.id)
  await w.sell('A-03', chika.id)
  await w.connect()
  await w.seed()
  await w.run()
  const finance = w.client(w.tunde.user).client.paystack
  return { w, chika, adaezeSale, finance }
}

describe('the buyers’ accounts panel', { timeout: 120_000 }, () => {
  it('lists each buyer with their account or what needs fixing, and filters by status', () =>
    withRollback(async (tx) => {
      const { w, chika, finance } = await panelWorld(tx)
      const page = await finance.virtualAccounts({ entityId: w.victoria.id })
      expect(page.total).toBe(2)
      expect(page.items.map((i) => [i.contact.name, i.status])).toEqual([
        ['Adaeze Okonkwo', 'active'],
        ['Chika Obi', 'failed'],
      ])
      expect(page.items[0]?.account).toMatchObject({ bankName: 'Test Bank' })
      expect(page.items[1]).toMatchObject({
        contact: { id: chika.id },
        reason: { code: 'missing_phone', words: 'No phone number' },
        account: null,
      })
      const failed = await finance.virtualAccounts({ entityId: w.victoria.id, status: 'failed' })
      expect(failed.items.map((i) => i.contact.name)).toEqual(['Chika Obi'])
    }))

  it('counts them on the company’s card', () =>
    withRollback(async (tx) => {
      const { w, finance } = await panelWorld(tx)
      const card = (await finance.companies({ entityId: w.victoria.id })).items[0]
      expect(card?.connection?.virtualAccounts).toEqual({
        active: 1,
        pending: 0,
        failed: 1,
        needed: 2,
      })
    }))

  it('refuses Try again while the phone is still missing, and queues it once fixed', () =>
    withRollback(async (tx) => {
      const { w, chika, finance } = await panelWorld(tx)
      const row = await vaOf(tx, w.org.id, chika.id)
      await expect(
        finance.retryVirtualAccounts({ entityId: w.victoria.id, ids: [row?.id ?? ''] }),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'still_missing' },
        message: 'Chika Obi still has no phone number.',
      })
      // Try all again leaves a row whose reason still holds where it is.
      await expect(finance.retryVirtualAccounts({ entityId: w.victoria.id })).rejects.toMatchObject(
        { data: { reason: 'nothing_to_retry' } },
      )
      await tx.execute(sql`update contacts set phone = '+2348031112222' where id = ${chika.id}`)
      expect(
        await finance.retryVirtualAccounts({ entityId: w.victoria.id, ids: [row?.id ?? ''] }),
      ).toEqual({ queued: 1 })
      expect(await vaOf(tx, w.org.id, chika.id)).toMatchObject({ status: 'pending', attempts: 0 })
    }))

  it('clears the refusing flag on Try all again and puts Paystack’s refusals back', () =>
    withRollback(async (tx) => {
      const { w, finance } = await panelWorld(tx)
      await tx.execute(sql`update virtual_accounts set status = 'failed',
        failure = 'provider_refused', provider_message = 'Invalid phone number'
        where organization_id = ${w.org.id} and status = 'failed'`)
      await tx.execute(sql`update paystack_connections set flag = 'refusing',
        flag_message = 'x', flagged_at = now()
        where organization_id = ${w.org.id} and status = 'live'`)
      const page = await finance.virtualAccounts({ entityId: w.victoria.id, status: 'failed' })
      expect(page.items[0]?.reason?.words).toBe('Paystack refused: Invalid phone number')
      expect(await finance.retryVirtualAccounts({ entityId: w.victoria.id })).toEqual({ queued: 1 })
      const flag = await tx.execute<{ flag: string | null }>(sql`
        select flag::text as flag from paystack_connections
        where organization_id = ${w.org.id} and status = 'live'`)
      expect(flag.rows[0]?.flag).toBeNull()
    }))

  it('is Finance’s: Sales can’t read or retry it', () =>
    withRollback(async (tx) => {
      const { w } = await panelWorld(tx)
      const sales = w.client(w.grace.user).client.paystack
      await expect(sales.virtualAccounts({ entityId: w.victoria.id })).rejects.toMatchObject({
        code: 'FORBIDDEN',
      })
      await expect(sales.retryVirtualAccounts({ entityId: w.victoria.id })).rejects.toMatchObject({
        code: 'FORBIDDEN',
      })
    }))

  it('answers not found for a company outside the member’s scope or organization', () =>
    withRollback(async (tx) => {
      const { w } = await panelWorld(tx)
      const parkviewOnly = await createMember(tx, w.org, {
        role: 'finance',
        entityIds: [w.parkview.id],
      })
      const limited = w.client(parkviewOnly.user).client.paystack
      await expect(limited.virtualAccounts({ entityId: w.victoria.id })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      await expect(limited.retryVirtualAccounts({ entityId: w.victoria.id })).rejects.toMatchObject(
        { code: 'NOT_FOUND' },
      )
      const other = await vaWorld(tx)
      const stranger = other.client(other.tunde.user).client.paystack
      await expect(stranger.virtualAccounts({ entityId: w.victoria.id })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
    }))
})

describe('the sale page’s own account', { timeout: 120_000 }, () => {
  it('shows Sales the buyer’s account, and not found for another organization’s sale', () =>
    withRollback(async (tx) => {
      const { w, adaezeSale } = await panelWorld(tx)
      const own = await vaOf(tx, w.org.id, w.adaeze.id)
      const sales = w.client(w.grace.user).client.paystack
      expect(await sales.saleAccount({ subscriptionId: adaezeSale })).toEqual({
        bankName: 'Test Bank',
        accountName: 'VENTO/ADAEZE OKONKWO',
        accountNumber: own?.account_number,
        pausedByVento: false,
      })
      const other = await vaWorld(tx)
      await expect(
        other.client(other.grace.user).client.paystack.saleAccount({ subscriptionId: adaezeSale }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))
})

describe('the Connect Paystack checklist item', { timeout: 120_000 }, () => {
  it('names the company with an open naira sale until it is connected', () =>
    withRollback(async (tx) => {
      const w = await vaWorld(tx)
      const ctx = await contextFor(tx, w.tunde.user, w.org)
      const item = async () =>
        (await getChecklist(ctx)).items.find((i) => i.key === 'connect_paystack')
      expect(await item()).toBeUndefined()
      await w.sell('A-02', w.adaeze.id)
      expect(await item()).toMatchObject({
        done: false,
        entity: { id: w.victoria.id, name: 'Victoria Gardens Dev. Ltd' },
      })
      await w.connect()
      expect(await item()).toMatchObject({ done: true, detail: 'Connected for 1 company' })
    }))

  it('is not shown to Sales', () =>
    withRollback(async (tx) => {
      const w = await vaWorld(tx)
      await w.sell('A-02', w.adaeze.id)
      const ctx = await contextFor(tx, w.grace.user, w.org)
      expect((await getChecklist(ctx)).items.some((i) => i.key === 'connect_paystack')).toBe(false)
    }))
})
