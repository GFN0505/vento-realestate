/**
 * Words that would tell a buyer a payment is under AML review (tipping-off: Money Laundering
 * (Prevention and Prohibition) Act 2022). Nothing a buyer receives may match any of them.
 */
export const TIPPING_OFF: readonly RegExp[] = [
  /\bAML\b/i,
  /held for/i,
  /review/i,
  /money laundering/i,
  /suspicious/i,
  /compliance/i,
  /\bNFIU\b/i,
  /\bSCUML\b/i,
  /\bhold\b/i,
]
