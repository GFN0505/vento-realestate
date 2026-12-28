import {
  FX_RATES_CREATE_ACTION,
  FX_RATES_EDIT_ACTION,
  FX_RATES_VIEW_ACTION,
  fxAllCompaniesMessage,
  lagosTodayIso,
} from '@vento/shared'
import { requireAllEntities, requirePermission, userRateLimit } from '@/access/middleware'
import { serviceContext } from '@/access/service-context'
import { runAfterCommit } from '@/approvals/after-commit'
import { logger } from '@/lib/logger'
import { member } from '@/orpc'
import { requireCompanyLevel, requireWholeChart } from './access'
import { getBooks, listBooks, updateBooks } from './books-settings'
import { resumeCatchUp } from './catch-up/resume'
import {
  archiveAccount,
  createAccount,
  renameAccount,
  restoreAccount,
  switchAccount,
} from './chart.service'
import { listChart } from './chart-read'
import { closeChecklistOf } from './close/checklist-read'
import { lockCompany } from './close/lock'
import { lockMany } from './close/lock-many'
import { closeOverview } from './close/overview'
import { requestReopen } from './close/reopen'
import { closeCompany } from './close/status'
import { revaluationCompanyOf } from './fx/company'
import { postRevaluation } from './fx/post-run'
import { previewRevaluation } from './fx/preview'
import {
  addFxRate,
  correctFxRate,
  latestFxRates,
  listFxRates,
  removeFxRate,
  withdrawFxRate,
} from './fx/rates'
import { revaluationRunOf } from './fx/runs-read'
import { discardDraft, saveDraft } from './manual/draft'
import { getDraft, listDrafts } from './manual/read'
import { reverseEntry } from './manual/reverse'
import { sendDraft } from './manual/send'
import {
  adjustOpenings,
  balanceWithEquity,
  getOpenings,
  removeOpeningLine,
  setOpeningLine,
  workedOutDetail,
} from './openings/draft'
import { importOpeningLines } from './openings/import'
import { sendOpenings } from './openings/send'
import { accountLines } from './views/account-ledger'
import { betweenCompanies } from './views/between'
import { entryLinesPage, getEntry } from './views/entry'
import { exportAccountLedger, exportTrialBalance } from './views/exports'
import { listJournals } from './views/journals'
import { trialBalance } from './views/trial-balance'

// Accounting (Finance slice 2 plan §6, owner Q2). `member.accounting.*` rides `finance.ledger`, so
// the gate answers NOT_FOUND before any permission. Changing the chart needs Accounting edit and
// every company; switching an account on or off needs Accounting edit in that company. Books
// settings and opening balances (slice 3 plan §7) are per company: Accounting view to read,
// edit to change, and never for a member limited to projects (decision 0060); the company must be
// in the member's scope (NOT_FOUND otherwise, from the service).

const view = requirePermission('accounting', 'view', 'see the ledger')
const edit = requirePermission('accounting', 'edit', 'change the chart of accounts')
const switchEdit = requirePermission('accounting', 'edit', 'switch accounts on and off')
// The page reads on every filter and search; writes are one click each, Undo included.
const listLimit = userRateLimit('ledger-chart-list', 120)
const writeLimit = userRateLimit('ledger-chart-write', 60)
const booksView = requirePermission('accounting', 'view', 'see the books settings')
const booksEdit = requirePermission('accounting', 'edit', 'change the books settings')
const openingsView = requirePermission('accounting', 'view', 'see the opening balances')
const openingsEdit = requirePermission('accounting', 'edit', 'change the opening balances')
const tryAgain = requirePermission('accounting', 'edit', 'carry on posting records')
// The opening balances editor saves a line per Enter; an import or a send is one call each.
const booksRead = userRateLimit('ledger-books-read', 120)
const booksWrite = userRateLimit('ledger-books-write', 120)
// Slice 4's ledger views (plan §6): Accounting view, company level, 120 reads a minute.
const ledgerView = requirePermission('accounting', 'view', 'see the ledger')
const viewsRead = userRateLimit('ledger-views-read', 120)
// The CSVs (owner Q2): Accounting export, which needs two-step (the role rule), 10 a minute.
const ledgerExport = requirePermission('accounting', 'export', 'export the ledger')
const exportLimit = userRateLimit('ledger-views-export', 10)
// Slice 5's manual journals (plan §5 "Router", §6): Accounting view to read, create to draft,
// send, discard and reverse (two-step: Accounting above view), company level; 120 reads and 60
// writes a minute.
const journalsView = requirePermission('accounting', 'view', 'see the ledger')
const journalsCreate = requirePermission('accounting', 'create', 'draft journals')
const draftsRead = userRateLimit('ledger-drafts-read', 120)
const draftsWrite = userRateLimit('ledger-drafts-write', 60)
// Slice 6's month locking (plan §5 "Router", §6): Accounting view to read, edit ("lock months") to
// lock and ask to reopen (two-step: Accounting above view), company level; 120 reads, 30 locks or
// reopens and 10 lock-manys a minute.
const closeView = requirePermission('accounting', 'view', 'see month locking')
const closeEdit = requirePermission('accounting', 'edit', 'lock months')
const closeRead = userRateLimit('ledger-close-read', 120)
const closeWrite = userRateLimit('ledger-close-write', 30)
const closeMany = userRateLimit('ledger-close-many', 10)
const companyLevel = requireCompanyLevel()
const wholeChart = requireWholeChart()
// Slice 7's FX rates and revaluation (plan §5 "Router", §6): Accounting view to read; create to
// add a rate or post a revaluation; edit with every company to correct, remove or withdraw a rate
// (owner Q7: rates are the whole organization's). Company level; two-step above view (the role
// rule). 120 reads, 30 rate changes and 10 posts a minute.
const fxView = requirePermission('accounting', 'view', FX_RATES_VIEW_ACTION)
const fxCreate = requirePermission('accounting', 'create', FX_RATES_CREATE_ACTION)
const fxEdit = requirePermission('accounting', 'edit', FX_RATES_EDIT_ACTION)
const everyCompany = requireAllEntities(fxAllCompaniesMessage)
const fxRead = userRateLimit('ledger-fx-read', 120)
const fxWrite = userRateLimit('ledger-fx-write', 30)
const fxPost = userRateLimit('ledger-fx-post', 10)

export const accountingRouter = {
  chart: {
    list: member.accounting.chart.list
      .use(view)
      .use(listLimit)
      .handler(({ context, input }) => listChart(serviceContext(context), input)),
    create: member.accounting.chart.create
      .use(edit)
      .use(companyLevel)
      .use(wholeChart)
      .use(writeLimit)
      .handler(({ context, input }) => createAccount(serviceContext(context), input)),
    rename: member.accounting.chart.rename
      .use(edit)
      .use(companyLevel)
      .use(wholeChart)
      .use(writeLimit)
      .handler(({ context, input }) => renameAccount(serviceContext(context), input)),
    archive: member.accounting.chart.archive
      .use(edit)
      .use(companyLevel)
      .use(wholeChart)
      .use(writeLimit)
      .handler(({ context, input }) => archiveAccount(serviceContext(context), input)),
    restore: member.accounting.chart.restore
      .use(edit)
      .use(companyLevel)
      .use(wholeChart)
      .use(writeLimit)
      .handler(({ context, input }) => restoreAccount(serviceContext(context), input)),
    switch: member.accounting.chart.switch
      .use(switchEdit)
      .use(companyLevel)
      .use(writeLimit)
      .handler(({ context, input }) => switchAccount(serviceContext(context), input)),
  },
  books: {
    list: member.accounting.books.list
      .use(booksView)
      .use(booksRead)
      .handler(({ context, input }) => listBooks(serviceContext(context), input)),
    get: member.accounting.books.get
      .use(booksView)
      .use(companyLevel)
      .use(booksRead)
      .handler(({ context, input }) => getBooks(serviceContext(context), input.entityId)),
    update: member.accounting.books.update
      .use(booksEdit)
      .use(companyLevel)
      .use(booksWrite)
      .handler(({ context, input }) => updateBooks(serviceContext(context), input)),
    // context.db is the pool in the app (a test's transaction in tests): the run outlives the
    // request, so it never rides a request transaction.
    resumeCatchUp: member.accounting.books.resumeCatchUp
      .use(tryAgain)
      .use(companyLevel)
      .use(booksWrite)
      .handler(({ context, input }) => resumeCatchUp(serviceContext(context), input.entityId)),
  },
  openings: {
    get: member.accounting.openings.get
      .use(openingsView)
      .use(companyLevel)
      .use(booksRead)
      .handler(({ context, input }) => getOpenings(serviceContext(context), input.entityId)),
    workedOutLines: member.accounting.openings.workedOutLines
      .use(openingsView)
      .use(companyLevel)
      .use(booksRead)
      .handler(({ context, input }) => workedOutDetail(serviceContext(context), input)),
    setLine: member.accounting.openings.setLine
      .use(openingsEdit)
      .use(companyLevel)
      .use(booksWrite)
      .handler(({ context, input }) => setOpeningLine(serviceContext(context), input)),
    removeLine: member.accounting.openings.removeLine
      .use(openingsEdit)
      .use(companyLevel)
      .use(booksWrite)
      .handler(({ context, input }) => removeOpeningLine(serviceContext(context), input)),
    importLines: member.accounting.openings.importLines
      .use(openingsEdit)
      .use(companyLevel)
      .use(booksWrite)
      .handler(({ context, input }) => importOpeningLines(serviceContext(context), input)),
    balanceWithEquity: member.accounting.openings.balanceWithEquity
      .use(openingsEdit)
      .use(companyLevel)
      .use(booksWrite)
      .handler(({ context, input }) => balanceWithEquity(serviceContext(context), input)),
    send: member.accounting.openings.send
      .use(openingsEdit)
      .use(companyLevel)
      .use(booksWrite)
      .handler(async ({ context, input }) => {
        const sent = await sendOpenings(serviceContext(context), input)
        // After commit: the approval emails, and (a sole owner's approval ran now) the catch-up.
        const notice = await runAfterCommit(context, context.organizationId, sent)
        return { round: sent.round, notice: notice ?? sent.notice }
      }),
    adjust: member.accounting.openings.adjust
      .use(openingsEdit)
      .use(companyLevel)
      .use(booksWrite)
      .handler(({ context, input }) => adjustOpenings(serviceContext(context), input.entityId)),
  },
  journals: {
    list: member.accounting.journals.list
      .use(ledgerView)
      .use(companyLevel)
      .use(viewsRead)
      .handler(({ context, input }) => listJournals(serviceContext(context), input)),
    get: member.accounting.journals.get
      .use(ledgerView)
      .use(companyLevel)
      .use(viewsRead)
      .handler(({ context, input }) => getEntry(serviceContext(context), input.id)),
    lines: member.accounting.journals.lines
      .use(ledgerView)
      .use(companyLevel)
      .use(viewsRead)
      .handler(({ context, input }) => entryLinesPage(serviceContext(context), input)),
    drafts: {
      list: member.accounting.journals.drafts.list
        .use(journalsView)
        .use(companyLevel)
        .use(draftsRead)
        .handler(({ context, input }) => listDrafts(serviceContext(context), input)),
      get: member.accounting.journals.drafts.get
        .use(journalsView)
        .use(companyLevel)
        .use(draftsRead)
        .handler(({ context, input }) => getDraft(serviceContext(context), input.id)),
      save: member.accounting.journals.drafts.save
        .use(journalsCreate)
        .use(companyLevel)
        .use(draftsWrite)
        .handler(({ context, input }) => saveDraft(serviceContext(context), input)),
      send: member.accounting.journals.drafts.send
        .use(journalsCreate)
        .use(companyLevel)
        .use(draftsWrite)
        .handler(async ({ context, input }) => {
          const sent = await sendDraft(serviceContext(context), input)
          // After commit: the approvers' emails (and, should the approval ever run at once, the
          // posted notice).
          const notice = await runAfterCommit(context, context.organizationId, sent)
          return { draft: sent.draft, notice: notice ?? sent.notice }
        }),
      discard: member.accounting.journals.drafts.discard
        .use(journalsCreate)
        .use(companyLevel)
        .use(draftsWrite)
        .handler(({ context, input }) => discardDraft(serviceContext(context), input)),
    },
    // Reverse journal: the plug-in's second kind. The entry is read after commit, so it shows
    // the reversal waiting (or, should the approval ever run at once, posted).
    reverse: member.accounting.journals.reverse
      .use(journalsCreate)
      .use(companyLevel)
      .use(draftsWrite)
      .handler(async ({ context, input }) => {
        const ctx = serviceContext(context)
        const asked = await reverseEntry(ctx, input)
        const notice = await runAfterCommit(context, context.organizationId, asked)
        // Committed already: a failed read of the entry mustn't turn the request into an error the
        // maker would retry (it would answer reversal_waiting). The notice stands; the web reloads.
        const entry = await getEntry(ctx, input.entryId).catch((error: unknown) => {
          logger.warn('reverse journal: entry read after commit failed', {
            entryId: input.entryId,
            error: error instanceof Error ? error.message : String(error),
          })
          return null
        })
        return { notice: notice ?? asked.notice, entry }
      }),
  },
  ledger: {
    accountLines: member.accounting.ledger.accountLines
      .use(ledgerView)
      .use(companyLevel)
      .use(viewsRead)
      .handler(({ context, input }) => accountLines(serviceContext(context), input)),
    // oRPC sends a File as multipart form data; the web client hands it back as a File to save.
    export: member.accounting.ledger.export
      .use(ledgerExport)
      .use(companyLevel)
      .use(exportLimit)
      .handler(({ context, input }) => exportAccountLedger(serviceContext(context), input)),
  },
  trialBalance: {
    get: member.accounting.trialBalance.get
      .use(ledgerView)
      .use(companyLevel)
      .use(viewsRead)
      .handler(({ context, input }) => trialBalance(serviceContext(context), input)),
    export: member.accounting.trialBalance.export
      .use(ledgerExport)
      .use(companyLevel)
      .use(exportLimit)
      .handler(({ context, input }) => exportTrialBalance(serviceContext(context), input)),
  },
  // Month locking rides `finance.close` (Finance slice 6 plan §5 "Router").
  close: {
    overview: member.accounting.close.overview
      .use(closeView)
      .use(companyLevel)
      .use(closeRead)
      .handler(({ context }) => closeOverview(serviceContext(context))),
    company: member.accounting.close.company
      .use(closeView)
      .use(companyLevel)
      .use(closeRead)
      .handler(({ context, input }) => closeCompany(serviceContext(context), input)),
    checklist: member.accounting.close.checklist
      .use(closeView)
      .use(companyLevel)
      .use(closeRead)
      .handler(({ context, input }) => closeChecklistOf(serviceContext(context), input)),
    lock: member.accounting.close.lock
      .use(closeEdit)
      .use(companyLevel)
      .use(closeWrite)
      .handler(({ context, input }) => lockCompany(serviceContext(context), input)),
    lockMany: member.accounting.close.lockMany
      .use(closeEdit)
      .use(companyLevel)
      .use(closeMany)
      .handler(({ context, input }) => lockMany(serviceContext(context), input)),
    reopen: member.accounting.close.reopen
      .use(closeEdit)
      .use(companyLevel)
      .use(closeWrite)
      .handler(async ({ context, input }) => {
        const asked = await requestReopen(serviceContext(context), input)
        // After commit: the approvers' emails, and (a sole owner's reopen ran now) its notice.
        const notice = await runAfterCommit(context, context.organizationId, asked)
        return { company: asked.company, notice: notice ?? asked.notice }
      }),
  },
  // FX rates and revaluation ride `finance.ledger` (Finance slice 7 plan §5 "Router").
  fx: {
    rates: {
      list: member.accounting.fx.rates.list
        .use(fxView)
        .use(companyLevel)
        .use(fxRead)
        .handler(({ context, input }) => listFxRates(serviceContext(context), input)),
      latest: member.accounting.fx.rates.latest
        .use(fxView)
        .use(companyLevel)
        .use(fxRead)
        .handler(({ context }) => latestFxRates(serviceContext(context), lagosTodayIso())),
      add: member.accounting.fx.rates.add
        .use(fxCreate)
        .use(companyLevel)
        .use(fxWrite)
        .handler(({ context, input }) =>
          addFxRate(serviceContext(context), input, lagosTodayIso()),
        ),
      correct: member.accounting.fx.rates.correct
        .use(fxEdit)
        .use(companyLevel)
        .use(everyCompany)
        .use(fxWrite)
        .handler(({ context, input }) => correctFxRate(serviceContext(context), input)),
      remove: member.accounting.fx.rates.remove
        .use(fxEdit)
        .use(companyLevel)
        .use(everyCompany)
        .use(fxWrite)
        .handler(({ context, input }) => removeFxRate(serviceContext(context), input)),
      withdraw: member.accounting.fx.rates.withdraw
        .use(fxEdit)
        .use(companyLevel)
        .use(everyCompany)
        .use(fxWrite)
        .handler(({ context, input }) => withdrawFxRate(serviceContext(context), input)),
    },
    revaluation: {
      company: member.accounting.fx.revaluation.company
        .use(fxView)
        .use(companyLevel)
        .use(fxRead)
        .handler(({ context, input }) =>
          revaluationCompanyOf(serviceContext(context), input, lagosTodayIso()),
        ),
      preview: member.accounting.fx.revaluation.preview
        .use(fxView)
        .use(companyLevel)
        .use(fxRead)
        .handler(({ context, input }) =>
          previewRevaluation(serviceContext(context), input, lagosTodayIso()),
        ),
      post: member.accounting.fx.revaluation.post
        .use(fxCreate)
        .use(companyLevel)
        .use(fxPost)
        .handler(({ context, input }) =>
          postRevaluation(serviceContext(context), input, lagosTodayIso()),
        ),
      run: member.accounting.fx.revaluation.run
        .use(fxView)
        .use(companyLevel)
        .use(fxRead)
        .handler(({ context, input }) => revaluationRunOf(serviceContext(context), input)),
    },
  },
  // Between companies rides `finance.intercompany` (the contract's forFeature answers NOT_FOUND
  // first when it is off).
  betweenCompanies: {
    get: member.accounting.betweenCompanies.get
      .use(journalsView)
      .use(companyLevel)
      .use(viewsRead)
      .handler(({ context, input }) => betweenCompanies(serviceContext(context), input)),
  },
}
