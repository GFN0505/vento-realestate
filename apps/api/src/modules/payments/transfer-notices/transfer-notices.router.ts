import { requirePermission } from '@/access/middleware'
import { serviceContext } from '@/access/service-context'
import { sendAll } from '@/email/mailer'
import { member } from '@/orpc'
import { checkPaidTwice } from '../paid-twice/check'
import { listPaidTwice } from '../paid-twice/read'
import { closeTransferNotice } from './close'
import { transferProof } from './proof-download'
import { listTransferNotices, transferNoticeItem } from './read'

// Three ways to get paid B3a (plan §7): transfer notices, on `finance.payment_page` (the member
// gate answers NOT_FOUND without it, before any permission).
const see = requirePermission('finance', 'view', 'see transfers to check')
const record = requirePermission('finance', 'create', 'mark a transfer not in the bank')
const download = requirePermission('finance', 'view', "download buyers' bank receipts")
const seeTwice = requirePermission('finance', 'view', 'see payments that may be paid twice')
const checkTwice = requirePermission('finance', 'create', 'check payments that may be paid twice')

export const transferNoticesRouter = {
  transferNotices: member.payments.transferNotices
    .use(see)
    .handler(({ context, input }) => listTransferNotices(serviceContext(context), input)),
  transferNotice: member.payments.transferNotice
    .use(see)
    .handler(({ context, input }) => transferNoticeItem(serviceContext(context), input.id)),
  closeTransferNotice: member.payments.closeTransferNotice
    .use(record)
    .handler(async ({ context, input }) => {
      const out = await closeTransferNotice(serviceContext(context), input)
      await sendAll(context.mailer, out.emails)
      return out.item
    }),
  // B3b: the attached bank receipt (`finance.payment_page`: files already held stay downloadable
  // with `finance.transfer_proof` off, decision 6) and Paid twice? (`finance`).
  transferProof: member.payments.transferProof
    .use(download)
    .handler(({ context, input }) => transferProof(serviceContext(context), input.id)),
  paidTwiceChecks: member.payments.paidTwiceChecks
    .use(seeTwice)
    .handler(({ context, input }) => listPaidTwice(serviceContext(context), input)),
  checkPaidTwice: member.payments.checkPaidTwice
    .use(checkTwice)
    .handler(({ context, input }) => checkPaidTwice(serviceContext(context), input)),
}
