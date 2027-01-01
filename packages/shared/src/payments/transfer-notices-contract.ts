import { forFeature } from '../common/errors'
import {
  checkPaidTwiceInput,
  listPaidTwiceInput,
  paidTwiceList,
  paidTwiceRow,
  transferProofInput,
  transferProofLink,
} from './paid-twice-schema'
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
// NOT_FOUND. B3b adds the attached file (its own flag, off until uploads are scanned) and the
// Paid twice? checks (on `finance` itself: they're raised whether or not the page is on). B4
// builds the screens on it.

const page = forFeature('finance.payment_page')
const finance = forFeature('finance')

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
  /**
   * finance.view, on `finance.payment_page` (files held stay downloadable with
   * `finance.transfer_proof` off). A 60-second download of the buyer's bank receipt, audited each time;
   * never shown inside the app. NOT_FOUND when the notice has none, or once it is deleted.
   */
  transferProof: page.input(transferProofInput).output(transferProofLink),
  /** finance.view. Open oldest first; checked newest checked first. */
  paidTwiceChecks: finance.input(listPaidTwiceInput).output(paidTwiceList),
  /** finance.create. What Finance found; changes no money. CONFLICT `already_checked`. */
  checkPaidTwice: finance.input(checkPaidTwiceInput).output(paidTwiceRow),
}
