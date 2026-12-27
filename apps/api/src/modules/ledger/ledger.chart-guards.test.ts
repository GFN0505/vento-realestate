import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { nextEntityNumber, raiseEntityCounter } from '@/lib/counters'
import {
  isCheckViolation,
  isForeignKeyViolation,
  isGuardViolation,
  isUniqueViolation,
} from '@/lib/errors'
import { withRollback } from '@/test/db'
import { createEntity, createOrganization, ledgerReady } from '@/test/factories'
import { lockBooksForTest } from '@/test/lock-books'
import { accountOf, rawInsert, rawPair, why } from './ledger.raw.test-world'
import { bankAccount, ledgerWorld, refused, START } from './ledger.test-world'

// The chart's, the books' and the counters' checks and guards (0089–0090), hit with plain SQL.

const hit = isGuardViolation
type Tx = Parameters<typeof ledgerWorld>[0]
type World = Awaited<ReturnType<typeof ledgerWorld>>

const run = (tx: Tx, query: ReturnType<typeof sql>) => refused(tx, (t) => t.execute(query))

describe('0089 an account’s own checks', () => {
  const base = {
    code: '6150',
    name: 'Site insurance',
    class: 'expense',
    subtype: 'operating_expense',
  }
  const add = (tx: Tx, w: World, more: Record<string, unknown>) =>
    refused(tx, (t) =>
      rawInsert(t, 'ledger_accounts', { organization_id: w.org.id, ...base, ...more }),
    )

  it('accepts a well-formed account, and the same code in another organization', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const other = await createOrganization(tx, { name: 'Other Developer Ltd' })
      await ledgerReady(tx, other)
      expect(await add(tx, w, {})).toBeUndefined()
      expect(await accountOf(tx, other, '6900')).not.toBe(await accountOf(tx, w.org, '6900'))
    }))

  it('refuses a code of the wrong shape, or whose first digit isn’t its class', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      for (const code of ['615', '61500', 'A150', '']) {
        const error = await add(tx, w, { code })
        expect(isCheckViolation(error, 'ledger_accounts_code'), `${code}: ${why(error)}`).toBe(true)
      }
      // A dashed code with no bank account is the bank-child check's to refuse, which sorts first.
      for (const code of ['6150-1', '6150-0001', '6150-01'])
        expect(await add(tx, w, { code })).toBeDefined()
      for (const [code, cls, subtype] of [
        ['0150', 'expense', 'operating_expense'],
        ['9150', 'expense', 'operating_expense'],
        ['6151', 'asset', 'cash'],
        ['1151', 'expense', 'operating_expense'],
        ['4151', 'liability', 'payable'],
      ]) {
        const error = await add(tx, w, { code, class: cls, subtype })
        expect(
          isCheckViolation(error, 'ledger_accounts_code_class'),
          `${code}: ${why(error)}`,
        ).toBe(true)
      }
    }))

  it('refuses a type that isn’t in the account’s class, and names outside 2 to 80 characters', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const mismatch = await add(tx, w, { subtype: 'bank' })
      expect(isCheckViolation(mismatch, 'ledger_accounts_class_subtype')).toBe(true)
      for (const name of ['A', 'x'.repeat(81), '']) {
        expect(isCheckViolation(await add(tx, w, { name }), 'ledger_accounts_name'), name).toBe(
          true,
        )
      }
      expect(await add(tx, w, { code: '6151', name: 'Ab' })).toBeUndefined()
      expect(await add(tx, w, { code: '6152', name: 'x'.repeat(80) })).toBeUndefined()
    }))

  it('refuses a taken code in the organization, and a currency that isn’t a foreign one', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      expect(
        isUniqueViolation(await add(tx, w, { code: '6900' }), 'ledger_accounts_org_code_unique'),
      ).toBe(true)
      const parent = await accountOf(tx, w.org, '1100')
      const bank = {
        code: '1100-09',
        class: 'asset',
        subtype: 'bank',
        parent_id: parent,
        entity_id: w.victoria.id,
        collection_account_id: w.wema,
      }
      for (const currency of ['NGN', 'JPY', 'usd']) {
        const error = await add(tx, w, { ...bank, currency })
        expect(isCheckViolation(error, 'ledger_accounts_currency'), currency).toBe(true)
      }
    }))

  it('keeps a bank account’s own account to its shape: a dashed code, a parent, its company and account', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const parent = await accountOf(tx, w.org, '1100')
      const bank = { code: '1100-09', class: 'asset', subtype: 'bank', parent_id: parent }
      const withBank = { ...bank, entity_id: w.victoria.id, collection_account_id: w.wema }
      const check = async (more: Record<string, unknown>, name: string) =>
        expect(
          isCheckViolation(await add(tx, w, more), name),
          `${name}: ${JSON.stringify(more)}`,
        ).toBe(true)
      await check({ ...bank }, 'ledger_accounts_bank_child')
      await check({ ...withBank, code: '1109' }, 'ledger_accounts_bank_child')
      await check({ ...withBank, parent_id: null }, 'ledger_accounts_bank_child')
      await check({ code: '6150', entity_id: w.victoria.id }, 'ledger_accounts_bank_pair')
      await check({ ...bank, collection_account_id: w.wema }, 'ledger_accounts_bank_pair')
      await check({ code: '6150', currency: 'USD' }, 'ledger_accounts_bank_child')
      expect(isUniqueViolation(await add(tx, w, withBank), 'ledger_accounts_bank_unique')).toBe(
        true,
      )
      // The bank account is NGN; an account claiming USD for it doesn't match its key.
      const spare = await bankAccount(tx, w.org, w.victoria.id, { number: '1111111111' })
      const usd = await add(tx, w, {
        ...withBank,
        code: '1100-10',
        collection_account_id: spare,
        currency: 'USD',
      })
      expect(isForeignKeyViolation(usd), why(usd)).toBe(true)
    }))

  it('refuses an account as its own parent, a half-recorded archiving, and version 0', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const id = randomUUID()
      const own = await add(tx, w, { id, parent_id: id })
      expect(isCheckViolation(own, 'ledger_accounts_not_own_parent')).toBe(true)
      const half = await add(tx, w, { archived_at: new Date().toISOString() })
      expect(isCheckViolation(half, 'ledger_accounts_archived_pair')).toBe(true)
      expect(
        isCheckViolation(await add(tx, w, { version: 0 }), 'ledger_accounts_version_positive'),
      ).toBe(true)
    }))
})

describe('0090 a ledger account keeps what it is', () => {
  it('refuses a change to its organization, company, bank link or origin, used or not', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const other = await createOrganization(tx, { name: 'Other Developer Ltd' })
      const bank = await accountOf(tx, w.org, '1100-01')
      const plain = await accountOf(tx, w.org, '6100')
      const changes = [
        [plain, sql`organization_id = ${other.id}`],
        [plain, sql`id = ${randomUUID()}`],
        [plain, sql`created_by_user_id = null`],
        [plain, sql`created_at = created_at - interval '1 day'`],
        [bank, sql`entity_id = ${w.parkview.id}`],
        [bank, sql`collection_account_id = ${w.access}`],
        [bank, sql`collection_account_id = null, entity_id = null`],
      ] as const
      for (const [id, set] of changes) {
        const error = await run(tx, sql`update ledger_accounts set ${set} where id = ${id}`)
        expect(hit(error, 'ledger_accounts_frozen'), why(error)).toBe(true)
      }
    }))

  it('keeps a used account’s parent, and lets an unused one change it', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const [used, unused, b] = [
        await accountOf(tx, w.org, '1240'),
        await accountOf(tx, w.org, '6100'),
        await accountOf(tx, w.org, '6900'),
      ]
      await rawPair(tx, w.org, { entityId: w.victoria.id, debit: used, credit: b })
      await tx.execute(sql`set constraints all immediate`)
      await tx.execute(sql`set constraints all deferred`)
      const parent = await accountOf(tx, w.org, '1100')
      const adopt = (id: string) =>
        run(tx, sql`update ledger_accounts set parent_id = ${parent} where id = ${id}`)
      expect(hit(await adopt(used), 'ledger_accounts_frozen')).toBe(true)
      expect(await adopt(unused)).toBeUndefined()
    }))

  it('lets a used account be renamed, re-dimensioned, archived and restored, but only in pairs', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const [used, b] = [await accountOf(tx, w.org, '1240'), await accountOf(tx, w.org, '6900')]
      await rawPair(tx, w.org, { entityId: w.victoria.id, debit: used, credit: b })
      await tx.execute(sql`set constraints all immediate`)
      await tx.execute(sql`set constraints all deferred`)
      const owner = w.org.owner.id
      const edits = [
        sql`name = 'Prepaid rent', version = version + 1`,
        sql`required_dimensions = ARRAY['project']::ledger_dimension[]`,
        sql`archived_at = now(), archived_by_user_id = ${owner}`,
        sql`archived_at = null, archived_by_user_id = null`,
      ]
      for (const set of edits)
        expect(
          await run(tx, sql`update ledger_accounts set ${set} where id = ${used}`),
        ).toBeUndefined()
      const half = await run(
        tx,
        sql`update ledger_accounts set archived_at = now() where id = ${used}`,
      )
      expect(isCheckViolation(half, 'ledger_accounts_archived_pair')).toBe(true)
    }))

  it('refuses deleting any account, bank account or not', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      for (const code of ['6100', '1100-01', '1100']) {
        const id = await accountOf(tx, w.org, code)
        const error = await run(tx, sql`delete from ledger_accounts where id = ${id}`)
        expect(hit(error, 'ledger_accounts_frozen'), code).toBe(true)
      }
    }))
})

describe('0090 a posting role’s account stays on', () => {
  const owner = (w: World) => w.org.owner.id

  it('refuses a role on an archived account, or one switched off in any company', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const [archived, off, fine] = [
        await accountOf(tx, w.org, '6100'),
        await accountOf(tx, w.org, '6200'),
        await accountOf(tx, w.org, '6300'),
      ]
      await tx.execute(
        sql`update ledger_accounts set archived_at = now(), archived_by_user_id = ${owner(w)} where id = ${archived}`,
      )
      await tx.execute(sql`update ledger_account_companies set switched_off_at = now(), switched_off_by_user_id = ${owner(w)}
        where account_id = ${off} and entity_id = ${w.parkview.id}`)
      const point = (id: string) =>
        run(
          tx,
          sql`update ledger_posting_roles set account_id = ${id} where organization_id = ${w.org.id} and role = 'rounding'`,
        )
      expect(hit(await point(archived), 'ledger_roles_kept')).toBe(true)
      expect(hit(await point(off), 'ledger_roles_kept')).toBe(true)
      expect(await point(fine)).toBeUndefined()
    }))

  it('refuses renaming a role or moving it to another organization', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const other = await createOrganization(tx, { name: 'Other Developer Ltd' })
      const where = sql`where organization_id = ${w.org.id} and role = 'rounding'`
      const moves = [sql`role = 'fx_realised'`, sql`organization_id = ${other.id}`]
      for (const set of moves) {
        const error = await run(tx, sql`update ledger_posting_roles set ${set} ${where}`)
        expect(hit(error, 'ledger_roles_kept'), why(error)).toBe(true)
      }
    }))

  it('lets any other account be switched off, on again, and archived', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const plain = await accountOf(tx, w.org, '6100')
      const off = sql`update ledger_account_companies set switched_off_at = now(), switched_off_by_user_id = ${owner(w)} where account_id = ${plain}`
      const on = sql`update ledger_account_companies set switched_off_at = null, switched_off_by_user_id = null where account_id = ${plain}`
      expect(await run(tx, off)).toBeUndefined()
      expect(await run(tx, off)).toBeUndefined()
      expect(await run(tx, on)).toBeUndefined()
      const archive = sql`update ledger_accounts set archived_at = now(), archived_by_user_id = ${owner(w)} where id = ${plain}`
      expect(await run(tx, archive)).toBeUndefined()
    }))

  it('keeps an activation’s company and account, and never deletes one', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const plain = await accountOf(tx, w.org, '6100')
      const other = await accountOf(tx, w.org, '6200')
      const moves = [
        sql`update ledger_account_companies set account_id = ${other} where account_id = ${plain} and entity_id = ${w.victoria.id}`,
        sql`update ledger_account_companies set entity_id = ${w.parkview.id} where account_id = ${plain} and entity_id = ${w.victoria.id}`,
        sql`delete from ledger_account_companies where account_id = ${plain}`,
      ]
      for (const move of moves) expect(hit(await run(tx, move), 'ledger_roles_kept')).toBe(true)
    }))

  it('keeps the chart row as it was copied, and lets it be touched', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const other = await createOrganization(tx, { name: 'Other Developer Ltd' })
      const where = sql`where organization_id = ${w.org.id}`
      for (const set of [
        sql`template_version = template_version + 1`,
        sql`organization_id = ${other.id}`,
      ]) {
        const error = await run(tx, sql`update ledger_charts set ${set} ${where}`)
        expect(hit(error, 'ledger_chart_kept'), why(error)).toBe(true)
      }
      expect(
        await run(tx, sql`update ledger_charts set updated_at = now() ${where}`),
      ).toBeUndefined()
    }))
})

describe('0089–0090 the books row', () => {
  const where = (w: World, entity: 'victoria' | 'parkview') =>
    sql`where organization_id = ${w.org.id} and entity_id = ${w[entity].id}`

  it('checks the start, sending and lock go in order', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const park = where(w, 'parkview')
      const cases: [string, ReturnType<typeof sql>, string][] = [
        [
          'started with nothing sent',
          sql`started_at = now(), ledger_start_on = ${START}`,
          'books_settings_started',
        ],
        [
          'started and sent with no start date',
          sql`started_at = now(), opening_sent_at = now()`,
          'books_settings_sent',
        ],
        ['sent with no start date', sql`opening_sent_at = now()`, 'books_settings_sent'],
        ['locked before it started', sql`locked_through = '2026-12-31'`, 'books_settings_locked'],
      ]
      // The checks alone: 0103's move guard (a trigger) would refuse the unrecorded lock first.
      await tx.execute(sql`set local session_replication_role = replica`)
      for (const [name, set, check] of cases) {
        const error = await run(tx, sql`update books_settings set ${set} ${park}`)
        expect(isCheckViolation(error, check), `${name}: ${why(error)}`).toBe(true)
      }
      await tx.execute(sql`set local session_replication_role = origin`)
    }))

  it('takes a lock on a month’s last day only, and strictly after the start (0102)', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const set = (day: string) =>
        run(tx, sql`update books_settings set locked_through = ${day} ${where(w, 'victoria')}`)
      // The check alone: 0103's move guard (a trigger) is off here; its own tests are in close/.
      await tx.execute(sql`set local session_replication_role = replica`)
      for (const day of [
        '2026-12-30',
        '2026-12-01',
        '2027-02-27',
        '2028-02-28',
        '2026-10-31',
        '2026-11-29',
        START,
      ])
        expect(isCheckViolation(await set(day), 'books_settings_locked'), day).toBe(true)
      for (const day of ['2026-12-31', '2027-02-28', '2028-02-29', '2027-04-30'])
        expect(await set(day), day).toBeUndefined()
      await tx.execute(sql`set local session_replication_role = origin`)
    }))

  it('lets a draft change freely, freezes the start once sent (0093), and everything once started', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const park = where(w, 'parkview')
      const draft = sql`update books_settings set ledger_start_on = '2026-12-31' ${park}`
      expect(await run(tx, draft)).toBeUndefined()
      expect(
        await run(tx, sql`update books_settings set ledger_start_on = '2027-01-31' ${park}`),
      ).toBeUndefined()
      expect(
        await run(tx, sql`update books_settings set opening_sent_at = now() ${park}`),
      ).toBeUndefined()
      const frozen = await run(
        tx,
        sql`update books_settings set ledger_start_on = '2026-12-31' ${park}`,
      )
      expect(hit(frozen, 'books_settings_flow'), why(frozen)).toBe(true)
      await tx.execute(sql`update books_settings set started_at = now() ${park}`)
      for (const set of [
        sql`ledger_start_on = '2027-02-28'`,
        sql`opening_sent_at = now() + interval '1 second'`,
        sql`opening_sent_at = null`,
        sql`started_at = now() + interval '1 second'`,
        sql`started_at = null`,
        sql`organization_id = ${randomUUID()}`,
        sql`entity_id = ${w.victoria.id}`,
      ]) {
        const error = await run(tx, sql`update books_settings set ${set} ${park}`)
        expect(hit(error, 'books_settings_flow'), why(error)).toBe(true)
      }
    }))

  it('moves the lock forward after the start with its event, and an untouched start passes', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const v = where(w, 'victoria')
      const raw = await run(tx, sql`update books_settings set locked_through = '2026-12-31' ${v}`)
      expect(hit(raw, 'books_settings_lock_moves'), why(raw)).toBe(true)
      await lockBooksForTest(tx, w.org, w.victoria.id, '2026-12-31')
      await lockBooksForTest(tx, w.org, w.victoria.id, '2027-01-31')
      expect(await run(tx, sql`update books_settings set updated_at = now() ${v}`)).toBeUndefined()
    }))

  it('refuses deleting a books row, started or not', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      for (const entity of ['victoria', 'parkview'] as const)
        expect(
          hit(
            await run(tx, sql`delete from books_settings ${where(w, entity)}`),
            'books_settings_flow',
          ),
        ).toBe(true)
    }))
})

describe('0089–0090 the company’s record counters', () => {
  const counter = (w: World) =>
    sql`where organization_id = ${w.org.id} and entity_id = ${w.victoria.id} and kind = 'journal_entry'`

  it('moves forward and stays put, never back, over, or away', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const other = await createOrganization(tx, { name: 'Other Developer Ltd' })
      expect(await nextEntityNumber(tx, w.org.id, w.victoria.id, 'journal_entry')).toBe(1)
      await raiseEntityCounter(tx, w.org.id, w.victoria.id, 'journal_entry', 9)
      expect(
        await run(tx, sql`update entity_record_counters set last_value = 9 ${counter(w)}`),
      ).toBeUndefined()
      expect(
        await run(tx, sql`update entity_record_counters set last_value = 10 ${counter(w)}`),
      ).toBeUndefined()
      for (const set of [
        sql`last_value = 9`,
        sql`last_value = 0`,
        sql`kind = 'vendor_bill'`,
        sql`entity_id = ${w.parkview.id}`,
        sql`organization_id = ${other.id}`,
      ]) {
        const error = await run(tx, sql`update entity_record_counters set ${set} ${counter(w)}`)
        expect(hit(error, 'entity_record_counters_forward'), `${why(error)}`).toBe(true)
      }
      expect(
        hit(
          await run(tx, sql`delete from entity_record_counters ${counter(w)}`),
          'entity_record_counters_forward',
        ),
      ).toBe(true)
    }))

  it('refuses a negative counter on the way in, and another organization’s company', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const other = await createOrganization(tx, { name: 'Other Developer Ltd' })
      const theirs = await createEntity(tx, other)
      const put = (entityId: string, last: number, kind = 'vendor_bill') =>
        refused(tx, (t) =>
          rawInsert(t, 'entity_record_counters', {
            organization_id: w.org.id,
            entity_id: entityId,
            kind,
            last_value: last,
          }),
        )
      expect(
        isCheckViolation(await put(w.victoria.id, -1), 'entity_record_counters_positive'),
      ).toBe(true)
      expect(
        isForeignKeyViolation(await put(theirs.id, 1), 'entity_record_counters_entity_fk'),
      ).toBe(true)
      expect(await put(w.victoria.id, 0)).toBeUndefined()
    }))

  it('numbers each company and kind on its own, one at a time', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const next = (entity: string, kind: 'journal_entry' | 'vendor_bill') =>
        nextEntityNumber(tx, w.org.id, entity, kind)
      const got = [
        await next(w.victoria.id, 'journal_entry'),
        await next(w.victoria.id, 'journal_entry'),
        await next(w.parkview.id, 'journal_entry'),
        await next(w.victoria.id, 'vendor_bill'),
        await next(w.victoria.id, 'journal_entry'),
      ]
      expect(got).toEqual([1, 2, 1, 1, 3])
    }))

  it('refuses a number for another organization’s company', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const other = await createOrganization(tx, { name: 'Other Developer Ltd' })
      const theirs = await createEntity(tx, other)
      const error = await refused(tx, (t) =>
        nextEntityNumber(t, w.org.id, theirs.id, 'journal_entry'),
      )
      expect(isForeignKeyViolation(error, 'entity_record_counters_entity_fk'), why(error)).toBe(
        true,
      )
    }))
})
