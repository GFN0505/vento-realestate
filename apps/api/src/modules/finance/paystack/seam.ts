// What other modules may use of Paystack (Finance slice 11): Payments' documents and reminders
// read a buyer's own account here, and nowhere else in this folder (module-boundaries.test.ts).
// Finance slice 12 PR 2: and a sale's card payment link (decision 0090).
export { payLinkOf, payLinksFor } from './money/pay-links'
export {
  buyerKey,
  type FeatureCheck,
  type PrintableAccount,
  printableVirtualAccount,
  printableVirtualAccounts,
} from './virtual-accounts/printable'
