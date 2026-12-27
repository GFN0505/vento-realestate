import {
  addDays,
  monthEndBefore,
  monthEndOf,
  type OpeningLineInput,
  setOpeningLineInput,
} from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import { decide } from '@/approvals/engine'
import { approvalPlugins } from '@/approvals/registry'
import type { DbOrTx } from '@/db/client'
import { collectionAccounts, ledgerAccounts } from '@/db/schema'
import { TODAY } from '@/modules/sales/sales.test-world'
import {
  contextFor,
  createApprovalRule,
  ledgerReady,
  type TestOrg,
  type TestUser,
} from '@/test/factories'
import { setLockForTest } from '@/test/lock-books'
import { getBooks, updateBooks } from '../books-settings'
import { runCatchUp } from '../catch-up/run'
import { postingWorld } from '../posting.test-world'
import { OPENINGS_ACTION } from './approvals'
import { balanceWithEquity, getOpenings, setOpeningLine } from './draft'
import { backdate } from './openings.test-world'
import { sendOpenings } from './send'

// The books start's tests' world (Finance slice 3 plan §9 "Openings and approval"): the posting
// world with no books started (Victoria Gardens Dev. Ltd with Wema ··6789 and Wema GBP; Parkview
// with Access), the default *Post opening balances* rule (Owner), and the real path through the
// services: Tunde (Finance) types or imports and sends, the owner approves, and the catch-up
// posts what came after. The start is the last month-end before today, so receipts recorded
// today come after it.

/** The last month-end before today: a start the service accepts. */
export const S = monthEndBefore(TODAY)
/** The first month-end a lock can take: strictly after the start (0102). */
export const AFTER_S = monthEndOf(addDays(S, 1))
/** A day inside the old books. */
export const BEFORE = addDays(S, -5)

/** The id of the organization's account with this code. */
export async function accountId(tx: DbOrTx, org: Pick<TestOrg, 'id'>, code: string) {
  const [a] = await tx
    .select({ id: ledgerAccounts.id })
    .from(ledgerAccounts)
    .where(and(eq(ledgerAccounts.organizationId, org.id), eq(ledgerAccounts.code, code)))
  if (!a) throw new Error(`no account ${code}`)
  return a.id
}

/** A company bank account's own ledger account. */
export async function bankChild(tx: DbOrTx, org: Pick<TestOrg, 'id'>, collectionId: string) {
  const [a] = await tx
    .select({ id: ledgerAccounts.id })
    .from(ledgerAccounts)
    .where(
      and(
        eq(ledgerAccounts.organizationId, org.id),
        eq(ledgerAccounts.collectionAccountId, collectionId),
      ),
    )
  if (!a) throw new Error('no bank child')
  return a.id
}

export async function booksWorld(tx: DbOrTx) {
  const w = await postingWorld(tx, { started: false })
  await ledgerReady(tx, w.org)
  await createApprovalRule(tx, w.org, { actionKey: OPENINGS_ACTION, steps: [['owner']] })
  const as = (user: TestUser) => contextFor(tx, user, w.org)
  const owner = await as(w.org.owner)
  const tunde = await as(w.tunde.user)
  const code = (c: string) => accountId(tx, w.org, c)
  const wemaChild = () => bankChild(tx, w.org, w.wema)
  /** Books settings: the start date, as the owner saves it. */
  const setStart = async (entityId: string, startOn = S) => {
    const b = await getBooks(owner, entityId)
    return updateBooks(owner, { entityId, version: b.version, ledgerStartOn: startOn })
  }
  /** Tunde's lines on the draft, one save each. */
  const addLines = async (entityId: string, lines: OpeningLineInput[], ctx = tunde) => {
    let round = await getOpenings(ctx, entityId)
    for (const line of lines) {
      round = await setOpeningLine(
        ctx,
        setOpeningLineInput.parse({ entityId, version: round.version, line }),
      )
    }
    return round
  }
  const balance = async (entityId: string, ctx = tunde) => {
    const round = await getOpenings(ctx, entityId)
    return balanceWithEquity(ctx, { entityId, version: round.version })
  }
  const send = async (
    entityId: string,
    ctx: ServiceContext = tunde,
    note = 'From the old books',
  ) => {
    const round = await getOpenings(ctx, entityId)
    return sendOpenings(ctx, { entityId, version: round.version, note })
  }
  /** The engine's decision, as the inbox makes it; after-commit work is the caller's to run. */
  const decideAs = (ctx: ServiceContext, requestId: string, decision: 'approve' | 'reject') =>
    decide(
      ctx,
      { requestId, decision, comment: decision === 'reject' ? 'Check the land figure' : undefined },
      approvalPlugins(),
    )
  /** A new sale of `unit` to Adaeze with `amount` received, dated `day`. */
  const paidOn = async (unit: string, amount: string, day: string) => {
    const sub = await w.offer(unit, w.adaeze.id)
    const r = await w.record(w.tunde.user, sub, amount)
    if (day !== TODAY) await backdate(tx, 'receipts', { column: 'id', id: r.receipt.id }, day)
    return { sub, receiptId: r.receipt.id }
  }
  /** Victoria started through the real path: start, Wema's balance, equity, send, approve, catch up. */
  const startVictoria = async (lines?: OpeningLineInput[]) => {
    await setStart(w.victoria.id)
    const wema = await wemaChild()
    await addLines(
      w.victoria.id,
      lines ?? [{ accountId: wema, side: 'debit', amount: '150000000.00' }],
    )
    await balance(w.victoria.id)
    const sent = await send(w.victoria.id)
    const requestId = sent.round.sent?.requestId
    if (!requestId) throw new Error('expected a request')
    const decided = await decideAs(owner, requestId, 'approve')
    const caught = await runCatchUp(tx, w.org.id, w.victoria.id)
    return { sent, decided, caught, requestId }
  }
  /** The books' lock, with its event (decision 0075), past the close services. */
  const lockThrough = async (entityId: string, day: string) => {
    await setLockForTest(tx, w.org, entityId, day)
  }
  const gbpAccount = async () => {
    const [a] = await tx
      .select({ id: collectionAccounts.id })
      .from(collectionAccounts)
      .where(eq(collectionAccounts.id, w.vgGbp))
    if (!a) throw new Error('no GBP account')
    return bankChild(tx, w.org, a.id)
  }
  return {
    ...w,
    owner,
    tunde: { ...w.tunde, ctx: tunde },
    as,
    code,
    wemaChild,
    gbpAccount,
    setStart,
    addLines,
    balance,
    send,
    decideAs,
    paidOn,
    startVictoria,
    lockThrough,
  }
}
export type BooksWorld = Awaited<ReturnType<typeof booksWorld>>
