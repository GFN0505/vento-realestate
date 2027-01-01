import { addDays, type StatementCells } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { BANK_STATEMENTS_CHECK } from '@/modules/ledger/close/checklist/bank-statements'
import { receiptsWorld } from '@/modules/payments/receipts.test-world'
import { TODAY } from '@/modules/sales/sales.test-world'
import { contextFor, startBooks, type TestUser } from '@/test/factories'

// Finance slice 14 PR 1's world (plan §9): the receipts world (Victoria Gardens Dev. Ltd with
// Wema Bank ··6789, Adaeze offered A-02 on 24 months, Tunde Ola and Aisha Bello in Finance, the
// reversal rule), Victoria's books started 30 days ago, and the import flow through the real
// procedures: start, rows, preview, import. Lines are typed as the browser sends cells; no
// balance column unless asked, so the closing balance is typed.

export const START_DAYS = 30

export type Line = {
  on?: string
  narration: string
  credit?: string
  debit?: string
  balance?: string
  reference?: string
}

export type LineState = {
  id: string
  proposal: string
  match: string | null
  receipt_id: string | null
  paystack_settlement_id: string | null
  proposed_subscription_id: string | null
  proposed_receipt_id: string | null
  posted_on: string | null
  left_note: string | null
  reopened_at: Date | null
  amount: string
  line_on: string
}

export async function statementsWorld(
  tx: DbOrTx,
  o: { started?: boolean; startOn?: string; lockedThrough?: string } = {},
) {
  const w = await receiptsWorld(tx)
  const startOn = o.startOn ?? addDays(TODAY, -START_DAYS)
  if (o.started !== false) {
    await startBooks(tx, w.org, w.victoria.id, {
      startOn,
      ...(o.lockedThrough && { lockedThrough: o.lockedThrough }),
    })
  }
  await w.reverseRule()
  const sale = await w.offer('A-02', w.adaeze.id)
  const statements = (user: TestUser = w.tunde.user) => w.client(user).client.statements
  const mapping = (withBalance: boolean) => ({
    date: 'A',
    narration: 'B',
    credit: 'C',
    debit: 'D',
    reference: 'F',
    ...(withBalance && { balance: 'E' }),
  })
  const cellsOf = (l: Line): StatementCells => ({
    date: l.on ?? TODAY,
    narration: l.narration,
    ...(l.credit && { credit: l.credit }),
    ...(l.debit && { debit: l.debit }),
    ...(l.balance && { balance: l.balance }),
    ...(l.reference && { reference: l.reference }),
  })
  /** Stages `lines` on `account` (Wema by default): the job id. */
  const stage = async (
    lines: readonly Line[],
    so: { account?: string; user?: TestUser; balance?: boolean } = {},
  ) => {
    const api = statements(so.user)
    const withBalance = so.balance ?? lines.some((l) => l.balance !== undefined)
    const { jobId } = await api.start({
      collectionAccountId: so.account ?? w.wema,
      fileName: 'wema-dec.xlsx',
      fileBytes: 2048,
      fileSha256: 'a'.repeat(64),
      headerRow: 1,
      mapping: mapping(withBalance),
      headings: { date: 'Trans Date', narration: 'Narration', credit: 'Credit', debit: 'Debit' },
      rowCount: lines.length,
    })
    await api.addRows({
      jobId,
      rows: lines.map((l, i) => ({ rowNumber: i + 2, cells: cellsOf(l) })),
    })
    return jobId
  }
  /** Stages and imports `lines`: the statement id. */
  const importLines = async (
    lines: readonly Line[],
    so: { account?: string; user?: TestUser; closing?: string | null; periodTo?: string } = {},
  ) => {
    const jobId = await stage(lines, so)
    const days = lines.map((l) => l.on ?? TODAY).sort()
    const withBalance = lines.some((l) => l.balance !== undefined)
    const { statementId } = await statements(so.user).import({
      jobId,
      periodTo: so.periodTo ?? days.at(-1) ?? TODAY,
      closingBalance: withBalance ? null : so.closing === undefined ? '0.00' : so.closing,
    })
    return statementId
  }
  const lines = async (statementId: string): Promise<LineState[]> => {
    const r = await tx.execute<LineState>(sql`
      select id, proposal::text as proposal, match::text as match, receipt_id,
        paystack_settlement_id, proposed_subscription_id, proposed_receipt_id,
        posted_on::text as posted_on, left_note, reopened_at, amount::text as amount,
        line_on::text as line_on
      from bank_statement_lines
      where organization_id = ${w.org.id} and statement_id = ${statementId}
      order by row_number`)
    return r.rows
  }
  const only = async (statementId: string): Promise<LineState> => {
    const [l] = await lines(statementId)
    if (!l) throw new Error('no line')
    return l
  }
  /** The page's digest of a line (as `lines` returns it). */
  const digestOf = async (statementId: string, lineId: string, user?: TestUser) => {
    for (const tab of ['exact', 'check', 'unmatched', 'debits', 'done'] as const) {
      const page = await statements(user).lines({ statementId, tab, page: 1, pageSize: 100 })
      const found = page.items.find((l) => l.id === lineId)
      if (found) return found.digest
    }
    throw new Error('line not on any tab')
  }
  /** Confirm all exact matches, as the page does: every line id with its digest. */
  const confirm = async (statementId: string, lineIds: string[], user?: TestUser) => {
    const expected: Record<string, string> = {}
    for (const id of lineIds) expected[id] = await digestOf(statementId, id, user)
    return statements(user).confirm({ lineIds, expected })
  }
  /** Find buyer → Match and issue receipt, with the preview's digest. */
  const match = async (lineId: string, subscriptionId = sale, user?: TestUser) => {
    const p = await statements(user).matchPreview({ lineId, subscriptionId })
    return statements(user).matchLine({ lineId, subscriptionId, expectedAllocation: p.digest })
  }
  /** Tunde asks, Aisha approves the reversal. */
  const reverse = async (
    receiptId: string,
    reason:
      | 'wrong_subscription'
      | 'recalled_by_bank'
      | 'recorded_twice'
      | 'aml_review' = 'wrong_subscription',
  ) => {
    const out = await w.client(w.tunde.user).client.finance.receipts.reverse({
      id: receiptId,
      reason,
      note: 'Matched to the wrong line',
    })
    if (out.status !== 'pending') throw new Error('expected pending')
    await w.client(w.aisha.user).client.approvals.decide({
      requestId: out.requestId,
      decision: 'approve',
    })
  }
  /** The bank account's ledger balance (debit less credit). */
  const bankBalance = async (account = w.wema) => {
    const r = await tx.execute<{ b: string }>(sql`
      select coalesce(sum(l.debit - l.credit), 0)::numeric(14, 2)::text as b
      from journal_lines l
      join ledger_accounts a on a.organization_id = l.organization_id and a.id = l.account_id
      where l.organization_id = ${w.org.id} and a.collection_account_id = ${account}`)
    return r.rows[0]?.b ?? '0.00'
  }
  const viewer = (await contextFor(tx, w.tunde.user, w.org)).member
  const scope = (through = TODAY) => ({
    organizationId: w.org.id,
    entityId: w.victoria.id,
    companyName: 'Victoria Gardens Dev. Ltd',
    span: { from: startOn, through, label: 'This month' },
    startOn,
    viewer,
  })
  const check = (through = TODAY) => BANK_STATEMENTS_CHECK.run(tx, scope(through))
  return {
    ...w,
    startOn,
    sale,
    statements,
    stage,
    importLines,
    lines,
    only,
    digestOf,
    confirm,
    match,
    reverse,
    bankBalance,
    scope,
    check,
  }
}
export type StatementsWorld = Awaited<ReturnType<typeof statementsWorld>>
