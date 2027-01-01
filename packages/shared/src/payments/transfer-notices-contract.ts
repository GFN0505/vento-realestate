import { forFeature } from '../common/errors'
import {
  closeTransferNoticeInput,
  listTransferNoticesInput,
  transferNoticeById,
  transferNoticeItem,
  transferNoticeList,
} from './transfer-notices-schema'

// Three ways to get paid B3a (plan §7 "Customer procedures"): the notices buyers send from the
// payment page, on `finance.payment_page`. Company scope applies; a member limited to projects
// sees none (company money isn't any project's). Another organization's or company's id is
// NOT_FOUND. B3b adds `transferProof` and `checkPaidTwice` here; B4 builds the screens on it.

const page = forFeature('finance.payment_page')

export const paymentsContract = {
  /** finance.view. Waiting oldest first; received and not seen newest closed first. */
  transferNotices: page.input(listTransferNoticesInput).output(transferNoticeList),
  /** finance.view. The notice with the bank details the page showed. */
  transferNotice: page.input(transferNoticeById).output(transferNoticeItem),
  /**
   * finance.create. "Not in the bank", with a reason; emails the buyer after commit. CONFLICT
   * `already_closed`.
   */
  closeTransferNotice: page.input(closeTransferNoticeInput).output(transferNoticeItem),
}
