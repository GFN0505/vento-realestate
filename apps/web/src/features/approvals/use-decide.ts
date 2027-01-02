import { ORPCError } from '@orpc/client'
import { type QueryClient, useMutation, useQueryClient } from '@tanstack/react-query'
import type { ApprovalActionKey, DecideInput, ListApprovalsOutput } from '@vento/shared'
import { apiErrorMessage, OFFLINE_SAVE_ERROR, toastApiError } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { errorReason } from '@vento/ui/lib/error-data'
import { toast } from 'sonner'
import { meQuery } from '@/features/account/api'
import { restartPaystackPolling } from '@/features/integrations/paystack/paystack-queries'
import { client, orpc } from '@/lib/orpc'
import { BOQ_CHANGE } from './boq-import-rows'

/** Spelt out (not the procurement chunk's constant), so the inbox doesn't load purchasing code. */
const PO_APPROVE = 'projects.po.approve'
/** Spelt out for the same reason: Sales' constant lives in its lazy queries module. */
const PRICE_LIST_APPROVE = 'sales.price_list.approve'
const RECEIPT_REVERSE = 'finance.receipt.reverse'
const SUBSCRIPTION_END = 'sales.subscription.end'
const SCHEDULE_RESCHEDULE: ApprovalActionKey = 'sales.schedule.reschedule'
const OPENINGS_POST: ApprovalActionKey = 'finance.opening_balances.post'
const JOURNAL_POST: ApprovalActionKey = 'finance.journal.post'
const PERIOD_REOPEN: ApprovalActionKey = 'finance.period.reopen'
const BILL_APPROVE: ApprovalActionKey = 'finance.bill.approve'
const BILL_VOID: ApprovalActionKey = 'finance.bill.void'
const PAYMENT_REVERSE: ApprovalActionKey = 'finance.bill_payment.reverse'
const REMITTANCE_REVERSE: ApprovalActionKey = 'finance.wht_remittance.reverse'
const PAYSTACK_CONNECT: ApprovalActionKey = 'finance.paystack.connect'
const BANK_ACCOUNT_SHOW: ApprovalActionKey = 'finance.bank_account.show'

/** Someone else decided first, it expired, or the record changed: move on to the next. */
const MOVED_ON = new Set(['approval_decided', 'approval_expired', 'approval_stale'])

/**
 * After a decision or a cancel: every tab, every open request and the top bar's count (`me`).
 */
export function refreshApprovals(queryClient: QueryClient) {
  void queryClient.invalidateQueries({ queryKey: orpc.approvals.key() })
  void queryClient.invalidateQueries({ queryKey: meQuery().queryKey })
}

/**
 * Records that show "Waiting for approval" (the role page, Team, a parcel's encumbrances): an
 * approval can change them, a cancel or reject clears their status. A BoQ change (decision 0038)
 * also moves the project's BoQ, budget, import history, its figures and the rates page, and a PO
 * decision its purchases; only those actions refresh them, not every project read (review 12).
 */
export function refreshRecords(queryClient: QueryClient, actionKey?: string) {
  const keys = [orpc.roles.key(), orpc.team.key(), orpc.land.key()]
  if (actionKey === BOQ_CHANGE) {
    keys.push(
      orpc.projects.boq.key(),
      orpc.projects.budget.key(),
      orpc.projects.boqImport.key(),
      orpc.projects.materials.key(),
      orpc.projects.get.key(),
      orpc.projects.activity.key(),
      orpc.projects.list.key(),
      orpc.projects.home.key(),
    )
  }
  if (actionKey === PO_APPROVE) {
    // An approval issues the PO: its page, the project's Purchases and committed cost, Home,
    // the vendor's open POs and the rates it adds; a rejection sends it back to draft.
    keys.push(
      orpc.projects.po.key(),
      orpc.projects.requests.key(),
      orpc.projects.get.key(),
      orpc.projects.budget.key(),
      orpc.projects.home.key(),
      orpc.projects.vendors.key(),
      orpc.projects.materials.key(),
      orpc.projects.rates.key(),
      orpc.projects.boq.key(),
      orpc.projects.activity.key(),
    )
  }
  // A price list's decision (Sales slice 1): its lists, the grid's prices and Home's values.
  if (actionKey === PRICE_LIST_APPROVE) keys.push(orpc.sales.key())
  // A receipt's reversal (payments slice 2), decided or cancelled: the receipt, the lists and
  // the subscription's money.
  if (actionKey === RECEIPT_REVERSE) {
    keys.push(orpc.finance.key(), orpc.sales.subscriptions.key())
  }
  // Ending a sale (Sales slice 7), approved or cancelled: the sale, its unit, the lists, Home and
  // the refund Finance now pays.
  if (actionKey === SUBSCRIPTION_END) keys.push(orpc.sales.key(), orpc.finance.key())
  // A new schedule (Sales slice 8), approved, rejected or cancelled: the sale's rows, its banner
  // and ⋯, Overdue buyers, Home and Finance's figures.
  if (actionKey === SCHEDULE_RESCHEDULE) keys.push(orpc.sales.key(), orpc.finance.key())
  // Opening balances (Finance slice 3), approved, rejected or cancelled: the round, the books'
  // state and catch-up, and the setup checklist.
  if (actionKey === OPENINGS_POST) keys.push(orpc.accounting.key(), orpc.checklist.key())
  // A manual journal (Finance slice 5), posted, reversed, sent back or cancelled: the draft, the
  // Drafts and Waiting chips, Journals and the entry.
  if (actionKey === JOURNAL_POST) keys.push(orpc.accounting.key())
  // Reopening a month (Finance slice 6), approved or cancelled: the lock, its history and every
  // ledger view that says what's locked.
  if (actionKey === PERIOD_REOPEN) keys.push(orpc.accounting.key())
  // A vendor bill (Finance slice 8), approved, rejected, expired or cancelled: the bill, Bills,
  // You owe, its journal entry and the PO's Billed.
  // Its void (decision 0082) the same: approved, the bill is void and its mirror posted.
  if (actionKey === BILL_APPROVE || actionKey === BILL_VOID) {
    keys.push(orpc.finance.key(), orpc.accounting.key(), orpc.projects.po.key())
  }
  // A bill payment's reversal (decision 0084): approved, the bill is back to what's left, the
  // mirror posted, Spent and You owe move.
  if (actionKey === PAYMENT_REVERSE) keys.push(orpc.finance.key(), orpc.accounting.key())
  // A WHT remittance's reversal (decision 0086): approved, Taxes shows it reversed with its credit
  // notes cancelled and the WHT to remit again, the mirror posted; the overview and Home move.
  if (actionKey === REMITTANCE_REVERSE) keys.push(orpc.finance.key(), orpc.accounting.key())
  // Connecting Paystack or changing where it settles (Finance slice 11), decided or cancelled: the
  // company's card, the setup checklist, and Bank accounts with the new gateway and its ledger
  // account.
  if (actionKey === PAYSTACK_CONNECT) {
    // Buyers start getting accounts: the cards and the panel poll afresh.
    restartPaystackPolling()
    keys.push(orpc.paystack.key(), orpc.checklist.key(), orpc.finance.key(), orpc.accounting.key())
  }
  // The bank details buyers see (B7), decided or cancelled: Bank accounts' rows and their waiting
  // line, and anything that prints the accounts (a sale's payment details).
  if (actionKey === BANK_ACCOUNT_SHOW) keys.push(orpc.finance.key(), orpc.sales.key())
  for (const queryKey of keys) void queryClient.invalidateQueries({ queryKey })
}

/** Takes a decided request out of every cached Waiting for me page, so the list moves at once. */
function dropFromWaiting(queryClient: QueryClient, id: string) {
  queryClient.setQueriesData<ListApprovalsOutput>(
    { queryKey: orpc.approvals.list.key({ input: { tab: 'waiting' } }) },
    (data) => {
      if (!data?.items.some((r) => r.id === id)) return data
      return {
        ...data,
        items: data.items.filter((r) => r.id !== id),
        total: Math.max(0, data.total - 1),
        waitingCount: Math.max(0, data.waitingCount - 1),
      }
    },
  )
}

/**
 * What Approve says. A reschedule that ran says what reached the buyer, in the server's words
 * after the commit ("New schedule approved · emailed to Tunde", Sales slice 8 plan §6), and
 * opening balances what started ("Books started for Victoria Gardens Dev. Ltd · posting 214
 * records since 1 Dec 2026", Finance slice 3 plan §8); every other approval says "Approved" over
 * the request's title.
 */
// The action's own notice once it ran ("JE-0231 posted for Victoria Gardens Dev. Ltd").
const NOTICE_WHEN_RAN = new Set<string>([
  SCHEDULE_RESCHEDULE,
  OPENINGS_POST,
  JOURNAL_POST,
  PERIOD_REOPEN,
  BILL_APPROVE,
  BILL_VOID,
  PAYMENT_REVERSE,
  REMITTANCE_REVERSE,
  PAYSTACK_CONNECT,
])

export function approvedToast(
  words: { title: string; actionKey: string },
  out: { notice: string; ran: boolean },
): { title: string; description: string | undefined } {
  if (NOTICE_WHEN_RAN.has(words.actionKey) && out.ran) {
    return { title: out.notice, description: undefined }
  }
  return { title: 'Approved', description: words.title }
}

/**
 * Approve or reject the current step (spec flows). Success: the server's toast ("PO-2291
 * approved"), the row leaves Waiting for me and `onDone` opens the next. A lost race or an
 * expired request says what happened ("Aisha Bello approved this a moment ago.") and moves on
 * too. Offline nothing is sent or queued; the buttons say why they're off.
 */
export function useDecide(
  onDone: () => void,
  words: { title: string; makerName: string; actionKey: string },
) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: DecideInput) => {
      if (!connection.isOnline()) return Promise.reject(new Error(OFFLINE_SAVE_ERROR))
      return client.approvals.decide(input)
    },
    onSuccess: (out, input) => {
      // Short, past tense (ux-writing); the request names itself underneath.
      if (input.decision === 'approve') {
        const toastWords = approvedToast(words, out)
        toast.success(toastWords.title, { description: toastWords.description })
      } else toast.success('Rejected', { description: `${words.makerName} will see your comment` })
      dropFromWaiting(queryClient, input.requestId)
      refreshApprovals(queryClient)
      // Every decision moves the record on: it ran, it ended, or it now waits for the next step.
      refreshRecords(queryClient, words.actionKey)
      onDone()
    },
    onError: (error, input) => {
      const reason = errorReason(error)
      if (reason && MOVED_ON.has(reason)) {
        toast(apiErrorMessage(error))
        dropFromWaiting(queryClient, input.requestId)
        refreshApprovals(queryClient)
        // Whoever decided first (or the expiry) changed the record too.
        refreshRecords(queryClient, words.actionKey)
        onDone()
        return
      }
      if (
        error instanceof ORPCError &&
        (error.code === 'FORBIDDEN' || error.code === 'NOT_FOUND')
      ) {
        // Their access changed, or it isn't theirs to decide any more: show what's true now.
        refreshApprovals(queryClient)
      }
      if (error instanceof Error && error.message === OFFLINE_SAVE_ERROR) {
        toast.error(OFFLINE_SAVE_ERROR)
        return
      }
      toastApiError(error)
    },
  })
}
