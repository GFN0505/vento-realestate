import { lagosTodayIso } from '@vento/shared'
import { requirePermission, userRateLimit } from '@/access/middleware'
import { serviceContext } from '@/access/service-context'
import { notFound } from '@/lib/errors'
import { deliverReceipt } from '@/modules/payments/receipt-delivery'
import { member } from '@/orpc'
import { recordBankItem } from './bank-item'
import { importStatement } from './commit'
import { confirmLines } from './confirm'
import { leaveLine } from './leave'
import { lineRow } from './line-rows'
import { linkLine } from './link'
import { matchLine, matchOutput, previewLineMatch } from './match'
import { noticeLines } from './notice-lines'
import { previewStatement } from './preview'
import {
  getStatement,
  latestStatements,
  listStatements,
  statementLines,
  statementQueue,
} from './read'
import { recheckStatement } from './recheck'
import type { LineReceipt } from './record'
import { addStatementRows, skipStatementRow, startStatement } from './start'
import { undoStatement } from './undo'

// Bank statements (Finance slice 14 plan §6), on `finance.bank_import` (the contract's gate answers
// NOT_FOUND without it; its own flag, not `platform.import`: owner §13 Q5). Finance view reads;
// Finance create imports, undoes, checks again, confirms, links, matches and leaves for later (no
// approval: the bank already holds the money, and a wrong match is undone by the approved Reverse
// receipt). Receipts' PDFs and emails go after commit, never for a replay.

const view = requirePermission('finance', 'view', 'see bank statements')
const create = requirePermission('finance', 'create', 'import bank statements')
const match = requirePermission('finance', 'create', 'match bank statement lines')
const readLimit = userRateLimit('finance.statements.read', 120)
const writeLimit = userRateLimit('finance.statements.write', 60)
// Rows arrive 500 at a time: a 5,000-row file is 10 calls.
const rowsLimit = userRateLimit('finance.statements.rows', 120)

type Ctx = ReturnType<typeof serviceContext>

async function deliver(ctx: Ctx, mailer: Parameters<typeof deliverReceipt>[1], r: LineReceipt) {
  if (r.replayed) return
  await deliverReceipt(ctx, mailer, {
    receiptId: r.receiptId,
    held: r.held,
    emailReceipt: r.emailReceipt,
  })
}

export const statementsRouter = {
  start: member.statements.start
    .use(create)
    .use(writeLimit)
    .handler(({ context, input }) => startStatement(serviceContext(context), input)),
  addRows: member.statements.addRows
    .use(create)
    .use(rowsLimit)
    .handler(({ context, input }) => addStatementRows(serviceContext(context), input)),
  preview: member.statements.preview
    .use(create)
    .use(readLimit)
    .handler(({ context, input }) =>
      previewStatement(serviceContext(context), input, lagosTodayIso()),
    ),
  skipRow: member.statements.skipRow
    .use(create)
    .use(writeLimit)
    .handler(({ context, input }) =>
      skipStatementRow(serviceContext(context), input, lagosTodayIso()),
    ),
  import: member.statements.import
    .use(create)
    .use(writeLimit)
    .handler(({ context, input }) =>
      importStatement(serviceContext(context), input, lagosTodayIso()),
    ),
  undo: member.statements.undo
    .use(create)
    .use(writeLimit)
    .handler(({ context, input }) => undoStatement(serviceContext(context), input)),
  list: member.statements.list
    .use(view)
    .use(readLimit)
    .handler(({ context, input }) => listStatements(serviceContext(context), input)),
  get: member.statements.get
    .use(view)
    .use(readLimit)
    .handler(({ context, input }) => getStatement(serviceContext(context), input)),
  lines: member.statements.lines
    .use(view)
    .use(readLimit)
    .handler(({ context, input }) => statementLines(serviceContext(context), input)),
  latest: member.statements.latest
    .use(view)
    .use(readLimit)
    .handler(({ context, input }) => latestStatements(serviceContext(context), input)),
  recheck: member.statements.recheck
    .use(match)
    .use(writeLimit)
    .handler(({ context, input }) =>
      recheckStatement(serviceContext(context), input, lagosTodayIso()),
    ),
  confirm: member.statements.confirm
    .use(match)
    .use(writeLimit)
    .handler(async ({ context, input }) => {
      const ctx = serviceContext(context)
      const { receipts, ...out } = await confirmLines(ctx, input, lagosTodayIso())
      for (const r of receipts) await deliver(ctx, context.mailer, r)
      return out
    }),
  link: member.statements.link
    .use(match)
    .use(writeLimit)
    .handler(async ({ context, input }) => {
      const ctx = serviceContext(context)
      await linkLine(ctx, input)
      return lineRow(ctx.db, ctx.organizationId, input.lineId)
    }),
  matchPreview: member.statements.matchPreview
    .use(match)
    .use(readLimit)
    .handler(({ context, input }) =>
      previewLineMatch(serviceContext(context), input, lagosTodayIso()),
    ),
  matchLine: member.statements.matchLine
    .use(match)
    .use(writeLimit)
    .handler(async ({ context, input }) => {
      const ctx = serviceContext(context)
      const out = await matchLine(ctx, input, lagosTodayIso())
      await deliver(ctx, context.mailer, out)
      return matchOutput(out)
    }),
  leaveLine: member.statements.leaveLine
    .use(match)
    .use(writeLimit)
    .handler(({ context, input }) => leaveLine(serviceContext(context), input)),
  unmatched: member.statements.unmatched
    .use(view)
    .use(readLimit)
    .handler(({ context, input }) => statementQueue(serviceContext(context), input)),
  // Three ways to get paid B4: a notice's suggested lines (the payment page's flag too).
  noticeLines: member.statements.noticeLines
    .use(view)
    .use(readLimit)
    .handler(({ context, input }) => noticeLines(serviceContext(context), input)),
  // Record bank item (PR 2, decision 0095): Accounting create, with the ledger available too
  // (NOT_FOUND without it, as the contract's gate does for the statements feature).
  bankItem: member.statements.bankItem
    .use(({ context, next }) => {
      if (!context.features.has('finance.ledger')) throw notFound()
      return next()
    })
    .use(requirePermission('accounting', 'create', 'record bank items'))
    .use(writeLimit)
    .handler(({ context, input }) => recordBankItem(serviceContext(context), input)),
}
