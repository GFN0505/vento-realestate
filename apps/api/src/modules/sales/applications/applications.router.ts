import { requirePermission, userRateLimit } from '@/access/middleware'
import { serviceContext } from '@/access/service-context'
import { member } from '@/orpc'
import { acceptApplication } from './accept'
import { blankCompanyPdf, blankProjectPdf } from './blank-pdf'
import { declineApplication } from './decline'
import { applicationsForBuyer } from './for-buyer'
import { getApplicationForm, saveApplicationForm } from './form-options.service'
import { previewApplicationForm } from './preview'
import { applicationsToReviewCount, getApplication, listApplications } from './review-read'
import { applicationScanLink } from './scan-link'
import { resendApplication, sendApplication, withdrawApplication } from './send.service'

// Sales slice 4 (plan §5–§6). `member.sales.applications*` carries the `sales.applications`
// feature gate (NOT_FOUND when it's off), then each procedure checks its permission. Scope
// (company and project limits) is the services'.
const sendForms = requirePermission('sales', 'create', 'send application forms')
const seeApplications = requirePermission('sales', 'view', 'see applications')
const declineApplications = requirePermission('sales', 'edit', 'decline applications')
// Accept also needs Compliance edit, checked by the service (FORBIDDEN `compliance_needed`).
const acceptApplications = requirePermission('sales', 'create', 'accept applications')
const openScans = requirePermission('compliance', 'edit', 'open ID scans')
const seeForm = requirePermission('sales', 'view', 'see the application form')
// Reads and writes agree (review): changing the form needs seeing it first, then Documents edit.
// Preview and the PDF of the saved form are reads; of a draft, the services ask for Documents edit.
const changeForm = requirePermission('documents', 'edit', 'change the application form')
// Links are single use and capped per organization; this stops a script from minting them.
const sendLimit = userRateLimit('sales.applications.send', 30)
// Drawing a PDF or a preview is heavy: a cap per person, as the price sheet's and branding's.
const pdfLimit = userRateLimit('sales.applications.pdf', 30)
const previewLimit = userRateLimit('sales.applications.preview', 60)
// Accept writes a buyer, KYC and kept files; a scan link opens someone's ID. Per person, per
// minute (the limiter's window): far above a reviewer's pace, well below a script's.
const acceptLimit = userRateLimit('sales.applications.accept', 20)
const scanLimit = userRateLimit('sales.applications.scan', 30)

export const applicationsRouter = {
  send: member.sales.applications.send
    .use(sendForms)
    .use(sendLimit)
    .handler(({ context, input }) => sendApplication(serviceContext(context), input)),
  resend: member.sales.applications.resend
    .use(sendForms)
    .use(sendLimit)
    .handler(({ context, input }) => resendApplication(serviceContext(context), input.id)),
  withdraw: member.sales.applications.withdraw
    .use(sendForms)
    .handler(({ context, input }) => withdrawApplication(serviceContext(context), input.id)),
  list: member.sales.applications.list
    .use(seeApplications)
    .handler(({ context, input }) => listApplications(serviceContext(context), input)),
  toReviewCount: member.sales.applications.toReviewCount
    .use(seeApplications)
    .handler(({ context, input }) => applicationsToReviewCount(serviceContext(context), input)),
  get: member.sales.applications.get
    .use(seeApplications)
    .handler(({ context, input }) => getApplication(serviceContext(context), input.id)),
  decline: member.sales.applications.decline
    .use(declineApplications)
    .handler(({ context, input }) => declineApplication(serviceContext(context), input)),
  accept: member.sales.applications.accept
    .use(acceptApplications)
    .use(acceptLimit)
    .handler(({ context, input }) => acceptApplication(serviceContext(context), input)),
  scanLink: member.sales.applications.scanLink
    .use(seeApplications)
    .use(openScans)
    .use(scanLimit)
    .handler(({ context, input }) => applicationScanLink(serviceContext(context), input)),
  forBuyer: member.sales.applications.forBuyer
    .use(seeApplications)
    .handler(({ context, input }) =>
      applicationsForBuyer(serviceContext(context), input.contactId),
    ),
  blankPdf: member.sales.applications.blankPdf
    .use(sendForms)
    .use(pdfLimit)
    .handler(({ context, input }) => blankProjectPdf(serviceContext(context), input.projectId)),
}

export const applicationFormRouter = {
  get: member.sales.applicationForm.get
    .use(seeForm)
    .handler(({ context, input }) => getApplicationForm(serviceContext(context), input.entityId)),
  save: member.sales.applicationForm.save
    .use(seeForm)
    .use(changeForm)
    .handler(({ context, input }) => saveApplicationForm(serviceContext(context), input)),
  preview: member.sales.applicationForm.preview
    .use(seeForm)
    .use(previewLimit)
    .handler(({ context, input }) => previewApplicationForm(serviceContext(context), input)),
  pdf: member.sales.applicationForm.pdf
    .use(seeForm)
    .use(pdfLimit)
    .handler(({ context, input }) => blankCompanyPdf(serviceContext(context), input)),
}
