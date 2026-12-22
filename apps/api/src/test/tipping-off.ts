import { HOLD_REASON_LABELS, RECEIPT_STATUS_LABELS, REVERSAL_REASON_LABELS } from '@vento/shared'

// Words that would tell a buyer a payment is under AML review (tipping-off: Money Laundering
// (Prevention and Prohibition) Act 2022). Built from the catalogs staff see, so a new hold reason
// or label is covered as soon as it exists, plus the words around a review. Nothing a buyer
// receives (PDF text, its metadata, file names, email subject, text and HTML) may match any.

const literal = (words: string) => new RegExp(words.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i')

export const TIPPING_OFF: readonly RegExp[] = [
  literal(RECEIPT_STATUS_LABELS.held),
  ...Object.values(HOLD_REASON_LABELS).map(literal),
  literal(REVERSAL_REASON_LABELS.aml_review),
  /\bAML\b/i,
  /held for/i,
  /\bheld\b/i,
  /\bhold\b/i,
  /review/i,
  /money laundering/i,
  /suspicious/i,
  /compliance/i,
  /\bNFIU\b/i,
  /\bSCUML\b/i,
  /flag/i,
  /\bKYC\b/i,
  /source of funds/i,
  /investigat/i,
  /structur/i,
  /\bPEP\b/i,
  /sanction/i,
  /frozen|freeze/i,
]

/** The patterns `text` matches (empty when it says nothing it mustn't). */
export function tippingOffIn(text: string): string[] {
  return TIPPING_OFF.filter((w) => w.test(text)).map(String)
}
