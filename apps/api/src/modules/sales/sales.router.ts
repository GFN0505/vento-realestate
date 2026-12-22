import { requireAllEntities, requirePermission, userRateLimit } from '@/access/middleware'
import { serviceContext } from '@/access/service-context'
import { sendAll } from '@/email/mailer'
import { findMatches, publicMatch } from '@/modules/contacts/contact-match'
import {
  planTemplatesRouter,
  schedulesRouter,
  subscriptionReceiptsRouter,
} from '@/modules/payments/payments.router'
import { previewManual, sendManual } from '@/modules/payments/seam'
import { member } from '@/orpc'
import { allocate } from './allocation/allocate'
import { reissueAllocation } from './allocation/reissue'
import { applicationFormRouter, applicationsRouter } from './applications/applications.router'
import { archiveBuyer, createBuyer, restoreBuyer, updateBuyer } from './buyers.service'
import { listBuyers } from './buyers-read'
import { logCall, removeCallNote } from './calls/calls.service'
import { contactHistory } from './calls/calls-read'
import { contactActivity, contactDetail, listContacts } from './contacts-read'
import { addContract, contractLink, removeContract } from './contracts/contracts.service'
import { listContracts } from './contracts/contracts-read'
import { endSubscriptionAndRead } from './ending/end'
import { endQuote } from './ending/quote'
import { flagKyc, kycFileLink, saveKyc, verifyKyc } from './kyc.service'
import { kycDetail } from './kyc-read'
import { emailLetter, letterLink } from './letter-delivery'
import { getLetterTerms, saveLetterTerms } from './letter-terms.service'
import { listOverdue } from './overdue/overdue-read'
import {
  createPriceList,
  removePriceList,
  sendPriceList,
  updatePriceList,
} from './price-lists.service'
import { listPriceLists, priceListDetail, priceOverview } from './price-lists-read'
import {
  combinedSheetPdf,
  getCombinedSheet,
  getPriceSheet,
  priceSheetPdf,
  priceSheetPreview,
} from './price-sheet.service'
import { createLink, restoreLink, turnOffLink } from './price-sheet-links'
import { registerImportRouter } from './register-import.router'
import { requestRescheduleAndRead } from './reschedule/request'
import { rescheduleHistory, rescheduleRequestView } from './reschedule/reschedule-read'
import { startReschedule } from './reschedule/start'
import { extendReservation, releaseReservation, reserve, undoRelease } from './reservations.service'
import { salesHome } from './sales-home.service'
import { getSalesSettings, updateSalesSettings } from './sales-settings.service'
import { subscriptionActivity } from './subscription-activity.service'
import { createSubscription } from './subscription-create'
import { subscriptionDraft } from './subscription-draft'
import { extendOffer } from './subscription-offer'
import { getSubscription, listSubscriptions } from './subscriptions-read'
import { unitActivity } from './unit-activity.service'
import { createUnitType, listUnitTypes, removeUnitType, updateUnitType } from './unit-types.service'
import { archiveUnit, restoreUnit, setReleased, updateUnit } from './units.service'
import { bulkCreateUnits, previewUnits } from './units-create.service'
import { listUnits, unitDetail, unitGrid } from './units-read'

// Sales & CRM (plan §5). `member.sales.*` carries the `sales` feature gate (NOT_FOUND when it
// isn't available), then each procedure checks its permission. Scope (company and project
// limits) is the services', through projectScope.
const view = requirePermission('sales', 'view', 'see units and prices')
const addUnits = requirePermission('sales', 'create', 'add units')
const editUnits = requirePermission('sales', 'edit', 'edit units')
const changePrices = requirePermission('sales', 'edit', 'change price lists')
const archiveUnits = requirePermission('sales', 'delete', 'archive units')
const changeSettings = requirePermission('settings', 'edit', 'change the sales settings')
// Slice 2: buyers and KYC. KYC needs Sales view and Compliance (two checks, so a role with only
// one of them reaches neither the buyer's KYC nor, through KYC, the buyer).
const seeBuyers = requirePermission('sales', 'view', 'see buyers and contacts')
const addBuyers = requirePermission('sales', 'create', 'add buyers')
const editBuyers = requirePermission('sales', 'edit', 'edit buyers')
const archiveBuyers = requirePermission('sales', 'delete', 'archive buyers')
const seeKyc = requirePermission('compliance', 'view', 'see KYC')
const recordKyc = requirePermission('compliance', 'edit', 'record KYC')
const decideKyc = requirePermission('compliance', 'edit', 'verify KYC')
const openKycFiles = requirePermission('compliance', 'edit', 'open KYC documents')
// So phone numbers can't be enumerated through the duplicate check (plan §5).
const matchLimit = userRateLimit('sales.contacts.match', 60)
// Create and edit answer with matches too, so they share the cap's reasoning (security M2).
const buyerWriteLimit = userRateLimit('sales.buyers.write', 60)
const makeSheets = requirePermission('sales', 'view', 'make price sheets')
const shareLinks = requirePermission('sales', 'edit', 'share price links')
// Drawing a PDF is the heaviest thing a member can ask for: a cap per person (security review).
const sheetLimit = userRateLimit('sales.price-sheet', 30)
// Slice 3: reserve and subscribe (plan §6).
const reserveUnits = requirePermission('sales', 'create', 'reserve units')
const changeReservations = requirePermission('sales', 'edit', 'change reservations')
const createSubscriptions = requirePermission('sales', 'create', 'create subscriptions')
const seeSubscriptions = requirePermission('sales', 'view', 'see subscriptions')
const extendOffers = requirePermission('sales', 'edit', 'extend offers')
const sendLetters = requirePermission('sales', 'create', 'send letters')
const editLetterTerms = requirePermission('documents', 'edit', 'edit letter terms')
// Slice 6: allocation (spec Permissions: "issue allocation" is sales.edit). No approval (question 13).
const allocateUnits = requirePermission('sales', 'edit', 'issue allocation letters')
const reissueAllocations = requirePermission('sales', 'edit', 'reissue allocation letters')
// Slice 6, question 8: signed contracts. Opening one also needs Compliance view, checked in the
// contract services (NOT_FOUND without it), since signDownload checks only purpose and organization.
const seeContracts = requirePermission('sales', 'view', 'see signed contracts')
const uploadContracts = requirePermission('sales', 'edit', 'upload signed contracts')
const removeContracts = requirePermission('sales', 'delete', 'remove signed contracts')
// Links to a buyer's signed contract: a cap per person against bulk downloading (as land's).
const contractLinkLimit = userRateLimit('sales.contracts.link', 60)
// Rendering and emailing a letter: a cap per person, as the price sheet's.
const letterLimit = userRateLimit('sales.letters', 30)
// Owner decision B: holds are capped per agent; this stops a script from cycling them.
const reserveLimit = userRateLimit('sales.reservations.create', 30)
// Slice 7: Overdue buyers and calls (plan §6). Logging a call is Sales create.
const seeOverdue = requirePermission('sales', 'view', 'see overdue buyers')
const seeCalls = requirePermission('sales', 'view', 'see calls with buyers')
const logCalls = requirePermission('sales', 'create', 'log calls')
// Caps per person: logging writes for good; the list reads every buyer's phone (security review).
const callLogLimit = userRateLimit('sales.calls.log', 30)
const overdueListLimit = userRateLimit('sales.overdue.list', 120)
const historyLimit = userRateLimit('sales.calls.history', 120)
// Send reminder (plan §6): Sales edit; emails reach buyers, so as letters (30 a minute).
const remind = requirePermission('sales', 'edit', 'send reminders to buyers')
const reminderPreviewLimit = userRateLimit('sales.reminders.preview', 30)
// Ending a sale (plan §6): the quote is Sales view; asking (or ending at once) is Sales edit.
// Caps per person: the quote reads money; ending writes for good and emails approvers.
const seeEndQuote = requirePermission('sales', 'view', 'see what ending a sale would do')
const endSales = requirePermission('sales', 'edit', 'cancel or default subscriptions')
const endQuoteLimit = userRateLimit('sales.subscriptions.endQuote', 60)
const endLimit = userRateLimit('sales.subscriptions.end', 20)
// Reschedule a payment plan (slice 8 plan §6): asking (and Ask again) is Sales edit; history and
// a request's schedules are Sales view or Finance view, checked in the service (either will do).
// Caps per person as the ending's: the sheet reads money; the request emails approvers.
const reschedulePlans = requirePermission('sales', 'edit', 'ask to reschedule a plan')
const rescheduleStartLimit = userRateLimit('sales.reschedules.start', 60)
const rescheduleRequestLimit = userRateLimit('sales.reschedules.request', 20)
// Reads, as the other reads (security L3).
const rescheduleHistoryLimit = userRateLimit('sales.reschedules.history', 120)
const rescheduleRequestViewLimit = userRateLimit('sales.reschedules.requestView', 120)
const subscriptionActivityLimit = userRateLimit('sales.subscriptions.activity', 120)
const wholeOrganization = requireAllEntities(
  (owner) =>
    `Only people with access to every company and project can change the sales settings. ${
      owner ? `Ask ${owner} (owner).` : 'Ask an owner.'
    }`,
)

export const salesRouter = {
  contacts: {
    list: member.sales.contacts.list
      .use(seeBuyers)
      .handler(({ context, input }) => listContacts(serviceContext(context), input)),
    get: member.sales.contacts.get.use(seeBuyers).handler(({ context, input }) => {
      const ctx = serviceContext(context)
      return contactDetail(ctx.db, ctx, input.id)
    }),
    activity: member.sales.contacts.activity
      .use(seeBuyers)
      .handler(({ context, input }) => contactActivity(serviceContext(context), input)),
    match: member.sales.contacts.match
      .use(addBuyers)
      .use(matchLimit)
      .handler(async ({ context, input }) => {
        const ctx = serviceContext(context)
        return { matches: (await findMatches(ctx.db, ctx, input)).map(publicMatch) }
      }),
  },
  buyers: {
    list: member.sales.buyers.list
      .use(seeBuyers)
      .handler(({ context, input }) => listBuyers(serviceContext(context), input)),
    create: member.sales.buyers.create
      .use(addBuyers)
      .use(buyerWriteLimit)
      .handler(({ context, input }) => createBuyer(serviceContext(context), input)),
    update: member.sales.buyers.update
      .use(editBuyers)
      .use(buyerWriteLimit)
      .handler(({ context, input }) => updateBuyer(serviceContext(context), input)),
    archive: member.sales.buyers.archive
      .use(archiveBuyers)
      .handler(({ context, input }) => archiveBuyer(serviceContext(context), input.id)),
    restore: member.sales.buyers.restore
      .use(archiveBuyers)
      .handler(({ context, input }) => restoreBuyer(serviceContext(context), input.id)),
  },
  kyc: {
    get: member.sales.kyc.get
      .use(seeBuyers)
      .use(seeKyc)
      .handler(({ context, input }) => {
        const ctx = serviceContext(context)
        return kycDetail(ctx.db, ctx, input.contactId)
      }),
    save: member.sales.kyc.save
      .use(seeBuyers)
      .use(recordKyc)
      .handler(({ context, input }) => saveKyc(serviceContext(context), input)),
    verify: member.sales.kyc.verify
      .use(seeBuyers)
      .use(decideKyc)
      .handler(({ context, input }) => verifyKyc(serviceContext(context), input)),
    flag: member.sales.kyc.flag
      .use(seeBuyers)
      .use(decideKyc)
      .handler(({ context, input }) => flagKyc(serviceContext(context), input)),
    fileLink: member.sales.kyc.fileLink
      .use(seeBuyers)
      .use(openKycFiles)
      .handler(({ context, input }) => kycFileLink(serviceContext(context), input)),
  },
  unitTypes: {
    list: member.sales.unitTypes.list
      .use(view)
      .handler(({ context, input }) => listUnitTypes(serviceContext(context), input)),
    create: member.sales.unitTypes.create
      .use(addUnits)
      .handler(({ context, input }) => createUnitType(serviceContext(context), input)),
    update: member.sales.unitTypes.update
      .use(editUnits)
      .handler(({ context, input }) => updateUnitType(serviceContext(context), input)),
    remove: member.sales.unitTypes.remove
      .use(editUnits)
      .handler(({ context, input }) => removeUnitType(serviceContext(context), input)),
  },
  units: {
    preview: member.sales.units.preview
      .use(addUnits)
      .handler(({ context, input }) => previewUnits(serviceContext(context), input)),
    bulkCreate: member.sales.units.bulkCreate
      .use(addUnits)
      .handler(({ context, input }) => bulkCreateUnits(serviceContext(context), input)),
    grid: member.sales.units.grid
      .use(view)
      .handler(({ context, input }) => unitGrid(serviceContext(context), input)),
    list: member.sales.units.list
      .use(view)
      .handler(({ context, input }) => listUnits(serviceContext(context), input)),
    get: member.sales.units.get
      .use(view)
      .handler(({ context, input }) => unitDetail(serviceContext(context), input.id)),
    update: member.sales.units.update
      .use(editUnits)
      .handler(({ context, input }) => updateUnit(serviceContext(context), input)),
    setReleased: member.sales.units.setReleased
      .use(editUnits)
      .handler(({ context, input }) => setReleased(serviceContext(context), input)),
    archive: member.sales.units.archive
      .use(archiveUnits)
      .handler(({ context, input }) => archiveUnit(serviceContext(context), input)),
    restore: member.sales.units.restore
      .use(archiveUnits)
      .handler(({ context, input }) => restoreUnit(serviceContext(context), input)),
    activity: member.sales.units.activity
      .use(view)
      .handler(({ context, input }) => unitActivity(serviceContext(context), input)),
  },
  priceLists: {
    list: member.sales.priceLists.list
      .use(view)
      .handler(({ context, input }) => listPriceLists(serviceContext(context), input)),
    overview: member.sales.priceLists.overview
      .use(view)
      .handler(({ context, input }) => priceOverview(serviceContext(context), input)),
    get: member.sales.priceLists.get
      .use(view)
      .handler(({ context, input }) => priceListDetail(serviceContext(context), input.id)),
    create: member.sales.priceLists.create
      .use(changePrices)
      .handler(({ context, input }) => createPriceList(serviceContext(context), input)),
    update: member.sales.priceLists.update
      .use(changePrices)
      .handler(({ context, input }) => updatePriceList(serviceContext(context), input)),
    remove: member.sales.priceLists.remove
      .use(changePrices)
      .handler(({ context, input }) => removePriceList(serviceContext(context), input)),
    // Approvers are emailed once the transaction committed, so a mail failure never undoes it.
    send: member.sales.priceLists.send.use(changePrices).handler(async ({ context, input }) => {
      const { emails, ...result } = await sendPriceList(serviceContext(context), input)
      await sendAll(context.mailer, emails)
      return result
    }),
  },
  settings: {
    get: member.sales.settings.get
      .use(view)
      .handler(({ context }) => getSalesSettings(serviceContext(context))),
    update: member.sales.settings.update
      .use(changeSettings)
      .use(wholeOrganization)
      .handler(({ context, input }) => updateSalesSettings(serviceContext(context), input)),
  },
  // Payments slice 1 (decision 0042): built in modules/payments, served under `sales`.
  planTemplates: planTemplatesRouter,
  schedules: schedulesRouter,
  home: member.sales.home
    .use(view)
    .handler(({ context, input }) => salesHome(serviceContext(context), input)),
  // Slice 3: the price sheet (decision 0044). Making one needs Sales view; sharing a link, Sales edit.
  priceSheet: {
    get: member.sales.priceSheet.get
      .use(makeSheets)
      .handler(({ context, input }) => getPriceSheet(serviceContext(context), input.projectId)),
    html: member.sales.priceSheet.html
      .use(makeSheets)
      .use(sheetLimit)
      .handler(({ context, input }) => priceSheetPreview(serviceContext(context), input.projectId)),
    pdf: member.sales.priceSheet.pdf
      .use(makeSheets)
      .use(sheetLimit)
      .handler(({ context, input }) => priceSheetPdf(serviceContext(context), input.projectId)),
    createLink: member.sales.priceSheet.createLink
      .use(shareLinks)
      .handler(({ context, input }) => createLink(serviceContext(context), input.projectId)),
    turnOffLink: member.sales.priceSheet.turnOffLink
      .use(shareLinks)
      .handler(({ context, input }) => turnOffLink(serviceContext(context), input.projectId)),
    restoreLink: member.sales.priceSheet.restoreLink
      .use(shareLinks)
      .handler(({ context, input }) => restoreLink(serviceContext(context), input.linkId)),
    combined: member.sales.priceSheet.combined
      .use(makeSheets)
      .handler(({ context, input }) => getCombinedSheet(serviceContext(context), input)),
    combinedPdf: member.sales.priceSheet.combinedPdf
      .use(makeSheets)
      .use(sheetLimit)
      .handler(({ context, input }) => combinedSheetPdf(serviceContext(context), input)),
  },
  reservations: {
    create: member.sales.reservations.create
      .use(reserveUnits)
      .use(reserveLimit)
      .handler(({ context, input }) => reserve(serviceContext(context), input)),
    extend: member.sales.reservations.extend
      .use(changeReservations)
      .handler(({ context, input }) => extendReservation(serviceContext(context), input)),
    release: member.sales.reservations.release
      .use(changeReservations)
      .handler(({ context, input }) => releaseReservation(serviceContext(context), input)),
    undoRelease: member.sales.reservations.undoRelease
      .use(changeReservations)
      .handler(({ context, input }) => undoRelease(serviceContext(context), input)),
  },
  subscriptions: {
    draft: member.sales.subscriptions.draft
      .use(createSubscriptions)
      .handler(({ context, input }) => subscriptionDraft(serviceContext(context), input)),
    // The letter is rendered and emailed after the transaction commits; a failed email keeps the sale.
    create: member.sales.subscriptions.create
      .use(createSubscriptions)
      .use(letterLimit)
      .handler(({ context, input }) =>
        createSubscription(serviceContext(context), input, { mailer: context.mailer }),
      ),
    list: member.sales.subscriptions.list
      .use(seeSubscriptions)
      .handler(({ context, input }) => listSubscriptions(serviceContext(context), input)),
    get: member.sales.subscriptions.get
      .use(seeSubscriptions)
      .handler(({ context, input }) => getSubscription(serviceContext(context), input.id)),
    extendOffer: member.sales.subscriptions.extendOffer
      .use(extendOffers)
      .use(letterLimit)
      .handler(({ context, input }) =>
        extendOffer(serviceContext(context), input, { mailer: context.mailer }),
      ),
    letterLink: member.sales.subscriptions.letterLink
      .use(seeSubscriptions)
      .use(letterLimit)
      .handler(({ context, input }) => letterLink(serviceContext(context), input)),
    emailLetter: member.sales.subscriptions.emailLetter
      .use(sendLetters)
      .use(letterLimit)
      .handler(({ context, input }) => emailLetter(serviceContext(context), input, context.mailer)),
    // Slice 6: one transaction, then the letter is rendered and emailed after commit.
    allocate: member.sales.subscriptions.allocate
      .use(allocateUnits)
      .use(letterLimit)
      .handler(({ context, input }) =>
        allocate(serviceContext(context), input, { mailer: context.mailer }),
      ),
    reissueAllocation: member.sales.subscriptions.reissueAllocation
      .use(reissueAllocations)
      .use(letterLimit)
      .handler(({ context, input }) =>
        reissueAllocation(serviceContext(context), input, { mailer: context.mailer }),
      ),
    // Slice 7: ending a sale. Approvers' emails go after the transaction commits.
    endQuote: member.sales.subscriptions.endQuote
      .use(seeEndQuote)
      .use(endQuoteLimit)
      .handler(({ context, input }) => endQuote(serviceContext(context), input)),
    end: member.sales.subscriptions.end
      .use(endSales)
      .use(endLimit)
      .handler(async ({ context, input }) => {
        const { result, emails } = await endSubscriptionAndRead(serviceContext(context), input)
        await sendAll(context.mailer, emails)
        return result
      }),
    // Slice 8: the sale's audit events (question 2: Sales view, like a unit's Activity).
    activity: member.sales.subscriptions.activity
      .use(seeSubscriptions)
      .use(subscriptionActivityLimit)
      .handler(({ context, input }) => subscriptionActivity(serviceContext(context), input)),
    // Payments slice 2: the subscription's receipts, built in modules/payments (decision 0042).
    ...subscriptionReceiptsRouter,
  },
  // Slice 8: reschedule a payment plan. Approvers' emails go after the transaction commits.
  reschedules: {
    start: member.sales.reschedules.start
      .use(reschedulePlans)
      .use(rescheduleStartLimit)
      .handler(({ context, input }) => startReschedule(serviceContext(context), input)),
    request: member.sales.reschedules.request
      .use(reschedulePlans)
      .use(rescheduleRequestLimit)
      .handler(async ({ context, input }) => {
        const { result, emails } = await requestRescheduleAndRead(serviceContext(context), input)
        await sendAll(context.mailer, emails)
        return result
      }),
    // Sales view or Finance view, checked in the service.
    history: member.sales.reschedules.history
      .use(rescheduleHistoryLimit)
      .handler(({ context, input }) => rescheduleHistory(serviceContext(context), input)),
    requestView: member.sales.reschedules.requestView
      .use(rescheduleRequestViewLimit)
      .handler(({ context, input }) => rescheduleRequestView(serviceContext(context), input)),
  },
  letterTerms: {
    get: member.sales.letterTerms.get
      .use(view)
      .handler(({ context, input }) => getLetterTerms(serviceContext(context), input.projectId)),
    save: member.sales.letterTerms.save
      .use(view)
      .use(editLetterTerms)
      .handler(({ context, input }) => saveLetterTerms(serviceContext(context), input)),
  },
  // Slice 4: the buyer application form (decisions 0046, 0047).
  applications: applicationsRouter,
  applicationForm: applicationFormRouter,
  // Slice 5: import existing sales from a sales register (decision 0048).
  registerImport: registerImportRouter,
  // Slice 6: the signed contract of sale, with versions.
  contracts: {
    list: member.sales.contracts.list
      .use(seeContracts)
      .handler(({ context, input }) => listContracts(serviceContext(context), input)),
    add: member.sales.contracts.add
      .use(uploadContracts)
      .handler(({ context, input }) => addContract(serviceContext(context), input)),
    link: member.sales.contracts.link
      .use(seeContracts)
      .use(contractLinkLimit)
      .handler(({ context, input }) => contractLink(serviceContext(context), input)),
    remove: member.sales.contracts.remove
      .use(removeContracts)
      .handler(({ context, input }) => removeContract(serviceContext(context), input)),
  },
  // Slice 7: Overdue buyers and calls.
  overdue: {
    list: member.sales.overdue.list
      .use(seeOverdue)
      .use(overdueListLimit)
      .handler(({ context, input }) => listOverdue(serviceContext(context), input)),
  },
  calls: {
    log: member.sales.calls.log
      .use(logCalls)
      .use(callLogLimit)
      .handler(({ context, input }) => logCall(serviceContext(context), input)),
    // Sales edit or Compliance edit (NDPA erasure): no single middleware permission fits the pair.
    removeNote: member.sales.calls.removeNote.handler(({ context, input }) =>
      removeCallNote(serviceContext(context), input),
    ),
    history: member.sales.calls.history
      .use(seeCalls)
      .use(historyLimit)
      .handler(({ context, input }) =>
        contactHistory(serviceContext(context), input.subscriptionId),
      ),
  },
  // Payments' words and record (the seam); `finance` gates both (NOT_FOUND without it).
  reminders: {
    preview: member.sales.reminders.preview
      .use(remind)
      .use(reminderPreviewLimit)
      .handler(({ context, input }) =>
        previewManual(serviceContext(context), input.subscriptionIds, context.now()),
      ),
    send: member.sales.reminders.send
      .use(remind)
      .use(letterLimit)
      .handler(({ context, input }) =>
        sendManual(serviceContext(context), context.mailer, input, context.now()),
      ),
  },
}
