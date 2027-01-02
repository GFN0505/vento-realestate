import { type RenderedEmail, renderEmail } from './layout'

/** `stopped`: the company's last account in that currency came off letters (security M2). */
type Verb = 'added' | 'changed' | 'shown' | 'restored' | 'stopped'

/** "Aisha Bello added Wema Bank ··6789, shown on letters, for Victoria Gardens Dev. Ltd". */
function didWords(verb: Verb, account: string, company: string): string {
  return {
    added: `added ${account}, shown on letters, for ${company}`,
    changed: `changed ${account}, shown on letters, for ${company}`,
    shown: `started showing ${account} on letters for ${company}`,
    restored: `restored ${account} to letters for ${company}`,
    stopped: `stopped showing ${account} on letters for ${company}`,
  }[verb]
}

/** "asked to add Wema Bank ··6789 to letters for …" (B7: waiting for the Owner). */
function askedWords(verb: Verb, account: string, company: string): string {
  return {
    added: `asked to add ${account} to letters for ${company}`,
    changed: `asked to change ${account}, shown on letters, for ${company}`,
    shown: `asked to show ${account} on letters for ${company}`,
    restored: `asked to restore ${account} to letters for ${company}`,
    stopped: `stopped showing ${account} on letters for ${company}`,
  }[verb]
}

const names = (list: readonly string[]) =>
  list.length <= 1 ? (list[0] ?? '') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`

/**
 * To the owners whose companies include the account's when a bank account buyers are told to pay
 * into is added, changed in a field buyers see, or starts showing on letters (three ways to get
 * paid, B1). Since B7 (decision 0098) such a change waits for the Owner: `waiting` tells the
 * owners the approval email doesn't reach that it was asked (buyers see nothing new yet), and
 * `approved` that it now shows. The account appears as its bank and last four digits only.
 */
export function bankAccountShownEmail(p: {
  byName: string
  /** "Wema Bank ··6789". */
  account: string
  companyName: string
  organizationName: string
  verb: Verb
  stage: 'done' | 'waiting' | 'approved'
  /** Who approved it (`approved` only). */
  approvedBy: readonly string[]
  /** "Account name: Collections → Victoria Gardens Dev. Ltd" (changed, or shown again changed). */
  lines: readonly string[]
  at: string
  on: string
  url: string
}): RenderedEmail {
  const lines = p.lines.map((text) => ({ kind: 'p' as const, text }))
  const footer = {
    kind: 'small' as const,
    text: `You're getting this because you're an owner of ${p.organizationName}. If you didn't expect this change, check the account before buyers pay into it.`,
  }
  if (p.stage === 'waiting') {
    return renderEmail(
      `${p.organizationName}: bank details buyers see are waiting for approval for ${p.companyName}`,
      'Bank details waiting for approval',
      [
        {
          kind: 'p',
          text: `${p.byName} ${askedWords(p.verb, p.account, p.companyName)} at ${p.at} on ${p.on}.`,
        },
        ...lines,
        {
          kind: 'p',
          text: "Buyers keep seeing the current details until it's approved.",
        },
        { kind: 'button', label: 'See the request', url: p.url },
        footer,
      ],
    )
  }
  if (p.verb === 'stopped') {
    return renderEmail(
      `${p.organizationName}: buyers of ${p.companyName} see no bank account now`,
      'No bank account on letters',
      [
        {
          kind: 'p',
          text: `${p.byName} ${didWords(p.verb, p.account, p.companyName)} at ${p.at} on ${p.on}.`,
        },
        {
          kind: 'p',
          text: 'It was the last one in its currency: new letters, statements and reminders now say payment details will follow from your finance team.',
        },
        { kind: 'button', label: 'Review bank accounts', url: p.url },
        footer,
      ],
    )
  }
  const who =
    p.stage === 'approved'
      ? `${names(p.approvedBy)} approved it: ${p.byName} ${didWords(p.verb, p.account, p.companyName)}`
      : `${p.byName} ${didWords(p.verb, p.account, p.companyName)}`
  return renderEmail(
    `${p.organizationName}: bank details buyers see changed for ${p.companyName}`,
    'Bank details buyers see changed',
    [
      { kind: 'p', text: `${who} at ${p.at} on ${p.on}.` },
      ...lines,
      {
        kind: 'p',
        text: 'New letters, statements and reminders tell buyers to pay into it.',
      },
      { kind: 'button', label: 'Review bank accounts', url: p.url },
      footer,
    ],
  )
}
