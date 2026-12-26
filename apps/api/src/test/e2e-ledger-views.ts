import {
  addDays,
  journalRef,
  lagosTodayIso,
  monthEndBefore,
  setOpeningLineInput,
  subscriptionRef,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import type { Db } from '@/db/client'

/*
 * The ledger views' e2e data (Finance slice 4, J-FIN-13 and the click-through), on top of the
 * allocations `ledger` fixture, through the real services:
 *  - Victoria Gardens Dev. Ltd: books started at last month's end (opening balances approved, the
 *    catch-up run), one receipt then reversed (its mirror), 55 small entries written straight to
 *    the tables so the list has a second page, and one entry of 120 lines so its lines do too.
 *  - Lekki Pearl Estates Ltd: opening balances sent and waiting.
 *  - Parkview Residences SPV Ltd: not started.
 */

export type LedgerViewsExtras = {
  companies: Record<'victoria' | 'lekki' | 'parkview', { id: string; name: string }>
  /** The reversed receipt's entry and its mirror. */
  reversed: { id: string; number: string; receipt: string; mirrorNumber: string }
  /** A receipt that stands, with its sale's reference. */
  standing: { id: string; number: string; receipt: string; sale: string }
  opening: { id: string; number: string }
  /** The 120-line entry. */
  big: { id: string; number: string }
  /** Posted last but dated the books' first day. */
  late: { id: string; number: string }
  total: number
}

type Person = { id: string; name: string; email: string }

export async function ledgerViewsExtras(
  db: Db,
  input: { organizationId: string; aisha: Person; owner: Person },
): Promise<LedgerViewsExtras> {
  const { organizationId } = input
  const { seedContextOf } = await import('@/db/seed-subscriptions')
  const { createStorage } = await import('@/storage')
  const { env } = await import('@/env')
  const { decide } = await import('@/approvals/engine')
  const { approvalPlugins } = await import('@/approvals/registry')
  const { ensureLedgerReady } = await import('@/modules/ledger/chart-setup')
  const { getBooks, updateBooks } = await import('@/modules/ledger/books-settings')
  const { getOpenings, setOpeningLine, balanceWithEquity } = await import(
    '@/modules/ledger/openings/draft'
  )
  const { sendOpenings } = await import('@/modules/ledger/openings/send')
  const { runCatchUp } = await import('@/modules/ledger/catch-up/run')
  const { requestReversal } = await import('@/modules/payments/reversal.service')
  const { writeEntry, dr, cr } = await import('@/modules/ledger/ledger.test-world')
  const { entities, ledgerAccounts } = await import('@/db/schema')

  const storage = createStorage(env)
  const aisha = await seedContextOf(db, { organizationId, grace: input.aisha, storage })
  const owner = await seedContextOf(db, { organizationId, grace: input.owner, storage })
  const approve = (requestId: string) =>
    decide(owner, { requestId, decision: 'approve' }, approvalPlugins())

  const { actorOf } = await import('@/access/context')
  await db.transaction((tx) => ensureLedgerReady(tx, { organizationId, ...actorOf(owner) }))
  const rows = await db
    .select({ id: entities.id, name: entities.name })
    .from(entities)
    .where(eq(entities.organizationId, organizationId))
  const company = (start: string) => {
    const found = rows.find((r) => r.name.startsWith(start))
    if (!found) throw new Error(`No company ${start}`)
    return found
  }
  const companies = {
    victoria: company('Victoria Gardens'),
    lekki: company('Lekki Pearl'),
    parkview: company('Parkview'),
  }

  const code = async (c: string) => {
    const [a] = await db
      .select({ id: ledgerAccounts.id })
      .from(ledgerAccounts)
      .where(and(eq(ledgerAccounts.organizationId, organizationId), eq(ledgerAccounts.code, c)))
    if (!a) throw new Error(`No account ${c}`)
    return a.id
  }
  /** Sets the start, types one balance, puts the rest on equity and sends. */
  const send = async (entityId: string) => {
    const books = await getBooks(owner, entityId)
    await updateBooks(owner, {
      entityId,
      version: books.version,
      ledgerStartOn: monthEndBefore(lagosTodayIso()),
    })
    const round = await getOpenings(aisha, entityId)
    await setOpeningLine(
      aisha,
      setOpeningLineInput.parse({
        entityId,
        version: round.version,
        line: { accountId: await code('1240'), side: 'debit', amount: '150000000.00' },
      }),
    )
    const typed = await getOpenings(aisha, entityId)
    await balanceWithEquity(aisha, { entityId, version: typed.version })
    const balanced = await getOpenings(aisha, entityId)
    const sent = await sendOpenings(aisha, {
      entityId,
      version: balanced.version,
      note: 'From the old books',
    })
    const requestId = sent.round.sent?.requestId
    if (!requestId) throw new Error('The opening balances were not sent for approval')
    return requestId
  }

  const vg = companies.victoria.id
  await approve(await send(vg))
  await runCatchUp(db, organizationId, vg)
  await send(companies.lekki.id)

  type Caught = { id: string; number: number; receipt_id: string; rct: number; sub: number }
  const caught = async () =>
    (
      await db.execute<Caught>(sql`
        select e.id, e.number, r.id as receipt_id, r.number as rct, s.number as sub
        from journal_entries e
        join receipts r on r.organization_id = e.organization_id and r.id = e.source_id
        join subscriptions s on s.organization_id = r.organization_id and s.id = r.subscription_id
        where e.organization_id = ${organizationId} and e.entity_id = ${vg}
          and e.source_type = 'receipt' and e.event = 'recorded'
        order by e.number
      `)
    ).rows
  const [standing, target] = await caught()
  if (!standing || !target) throw new Error('Victoria Gardens needs two receipts in its books')
  const asked = await requestReversal(aisha, {
    id: target.receipt_id,
    reason: 'wrong_subscription',
    note: 'Wrong buyer',
  })
  if (asked.status !== 'pending') throw new Error('The reversal was not sent for approval')
  await approve(asked.requestId)

  const org = { id: organizationId, owner: input.owner } as never
  const prepayments = await code('1240')
  const equity = await code('3200')
  for (let i = 0; i < 55; i++) {
    await db.transaction((tx) =>
      writeEntry(tx, org, {
        entityId: vg,
        entryDate: lagosTodayIso(),
        lines: [dr(prepayments, '100.00'), cr(equity, '100.00')],
      }),
    )
  }
  const big = await db.transaction((tx) =>
    writeEntry(tx, org, {
      entityId: vg,
      entryDate: lagosTodayIso(),
      lines: Array.from({ length: 120 }, (_, i) =>
        i % 2 === 0 ? dr(prepayments, '10.00') : cr(equity, '10.00'),
      ),
    }),
  )

  // Posted last, dated the books' first day: the one row the two orders disagree about.
  const late = await db.transaction((tx) =>
    writeEntry(tx, org, {
      entityId: vg,
      entryDate: addDays(monthEndBefore(lagosTodayIso()), 1),
      lines: [dr(prepayments, '50.00'), cr(equity, '50.00')],
    }),
  )

  type Found = { id: string; number: number }
  const one = async (where: ReturnType<typeof sql>) => {
    const [row] = (
      await db.execute<Found>(sql`select id, number from journal_entries
        where organization_id = ${organizationId} and entity_id = ${vg} and ${where}
        order by number limit 1`)
    ).rows
    if (!row) throw new Error('A journal entry the fixture promises is missing')
    return row
  }
  const opening = await one(sql`source_type = 'opening_balance'`)
  const mirror = await one(sql`reverses_entry_id = ${target.id}`)
  const [counted] = (
    await db.execute<{ n: number }>(sql`select count(*)::int as n from journal_entries
      where organization_id = ${organizationId} and entity_id = ${vg}`)
  ).rows
  const rct = (n: number) => `RCT-${String(n).padStart(4, '0')}`
  return {
    companies,
    reversed: {
      id: target.id,
      number: journalRef(target.number),
      receipt: rct(target.rct),
      mirrorNumber: journalRef(mirror.number),
    },
    standing: {
      id: standing.id,
      number: journalRef(standing.number),
      receipt: rct(standing.rct),
      sale: subscriptionRef(standing.sub),
    },
    opening: { id: opening.id, number: journalRef(opening.number) },
    big: { id: big.id, number: journalRef(big.number) },
    late: { id: late.id, number: journalRef(late.number) },
    total: counted?.n ?? 0,
  }
}

/** A member whose role is Accounting and Finance view only: no sales or projects links, no Accounting edit. */
export async function accountingOnlyMember(db: Db, organizationId: string, userId: string) {
  const { createCustomRole, createMember } = await import('./factories')
  const role = await createCustomRole(
    db,
    { id: organizationId },
    {
      name: 'Books reader',
      permissions: { accounting: ['view'], finance: ['view'] },
    },
  )
  const { users } = await import('@/db/schema')
  const [user] = await db.select().from(users).where(eq(users.id, userId))
  if (!user) throw new Error('No auditor user')
  await createMember(db, { id: organizationId, roleIds: {} } as never, {
    role: 'viewer',
    roleId: role.id,
    user,
  })
}
