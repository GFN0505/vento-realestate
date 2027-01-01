import { type SQL, sql } from 'drizzle-orm'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { StatementDocument } from '@/documents/pdf/statement'
import { env } from '@/env'
import { pgErrorCode } from '@/lib/errors'
import { paymentInstructions } from '@/modules/payments/payment-instructions'
import {
  ownAccountOf,
  reminderAccount,
  virtualAccountsOf,
} from '@/modules/payments/reminders/reminder-facts'
import { loadStatement } from '@/modules/payments/statement/statement-snapshot'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { contextFor, createMember } from '@/test/factories'
import { statementFixture } from '@/test/letter-snapshots'
import { pdfText } from '@/test/pdf-text'
import { approve, depsOf, testKey, WHY } from '../paystack.test-world'
import { preparePaystack } from '../prepare'
import { requestConnection } from '../request'
import { printableVirtualAccount } from './printable'
import { vaOf, vaWorld } from './virtual-accounts.test-world'

// Whose account a document may show (plan §2 rule 13), and the moves 0123 refuses (plan §3).

type Tx = Parameters<Parameters<typeof withRollback>[0]>[0]

/** Adaeze (naira and pounds) and Chidi (naira) with their Victoria accounts made. */
async function assigned(tx: Tx) {
  const w = await vaWorld(tx)
  const adaezeSale = await w.sell('A-02', w.adaeze.id)
  const chidiSale = await w.sell('C-02', w.chidi.id)
  const pounds = await w.sell('A-03', w.adaeze.id, { fx: { rate: '2000.00' } })
  const connectionId = await w.connect()
  await w.seed()
  await w.run()
  const number = async (contactId: string) =>
    (await vaOf(tx, w.org.id, contactId))?.account_number ?? ''
  return {
    w,
    adaezeSale,
    chidiSale,
    pounds,
    connectionId,
    adaezeNumber: await number(w.adaeze.id),
    chidiNumber: await number(w.chidi.id),
  }
}

const saleAccount = (w: Awaited<ReturnType<typeof vaWorld>>, subscriptionId: string) =>
  w.client(w.grace.user).client.paystack.saleAccount({ subscriptionId })

const ngnSale = (entityId: string, contactId: string) => ({
  entityId,
  contactId,
  currency: 'NGN',
  number: 1,
})

async function withLiveKeys<T>(run: () => Promise<T>): Promise<T> {
  const was = env.PAYSTACK_LIVE_KEYS
  env.PAYSTACK_LIVE_KEYS = 'on'
  try {
    return await run()
  } finally {
    env.PAYSTACK_LIVE_KEYS = was
  }
}

async function statementOf(tx: Tx, w: Awaited<ReturnType<typeof vaWorld>>, sale: string) {
  const ctx = await contextFor(tx, w.tunde.user, w.org)
  const { snapshot } = await loadStatement(ctx, sale, TODAY)
  return snapshot
}

describe('whose account a document shows', { timeout: 120_000 }, () => {
  it('each buyer’s own on their statement, never the other’s', () =>
    withRollback(async (tx) => {
      const a = await assigned(tx)
      const adaeze = JSON.stringify(await statementOf(tx, a.w, a.adaezeSale))
      const chidi = JSON.stringify(await statementOf(tx, a.w, a.chidiSale))
      expect(adaeze).toContain(a.adaezeNumber)
      expect(adaeze).not.toContain(a.chidiNumber)
      expect(chidi).toContain(a.chidiNumber)
      expect(chidi).not.toContain(a.adaezeNumber)
    }))

  it('none on the same buyer’s foreign-currency statement or sale page', () =>
    withRollback(async (tx) => {
      const a = await assigned(tx)
      const snapshot = await statementOf(tx, a.w, a.pounds)
      expect(JSON.stringify(snapshot)).not.toContain(a.adaezeNumber)
      expect(await saleAccount(a.w, a.pounds)).toBeNull()
    }))

  it('never another company’s: Parkview’s sale shows its own, or none until it has one', () =>
    withRollback(async (tx) => {
      const { w, adaezeNumber } = await assigned(tx)
      const shown = async (entityId: string) =>
        (
          await paymentInstructions(
            tx,
            { organizationId: w.org.id },
            ngnSale(entityId, w.adaeze.id),
          )
        ).accounts.filter((x) => x.kind === 'virtual')
      expect(await shown(w.parkview.id)).toEqual([])
      const parkview = await w.connect({
        key: testKey('other'),
        entityId: w.parkview.id,
        account: w.access,
      })
      expect(await shown(w.parkview.id)).toEqual([])
      await w.openSales([w.adaeze.id], w.parkview.id)
      await tx.execute(sql`insert into virtual_accounts (organization_id, entity_id, contact_id,
        connection_id) values (${w.org.id}, ${w.parkview.id}, ${w.adaeze.id}, ${parkview})`)
      expect(await w.run({ entityId: w.parkview.id })).toMatchObject({ assigned: 1 })
      const [theirs] = await shown(w.parkview.id)
      expect(theirs?.accountNumber).not.toBe(adaezeNumber)
      expect((await shown(w.victoria.id)).map((x) => x.accountNumber)).toEqual([adaezeNumber])
    }))

  it('nothing to another organization asking with these ids', () =>
    withRollback(async (tx) => {
      const { w } = await assigned(tx)
      const other = await vaWorld(tx)
      const sale = ngnSale(w.victoria.id, w.adaeze.id)
      expect(await printableVirtualAccount(tx, other.org.id, sale)).toBeNull()
    }))

  it('no test-mode account on the sale page, statement or reminders where live keys are on', () =>
    withRollback(async (tx) => {
      const a = await assigned(tx)
      await withLiveKeys(async () => {
        expect(await saleAccount(a.w, a.adaezeSale)).toBeNull()
        const snapshot = await statementOf(tx, a.w, a.adaezeSale)
        expect(JSON.stringify(snapshot)).not.toContain(a.adaezeNumber)
        const sales = [{ ...ngnSale(a.w.victoria.id, a.w.adaeze.id), currency: 'NGN' as const }]
        expect((await virtualAccountsOf(tx, a.w.org.id, sales)).size).toBe(0)
      })
    }))

  it('none after Disconnect, and the same one again once the same account is reconnected', () =>
    withRollback(async (tx) => {
      const a = await assigned(tx)
      await a.w
        .client(a.w.tunde.user)
        .client.paystack.disconnect({ connectionId: a.connectionId, version: 1 })
      expect(await saleAccount(a.w, a.adaezeSale)).toBeNull()
      const snapshot = await statementOf(tx, a.w, a.adaezeSale)
      expect(JSON.stringify(snapshot)).not.toContain(a.adaezeNumber)
      await a.w.connect({ key: testKey('Again') })
      expect((await saleAccount(a.w, a.adaezeSale))?.accountNumber).toBe(a.adaezeNumber)
    }))

  it('not the old number once a different Paystack account was connected after Disconnect', () =>
    withRollback(async (tx) => {
      const a = await assigned(tx)
      await a.w
        .client(a.w.tunde.user)
        .client.paystack.disconnect({ connectionId: a.connectionId, version: 1 })
      const prepared = await preparePaystack(
        a.w.ctx.tunde,
        {
          entityId: a.w.victoria.id,
          secretKey: testKey('other'),
          settlementAccountId: a.w.wema,
        },
        depsOf(a.w.fake),
      )
      expect(prepared.sameAccount).toBe(false)
      const sent = await requestConnection(a.w.ctx.tunde, {
        pendingId: prepared.pendingId,
        reason: WHY,
      })
      if (sent.status !== 'waiting') throw new Error('expected waiting')
      await approve(a.w.ctx.owner, sent.requestId)
      expect(await saleAccount(a.w, a.adaezeSale)).toBeNull()
      expect(await a.w.seed()).toMatchObject({ inserted: 2 })
      await a.w.run()
      const next = await saleAccount(a.w, a.adaezeSale)
      expect(next?.accountNumber).toBeDefined()
      expect(next?.accountNumber).not.toBe(a.adaezeNumber)
    }))

  it('puts the buyer’s account, after the bank accounts, on a letter made once they have one', () =>
    withRollback(async (tx) => {
      const { w, adaezeNumber } = await assigned(tx)
      const sale = await w.sell('C-01', w.adaeze.id)
      const letters = await tx.execute<{ number: string; kind: string }>(sql`
        select snapshot #>> '{paymentInstructions,accounts,-1,accountNumber}' as number,
          snapshot #>> '{paymentInstructions,accounts,-1,kind}' as kind
        from sales_documents
        where organization_id = ${w.org.id} and subscription_id = ${sale}`)
      expect(letters.rows).toEqual([{ number: adaezeNumber, kind: 'virtual' }])
    }))

  it('a reminder batch never gives one buyer’s account to the next buyer', () =>
    withRollback(async (tx) => {
      const { w, adaezeNumber } = await assigned(tx)
      const emeka = await w.buyer('Emeka Nwosu')
      const sale = (contactId: string) => ({
        ...ngnSale(w.victoria.id, contactId),
        currency: 'NGN' as const,
        organizationId: w.org.id,
      })
      const virtuals = await virtualAccountsOf(tx, w.org.id, [sale(w.adaeze.id), sale(emeka.id)])
      expect(ownAccountOf(sale(w.adaeze.id), virtuals)?.accountNumber).toBe(adaezeNumber)
      expect(ownAccountOf(sale(emeka.id), virtuals)).toBeUndefined()
      // The bank account is the company's, the same for both (B1: it leads every reminder).
      const bank = await reminderAccount(tx, sale(emeka.id), new Map())
      expect(bank).toMatchObject({ accountNumber: '0123456789' })
      expect(bank).not.toHaveProperty('virtual')
    }))

  it('draws a statement stored before the slice with no account of the buyer’s own', () => {
    const text = pdfText(
      createElement(StatementDocument, { snapshot: statementFixture(), logo: null }),
    )
    expect(text).not.toContain('Your own account for payments')
    expect(text).not.toContain('Or pay to')
    expect(text).not.toContain('Paystack')
  })
})

describe('the sale page and Try again, outside the member’s reach', { timeout: 120_000 }, () => {
  it('answers not found to Sales limited to the other company', () =>
    withRollback(async (tx) => {
      const { w, adaezeSale } = await assigned(tx)
      const limited = await createMember(tx, w.org, { role: 'sales', entityIds: [w.parkview.id] })
      await expect(
        w.client(limited.user).client.paystack.saleAccount({ subscriptionId: adaezeSale }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))

  it('changes nothing of another organization’s row or flag when its id is retried', () =>
    withRollback(async (tx) => {
      const { w } = await assigned(tx)
      const other = await vaWorld(tx)
      const chika = await other.buyer('Chika Obi', { phone: null })
      await other.sell('A-02', chika.id)
      await other.connect()
      await other.seed()
      await other.run()
      const theirs = await vaOf(tx, other.org.id, chika.id)
      await expect(
        w.client(w.tunde.user).client.paystack.retryVirtualAccounts({
          entityId: w.victoria.id,
          ids: [theirs?.id ?? ''],
        }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      expect(await vaOf(tx, other.org.id, chika.id)).toEqual(theirs)
    }))
})

async function refusal(tx: Tx, statement: SQL) {
  try {
    await tx.transaction((s) => s.execute(statement))
    return null
  } catch (error) {
    const cause = (error as { cause?: { constraint?: string; detail?: string } }).cause
    return { code: pgErrorCode(error), constraint: cause?.constraint, detail: cause?.detail }
  }
}

describe('moves the database refuses or allows', { timeout: 120_000 }, () => {
  const rowOf = (org: string, contactId: string) =>
    sql`where organization_id = ${org} and contact_id = ${contactId}`
  const retire = sql`status = 'retired', retired_at = now(), retired_reason = 'account_changed'`

  it('an active account never goes back to pending or failed', () =>
    withRollback(async (tx) => {
      const { w } = await assigned(tx)
      const where = rowOf(w.org.id, w.adaeze.id)
      for (const change of [
        sql`status = 'pending'`,
        sql`status = 'failed', failure = 'provider_error'`,
      ]) {
        expect(
          await refusal(tx, sql`update virtual_accounts set ${change} ${where}`),
        ).toMatchObject({ constraint: 'virtual_accounts_flow', detail: 'status' })
      }
    }))

  it('retiring is final: a retired row changes in nothing, and a new one may follow', () =>
    withRollback(async (tx) => {
      const { w, connectionId } = await assigned(tx)
      const where = rowOf(w.org.id, w.adaeze.id)
      expect(await refusal(tx, sql`update virtual_accounts set ${retire} ${where}`)).toBeNull()
      for (const change of [sql`status = 'active'`, sql`status = 'pending'`]) {
        expect(
          await refusal(tx, sql`update virtual_accounts set ${change} ${where}`),
        ).toMatchObject({ constraint: 'virtual_accounts_flow', detail: 'status' })
      }
      expect(
        await refusal(tx, sql`update virtual_accounts set bank_name = 'Other' ${where}`),
      ).toMatchObject({ detail: 'retired' })
      expect(
        await refusal(
          tx,
          sql`insert into virtual_accounts (organization_id, entity_id, contact_id, connection_id)
            values (${w.org.id}, ${w.victoria.id}, ${w.adaeze.id}, ${connectionId})`,
        ),
      ).toBeNull()
    }))

  it('a retirement needs a date and a known reason, and only a retired row has one', () =>
    withRollback(async (tx) => {
      const { w } = await assigned(tx)
      const where = rowOf(w.org.id, w.adaeze.id)
      expect(
        await refusal(tx, sql`update virtual_accounts set status = 'retired' ${where}`),
      ).toMatchObject({ constraint: 'virtual_accounts_retired_fields' })
      expect(
        await refusal(tx, sql`update virtual_accounts set retired_at = now() ${where}`),
      ).toMatchObject({ constraint: 'virtual_accounts_flow' })
    }))

  it('a row never moves to another company, connection or organization', () =>
    withRollback(async (tx) => {
      const { w, connectionId } = await assigned(tx)
      const other = await vaWorld(tx)
      const where = rowOf(w.org.id, w.adaeze.id)
      for (const change of [
        sql`entity_id = ${w.parkview.id}`,
        sql`connection_id = ${other.org.id}`,
        sql`organization_id = ${other.org.id}`,
      ]) {
        expect(
          await refusal(tx, sql`update virtual_accounts set ${change} ${where}`),
        ).toMatchObject({ constraint: 'virtual_accounts_flow', detail: 'fixed' })
      }
      const insert = (entityId: string, contactId: string) =>
        sql`insert into virtual_accounts (organization_id, entity_id, contact_id, connection_id)
          values (${w.org.id}, ${entityId}, ${contactId}, ${connectionId})`
      // Victoria's connection under Parkview, and another organization's buyer.
      expect(await refusal(tx, insert(w.parkview.id, w.adaeze.id))).toMatchObject({
        constraint: 'virtual_accounts_connection_live',
      })
      await tx.execute(sql`update virtual_accounts set ${retire} ${where}`)
      expect(await refusal(tx, insert(w.victoria.id, other.adaeze.id))).toMatchObject({
        code: '23503',
      })
    }))

  it('no two buyers of a company share an account number or a Paystack customer', () =>
    withRollback(async (tx) => {
      const { w, connectionId, adaezeNumber } = await assigned(tx)
      const emeka = await w.buyer('Emeka Nwosu')
      await tx.execute(sql`insert into virtual_accounts (organization_id, entity_id, contact_id,
        connection_id) values (${w.org.id}, ${w.victoria.id}, ${emeka.id}, ${connectionId})`)
      const where = rowOf(w.org.id, emeka.id)
      const code = (await vaOf(tx, w.org.id, w.adaeze.id))?.paystack_customer_code ?? ''
      expect(
        await refusal(
          tx,
          sql`update virtual_accounts set paystack_customer_code = ${code} ${where}`,
        ),
      ).toMatchObject({ code: '23505', constraint: 'virtual_accounts_customer_unique' })
      expect(
        await refusal(
          tx,
          sql`update virtual_accounts set status = 'active', account_number = ${adaezeNumber},
            bank_name = 'Test Bank', account_name = 'X', paystack_account_id = '1',
            assigned_at = now() ${where}`,
        ),
      ).toMatchObject({ code: '23505', constraint: 'virtual_accounts_number_unique' })
    }))
})
