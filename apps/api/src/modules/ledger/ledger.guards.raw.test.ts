import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import {
  isCheckViolation,
  isForeignKeyViolation,
  isGuardViolation,
  isUniqueViolation,
} from '@/lib/errors'
import { receiptsWorld } from '@/modules/payments/receipts.test-world'
import { approvedJournalRequest } from '@/test/approved-request'
import { withRollback } from '@/test/db'
import {
  createEntity,
  createOrganization,
  createProject,
  createVendor,
  ledgerReady,
  startBooks,
} from '@/test/factories'
import { lockBooksForTest } from '@/test/lock-books'
import { accountOf, rawEntry, rawInsert, rawLine, rawPair, why } from './ledger.raw.test-world'
import {
  bankAccount,
  cr,
  DAY,
  dr,
  ledgerWorld,
  refused,
  START,
  writeEntry,
} from './ledger.test-world'

// The ledger's guards hit with plain SQL, the way a forgotten code path would (plan §9): commit-time
// balance, line validity, mirrors, open books, amounts, append-only and the composite keys.

const M = '100.00'
const hit = isGuardViolation

describe('raw SQL: an entry balances with exactly its lines at commit', () => {
  it('accepts lines written in any order, summed across all of them', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const [a, b] = [await accountOf(tx, w.org, '1240'), await accountOf(tx, w.org, '6900')]
      const error = await refused(tx, async (t) => {
        const e = await rawEntry(t, w.org, { entityId: w.victoria.id, lineCount: 3 })
        await rawLine(t, w.org, e, 3, b, 'cr', '40.00')
        await rawLine(t, w.org, e, 1, a, 'dr', '100.00')
        await rawLine(t, w.org, e, 2, b, 'cr', '60.00')
      })
      expect(error).toBeUndefined()
    }))

  it('refuses a three-way split that is a kobo out', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const [a, b] = [await accountOf(tx, w.org, '1240'), await accountOf(tx, w.org, '6900')]
      const error = await refused(tx, async (t) => {
        const e = await rawEntry(t, w.org, { entityId: w.victoria.id, lineCount: 4 })
        await rawLine(t, w.org, e, 1, a, 'dr', '100.00')
        for (const position of [2, 3, 4]) await rawLine(t, w.org, e, position, b, 'cr', '33.33')
      })
      expect(hit(error, 'journal_entries_balanced')).toBe(true)
    }))

  it('sums as unbounded numeric, so large debits and credits still balance', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const [a, b] = [await accountOf(tx, w.org, '1240'), await accountOf(tx, w.org, '6900')]
      const max = '999999999999.99'
      const error = await refused(tx, async (t) => {
        const e = await rawEntry(t, w.org, { entityId: w.victoria.id, lineCount: 4 })
        await rawLine(t, w.org, e, 1, a, 'dr', max)
        await rawLine(t, w.org, e, 2, a, 'dr', max)
        await rawLine(t, w.org, e, 3, b, 'cr', max)
        await rawLine(t, w.org, e, 4, b, 'cr', max)
      })
      expect(error).toBeUndefined()
    }))

  it('refuses a gap in the positions, a position beyond the count, and position 0', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const [a, b] = [await accountOf(tx, w.org, '1240'), await accountOf(tx, w.org, '6900')]
      const write = (count: number, positions: number[]) =>
        refused(tx, async (t) => {
          const e = await rawEntry(t, w.org, { entityId: w.victoria.id, lineCount: count })
          for (const [i, p] of positions.entries())
            await rawLine(t, w.org, e, p, i === 0 ? a : b, i === 0 ? 'dr' : 'cr', M)
        })
      expect(hit(await write(3, [1, 3]), 'journal_entries_balanced')).toBe(true)
      expect(hit(await write(2, [1, 3]), 'journal_entries_balanced')).toBe(true)
      expect(isCheckViolation(await write(2, [0, 1]), 'journal_lines_position')).toBe(true)
    }))

  it('seals an entry: no line at a taken position or beyond its count, after it was written', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const [a, b] = [await accountOf(tx, w.org, '1240'), await accountOf(tx, w.org, '6900')]
      const e = await rawPair(tx, w.org, { entityId: w.victoria.id, debit: a, credit: b })
      await tx.execute(sql`set constraints all immediate`)
      await tx.execute(sql`set constraints all deferred`)
      const add = (position: number) =>
        refused(tx, async (t) => {
          await rawLine(t, w.org, e, position, a, 'dr', '0.01')
        })
      expect(isUniqueViolation(await add(1), 'journal_lines_position_unique')).toBe(true)
      expect(isUniqueViolation(await add(2), 'journal_lines_position_unique')).toBe(true)
      expect(hit(await add(3), 'journal_entries_balanced')).toBe(true)
    }))

  it('refuses a line count under two, and a line dated differently from its entry', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const [a, b] = [await accountOf(tx, w.org, '1240'), await accountOf(tx, w.org, '6900')]
      for (const count of [0, 1, -1]) {
        const error = await refused(tx, (t) =>
          rawEntry(t, w.org, { entityId: w.victoria.id, lineCount: count }),
        )
        expect(isCheckViolation(error, 'journal_entries_line_count'), `${count}`).toBe(true)
      }
      const drift = await refused(tx, async (t) => {
        const e = await rawEntry(t, w.org, { entityId: w.victoria.id })
        await rawLine(t, w.org, e, 1, a, 'dr', M, { entry_date: '2026-12-16' })
        await rawLine(t, w.org, e, 2, b, 'cr', M)
      })
      expect(isForeignKeyViolation(drift, 'journal_lines_entry_fk')).toBe(true)
    }))

  it('refuses NaN amounts, which compare equal to themselves and would balance', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const [a, b] = [await accountOf(tx, w.org, '1240'), await accountOf(tx, w.org, '6900')]
      const error = await refused(tx, async (t) => {
        const e = await rawEntry(t, w.org, { entityId: w.victoria.id })
        await rawLine(t, w.org, e, 1, a, 'dr', 'NaN')
        await rawLine(t, w.org, e, 2, b, 'cr', 'NaN', { currency_amount: 'NaN' })
      })
      expect(error).toBeDefined()
    }))
})

describe('raw SQL: a line posts only where its account and dimensions allow', () => {
  const DIMENSIONS = ['project', 'phase', 'contact', 'counterparty_entity', 'bank_account'] as const

  it('needs each dimension the account requires, and takes the line once it has it', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const [a, b] = [await accountOf(tx, w.org, '6100'), await accountOf(tx, w.org, '6900')]
      const value = {
        project: { project_id: w.project.id },
        phase: { project_id: w.project.id, phase_id: w.project.phaseOf('substructure').id },
        contact: { contact_id: w.vendor.id },
        counterparty_entity: { counterparty_entity_id: w.parkview.id },
        bank_account: { collection_account_id: w.wema },
      }
      const write = (more: Record<string, unknown>) =>
        refused(tx, (t) =>
          rawPair(t, w.org, { entityId: w.victoria.id, debit: a, credit: b }, { dr: more }),
        )
      for (const dimension of DIMENSIONS) {
        await tx.execute(
          sql`update ledger_accounts set required_dimensions = ARRAY[${dimension}]::ledger_dimension[] where id = ${a}`,
        )
        expect(hit(await write({}), 'journal_lines_valid'), dimension).toBe(true)
        expect(await write(value[dimension]), dimension).toBeUndefined()
      }
    }))

  it('needs a sale on an account that requires one', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const [a, b] = [await accountOf(tx, w.org, '6100'), await accountOf(tx, w.org, '6900')]
      await tx.execute(
        sql`update ledger_accounts set required_dimensions = ARRAY['subscription']::ledger_dimension[] where id = ${a}`,
      )
      const error = await refused(tx, (t) =>
        rawPair(t, w.org, { entityId: w.victoria.id, debit: a, credit: b }),
      )
      expect(hit(error, 'journal_lines_valid')).toBe(true)
    }))

  it('refuses a phase without its project, and a project of another company', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const [a, b] = [await accountOf(tx, w.org, '1240'), await accountOf(tx, w.org, '6900')]
      const write = (more: Record<string, unknown>) =>
        refused(tx, (t) =>
          rawPair(t, w.org, { entityId: w.victoria.id, debit: a, credit: b }, { dr: more }),
        )
      const phase = w.project.phaseOf('substructure').id
      expect(
        isCheckViolation(await write({ phase_id: phase }), 'journal_lines_phase_project'),
      ).toBe(true)
      const parkProject = await rawProject(tx, w)
      expect(
        isForeignKeyViolation(await write({ project_id: parkProject }), 'journal_lines_project_fk'),
      ).toBe(true)
    }))

  it('refuses another organization’s counterparty, contact and sale', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const other = await createOrganization(tx, { name: 'Other Developer Ltd' })
      const otherCo = await createEntity(tx, other)
      const vendor = await createVendor(tx, other, { name: 'Other Vendor Ltd' })
      const theirs = await receiptsWorld(tx)
      const sale = await theirs.offer('A-02', theirs.adaeze.id)
      const [a, b] = [await accountOf(tx, w.org, '1240'), await accountOf(tx, w.org, '6900')]
      const write = (more: Record<string, unknown>) =>
        refused(tx, (t) =>
          rawPair(t, w.org, { entityId: w.victoria.id, debit: a, credit: b }, { dr: more }),
        )
      expect(
        isForeignKeyViolation(
          await write({ counterparty_entity_id: otherCo.id }),
          'journal_lines_counterparty_fk',
        ),
      ).toBe(true)
      expect(hit(await write({ contact_id: vendor.id }), 'journal_lines_valid')).toBe(true)
      expect(hit(await write({ subscription_id: sale }), 'journal_lines_valid')).toBe(true)
    }))

  it('takes a foreign bank account’s own account only in its currency', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const usd = await bankAccount(tx, w.org, w.victoria.id, {
        currency: 'USD',
        number: '5551234567',
        bankName: 'Wema USD',
      })
      await ledgerReady(tx, w.org)
      const [bank, b] = [await accountOf(tx, w.org, '1150-01'), await accountOf(tx, w.org, '6900')]
      const fx = {
        currency: 'USD',
        currency_amount: '100.00',
        fx_rate: '1500.000000',
        fx_rate_source: 'cbn_official',
        fx_rate_date: DAY,
      }
      const write = (more: Record<string, unknown>) =>
        refused(tx, async (t) => {
          const e = await rawEntry(t, w.org, { entityId: w.victoria.id })
          await rawLine(t, w.org, e, 1, bank, 'dr', '150000.00', {
            collection_account_id: usd,
            ...more,
          })
          await rawLine(t, w.org, e, 2, b, 'cr', '150000.00')
        })
      expect(await write(fx)).toBeUndefined()
      expect(isForeignKeyViolation(await write({}), 'journal_lines_bank_fk')).toBe(true)
    }))

  it('keeps a company’s account off in that company only', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      await startParkview(tx, w)
      const [a, b] = [await accountOf(tx, w.org, '6100'), await accountOf(tx, w.org, '6900')]
      await tx.execute(sql`update ledger_account_companies set switched_off_at = now(),
        switched_off_by_user_id = ${w.org.owner.id}
        where account_id = ${a} and entity_id = ${w.victoria.id}`)
      const post = (entityId: string) =>
        refused(tx, (t) => rawPair(t, w.org, { entityId, debit: a, credit: b }))
      expect(hit(await post(w.victoria.id), 'journal_lines_valid')).toBe(true)
      expect(await post(w.parkview.id)).toBeUndefined()
    }))

  it('refuses another company’s bank-account ledger account, switched on or not', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const [theirs, b] = [
        await accountOf(tx, w.org, '1100-02'),
        await accountOf(tx, w.org, '6900'),
      ]
      const error = await refused(tx, (t) =>
        rawPair(
          t,
          w.org,
          { entityId: w.victoria.id, debit: theirs, credit: b },
          { dr: { collection_account_id: w.access } },
        ),
      )
      expect(hit(error, 'journal_lines_valid')).toBe(true)
    }))
})

describe('raw SQL: a reversal mirrors its original at commit', () => {
  const fx = (amount: string, o: Record<string, unknown> = {}) => ({
    currency: 'GBP',
    currency_amount: amount,
    fx_rate: '1960.500000',
    fx_rate_source: 'cbn_official',
    fx_rate_date: DAY,
    ...o,
  })

  async function original(tx: Parameters<typeof ledgerWorld>[0]) {
    const w = await ledgerWorld(tx)
    const [a, b] = [await accountOf(tx, w.org, '1240'), await accountOf(tx, w.org, '6900')]
    const dims = {
      contact_id: w.vendor.id,
      counterparty_entity_id: w.parkview.id,
      project_id: w.project.id,
      phase_id: w.project.phaseOf('substructure').id,
    }
    const e = await rawPair(
      tx,
      w.org,
      { entityId: w.victoria.id, debit: a, credit: b, amount: '19.61' },
      { dr: { ...fx('0.01'), ...dims }, cr: { collection_account_id: w.wema } },
    )
    await tx.execute(sql`set constraints all immediate`)
    await tx.execute(sql`set constraints all deferred`)
    const mirror = (
      drMore: Record<string, unknown>,
      crMore: Record<string, unknown> = {},
      o: Record<string, unknown> = {},
    ) =>
      refused(tx, async (t) => {
        const r = await rawEntry(t, w.org, {
          entityId: w.victoria.id,
          sourceId: e.sourceId,
          reverses: e.id,
          ...o,
        })
        await rawLine(t, w.org, r, 1, a, 'cr', '19.61', { ...fx('-0.01'), ...dims, ...drMore })
        await rawLine(t, w.org, r, 2, b, 'dr', '19.61', {
          collection_account_id: w.wema,
          ...crMore,
        })
      })
    return { w, a, b, e, dims, mirror }
  }

  it('accepts the exact mirror, dated its own day', () =>
    withRollback(async (tx) => {
      const { mirror } = await original(tx)
      expect(await mirror({}, {}, { entryDate: '2026-12-20' })).toBeUndefined()
    }))

  it('refuses a mirror that differs in any one rate field, currency or dimension', () =>
    withRollback(async (tx) => {
      const { mirror } = await original(tx)
      const cases: Record<string, [Record<string, unknown>, Record<string, unknown>?]> = {
        rate: [{ fx_rate: '1961.000000' }],
        'rate source': [{ fx_rate_source: 'manual' }],
        'rate date': [{ fx_rate_date: '2026-12-14' }],
        currency: [{ currency: 'USD' }],
        contact: [{ contact_id: null }],
        counterparty: [{ counterparty_entity_id: null }],
        phase: [{ phase_id: null }],
        project: [{ project_id: null, phase_id: null }],
        'bank account': [{}, { collection_account_id: null }],
      }
      for (const [name, [dr1, cr1]] of Object.entries(cases))
        expect(isGuardViolation(await mirror(dr1, cr1), 'journal_entries_reversal'), name).toBe(
          true,
        )
    }))

  it('refuses a mirror with its sides, accounts or line count wrong', () =>
    withRollback(async (tx) => {
      const { w, a, b, e } = await original(tx)
      const reverse = (
        build: (t: typeof tx, r: Awaited<ReturnType<typeof rawEntry>>) => Promise<void>,
        o = {},
      ) =>
        refused(tx, async (t) => {
          const r = await rawEntry(t, w.org, {
            entityId: w.victoria.id,
            sourceId: e.sourceId,
            reverses: e.id,
            ...o,
          })
          await build(t, r)
        })
      const sameSides = await reverse(async (t, r) => {
        await rawLine(t, w.org, r, 1, a, 'dr', '19.61', fx('0.01'))
        await rawLine(t, w.org, r, 2, b, 'cr', '19.61')
      })
      expect(hit(sameSides, 'journal_entries_reversal')).toBe(true)
      const swapped = await reverse(async (t, r) => {
        await rawLine(t, w.org, r, 1, b, 'dr', '19.61')
        await rawLine(t, w.org, r, 2, a, 'cr', '19.61', fx('-0.01'))
      })
      expect(hit(swapped, 'journal_entries_reversal')).toBe(true)
      const extra = await reverse(
        async (t, r) => {
          await rawLine(t, w.org, r, 1, a, 'cr', '19.60')
          await rawLine(t, w.org, r, 2, a, 'cr', '0.01')
          await rawLine(t, w.org, r, 3, b, 'dr', '19.61')
        },
        { lineCount: 3 },
      )
      expect(hit(extra, 'journal_entries_reversal')).toBe(true)
    }))

  it('refuses a reversal of another record type, of nothing, or of another organization’s entry', () =>
    withRollback(async (tx) => {
      const { w, a, b, e } = await original(tx)
      const other = await createOrganization(tx, { name: 'Other Developer Ltd' })
      const otherCo = await createEntity(tx, other)
      const theirs = await writeEntry(tx, other, await foreignEntry(tx, other, otherCo.id))
      const reverse = (o: { sourceType?: string; reverses: string; event?: string }) =>
        refused(tx, async (t) => {
          const r = await rawEntry(t, w.org, {
            entityId: w.victoria.id,
            sourceId: e.sourceId,
            ...o,
          })
          await rawLine(t, w.org, r, 1, a, 'dr', '100.00')
          await rawLine(t, w.org, r, 2, b, 'cr', '100.00')
        })
      expect(
        hit(
          await reverse({ sourceType: 'receipt', event: 'reversed', reverses: e.id }),
          'journal_entries_reversal',
        ),
      ).toBe(true)
      expect(
        isForeignKeyViolation(
          await reverse({ reverses: randomUUID() }),
          'journal_entries_reverses_fk',
        ),
      ).toBe(true)
      expect(
        isForeignKeyViolation(
          await reverse({ reverses: theirs.id }),
          'journal_entries_reverses_fk',
        ),
      ).toBe(true)
    }))

  it('refuses reversing a reversal, which is the original’s posting key again', () =>
    withRollback(async (tx) => {
      const { w, a, b, e, mirror } = await original(tx)
      expect(await mirror({})).toBeUndefined()
      const [reversal] = (
        await tx.execute<{ id: string }>(
          sql`select id from journal_entries where reverses_entry_id = ${e.id}`,
        )
      ).rows
      const again = await refused(tx, async (t) => {
        const r = await rawEntry(t, w.org, {
          entityId: w.victoria.id,
          sourceId: e.sourceId,
          reverses: reversal?.id,
        })
        await rawLine(t, w.org, r, 1, a, 'dr', '19.61', fx('0.01'))
        await rawLine(t, w.org, r, 2, b, 'cr', '19.61')
      })
      expect(isUniqueViolation(again, 'journal_entries_key_unique')).toBe(true)
    }))

  it('keeps a mirror event and its original together: a covered reversal names none', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const [a, b] = [await accountOf(tx, w.org, '1240'), await accountOf(tx, w.org, '6900')]
      const write = (event: string, reverses: string | null, sourceType = 'receipt') =>
        refused(tx, (t) =>
          rawPair(t, w.org, {
            entityId: w.victoria.id,
            sourceType,
            event,
            reverses,
            entryDate: sourceType === 'opening_position' ? START : DAY,
            debit: a,
            credit: b,
          }),
        )
      expect(await write('reversed_covered', null)).toBeUndefined()
      const names = 'journal_entries_mirror_names_original'
      const dangling = await write('reversed_covered', randomUUID())
      expect(isCheckViolation(dangling, names), why(dangling)).toBe(true)
      const noOriginal = await write('undone', null, 'opening_position')
      expect(isCheckViolation(noOriginal, names), why(noOriginal)).toBe(true)
      const wrongPair = await write('undone', randomUUID(), 'grn')
      expect(isCheckViolation(wrongPair, 'journal_entries_source_event'), why(wrongPair)).toBe(true)
    }))
})

describe('raw SQL: an entry posts only into open books', () => {
  it('lets opening positions land on the start date, and no other day', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const [a, b] = [await accountOf(tx, w.org, '1240'), await accountOf(tx, w.org, '3200')]
      const write = (entryDate: string) =>
        refused(tx, (t) =>
          rawPair(t, w.org, {
            entityId: w.victoria.id,
            sourceType: 'opening_position',
            event: 'imported',
            entryDate,
            debit: a,
            credit: b,
          }),
        )
      expect(await write(START)).toBeUndefined()
      expect(hit(await write('2026-11-29'), 'ledger_before_start')).toBe(true)
      expect(hit(await write('2026-12-01'), 'ledger_before_start')).toBe(true)
    }))

  it('checks the lock on the exact day, across a leap year and a short month', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const [a, b] = [await accountOf(tx, w.org, '1240'), await accountOf(tx, w.org, '6900')]
      const post = (entryDate: string) =>
        refused(tx, (t) =>
          rawPair(t, w.org, { entityId: w.victoria.id, entryDate, debit: a, credit: b }),
        )
      // The check alone (0103's move guard, a trigger, is off for these three).
      const lock = (day: string) =>
        refused(tx, (t) =>
          t.execute(
            sql`update books_settings set locked_through = ${day} where entity_id = ${w.victoria.id}`,
          ),
        )
      await tx.execute(sql`set local session_replication_role = replica`)
      expect(isCheckViolation(await lock('2028-02-28'), 'books_settings_locked')).toBe(true)
      expect(isCheckViolation(await lock('2027-04-29'), 'books_settings_locked')).toBe(true)
      expect(isCheckViolation(await lock('2026-10-31'), 'books_settings_locked')).toBe(true)
      await tx.execute(sql`set local session_replication_role = origin`)
      await lockBooksForTest(tx, w.org, w.victoria.id, '2028-02-29')
      expect(hit(await post('2028-02-29'), 'ledger_period_locked')).toBe(true)
      expect(hit(await post('2028-02-01'), 'ledger_period_locked')).toBe(true)
      expect(await post('2028-03-01')).toBeUndefined()
    }))

  it('refuses a company that is set up but whose books are still a draft, however it is dated', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      await tx.execute(sql`update books_settings set ledger_start_on = ${START}, opening_sent_at = now()
        where entity_id = ${w.parkview.id}`)
      const [a, b] = [await accountOf(tx, w.org, '1240'), await accountOf(tx, w.org, '6900')]
      const error = await refused(tx, (t) =>
        rawPair(t, w.org, {
          entityId: w.parkview.id,
          entryDate: '2027-06-30',
          debit: a,
          credit: b,
        }),
      )
      expect(hit(error, 'ledger_books_not_started')).toBe(true)
    }))
})

describe('raw SQL: amounts, rates and currencies', () => {
  const foreign = (
    ngn: string,
    amount: string,
    rate: string,
    more: Record<string, unknown> = {},
  ) => ({
    currency: 'GBP',
    currency_amount: amount,
    fx_rate: rate,
    fx_rate_source: 'cbn_official',
    fx_rate_date: DAY,
    ...more,
    _ngn: ngn,
  })

  async function post(
    tx: Parameters<typeof ledgerWorld>[0],
    side: 'dr' | 'cr',
    line: ReturnType<typeof foreign>,
  ) {
    const w = await ledgerWorld(tx)
    const [a, b] = [await accountOf(tx, w.org, '1240'), await accountOf(tx, w.org, '6900')]
    const { _ngn, ...more } = line
    return refused(tx, async (t) => {
      const e = await rawEntry(t, w.org, { entityId: w.victoria.id })
      await rawLine(t, w.org, e, 1, a, side, _ngn, more)
      await rawLine(t, w.org, e, 2, b, side === 'dr' ? 'cr' : 'dr', _ngn)
    })
  }

  it('rounds half up in exact numeric, where a float would round 1.005 down', () =>
    withRollback(async (tx) => {
      // 3 × 0.335 = 1.005, and 1 × 0.005 = 0.005: both ties go up to the next kobo.
      expect(await post(tx, 'dr', foreign('1.01', '3.00', '0.335000'))).toBeUndefined()
      expect(
        isCheckViolation(
          await post(tx, 'dr', foreign('1.00', '3.00', '0.335000')),
          'journal_lines_amounts',
        ),
      ).toBe(true)
      expect(await post(tx, 'dr', foreign('0.01', '1.00', '0.005000'))).toBeUndefined()
      // 12,600 × 1,960.123456 = 24,697,555.5456.
      expect(
        await post(tx, 'dr', foreign('24697555.55', '12600.00', '1960.123456')),
      ).toBeUndefined()
      expect(
        isCheckViolation(
          await post(tx, 'dr', foreign('24697555.54', '12600.00', '1960.123456')),
          'journal_lines_amounts',
        ),
      ).toBe(true)
    }))

  it('takes the credit side of a foreign line with a negative amount only', () =>
    withRollback(async (tx) => {
      expect(await post(tx, 'cr', foreign('19.61', '-0.01', '1960.500000'))).toBeUndefined()
      expect(
        isCheckViolation(
          await post(tx, 'cr', foreign('19.61', '0.01', '1960.500000')),
          'journal_lines_amounts',
        ),
      ).toBe(true)
    }))

  it('holds the largest foreign amount that fits a line', () =>
    withRollback(async (tx) => {
      expect(
        await post(tx, 'dr', foreign('999999999990.00', '999999999.99', '1000.000000')),
      ).toBeUndefined()
      expect(
        await post(tx, 'dr', foreign('1000000000000.00', '1000000000.00', '1000.000000')),
      ).toBeDefined()
    }))

  it('needs a rate, its source and its date together, and above zero', () =>
    withRollback(async (tx) => {
      const base = foreign('19.61', '0.01', '1960.500000')
      const cases: Record<string, ReturnType<typeof foreign>> = {
        'no source': { ...base, fx_rate_source: null as never },
        'no date': { ...base, fx_rate_date: null as never },
        'zero rate': { ...base, fx_rate: '0', currency_amount: '0' },
        'negative rate': { ...base, fx_rate: '-1960.500000', currency_amount: '0' },
      }
      for (const [name, line] of Object.entries(cases))
        expect(
          isCheckViolation(await post(tx, 'dr', line), 'journal_lines_fx_together'),
          name,
        ).toBe(true)
      const orphan = foreign('19.61', '0.01', '1960.500000', {
        fx_rate: null,
        currency: 'NGN',
        currency_amount: '19.61',
      })
      expect(isCheckViolation(await post(tx, 'dr', orphan), 'journal_lines_fx_together')).toBe(true)
    }))

  it('takes only the four currencies, in capitals', () =>
    withRollback(async (tx) => {
      for (const currency of ['JPY', 'gbp', 'XXX']) {
        const line = foreign('19.61', '0.01', '1960.500000', { currency })
        expect(
          isCheckViolation(await post(tx, 'dr', line), 'journal_lines_currency'),
          currency,
        ).toBe(true)
      }
      expect(
        await post(tx, 'dr', foreign('15.00', '0.01', '1500.000000', { currency: 'USD' })),
      ).toBeUndefined()
      expect(
        await post(tx, 'dr', foreign('17.00', '0.01', '1700.000000', { currency: 'EUR' })),
      ).toBeUndefined()
    }))
})

describe('raw SQL: the ledger is append-only, even before it commits', () => {
  it('refuses changing a column to the value it has, and an upsert on a link', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const [a, b] = [await accountOf(tx, w.org, '1240'), await accountOf(tx, w.org, '6900')]
      const e = await rawPair(tx, w.org, { entityId: w.victoria.id, debit: a, credit: b })
      await rawInsert(tx, 'posting_links', {
        organization_id: w.org.id,
        entity_id: w.victoria.id,
        source_type: 'manual_journal',
        source_id: e.sourceId,
        event: 'posted',
        outcome: 'posted',
        entry_id: e.id,
      })
      const statements = [
        sql`update journal_entries set description = description where id = ${e.id}`,
        sql`update journal_lines set debit = debit where entry_id = ${e.id}`,
        sql`update posting_links set outcome = outcome where entry_id = ${e.id}`,
        sql`delete from journal_lines where entry_id = ${e.id}`,
        sql`insert into posting_links (organization_id, entity_id, source_type, source_id, event, outcome)
          values (${w.org.id}, ${w.victoria.id}, 'manual_journal', ${e.sourceId}, 'posted', 'empty')
          on conflict (organization_id, source_type, source_id, event) do update set outcome = 'empty', entry_id = null`,
      ]
      for (const statement of statements)
        expect(hit(await refused(tx, (t) => t.execute(statement)), 'ledger_append_only')).toBe(true)
    }))

  it('lets an update that touches no row, and an insert that does nothing on a taken key, pass', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const [a, b] = [await accountOf(tx, w.org, '1240'), await accountOf(tx, w.org, '6900')]
      const e = await rawPair(tx, w.org, { entityId: w.victoria.id, debit: a, credit: b })
      const approval = await approvedJournalRequest(tx, w.org.id)
      const none = await refused(tx, (t) =>
        t.execute(sql`update journal_entries set description = 'x' where id = ${randomUUID()}`),
      )
      expect(none).toBeUndefined()
      const again = await refused(tx, (t) =>
        t.execute(sql`insert into journal_entries (organization_id, entity_id, number, entry_date, source_type, source_id, event, description, line_count, approval_request_id)
          values (${w.org.id}, ${w.victoria.id}, 900, ${DAY}, 'manual_journal', ${e.sourceId}, 'posted', 'Replay', 2, ${approval})
          on conflict (organization_id, source_type, source_id, event) do nothing`),
      )
      expect(again).toBeUndefined()
    }))

  it('binds every ledger table’s truncate trigger to a function that refuses it', () =>
    withRollback(async (tx) => {
      const result = await tx.execute<{ table: string; fn: string }>(sql`
        select c.relname as "table", p.proname as fn
        from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_proc p on p.oid = t.tgfoid
        where not t.tgisinternal and (t.tgtype & 2) <> 0 and (t.tgtype & 32) <> 0
          and c.relname in ('journal_entries', 'journal_lines', 'posting_links', 'ledger_charts',
            'ledger_accounts', 'ledger_account_companies', 'ledger_posting_roles', 'books_settings',
            'entity_record_counters')`)
      const byTable = new Map(result.rows.map((r) => [r.table, r.fn]))
      expect(Object.fromEntries(byTable)).toEqual({
        journal_entries: 'ledger_append_only',
        journal_lines: 'ledger_append_only',
        posting_links: 'ledger_append_only',
        ledger_charts: 'ledger_no_truncate',
        ledger_accounts: 'ledger_no_truncate',
        ledger_account_companies: 'ledger_no_truncate',
        ledger_posting_roles: 'ledger_no_truncate',
        books_settings: 'ledger_no_truncate',
        entity_record_counters: 'entity_record_counters_forward',
      })
    }))

  const truncateProbe = (tx: Parameters<typeof ledgerWorld>[0], fn: string) =>
    refused(tx, async (t) => {
      await t.execute(sql.raw(`create temp table probe (x int) on commit drop`))
      await t.execute(
        sql.raw(
          `create trigger probe before truncate on probe for each statement execute function ${fn}()`,
        ),
      )
      await t.execute(sql.raw('truncate probe'))
    })

  // Attached to a temp table, so the test takes no ACCESS EXCLUSIVE lock on a shared ledger table.
  it('refuses TRUNCATE through the append-only and no-truncate functions', () =>
    withRollback(async (tx) => {
      expect(hit(await truncateProbe(tx, 'ledger_append_only'), 'ledger_append_only')).toBe(true)
      expect(hit(await truncateProbe(tx, 'ledger_no_truncate'), 'ledger_no_truncate')).toBe(true)
    }))

  it('refuses TRUNCATE of the counters through the guard that names it, not a SQL error', () =>
    withRollback(async (tx) => {
      const error = await truncateProbe(tx, 'entity_record_counters_forward')
      expect(hit(error, 'entity_record_counters_forward'), why(error)).toBe(true)
    }))
})

describe('raw SQL: every composite key refuses another organization’s row', () => {
  it('on books, counters, entries, lines, activations, accounts, roles and links', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const other = await createOrganization(tx, { name: 'Other Developer Ltd' })
      const otherCo = await createEntity(tx, other, { name: 'Other Homes Ltd' })
      await ledgerReady(tx, other)
      const theirs = await writeEntry(tx, other, await foreignEntry(tx, other, otherCo.id))
      const [mine, expense, theirAccount] = [
        await accountOf(tx, w.org, '1240'),
        await accountOf(tx, w.org, '6900'),
        await accountOf(tx, other, '1240'),
      ]
      const put = (table: string, row: Record<string, unknown>) =>
        refused(tx, (t) => rawInsert(t, table, row))
      const org = { organization_id: w.org.id }
      const fk = async (name: string, error: unknown, constraint: string) => {
        const refusal = await error
        expect(isForeignKeyViolation(refusal, constraint), `${name}: ${why(refusal)}`).toBe(true)
      }
      await fk(
        'books',
        put('books_settings', { ...org, entity_id: otherCo.id }),
        'books_settings_entity_fk',
      )
      await fk(
        'counters',
        put('entity_record_counters', {
          ...org,
          entity_id: otherCo.id,
          kind: 'journal_entry',
          last_value: 1,
        }),
        'entity_record_counters_entity_fk',
      )
      await fk(
        'activation account',
        put('ledger_account_companies', {
          ...org,
          entity_id: w.victoria.id,
          account_id: theirAccount,
        }),
        'ledger_account_companies_account_fk',
      )
      await fk(
        'activation company',
        put('ledger_account_companies', { ...org, entity_id: otherCo.id, account_id: mine }),
        'ledger_account_companies_entity_fk',
      )
      await fk(
        'parent',
        put('ledger_accounts', {
          ...org,
          code: '6189',
          name: 'Odd parent',
          class: 'expense',
          subtype: 'operating_expense',
          parent_id: theirAccount,
        }),
        'ledger_accounts_parent_fk',
      )
      await fk(
        'link company',
        put('posting_links', {
          ...org,
          entity_id: otherCo.id,
          source_type: 'grn',
          source_id: randomUUID(),
          event: 'received',
          outcome: 'empty',
        }),
        'posting_links_entity_fk',
      )
      await fk(
        'link entry',
        put('posting_links', {
          ...org,
          entity_id: w.victoria.id,
          source_type: 'grn',
          source_id: randomUUID(),
          event: 'received',
          outcome: 'posted',
          entry_id: theirs.id,
        }),
        'posting_links_entry_fk',
      )
      await fk(
        'role',
        refused(tx, (t) =>
          t.execute(
            sql`update ledger_posting_roles set account_id = ${theirAccount} where organization_id = ${w.org.id} and role = 'rounding'`,
          ),
        ),
        'ledger_posting_roles_account_fk',
      )
      await fk(
        'reverses',
        refused(tx, (t) => rawEntry(t, w.org, { entityId: w.victoria.id, reverses: theirs.id })),
        'journal_entries_reverses_fk',
      )
      await fk(
        'approval',
        refused(tx, (t) =>
          rawEntry(t, w.org, {
            entityId: w.victoria.id,
            more: { approval_request_id: randomUUID() },
          }),
        ),
        'journal_entries_approval_fk',
      )
      await fk(
        'line entry',
        refused(tx, async (t) => {
          await rawLine(
            t,
            w.org,
            { id: theirs.id, entityId: w.victoria.id, entryDate: DAY, sourceId: '' },
            3,
            mine,
            'dr',
            M,
          )
        }),
        'journal_lines_entry_fk',
      )
      const company = await refused(tx, (t) =>
        rawEntry(t, w.org, { entityId: otherCo.id, number: 1 }),
      )
      expect(hit(company, 'ledger_books_not_started')).toBe(true)
      expect(expense).toBeTruthy()
    }))
})

// Helpers below keep the tests above short.

async function startParkview(
  tx: Parameters<typeof ledgerWorld>[0],
  w: Awaited<ReturnType<typeof ledgerWorld>>,
) {
  await tx.execute(sql`update books_settings set ledger_start_on = ${START}, opening_sent_at = now(),
    started_at = now() where entity_id = ${w.parkview.id}`)
}

async function rawProject(
  tx: Parameters<typeof ledgerWorld>[0],
  w: Awaited<ReturnType<typeof ledgerWorld>>,
) {
  return (await createProject(tx, w.org, { entityId: w.parkview.id, name: 'Parkview Gardens' })).id
}

/** A balanced entry for another organization's company, its books started. */
async function foreignEntry(
  tx: Parameters<typeof ledgerWorld>[0],
  org: Awaited<ReturnType<typeof createOrganization>>,
  entityId: string,
) {
  await startBooks(tx, org, entityId, { startOn: START })
  const [a, b] = [await accountOf(tx, org, '1240'), await accountOf(tx, org, '6900')]
  return { entityId, lines: [dr(a, '50.00'), cr(b, '50.00')] }
}
