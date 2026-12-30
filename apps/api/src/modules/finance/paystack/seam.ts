// What other modules may use of Paystack (Finance slice 11): Payments' documents and reminders
// read a buyer's own account here, and nowhere else in this folder (module-boundaries.test.ts).
export {
  buyerKey,
  type FeatureCheck,
  type PrintableAccount,
  printableVirtualAccount,
  printableVirtualAccounts,
} from './virtual-accounts/printable'
