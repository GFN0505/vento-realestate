import { buildSchedule, hasPermission, lagosTodayIso } from '@vento/shared'
import { requireAllEntities, requirePermission, userRateLimit } from '@/access/middleware'
import { serviceContext } from '@/access/service-context'
import { sendAll } from '@/email/mailer'
import { notFound } from '@/lib/errors'
import { billsRouter, vendorTaxRouter } from '@/modules/finance/bills/bills.router'
import { financeHome } from '@/modules/finance/home.service'
import { financeOverview } from '@/modules/finance/overview.service'
import { listOwed } from '@/modules/finance/owed-read'
import { taxesRouter } from '@/modules/finance/taxes/taxes.router'
import { collectionAccountBalances } from '@/modules/ledger/seam'
import { member } from '@/orpc'
import {
  archiveCollectionAccount,
  createCollectionAccount,
  listCollectionAccounts,
  restoreCollectionAccount,
  updateCollectionAccount,
} from './accounts.service'
import { clearHeldCash, getHeldCash, listHeldCash } from './held-cash.service'
import {
  createPlanTemplate,
  removePlanTemplate,
  restorePlanTemplate,
  retirePlanTemplate,
  setDefaultPlanTemplate,
  updatePlanTemplate,
} from './plans.service'
import { listPlanTemplates, offeredOnProject } from './plans-read'
import { deliverReceipt, emailReceiptAgain, receiptPdfLink } from './receipt-delivery'
import { receiptRate } from './receipt-rate'
import { recordReceipt } from './receipts.service'
import {
  listReceipts,
  receiptDetail,
  receiptDraft,
  receiptSubscriptions,
  scopedReceipt,
  subscriptionReceiptList,
} from './receipts-read'
import { recordRefundPayment } from './refunds/refund-payments.service'
import { refundForSubscription } from './refunds/refunds-read'
import { previewManual, sendManual } from './reminders/manual'
import { getPaymentSettings, setReminders } from './reminders/settings.service'
import { requestReversal } from './reversal.service'
import { emailStatement, statementPdf } from './statement/statement.service'

// Payments slice 1 (plan §5–§6). Plans and schedules ride `member.sales.*`, so the `sales` gate
// answers NOT_FOUND when Sales isn't available, before any permission. Reads need Sales view;
// template writes need Settings edit and access to every company and project.
const view = requirePermission('sales', 'view', 'see payment plans')
// Pure and cheap, but typed into: as many as a person can type, and no more (security review).
const previewLimit = userRateLimit('schedule-preview', 120)
const changePlans = requirePermission('settings', 'edit', 'change payment plans')
const wholeOrganization = requireAllEntities(
  (owner) =>
    `Only owners and admins change payment plans. ${owner ? `Ask ${owner} (owner).` : 'Ask an owner.'}`,
)

export const planTemplatesRouter = {
  list: member.sales.planTemplates.list
    .use(view)
    .handler(({ context, input }) => listPlanTemplates(serviceContext(context), input)),
  forProject: member.sales.planTemplates.forProject.use(view).handler(({ context, input }) => {
    const ctx = serviceContext(context)
    return offeredOnProject(ctx.db, ctx, input.projectId)
  }),
  create: member.sales.planTemplates.create
    .use(changePlans)
    .use(wholeOrganization)
    .handler(({ context, input }) => createPlanTemplate(serviceContext(context), input)),
  update: member.sales.planTemplates.update
    .use(changePlans)
    .use(wholeOrganization)
    .handler(({ context, input }) => updatePlanTemplate(serviceContext(context), input)),
  retire: member.sales.planTemplates.retire
    .use(changePlans)
    .use(wholeOrganization)
    .handler(({ context, input }) => retirePlanTemplate(serviceContext(context), input.id)),
  restore: member.sales.planTemplates.restore
    .use(changePlans)
    .use(wholeOrganization)
    .handler(({ context, input }) => restorePlanTemplate(serviceContext(context), input.id)),
  remove: member.sales.planTemplates.remove
    .use(changePlans)
    .use(wholeOrganization)
    .handler(({ context, input }) => removePlanTemplate(serviceContext(context), input.id)),
  setDefault: member.sales.planTemplates.setDefault
    .use(changePlans)
    .use(wholeOrganization)
    .handler(({ context, input }) => setDefaultPlanTemplate(serviceContext(context), input.id)),
}

export const schedulesRouter = {
  // Pure: the shared function on validated input. Nothing is read or written.
  preview: member.sales.schedules.preview
    .use(view)
    .use(previewLimit)
    .handler(({ input }) => buildSchedule(input)),
}

// Payments slice 2 (plan §5–§6): money rides `member.finance.*`, so the `finance` gate answers
// NOT_FOUND when Finance isn't available, before any permission. Emails and PDFs go after the
// service's transaction commits: a mail failure never undoes a receipt.
const seeMoney = requirePermission('finance', 'view', 'see receipts')
const recordMoney = requirePermission('finance', 'create', 'record receipts')
const editMoney = requirePermission('finance', 'edit', 'manage bank accounts')
const reverseMoney = requirePermission('finance', 'edit', 'reverse receipts')
const clearCash = requirePermission('compliance', 'edit', 'clear held cash')
const seeSales = requirePermission('sales', 'view', 'see subscriptions')
const pickerLimit = userRateLimit('receipt-subscriptions', 60)
const seeBalances = requirePermission('finance', 'view', 'see bank balances')
const balancesLimit = userRateLimit('finance.collection-accounts.balances', 120)
const pdfLimit = userRateLimit('receipt-pdf', 30)
// Record receipt asks for the CBN rate again each time the received-on date changes.
const rateLimit = userRateLimit('receipt-rate', 120)
// Each statement is drawn on request (a full render); an email also reaches a buyer, so fewer.
const statementLimit = userRateLimit('finance.statements', 30)
const statementEmailLimit = userRateLimit('finance.statements.email', 5)
// Automatic reminders' switch (Sales slice 7 plan §6): Finance edit with every company changes it.
const seeSettings = requirePermission('finance', 'view', 'see the reminder settings')
const changeReminders = requirePermission('finance', 'edit', 'turn automatic reminders on or off')
const remindersWholeOrganization = requireAllEntities(
  (owner) =>
    `Only people with access to every company and project turn automatic reminders on or off. ${
      owner ? `Ask ${owner} (owner).` : 'Ask an owner.'
    }`,
)
const settingsLimit = userRateLimit('finance.settings', 60)
const setRemindersLimit = userRateLimit('finance.settings.reminders', 10)

// Refunds (payments slice 5): reading one needs Sales view or Finance view (in the service);
// recording a payment Finance create in the refund's company. Finance home: Finance view.
const recordRefund = requirePermission('finance', 'create', 'record refund payments')
const refundReadLimit = userRateLimit('finance.refunds.get', 60)
const refundRecordLimit = userRateLimit('finance.refunds.record', 20)
const seeFinanceHome = requirePermission('finance', 'view', 'see the finance home')
const homeLimit = userRateLimit('finance.home', 60)

// Finance slice 1 (plan §5): the overview and Buyers who owe with Finance view; Send reminder from
// Finance's page with Finance create (owner, Q1). The reminder service is Sales' own (the same
// once-a-day rule and quiet hours), with the same caps as Sales' Send reminder.
const seeOverview = requirePermission('finance', 'view', 'see the finance overview')
const overviewLimit = userRateLimit('finance.overview', 60)
const seeOwed = requirePermission('finance', 'view', 'see buyers who owe')
const owedLimit = userRateLimit('finance.owed.list', 120)
const remindBuyers = requirePermission('finance', 'create', 'send reminders to buyers')
const remindPreviewLimit = userRateLimit('finance.reminders.preview', 30)
const remindSendLimit = userRateLimit('finance.reminders.send', 30)

const today = () => lagosTodayIso()

export const financeRouter = {
  bills: billsRouter,
  vendorTax: vendorTaxRouter,
  taxes: taxesRouter,
  home: member.finance.home
    .use(seeFinanceHome)
    .use(homeLimit)
    .handler(({ context, input }) => financeHome(serviceContext(context), input, today())),
  overview: member.finance.overview
    .use(seeOverview)
    .use(overviewLimit)
    .handler(({ context, input }) => financeOverview(serviceContext(context), input, today())),
  owed: {
    list: member.finance.owed.list
      .use(seeOwed)
      .use(owedLimit)
      .handler(({ context, input }) => listOwed(serviceContext(context), input, today())),
  },
  reminders: {
    preview: member.finance.reminders.preview
      .use(remindBuyers)
      .use(remindPreviewLimit)
      .handler(async ({ context, input }) => {
        const ctx = serviceContext(context)
        const preview = await previewManual(ctx, input.subscriptionIds, context.now())
        // A promise to pay is Sales' call note: only people who see Sales see it here.
        if (hasPermission(ctx.member.permissions, 'sales', 'view')) return preview
        return { items: preview.items.map((i) => ({ ...i, promiseOn: null })) }
      }),
    send: member.finance.reminders.send
      .use(remindBuyers)
      .use(remindSendLimit)
      .handler(({ context, input }) =>
        sendManual(serviceContext(context), context.mailer, input, context.now(), {
          via: 'finance',
        }),
      ),
  },
  refunds: {
    get: member.finance.refunds.get
      .use(refundReadLimit)
      .handler(({ context, input }) =>
        refundForSubscription(serviceContext(context), input.subscriptionId),
      ),
    recordPayment: member.finance.refunds.recordPayment
      .use(recordRefund)
      .use(refundRecordLimit)
      .handler(async ({ context, input }) => {
        const ctx = serviceContext(context)
        const done = await recordRefundPayment(ctx, input, today())
        const refund = await refundForSubscription(ctx, done.subscriptionId)
        const payment = refund?.payments.find((p) => p.id === done.paymentId)
        if (!refund || !payment) throw notFound()
        return { payment, refund }
      }),
  },
  collectionAccounts: {
    list: member.finance.collectionAccounts.list
      .use(seeMoney)
      .handler(({ context, input }) => listCollectionAccounts(serviceContext(context), input)),
    create: member.finance.collectionAccounts.create
      .use(editMoney)
      .handler(async ({ context, input }) => {
        const { row, emails } = await createCollectionAccount(serviceContext(context), input)
        await sendAll(context.mailer, emails)
        return row
      }),
    update: member.finance.collectionAccounts.update
      .use(editMoney)
      .handler(async ({ context, input }) => {
        const { row, emails } = await updateCollectionAccount(serviceContext(context), input)
        await sendAll(context.mailer, emails)
        return row
      }),
    archive: member.finance.collectionAccounts.archive
      .use(editMoney)
      .handler(async ({ context, input }) => {
        const { row, emails } = await archiveCollectionAccount(serviceContext(context), input)
        await sendAll(context.mailer, emails)
        return row
      }),
    restore: member.finance.collectionAccounts.restore
      .use(editMoney)
      .handler(async ({ context, input }) => {
        const { row, emails } = await restoreCollectionAccount(serviceContext(context), input)
        await sendAll(context.mailer, emails)
        return row
      }),
    // Finance slice 4 (decision 0073): ledger balances are Finance figures, never project data.
    balances: member.finance.collectionAccounts.balances
      .use(seeBalances)
      .use(balancesLimit)
      .handler(({ context, input }) =>
        collectionAccountBalances(serviceContext(context), input.ids, today()),
      ),
  },
  receipts: {
    subscriptions: member.finance.receipts.subscriptions
      .use(recordMoney)
      .use(pickerLimit)
      .handler(({ context, input }) =>
        receiptSubscriptions(serviceContext(context), input, today()),
      ),
    draft: member.finance.receipts.draft
      .use(recordMoney)
      .handler(({ context, input }) =>
        receiptDraft(serviceContext(context), input.subscriptionId, today()),
      ),
    // Finance slice 7: asked again when the received-on date changes.
    rate: member.finance.receipts.rate
      .use(recordMoney)
      .use(rateLimit)
      .handler(({ context, input }) => receiptRate(serviceContext(context), input)),
    record: member.finance.receipts.record.use(recordMoney).handler(async ({ context, input }) => {
      const ctx = serviceContext(context)
      const at = today()
      const core = await recordReceipt(ctx, input, { today: at })
      const emailed = await deliverReceipt(ctx, context.mailer, core)
      return {
        receipt: await receiptDetail(ctx, core.receiptId, at),
        credit: core.credit,
        held: core.held,
        subscriptionStatus: core.subscriptionStatus,
        emailed,
      }
    }),
    list: member.finance.receipts.list
      .use(seeMoney)
      .handler(({ context, input }) => listReceipts(serviceContext(context), input, today())),
    get: member.finance.receipts.get
      .use(seeMoney)
      .handler(({ context, input }) => receiptDetail(serviceContext(context), input.id, today())),
    pdfLink: member.finance.receipts.pdfLink
      .use(seeMoney)
      .use(pdfLimit)
      .handler(async ({ context, input }) => {
        const ctx = serviceContext(context)
        await scopedReceipt(ctx.db, ctx, input.id)
        return receiptPdfLink(ctx, input.id, input.disposition)
      }),
    email: member.finance.receipts.email
      .use(seeMoney)
      .use(pdfLimit)
      .handler(async ({ context, input }) => {
        const ctx = serviceContext(context)
        await scopedReceipt(ctx.db, ctx, input.id)
        return emailReceiptAgain(ctx, context.mailer, input.id)
      }),
    reverse: member.finance.receipts.reverse
      .use(reverseMoney)
      .handler(async ({ context, input }) => {
        const ctx = serviceContext(context)
        const out = await requestReversal(ctx, input)
        await sendAll(context.mailer, out.emails)
        if (out.status === 'pending') {
          return { status: 'pending' as const, requestId: out.requestId, waitingOn: out.waitingOn }
        }
        return { status: 'done' as const, receipt: await receiptDetail(ctx, input.id, today()) }
      }),
  },
  heldCash: {
    list: member.finance.heldCash.list
      .use(clearCash)
      .handler(({ context }) => listHeldCash(serviceContext(context))),
    get: member.finance.heldCash.get
      .use(clearCash)
      .handler(({ context, input }) => getHeldCash(serviceContext(context), input.id)),
    clear: member.finance.heldCash.clear.use(clearCash).handler(async ({ context, input }) => {
      const ctx = serviceContext(context)
      const out = await clearHeldCash(ctx, input, today())
      const emailed = await deliverReceipt(ctx, context.mailer, {
        receiptId: out.receiptId,
        held: false,
        emailReceipt: true,
      })
      return { receipt: out.receipt, noOtherClearer: out.noOtherClearer, emailed }
    }),
  },
  // "Either of two" permissions, checked in the service: download needs Sales view or Finance
  // view, email Sales create or Finance edit. No single middleware permission fits either pair.
  statements: {
    pdf: member.finance.statements.pdf
      .use(statementLimit)
      .handler(({ context, input }) =>
        statementPdf(serviceContext(context), input.subscriptionId, today()),
      ),
    email: member.finance.statements.email
      .use(statementEmailLimit)
      .handler(({ context, input }) =>
        emailStatement(serviceContext(context), context.mailer, input.subscriptionId, today()),
      ),
  },
  settings: {
    get: member.finance.settings.get
      .use(seeSettings)
      .use(settingsLimit)
      .handler(({ context }) => getPaymentSettings(serviceContext(context))),
    setReminders: member.finance.settings.setReminders
      .use(changeReminders)
      .use(remindersWholeOrganization)
      .use(setRemindersLimit)
      .handler(({ context, input }) => setReminders(serviceContext(context), input.on)),
  },
}

/** Mounted under `sales.subscriptions` (Sales view of a subscription's receipts). */
export const subscriptionReceiptsRouter = {
  receipts: member.sales.subscriptions.receipts
    .use(seeSales)
    .handler(({ context, input }) =>
      subscriptionReceiptList(serviceContext(context), input.subscriptionId),
    ),
  receiptLink: member.sales.subscriptions.receiptLink
    .use(seeSales)
    .use(pdfLimit)
    .handler(async ({ context, input }) => {
      const ctx = serviceContext(context)
      const row = await scopedReceipt(ctx.db, ctx, input.receiptId)
      if (row.subscriptionId !== input.subscriptionId) throw notFound()
      return receiptPdfLink(ctx, input.receiptId, input.disposition)
    }),
}
