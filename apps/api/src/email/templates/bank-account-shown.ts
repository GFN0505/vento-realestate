import { type RenderedEmail, renderEmail } from './layout'

/**
 * To the owners whose companies include the account's when a bank account buyers are told to pay
 * into is added, changed in a field buyers see, or starts showing on letters (three ways to get
 * paid, B1): new letters, statements and reminders print it, so a wrong or planted account sends
 * buyers' money away. The account appears as its bank and last four digits only.
 */
export function bankAccountShownEmail(p: {
  byName: string
  /** "Wema Bank ··6789". */
  account: string
  companyName: string
  organizationName: string
  verb: 'added' | 'changed' | 'shown'
  /** "Account name: Collections → Victoria Gardens Dev. Ltd" (changed only). */
  lines: readonly string[]
  at: string
  on: string
  url: string
}): RenderedEmail {
  const did = {
    added: `added ${p.account}, shown on letters, for ${p.companyName}`,
    changed: `changed ${p.account}, shown on letters, for ${p.companyName}`,
    shown: `started showing ${p.account} on letters for ${p.companyName}`,
  }[p.verb]
  const subject = `${p.organizationName}: bank details buyers see changed for ${p.companyName}`
  return renderEmail(subject, 'Bank details buyers see changed', [
    { kind: 'p', text: `${p.byName} ${did} at ${p.at} on ${p.on}.` },
    ...p.lines.map((text) => ({ kind: 'p' as const, text })),
    {
      kind: 'p',
      text: 'New letters, statements and reminders tell buyers to pay into it.',
    },
    { kind: 'button', label: 'Review bank accounts', url: p.url },
    {
      kind: 'small',
      text: `You're getting this because you're an owner of ${p.organizationName}. If you didn't expect this change, check the account before buyers pay into it.`,
    },
  ])
}
