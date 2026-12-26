import { lagosTodayIso, sendDraftInput } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { getBooks } from '@/modules/ledger/books-settings'
import { sendDraft } from '@/modules/ledger/manual/send'
import type { Storage } from '@/storage'
import type { DbOrTx } from './client'
import { collectionAccounts, entities, journalDrafts, ledgerAccounts } from './schema'
import { type Person, seedContextOf } from './seed-subscriptions'

// The golden thread's manual journal (Finance spec "Seed data", slice 5 plan §5 "Seed"): Aisha's
// prepaid site insurance for Victoria Gardens Dev. Ltd, ₦1,250,000.00 from Wema ··6789 to
// prepayments, drafted and sent through the real service, waiting for approval (Aisha drafted
// it, so Olumide or another Finance member approves). After the books. Idempotent through its
// client key: a draft already sent, posted or discarded is left alone; one that came back is sent
// again as it stands.

/** The seed draft's client key: fixed, so a second run finds it. */
export const SEED_JOURNAL_KEY = '019b5a00-0000-7000-8000-00000000f501'

const COMPANY = 'Victoria Gardens Dev. Ltd'
const WEMA = '0123456789'
const AMOUNT = '1250000.00'

export type JournalsSeedInput = { organizationId: string; aisha: Person; storage: Storage }

/** How many seed journals wait for approval after the run (0 or 1). */
export type JournalsSeedResult = { waiting: number }

async function ids(db: DbOrTx, organizationId: string) {
  const [company] = await db
    .select({ id: entities.id })
    .from(entities)
    .where(and(eq(entities.organizationId, organizationId), eq(entities.name, COMPANY)))
  const [prepaid] = await db
    .select({ id: ledgerAccounts.id })
    .from(ledgerAccounts)
    .where(and(eq(ledgerAccounts.organizationId, organizationId), eq(ledgerAccounts.code, '1240')))
  const [wema] = await db
    .select({ id: ledgerAccounts.id })
    .from(ledgerAccounts)
    .innerJoin(
      collectionAccounts,
      and(
        eq(collectionAccounts.organizationId, ledgerAccounts.organizationId),
        eq(collectionAccounts.id, ledgerAccounts.collectionAccountId),
      ),
    )
    .where(
      and(
        eq(ledgerAccounts.organizationId, organizationId),
        eq(collectionAccounts.accountNumber, WEMA),
      ),
    )
  if (!company || !prepaid || !wema) throw new Error('Seed journal: company or account missing')
  return { companyId: company.id, prepaid: prepaid.id, wema: wema.id }
}

export async function seedJournals(
  db: DbOrTx,
  input: JournalsSeedInput,
): Promise<JournalsSeedResult> {
  const aisha = await seedContextOf(db, { ...input, grace: input.aisha })
  const { companyId, prepaid, wema } = await ids(db, input.organizationId)
  const [made] = await db
    .select()
    .from(journalDrafts)
    .where(
      and(
        eq(journalDrafts.organizationId, input.organizationId),
        eq(journalDrafts.clientKey, SEED_JOURNAL_KEY),
      ),
    )
  if (made && made.status !== 'draft') return { waiting: made.status === 'sent' ? 1 : 0 }
  if (!(await getBooks(aisha, companyId)).startedAt) return { waiting: 0 }
  const sent = await sendDraft(
    aisha,
    sendDraftInput.parse({
      ...(made && { id: made.id, version: made.version }),
      clientKey: SEED_JOURNAL_KEY,
      entityId: companyId,
      entryOn: lagosTodayIso(),
      description: 'Prepaid site insurance, Jan–Jun 2027',
      lines: [
        { accountId: prepaid, side: 'debit', amount: AMOUNT, memo: 'Site insurance' },
        { accountId: wema, side: 'credit', amount: AMOUNT },
      ],
      note: 'Six months of site insurance paid in advance; spread monthly from January.',
    }),
  )
  return { waiting: sent.draft.status === 'sent' ? 1 : 0 }
}
