import { randomUUID } from 'node:crypto'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { journalEntries, journalLines, postingLinks } from '@/db/schema'
import {
  type GuardName,
  isCheckViolation,
  isForeignKeyViolation,
  isGuardViolation,
  isUniqueViolation,
} from '@/lib/errors'
import { truncateGuardedTables, withRollback } from '@/test/db'
import { createEntity, createOrganization, createProject, ledgerReady } from '@/test/factories'
import { lockBooksForTest } from '@/test/lock-books'
import { cr, DAY, dr, ledgerWorld, lineRow, refused, START, writeEntry } from './ledger.test-world'

// Every journal guard and check of 0089–0090 (plan §9, "Database guards"). The posting code of
// PR 2 checks first; these prove a raw write, or a bug in a builder, still can't break the books.

const hit = (error: unknown, guard: GuardName) => isGuardViolation(error, guard)
const M = '1250000.00'

describe('0090 journal entries balance at commit', () => {
  it('accepts a balanced entry, numbered JE-0001 in its company', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const entry = await writeEntry(tx, w.org, {
        entityId: w.victoria.id,
        lines: [dr(await w.accountId('1240'), M), cr(await w.accountId('6900'), M)],
      })
      expect(entry.number).toBe(1)
    }))

  it('refuses debits that differ from credits', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const lines = [dr(await w.accountId('1240'), M), cr(await w.accountId('6900'), '1249999.99')]
      const error = await refused(tx, (t) =>
        writeEntry(t, w.org, { entityId: w.victoria.id, lines }),
      )
      expect(hit(error, 'journal_entries_balanced')).toBe(true)
    }))

  it('refuses an entry with one line, no lines, or fewer lines than it says', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const one = [dr(await w.accountId('1240'), M)]
      const two = [...one, cr(await w.accountId('6900'), M)]
      const write = (lines: typeof one, lineCount: number) =>
        refused(tx, (t) => writeEntry(t, w.org, { entityId: w.victoria.id, lines, lineCount }))
      expect(hit(await write(one, 2), 'journal_entries_balanced')).toBe(true)
      expect(hit(await write([], 2), 'journal_entries_balanced')).toBe(true)
      expect(hit(await write(two, 3), 'journal_entries_balanced')).toBe(true)
      expect(isCheckViolation(await write(one, 1), 'journal_entries_line_count')).toBe(true)
    }))

  it('refuses a line added to an entry after it was written', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const [a, b] = [await w.accountId('1240'), await w.accountId('6900')]
      const entry = await writeEntry(tx, w.org, {
        entityId: w.victoria.id,
        lines: [dr(a, M), cr(b, M)],
      })
      const error = await refused(tx, (t) =>
        t.insert(journalLines).values(lineRow(w.org, entry, dr(a, '0.01'), 3)),
      )
      expect(hit(error, 'journal_entries_balanced')).toBe(true)
    }))

  it('needs exactly one side above zero on every line', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const [a, b] = [await w.accountId('1240'), await w.accountId('6900')]
      const write = (first: ReturnType<typeof dr>) =>
        refused(tx, (t) =>
          writeEntry(t, w.org, { entityId: w.victoria.id, lines: [first, cr(b, M)] }),
        )
      const both = dr(a, M, { credit: '1.00', currencyAmount: '1249999.00' })
      const neither = dr(a, '0', { currencyAmount: '0' })
      const negative = dr(a, '-5.00', { currencyAmount: '-5.00' })
      for (const line of [both, neither, negative]) {
        expect(isCheckViolation(await write(line), 'journal_lines_one_side')).toBe(true)
      }
    }))
})

describe('0090 the ledger is append-only', () => {
  it('refuses changing or removing entries, lines and posting links', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const [a, b] = [await w.accountId('1240'), await w.accountId('6900')]
      const entry = await writeEntry(tx, w.org, {
        entityId: w.victoria.id,
        lines: [dr(a, M), cr(b, M)],
      })
      await tx.insert(postingLinks).values({
        organizationId: w.org.id,
        entityId: w.victoria.id,
        sourceType: 'manual_journal',
        sourceId: entry.sourceId,
        event: 'posted',
        outcome: 'posted',
        entryId: entry.id,
      })
      const writes = [
        (t: typeof tx) => t.update(journalEntries).set({ description: 'Changed' }),
        (t: typeof tx) => t.delete(journalEntries),
        (t: typeof tx) => t.update(journalLines).set({ memo: 'Changed' }),
        (t: typeof tx) => t.delete(journalLines),
        (t: typeof tx) => t.update(postingLinks).set({ outcome: 'covered', entryId: null }),
        (t: typeof tx) => t.delete(postingLinks),
      ]
      for (const write of writes) {
        expect(hit(await refused(tx, write), 'ledger_append_only')).toBe(true)
      }
    }))

  it('refuses TRUNCATE on every ledger table', () =>
    withRollback(async (tx) => {
      const guarded = await truncateGuardedTables(tx)
      for (const table of [
        'journal_entries',
        'journal_lines',
        'posting_links',
        'ledger_charts',
        'ledger_accounts',
        'ledger_account_companies',
        'ledger_posting_roles',
        'books_settings',
        'entity_record_counters',
      ]) {
        expect(guarded, table).toContain(table)
      }
    }))
})

describe('0089–0090 lines stay in their company and organization', () => {
  it('refuses a line in another company than its entry', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const [a, b] = [await w.accountId('1240'), await w.accountId('6900')]
      const entry = await writeEntry(tx, w.org, {
        entityId: w.victoria.id,
        lines: [dr(a, M), cr(b, M)],
      })
      const error = await refused(tx, (t) =>
        t.insert(journalLines).values(lineRow(w.org, entry, dr(a, M), 3, w.parkview.id)),
      )
      expect(isForeignKeyViolation(error, 'journal_lines_entry_fk')).toBe(true)
    }))

  it('refuses another organization’s account, project, phase or bank account', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const other = await createOrganization(tx, { name: 'Other Developer Ltd' })
      const otherCo = await createEntity(tx, other)
      await ledgerReady(tx, other)
      const theirs = await createProject(tx, other, { entityId: otherCo.id })
      const [a, b] = [await w.accountId('1240'), await w.accountId('6900')]
      const [theirAccount] = await tx
        .execute<{ id: string }>(
          sql`select id from ledger_accounts where organization_id = ${other.id} and code = '1240'`,
        )
        .then((r) => r.rows)
      const write = (first: ReturnType<typeof dr>) =>
        refused(tx, (t) =>
          writeEntry(t, w.org, { entityId: w.victoria.id, lines: [first, cr(b, M)] }),
        )
      const cases: [ReturnType<typeof dr>, string][] = [
        [dr(theirAccount?.id ?? '', M), 'journal_lines_account_fk'],
        [dr(a, M, { projectId: theirs.id }), 'journal_lines_project_fk'],
        [
          dr(a, M, { projectId: w.project.id, phaseId: theirs.phaseOf('substructure').id }),
          'journal_lines_phase_fk',
        ],
        [dr(a, M, { collectionAccountId: w.access }), 'journal_lines_bank_fk'],
      ]
      for (const [line, fk] of cases)
        expect(isForeignKeyViolation(await write(line), fk), fk).toBe(true)
    }))

  it('checks a line’s contact is in its organization and its sale is the company’s (0066)', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const [a, b] = [await w.accountId('1240'), await w.accountId('6900')]
      const write = (first: ReturnType<typeof dr>) =>
        refused(tx, (t) =>
          writeEntry(t, w.org, { entityId: w.victoria.id, lines: [first, cr(b, M)] }),
        )
      expect(await write(dr(a, M, { contactId: w.vendor.id }))).toBeUndefined()
      expect(hit(await write(dr(a, M, { contactId: randomUUID() })), 'journal_lines_valid')).toBe(
        true,
      )
      expect(
        hit(await write(dr(a, M, { subscriptionId: randomUUID() })), 'journal_lines_valid'),
      ).toBe(true)
    }))

  it('refuses a counterparty company equal to the line’s own', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const [a, b] = [await w.accountId('1710'), await w.accountId('6900')]
      const error = await refused(tx, (t) =>
        writeEntry(t, w.org, {
          entityId: w.victoria.id,
          lines: [dr(a, M, { counterpartyEntityId: w.victoria.id }), cr(b, M)],
        }),
      )
      expect(isCheckViolation(error, 'journal_lines_counterparty_other')).toBe(true)
    }))
})

describe('0090 lines post only to usable accounts, with their dimensions', () => {
  it('refuses an account switched off in the company, or archived', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const [a, b] = [await w.accountId('6100'), await w.accountId('6900')]
      const write = () =>
        refused(tx, (t) =>
          writeEntry(t, w.org, { entityId: w.victoria.id, lines: [dr(a, M), cr(b, M)] }),
        )
      await tx.execute(sql`update ledger_account_companies set switched_off_at = now(),
        switched_off_by_user_id = ${w.org.owner.id}
        where account_id = ${a} and entity_id = ${w.victoria.id}`)
      expect(hit(await write(), 'journal_lines_valid')).toBe(true)
      await tx.execute(sql`update ledger_account_companies set switched_off_at = null,
        switched_off_by_user_id = null where account_id = ${a}`)
      await tx.execute(sql`update ledger_accounts set archived_at = now(),
        archived_by_user_id = ${w.org.owner.id} where id = ${a}`)
      expect(hit(await write(), 'journal_lines_valid')).toBe(true)
    }))

  it('posts a bank account’s own account only in its company, naming that bank account', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const [wema, access, b] = [
        await w.accountId('1100-01'),
        await w.accountId('1100-02'),
        await w.accountId('6900'),
      ]
      const write = (first: ReturnType<typeof dr>) =>
        refused(tx, (t) =>
          writeEntry(t, w.org, { entityId: w.victoria.id, lines: [first, cr(b, M)] }),
        )
      expect(await write(dr(wema, M, { collectionAccountId: w.wema }))).toBeUndefined()
      expect(hit(await write(dr(wema, M)), 'journal_lines_valid')).toBe(true)
      // Parkview's account switched on in Victoria Gardens by a raw write still can't post there.
      await tx.execute(sql`insert into ledger_account_companies (organization_id, entity_id, account_id)
        values (${w.org.id}, ${w.victoria.id}, ${access})`)
      expect(
        hit(await write(dr(access, M, { collectionAccountId: w.wema })), 'journal_lines_valid'),
      ).toBe(true)
    }))

  it('refuses a line missing a dimension its account requires', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const [grni, pud, b] = [
        await w.accountId('2120'),
        await w.accountId('1420'),
        await w.accountId('6900'),
      ]
      const write = (first: ReturnType<typeof dr>) =>
        refused(tx, (t) =>
          writeEntry(t, w.org, { entityId: w.victoria.id, lines: [first, cr(b, M)] }),
        )
      expect(hit(await write(dr(pud, M)), 'journal_lines_valid')).toBe(true)
      expect(
        hit(await write(dr(grni, M, { projectId: w.project.id })), 'journal_lines_valid'),
      ).toBe(true)
      expect(
        await write(dr(grni, M, { projectId: w.project.id, contactId: w.vendor.id })),
      ).toBeUndefined()
    }))
})

describe('0089 amounts and rates', () => {
  it('refuses an NGN line with a rate, or a currency amount that isn’t its NGN', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const [a, b] = [await w.accountId('1240'), await w.accountId('6900')]
      const write = (first: ReturnType<typeof dr>) =>
        refused(tx, (t) =>
          writeEntry(t, w.org, { entityId: w.victoria.id, lines: [first, cr(b, M)] }),
        )
      const rate = { fxRate: '1.000000', fxRateSource: 'manual' as const, fxRateDate: DAY }
      expect(isCheckViolation(await write(dr(a, M, rate)), 'journal_lines_amounts')).toBe(true)
      expect(
        isCheckViolation(
          await write(dr(a, M, { currencyAmount: '1.00' })),
          'journal_lines_amounts',
        ),
      ).toBe(true)
    }))

  it('needs a foreign line’s NGN to be its amount at its rate, rounded half up to the kobo', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const [a, b] = [await w.accountId('1240'), await w.accountId('6900')]
      const gbp = (ngn: string, amount: string, rate: string) =>
        dr(a, ngn, {
          currency: 'GBP',
          currencyAmount: amount,
          fxRate: rate,
          fxRateSource: 'cbn_official',
          fxRateDate: DAY,
        })
      const write = (first: ReturnType<typeof dr>) =>
        refused(tx, (t) =>
          writeEntry(t, w.org, {
            entityId: w.victoria.id,
            lines: [first, cr(b, first.debit ?? '0')],
          }),
        )
      // Chidi's £12,600 at ₦1,960 = ₦24,696,000.00.
      expect(await write(gbp('24696000.00', '12600.00', '1960.000000'))).toBeUndefined()
      // £0.01 at ₦1,960.5 = ₦19.605, which rounds half up to ₦19.61.
      expect(await write(gbp('19.61', '0.01', '1960.500000'))).toBeUndefined()
      expect(
        isCheckViolation(await write(gbp('19.60', '0.01', '1960.500000')), 'journal_lines_amounts'),
      ).toBe(true)
      expect(
        isCheckViolation(
          await write(gbp('24696000.00', '-12600.00', '1960.000000')),
          'journal_lines_amounts',
        ),
      ).toBe(true)
      // An adjustment line (revaluation) carries a currency amount of 0.
      expect(await write(gbp('189000.00', '0', '1975.000000'))).toBeUndefined()
      const noRate = dr(a, M, { currency: 'GBP', currencyAmount: '637.76' })
      expect(isCheckViolation(await write(noRate), 'journal_lines_amounts')).toBe(true)
    }))
})

describe('0090 reversals mirror their original', () => {
  it('accepts a mirror and refuses one that differs in account, amount, dimension or rate', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const [a, b, c] = [
        await w.accountId('1240'),
        await w.accountId('6900'),
        await w.accountId('6100'),
      ]
      const original = await writeEntry(tx, w.org, {
        entityId: w.victoria.id,
        lines: [dr(a, M, { projectId: w.project.id }), cr(b, M)],
      })
      const reverse = (lines: ReturnType<typeof dr>[]) =>
        refused(tx, (t) =>
          writeEntry(t, w.org, {
            entityId: w.victoria.id,
            sourceId: original.sourceId,
            reverses: original.id,
            lines,
          }),
        )
      const bad = [
        [cr(a, M, { projectId: w.project.id }), dr(c, M)],
        [cr(a, '1250000.01', { projectId: w.project.id }), dr(b, '1250000.01')],
        [cr(a, M), dr(b, M)],
      ]
      for (const lines of bad)
        expect(hit(await reverse(lines), 'journal_entries_reversal')).toBe(true)
      expect(await reverse([cr(a, M, { projectId: w.project.id }), dr(b, M)])).toBeUndefined()
    }))

  it('refuses reversing an entry twice, from another record, or in another company', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const [a, b] = [await w.accountId('1240'), await w.accountId('6900')]
      const original = await writeEntry(tx, w.org, {
        entityId: w.victoria.id,
        lines: [dr(a, M), cr(b, M)],
      })
      const mirror = [cr(a, M), dr(b, M)]
      const reverse = (o: { entityId?: string; sourceId?: string }) =>
        refused(tx, (t) =>
          writeEntry(t, w.org, {
            entityId: o.entityId ?? w.victoria.id,
            sourceId: o.sourceId ?? original.sourceId,
            reverses: original.id,
            lines: mirror,
          }),
        )
      expect(hit(await reverse({ sourceId: randomUUID() }), 'journal_entries_reversal')).toBe(true)
      await tx.execute(sql`update books_settings set ledger_start_on = ${START}, opening_sent_at = now(),
        started_at = now() where entity_id = ${w.parkview.id}`)
      const across = await reverse({ entityId: w.parkview.id })
      expect(isForeignKeyViolation(across, 'journal_entries_reverses_fk')).toBe(true)
      expect(await reverse({})).toBeUndefined()
      // The posting key refuses it first; reverses_unique backs it for any other key.
      expect(isUniqueViolation(await reverse({}))).toBe(true)
    }))

  it('needs a reversal event to name its original, and nothing else to', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const [a, b] = [await w.accountId('1240'), await w.accountId('6900')]
      const error = await refused(tx, (t) =>
        writeEntry(t, w.org, {
          entityId: w.victoria.id,
          event: 'reversed',
          lines: [cr(a, M), dr(b, M)],
        }),
      )
      expect(isCheckViolation(error, 'journal_entries_mirror_names_original')).toBe(true)
      const pair = await refused(tx, (t) =>
        writeEntry(t, w.org, {
          entityId: w.victoria.id,
          sourceType: 'receipt',
          event: 'due',
          lines: [dr(a, M), cr(b, M)],
        }),
      )
      expect(isCheckViolation(pair, 'journal_entries_source_event')).toBe(true)
    }))
})

describe('0089 one posting key, one outcome', () => {
  it('refuses the same source, record and event twice, as an entry or a link', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const [a, b] = [await w.accountId('1240'), await w.accountId('6900')]
      const sourceId = randomUUID()
      const lines = [dr(a, M), cr(b, M)]
      await writeEntry(tx, w.org, { entityId: w.victoria.id, sourceId, lines })
      const again = await refused(tx, (t) =>
        writeEntry(t, w.org, { entityId: w.victoria.id, sourceId, lines }),
      )
      expect(isUniqueViolation(again, 'journal_entries_key_unique')).toBe(true)
      const link = (t: typeof tx) =>
        t.insert(postingLinks).values({
          organizationId: w.org.id,
          entityId: w.victoria.id,
          sourceType: 'grn',
          sourceId,
          event: 'received',
          outcome: 'empty',
        })
      await link(tx)
      expect(isUniqueViolation(await refused(tx, link), 'posting_links_key_unique')).toBe(true)
      const half = (t: typeof tx) =>
        t.insert(postingLinks).values({
          organizationId: w.org.id,
          entityId: w.victoria.id,
          sourceType: 'grn',
          sourceId: randomUUID(),
          event: 'received',
          outcome: 'posted',
        })
      expect(isCheckViolation(await refused(tx, half), 'posting_links_entry_iff_posted')).toBe(true)
    }))
})

describe('0090 entries post only into open books (0057, 0063)', () => {
  it('refuses a company with no books row, or books not started', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const late = await createEntity(tx, w.org, { name: 'Lekki Pearl Ltd' })
      const lines = [dr(await w.accountId('1240'), M), cr(await w.accountId('6900'), M)]
      for (const entityId of [late.id, w.parkview.id]) {
        const error = await refused(tx, (t) => writeEntry(t, w.org, { entityId, lines }))
        expect(hit(error, 'ledger_books_not_started'), entityId).toBe(true)
      }
    }))

  it('refuses a date on or before the lock or the start, except openings on the start date', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const lines = [dr(await w.accountId('1240'), M), cr(await w.accountId('3200'), M)]
      const write = (
        entryDate: string,
        sourceType: 'manual_journal' | 'opening_balance' = 'manual_journal',
      ) =>
        refused(tx, (t) =>
          writeEntry(t, w.org, { entityId: w.victoria.id, entryDate, sourceType, lines }),
        )
      expect(hit(await write(START), 'ledger_before_start')).toBe(true)
      expect(hit(await write('2026-11-02'), 'ledger_before_start')).toBe(true)
      expect(hit(await write('2026-12-01', 'opening_balance'), 'ledger_before_start')).toBe(true)
      expect(await write(START, 'opening_balance')).toBeUndefined()
      expect(await write('2026-12-01')).toBeUndefined()
      await lockBooksForTest(tx, w.org, w.victoria.id, '2026-12-31')
      expect(hit(await write('2026-12-31'), 'ledger_period_locked')).toBe(true)
      expect(hit(await write(START, 'opening_balance'), 'ledger_period_locked')).toBe(true)
      expect(await write('2027-01-01')).toBeUndefined()
    }))
})

describe('0089–0090 the chart and the books keep their shape', () => {
  it('freezes a used account’s code, class and type, and what any account is', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const [a, b, unused] = [
        await w.accountId('1240'),
        await w.accountId('6900'),
        await w.accountId('6100'),
      ]
      await writeEntry(tx, w.org, { entityId: w.victoria.id, lines: [dr(a, M), cr(b, M)] })
      const set = (id: string, assignment: string) =>
        refused(tx, (t) =>
          t.execute(sql`update ledger_accounts set ${sql.raw(assignment)} where id = ${id}`),
        )
      for (const change of [
        "code = '1245'",
        "subtype = 'cash'",
        "class = 'expense', subtype = 'operating_expense', code = '6245'",
      ]) {
        expect(hit(await set(a, change), 'ledger_accounts_frozen'), change).toBe(true)
      }
      for (const change of [
        'is_control = true',
        'revalues = true',
        "currency = 'GBP'",
        'from_template = false',
      ]) {
        expect(hit(await set(unused, change), 'ledger_accounts_frozen'), change).toBe(true)
      }
      expect(await set(unused, "code = '6105', name = 'Marketing and events'")).toBeUndefined()
      expect(await set(a, "name = 'Prepaid site insurance'")).toBeUndefined()
      const gone = await refused(tx, (t) =>
        t.execute(sql`delete from ledger_accounts where id = ${unused}`),
      )
      expect(hit(gone, 'ledger_accounts_frozen')).toBe(true)
    }))

  it('keeps a posting role’s account on everywhere, and never deletes roles or activations', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const held = await w.accountId('2200')
      const run = (q: ReturnType<typeof sql>) => refused(tx, (t) => t.execute(q))
      const cases = [
        sql`update ledger_accounts set archived_at = now(), archived_by_user_id = ${w.org.owner.id} where id = ${held}`,
        sql`update ledger_account_companies set switched_off_at = now(), switched_off_by_user_id = ${w.org.owner.id} where account_id = ${held}`,
        sql`delete from ledger_account_companies where account_id = ${held}`,
        sql`delete from ledger_posting_roles where account_id = ${held}`,
        sql`update ledger_account_companies set entity_id = ${w.parkview.id} where account_id = ${await w.accountId('6100')} and entity_id = ${w.victoria.id}`,
      ]
      for (const q of cases) expect(hit(await run(q), 'ledger_roles_kept')).toBe(true)
      const archived = await w.accountId('6100')
      await tx.execute(
        sql`update ledger_accounts set archived_at = now(), archived_by_user_id = ${w.org.owner.id} where id = ${archived}`,
      )
      const remap = sql`update ledger_posting_roles set account_id = ${archived} where organization_id = ${w.org.id} and role = 'rounding'`
      expect(hit(await run(remap), 'ledger_roles_kept')).toBe(true)
      expect(
        hit(
          await run(sql`delete from ledger_charts where organization_id = ${w.org.id}`),
          'ledger_chart_kept',
        ),
      ).toBe(true)
    }))

  it('keeps started books’ start date and the books row', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const run = (q: ReturnType<typeof sql>) => refused(tx, (t) => t.execute(q))
      const where = sql`where entity_id = ${w.victoria.id}`
      for (const q of [
        sql`update books_settings set ledger_start_on = '2026-10-31' ${where}`,
        sql`update books_settings set started_at = null ${where}`,
        sql`delete from books_settings ${where}`,
      ]) {
        expect(hit(await run(q), 'books_settings_flow')).toBe(true)
      }
      // The check alone: 0103's move guard (a trigger) would refuse the unrecorded move first.
      await tx.execute(sql`set local session_replication_role = replica`)
      const notMonthEnd = await run(
        sql`update books_settings set locked_through = '2026-12-30' ${where}`,
      )
      await tx.execute(sql`set local session_replication_role = origin`)
      expect(isCheckViolation(notMonthEnd, 'books_settings_locked')).toBe(true)
      const beforeStart = await run(
        sql`update books_settings set ledger_start_on = '2026-12-31' where entity_id = ${w.parkview.id}`,
      )
      expect(beforeStart).toBeUndefined()
    }))

  it('moves a company’s counter only forward', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const lines = [dr(await w.accountId('1240'), M), cr(await w.accountId('6900'), M)]
      await writeEntry(tx, w.org, { entityId: w.victoria.id, lines })
      const back = await refused(tx, (t) =>
        t.execute(
          sql`update entity_record_counters set last_value = 0 where entity_id = ${w.victoria.id}`,
        ),
      )
      expect(hit(back, 'entity_record_counters_forward')).toBe(true)
      const [row] = await tx
        .select({ n: journalEntries.number })
        .from(journalEntries)
        .where(
          and(
            eq(journalEntries.organizationId, w.org.id),
            eq(journalEntries.entityId, w.victoria.id),
          ),
        )
      expect(row?.n).toBe(1)
    }))
})
