// The payments side of the Sales–payments seam (decision 0042): the only file in modules/payments
// that modules/sales may import. Slice 1 PR 1 offers the templates and the plan a sale must use;
// Sales slice 3 adds the schedule, the money read and payment instructions; Sales slice 5 the
// imported sale's schedule and its opening position (payments slice 3, decision 0048); Sales slice
// 6 the cleared % paid and overdue as SQL, for readiness to allocate (decision 0049); Sales slice 7
// ageing as SQL (overdue facts, buckets and totals) for Overdue buyers and Home, manual reminders
// for Send reminder, and the refund quote and refund due for ending a sale (payments slice 5);
// Sales slice 8 the reschedule's facts and rows (payments slice 6); Finance slice 1 the due-this-week
// facts and next due date beside ageing, for Buyers who owe (Sales may use them alike).
export {
  activeDueSoonFactsSql,
  activeOverdueFactsSql,
  bucketSql,
  nairaFirst,
  type OverdueTotals,
  type OverdueTotalsRow,
  overdueDaysSql,
  overdueFactsSql,
  overdueTotals,
  toOverdueTotals,
} from './ageing'
export {
  clearedPaidAtLeastSql,
  depositPaidSql,
  instalmentStatusSql,
  nextDueSql,
  overdueSql,
  paidAtLeastSql,
  receivedOnSql,
  scheduleOf,
  subscriptionMoney,
  subscriptionOverdueSql,
} from './money-read'
export {
  createImportedSchedule,
  importOpeningPositions,
  type OpeningRow,
  type OpeningTotals,
  undoOpeningPositions,
} from './opening-positions'
export { type PaymentInstructions, paymentInstructions } from './payment-instructions'
export { type SaleChoices, saleScheduleInput, templateForSale } from './plan-for-sale'
export { offeredOnProject, offeredPlansReadOnly } from './plans-read'
// Sales slice 7: the refund an ending would owe (shown, then frozen into the request), and the
// refund due recorded inside the ending's transaction (payments slice 5, decision 0051).
export { type KeptOverride, type RefundSale, refundQuoteFor } from './refunds/quote'
export { type RefundDueSale, recordRefundDue } from './refunds/record-due'
// Sales slice 7: Send reminder, in payments' words and record (payments slice 4).
export { previewManual, sendManual } from './reminders/manual'
// Sales slice 8: reschedule a payment plan (payments slice 6, decisions 0053 and 0054). Sales'
// request reads the facts under its lock; the approval's execute writes the rows and moves.
export {
  applyRescheduleRows,
  type RescheduleApplied,
  type RescheduleApply,
} from './reschedule/apply-rows'
export {
  type RescheduleFactLine,
  type RescheduleFacts,
  type RescheduleMove,
  rescheduleFacts,
} from './reschedule/facts'
export {
  checkedSchedule,
  createSchedule,
  moveDepositDate,
  onSubscriptionEnded,
  planSchedule,
  type ScheduleSubscription,
  type SeamCtx,
  voidSchedule,
} from './schedules'
// Sales slice 8, PR 4: once a reschedule is approved, the buyer is emailed the new schedule with
// their statement (a system send, outside the buyer's 3 a day).
export {
  emailStatementAsSystem,
  type SystemSendOutcome,
  type SystemSendSale,
} from './statement/system-send'
