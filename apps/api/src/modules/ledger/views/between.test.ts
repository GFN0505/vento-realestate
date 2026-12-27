import { randomUUID } from 'node:crypto'
import {
  BETWEEN_AGREES,
  betweenCantCompareText,
  betweenDiffersText,
  betweenInput,
  createAccountInput,
  hiddenPairsText,
  moneyText,
  untaggedText,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { withRollback } from '@/test/db'
import {
  contextFor,
  createEntity,
  createMember,
  createOrganization,
  setOverride,
  startBooks,
} from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { createAccount } from '../chart.service'
import { cr, DAY, dr, START, writeEntry } from '../ledger.test-world'
import { manualWorld } from '../manual/manual.test-world'
import { betweenCompanies } from './between'

// Between companies (Finance slice 5 plan §5, §9; owner Q6 and Q10): each pair's nets from each
// company's own books, in Decimal; a pair only when the viewer sees both companies, else counted;
// untagged lines from before 0100 listed with words that fit where they came from; as at a day.

const ask = (more: Record<string, unknown> = {}) => betweenInput.parse({ asAt: DAY, ...more })

/** Victoria and Parkview both started, each owing the other ₦570,000,000 in its own books. */
async function pairWorld(tx: DbOrTx) {
  const w = await manualWorld(tx)
  await startBooks(tx, w.org, w.parkview.id, { startOn: START })
  const dueFrom = await w.accountId('1710')
  const dueTo = await w.accountId('2510')
  const prepaid = w.prepaid
  await writeEntry(tx, w.org, {
    entityId: w.victoria.id,
    lines: [
      dr(dueFrom, '570000000.00', { counterpartyEntityId: w.parkview.id }),
      cr(prepaid, '570000000.00'),
    ],
  })
  await writeEntry(tx, w.org, {
    entityId: w.parkview.id,
    lines: [
      dr(prepaid, '570000000.00'),
      cr(dueTo, '570000000.00', { counterpartyEntityId: w.victoria.id }),
    ],
  })
  return { ...w, dueFrom, dueTo }
}

describe('Between companies', () => {
  it('shows a pair that agrees, then one that differs by a one-sided entry', () =>
    withRollback(async (tx) => {
      const w = await pairWorld(tx)
      const agrees = await betweenCompanies(w.ctx.owner, ask())
      expect(agrees).toEqual({
        asAt: DAY,
        pairs: [
          {
            a: {
              id: w.parkview.id,
              name: 'Parkview Homes Ltd',
              started: true,
              net: '-570000000.00',
              accounts: { receivableId: w.dueFrom, payableId: w.dueTo },
            },
            b: {
              id: w.victoria.id,
              name: 'Victoria Gardens Dev. Ltd',
              started: true,
              net: '570000000.00',
              accounts: { receivableId: w.dueFrom, payableId: w.dueTo },
            },
            state: 'agrees',
            difference: '0.00',
          },
        ],
        untagged: [],
        hiddenPairs: 0,
        notStarted: [],
      })
      expect(BETWEEN_AGREES).toBe('Agrees')
      await writeEntry(tx, w.org, {
        entityId: w.victoria.id,
        lines: [
          dr(w.dueFrom, '2500000.00', { counterpartyEntityId: w.parkview.id }),
          cr(w.prepaid, '2500000.00'),
        ],
      })
      const [pair] = (await betweenCompanies(w.ctx.owner, ask())).pairs
      expect(pair).toMatchObject({
        b: { net: '572500000.00' },
        difference: '2500000.00',
        state: 'differs',
      })
      expect(betweenDiffersText(moneyText(pair?.difference ?? '0', 'NGN'))).toBe(
        'Differs by ₦2,500,000.00',
      )
    }))

  it('adds kobo exactly, with no float drift', () =>
    withRollback(async (tx) => {
      const w = await pairWorld(tx)
      for (const amount of ['0.10', '0.20']) {
        await writeEntry(tx, w.org, {
          entityId: w.victoria.id,
          lines: [
            dr(w.dueFrom, amount, { counterpartyEntityId: w.parkview.id }),
            cr(w.prepaid, amount),
          ],
        })
      }
      await writeEntry(tx, w.org, {
        entityId: w.parkview.id,
        lines: [
          dr(w.prepaid, '0.30'),
          cr(w.dueTo, '0.30', { counterpartyEntityId: w.victoria.id }),
        ],
      })
      const [pair] = (await betweenCompanies(w.ctx.owner, ask())).pairs
      expect(pair).toMatchObject({ difference: '0.00', state: 'agrees' })
    }))

  it('reads as at a past day, and puts the company asked about first', () =>
    withRollback(async (tx) => {
      const w = await pairWorld(tx)
      expect((await betweenCompanies(w.ctx.owner, ask({ asAt: '2026-12-14' }))).pairs).toEqual([])
      const [pair] = (await betweenCompanies(w.ctx.owner, ask({ entityId: w.victoria.id }))).pairs
      expect(pair).toMatchObject({
        a: { id: w.victoria.id, net: '570000000.00' },
        b: { id: w.parkview.id, net: '-570000000.00' },
      })
    }))

  it('shows only pairs touching the company asked about', () =>
    withRollback(async (tx) => {
      const w = await pairWorld(tx)
      const lekki = await createEntity(tx, w.org, { name: 'Lekki Towers Ltd' })
      const result = await betweenCompanies(w.ctx.owner, ask({ entityId: lekki.id }))
      expect(result.pairs).toEqual([])
      expect(result.notStarted).toEqual([{ entityId: lekki.id, name: 'Lekki Towers Ltd' }])
    }))

  it('counts, and never shows, a pair with a company outside the viewer’s access', () =>
    withRollback(async (tx) => {
      const w = await pairWorld(tx)
      const kemi = await createMember(tx, w.org, { role: 'finance', entityIds: [w.victoria.id] })
      const ctx = await contextFor(tx, kemi.user, w.org)
      const result = await betweenCompanies(ctx, ask())
      expect(result.pairs).toEqual([])
      expect(result.hiddenPairs).toBe(1)
      expect(JSON.stringify(result)).not.toContain('570000000')
      expect(hiddenPairsText(result.hiddenPairs)).toBe(
        '1 pair involves a company outside your access.',
      )
      await expect(betweenCompanies(ctx, ask({ entityId: w.parkview.id }))).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
    }))

  it('lists lines naming no company, in words that fit where they came from', () =>
    withRollback(async (tx) => {
      const w = await pairWorld(tx)
      // Posted before 0100 made the other company required: planted past the line guard.
      await tx.execute(sql`set local session_replication_role = replica`)
      await writeEntry(tx, w.org, {
        entityId: w.parkview.id,
        sourceType: 'opening_balance',
        entryDate: START,
        lines: [dr(w.dueFrom, '12000000.00'), cr(w.prepaid, '12000000.00')],
      })
      await writeEntry(tx, w.org, {
        entityId: w.victoria.id,
        lines: [dr(w.prepaid, '300.00'), cr(w.dueTo, '300.00')],
      })
      await tx.execute(sql`set local session_replication_role = origin`)
      const { untagged, pairs } = await betweenCompanies(w.ctx.owner, ask())
      expect(pairs[0]?.state).toBe('agrees')
      expect(untagged).toEqual([
        {
          entityId: w.parkview.id,
          name: 'Parkview Homes Ltd',
          accountName: '1710 Due from related companies',
          amount: '12000000.00',
          source: 'opening_balance',
        },
        {
          entityId: w.victoria.id,
          name: 'Victoria Gardens Dev. Ltd',
          accountName: '2510 Due to related companies',
          amount: '-300.00',
          source: 'posted',
        },
      ])
      const [opening] = untagged
      expect(
        untaggedText(
          moneyText(opening?.amount ?? '0', 'NGN'),
          'Due from related companies',
          'Parkview Homes Ltd',
          'opening_balance',
        ),
      ).toContain('came in with the opening balances')
    }))

  it('links each side to the intercompany account its lines used, by id, else the chart’s', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      await startBooks(tx, w.org, w.parkview.id, { startOn: START })
      const loans = await createAccount(
        w.ctx.owner,
        createAccountInput.parse({
          code: '1720',
          name: 'Loans to related companies',
          class: 'asset',
          subtype: 'intercompany_receivable',
        }),
      )
      await writeEntry(tx, w.org, {
        entityId: w.victoria.id,
        lines: [
          dr(loans.id, '100.00', { counterpartyEntityId: w.parkview.id }),
          cr(w.prepaid, '100.00'),
        ],
      })
      const [pair] = (await betweenCompanies(w.ctx.owner, ask({ entityId: w.victoria.id }))).pairs
      const dueFrom = await w.accountId('1710')
      const dueTo = await w.accountId('2510')
      // Victoria's lines used 1720; Parkview has none naming Victoria, so it gets the chart's.
      expect(pair?.a.accounts).toEqual({ receivableId: loans.id, payableId: dueTo })
      expect(pair?.b.accounts).toEqual({ receivableId: dueFrom, payableId: dueTo })
    }))

  it('can’t compare a pair whose other company hasn’t started', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      await writeEntry(tx, w.org, {
        entityId: w.victoria.id,
        lines: [
          dr(await w.accountId('1710'), '570000000.00', { counterpartyEntityId: w.parkview.id }),
          cr(w.prepaid, '570000000.00'),
        ],
      })
      const result = await betweenCompanies(w.ctx.owner, ask())
      expect(result.pairs).toMatchObject([
        {
          a: { id: w.parkview.id, started: false, net: '0.00' },
          b: { id: w.victoria.id, started: true, net: '570000000.00' },
          state: 'cant_compare',
          difference: null,
        },
      ])
      expect(result.notStarted).toEqual([{ entityId: w.parkview.id, name: 'Parkview Homes Ltd' }])
      expect(betweenCantCompareText('Parkview Homes Ltd')).toBe(
        "Can't compare until Parkview Homes Ltd's books start.",
      )
    }))

  it('names companies whose books haven’t started', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const result = await betweenCompanies(w.ctx.owner, ask())
      expect(result).toMatchObject({ pairs: [], untagged: [], hiddenPairs: 0 })
      expect(result.notStarted).toEqual([{ entityId: w.parkview.id, name: 'Parkview Homes Ltd' }])
    }))

  it('finds nothing of another organization’s, and answers not found for its company', () =>
    withRollback(async (tx) => {
      const w = await pairWorld(tx)
      const mine = await createOrganization(tx, { name: `Other Developer ${randomUUID()}` })
      const me = await contextFor(tx, mine.owner, mine)
      expect(await betweenCompanies(me, ask())).toMatchObject({ pairs: [], hiddenPairs: 0 })
      await expect(betweenCompanies(me, ask({ entityId: w.victoria.id }))).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
    }))

  it('answers not found when intercompany is off, through the router', () =>
    withRollback(async (tx) => {
      const w = await pairWorld(tx)
      const get = () => clientAs(tx, w.aisha.user).client.accounting.betweenCompanies.get(ask())
      await expect(get()).resolves.toMatchObject({ hiddenPairs: 0 })
      await setOverride(tx, w.org, { kind: 'release', key: 'finance.intercompany', enabled: false })
      await expect(get()).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))
})
