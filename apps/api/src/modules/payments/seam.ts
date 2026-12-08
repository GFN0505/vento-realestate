// The payments side of the Sales–payments seam (decision 0042): the only file in modules/payments
// that modules/sales may import. Slice 1 PR 1 offers the templates and the plan a sale must use;
// Sales slice 3 adds the schedule, the money read and payment instructions here.
export { type SaleChoices, saleScheduleInput, templateForSale } from './plan-for-sale'
export { offeredOnProject, offeredPlansReadOnly } from './plans-read'
