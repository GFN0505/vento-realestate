import { betweenInput } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { withRollback } from '@/test/db'
import { contextFor, createEntity, createMember, setOverride, startBooks } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { cr, DAY, dr, START, writeEntry } from '../ledger.test-world'
import {
  approve,
  type ManualWorld,
  manualWorld,
  postedJournal,
  reverseInput,
} from '../manual/manual.test-world'
import { reverseEntry } from '../manual/reverse'
import { betweenCompanies } from './between'
import { getEntry } from './entry'

// Between companies with three companies (Finance slice 5 plan §5, §9, owner Q6): several pairs
// to the kobo, what a member of only some companies can learn, the company filter and as-at day
// on untagged lines, a company that hasn't started or is archived, and a reversal netting a pair.

const ask = (more: Record<string, unknown> = {}) => betweenInput.parse({ asAt: DAY, ...more })

/** `from`'s books: due from `to` when positive, due to `to` when `side` is 'to'. */
async function owe(
  tx: DbOrTx,
  w: ManualWorld,
  from: string,
  to: string,
  amount: string,
  side: 'from' | 'to',
  entryDate = DAY,
) {
  const code = side === 'from' ? '1710' : '2510'
  const account = await w.accountId(code)
  const tag = { counterpartyEntityId: to }
  await writeEntry(tx, w.org, {
    entityId: from,
    entryDate,
    lines:
      side === 'from'
        ? [dr(account, amount, tag), cr(w.prepaid, amount)]
        : [dr(w.prepaid, amount), cr(account, amount, tag)],
  })
}

/** Lines naming no company, planted past 0100's guard as older books hold them. */
async function untaggedEntry(
  tx: DbOrTx,
  w: ManualWorld,
  entityId: string,
  amount: string,
  entryDate = DAY,
) {
  const dueFrom = await w.accountId('1710')
  await tx.execute(sql`set local session_replication_role = replica`)
  await writeEntry(tx, w.org, {
    entityId,
    entryDate,
    lines: [dr(dueFrom, amount), cr(w.prepaid, amount)],
  })
  await tx.execute(sql`set local session_replication_role = origin`)
}

/** Victoria, Parkview and Lekki, all started. */
async function three(tx: DbOrTx) {
  const w = await manualWorld(tx)
  const lekki = await createEntity(tx, w.org, { name: 'Lekki Towers Ltd' })
  await startBooks(tx, w.org, w.parkview.id, { startOn: START })
  await startBooks(tx, w.org, lekki.id, { startOn: START })
  return { ...w, lekki, v: w.victoria.id, p: w.parkview.id, l: lekki.id }
}

/** Lekki/Parkview differ by a kobo, Lekki/Victoria agree, Parkview/Victoria differ. */
async function threePairs(tx: DbOrTx) {
  const w = await three(tx)
  await owe(tx, w, w.l, w.p, '1000.01', 'from')
  await owe(tx, w, w.p, w.l, '1000.00', 'to')
  await owe(tx, w, w.l, w.v, '333.33', 'from')
  await owe(tx, w, w.v, w.l, '333.33', 'to')
  await owe(tx, w, w.v, w.p, '777.77', 'from')
  return w
}

const named = (pairs: { a: { name: string }; b: { name: string }; difference: string | null }[]) =>
  pairs.map((p) => [p.a.name.split(' ')[0], p.b.name.split(' ')[0], p.difference])

async function limited(tx: DbOrTx, w: ManualWorld, entityIds: string[]) {
  const m = await createMember(tx, w.org, { role: 'finance', entityIds })
  return contextFor(tx, m.user, w.org)
}

describe('Between companies: several pairs', () => {
  it('nets each pair on its own, to the kobo', () =>
    withRollback(async (tx) => {
      const w = await threePairs(tx)
      const { pairs } = await betweenCompanies(w.ctx.owner, ask())
      expect(named(pairs).sort()).toEqual([
        ['Lekki', 'Parkview', '0.01'],
        ['Lekki', 'Victoria', '0.00'],
        ['Parkview', 'Victoria', '777.77'],
      ])
      expect(pairs.filter((p) => p.state === 'agrees')).toHaveLength(1)
    }))

  it('gives a member of two companies their pair, counts the two others and leaks no amount', () =>
    withRollback(async (tx) => {
      const w = await threePairs(tx)
      await untaggedEntry(tx, w, w.p, '424242.42')
      const result = await betweenCompanies(await limited(tx, w, [w.v, w.l]), ask())
      expect(named(result.pairs)).toEqual([['Lekki', 'Victoria', '0.00']])
      expect(result.hiddenPairs).toBe(2)
      expect(result.untagged).toEqual([])
      const sent = JSON.stringify(result)
      for (const hidden of ['1000', '777.77', '424242', 'Parkview', w.p]) {
        expect(sent).not.toContain(hidden)
      }
    }))

  it('counts only the hidden pairs that touch the company asked about', () =>
    withRollback(async (tx) => {
      const w = await threePairs(tx)
      const ctx = await limited(tx, w, [w.v, w.l])
      const result = await betweenCompanies(ctx, ask({ entityId: w.l }))
      expect(result.hiddenPairs).toBe(1)
      expect(named(result.pairs)).toEqual([['Lekki', 'Victoria', '0.00']])
    }))

  it('lists only the asked company’s untagged lines, as at the day, and drops those netting out', () =>
    withRollback(async (tx) => {
      const w = await three(tx)
      await untaggedEntry(tx, w, w.v, '10.00')
      await untaggedEntry(tx, w, w.p, '20.00')
      await untaggedEntry(tx, w, w.p, '5.00', '2026-12-16')
      const only = await betweenCompanies(w.ctx.owner, ask({ entityId: w.p }))
      expect(only.untagged.map((u) => [u.entityId, u.amount])).toEqual([[w.p, '20.00']])
      const dueFrom = await w.accountId('1710')
      await tx.execute(sql`set local session_replication_role = replica`)
      await writeEntry(tx, w.org, {
        entityId: w.v,
        lines: [dr(w.prepaid, '10.00'), cr(dueFrom, '10.00')],
      })
      await tx.execute(sql`set local session_replication_role = origin`)
      const all = await betweenCompanies(w.ctx.owner, ask())
      expect(all.untagged.map((u) => u.entityId)).toEqual([w.p])
    }))
})

describe('Between companies: companies at the edges', () => {
  it('shows what one books says about a company that hasn’t started, without comparing them', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      await owe(tx, w, w.victoria.id, w.parkview.id, '50.00', 'from')
      const result = await betweenCompanies(w.ctx.owner, ask({ entityId: w.victoria.id }))
      expect(result.pairs).toMatchObject([
        {
          a: { id: w.victoria.id, started: true, net: '50.00' },
          b: { id: w.parkview.id, started: false, net: '0.00' },
          state: 'cant_compare',
          difference: null,
        },
      ])
      expect(result.notStarted).toEqual([{ entityId: w.parkview.id, name: 'Parkview Homes Ltd' }])
    }))

  it('keeps an archived company’s pair readable', () =>
    withRollback(async (tx) => {
      const w = await threePairs(tx)
      await tx.execute(sql`update entities set status = 'archived', archived_at = now()
        where id = ${w.l}`)
      const { pairs } = await betweenCompanies(w.ctx.owner, ask({ entityId: w.l }))
      expect(pairs).toHaveLength(2)
    }))

  it('nets a pair back to nothing once the journal is reversed, but not before that day', () =>
    withRollback(async (tx) => {
      const w = await three(tx)
      const posted = await postedJournal(w, {
        lines: [
          {
            accountId: await w.accountId('1710'),
            side: 'debit',
            amount: '900.00',
            counterpartyEntityId: w.p,
          },
          { accountId: w.wemaAccount, side: 'credit', amount: '900.00' },
        ],
      })
      await reverseEntry(w.ctx.aisha, reverseInput(posted.entryId, { on: '2026-12-20' }))
      const waiting = (await getEntry(w.ctx.aisha, posted.entryId)).reversal?.waitingRequestId
      await approve(w.ctx.musa, waiting ?? '')
      const at = async (asAt: string) =>
        (await betweenCompanies(w.ctx.owner, ask({ asAt }))).pairs.map((p) => p.difference)
      expect(await at('2026-12-19')).toEqual(['900.00'])
      expect(await at('2026-12-20')).toEqual(['0.00'])
    }))

  it('answers not found when Accounting is off altogether', () =>
    withRollback(async (tx) => {
      const w = await threePairs(tx)
      await setOverride(tx, w.org, { kind: 'release', key: 'finance.ledger', enabled: false })
      await expect(
        clientAs(tx, w.org.owner).client.accounting.betweenCompanies.get(ask()),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))
})
