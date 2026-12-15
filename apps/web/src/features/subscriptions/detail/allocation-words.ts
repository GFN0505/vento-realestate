import {
  ALLOCATION_LETTER_VERSIONS_MAX,
  type AllocateOutput,
  Decimal,
  dueDateText,
  moneyText,
  possessive,
  type SubscriptionDetail,
} from '@vento/shared'

/* Allocation's words on a subscription (Sales slice 6 plan §6). */

type Sale = Pick<SubscriptionDetail, 'unit' | 'buyer' | 'money' | 'allocation'>

/** "Allocated 15 Dec 2026": the header's chip once the unit is the buyer's. */
export function allocatedChip(a: SubscriptionDetail['allocation']): string | null {
  return a.state === 'allocated' && a.allocatedOn ? `Allocated ${dueDateText(a.allocatedOn)}` : null
}

/** "Allocate A-14 to Adaeze Okonkwo?" */
export const confirmTitle = (s: Sale) => `Allocate ${s.unit.number} to ${s.buyer.name}?`

/** "Allocate A-14": the confirm's button repeats the action. */
export const confirmLabel = (s: Sale) => `Allocate ${s.unit.number}`

/**
 * "Adaeze Okonkwo has paid 52% (₦46,450,000.00 of ₦89,250,000.00). This issues an allocation
 * letter and marks A-14 allocated. It can't be undone: only ending the sale withdraws it and voids
 * the letter." Paid is cleared money (held AML cash left out), as the threshold reads it.
 */
export function confirmBody(s: Sale): string {
  const m = s.money
  const cleared = new Decimal(m.received).minus(m.held)
  const paid = `${moneyText(cleared.toFixed(2), m.currency)} of ${moneyText(m.contractTotal, m.currency)}`
  return `${s.buyer.name} has paid ${s.allocation.clearedPercentPaid}% (${paid}). This issues an allocation letter and marks ${s.unit.number} allocated. It can't be undone: only ending the sale withdraws it and voids the letter.`
}

/** "₦6,000,000.00 is held for AML review and isn't counted." Null when nothing is held. */
export function heldLine(m: SubscriptionDetail['money']): string | null {
  return new Decimal(m.held).greaterThan(0)
    ? `${moneyText(m.held, m.currency)} is held for AML review and isn't counted.`
    : null
}

export type AllocateToast = { text: string; tone: 'success' | 'error'; share: boolean }

/** "Adaeze Okonkwo has no email on file, so share the letter." */
const noEmail = (buyerName: string) => `${buyerName} has no email on file, so share the letter.`

/**
 * The toast after Issue allocation letter: emailed, not asked to, asked but the buyer has no
 * email (`skipped` with the switch on), or the email failed.
 */
export function allocatedToast(
  s: Sale,
  letter: AllocateOutput['letter'],
  emailAsked: boolean,
): AllocateToast {
  switch (letter.emailed) {
    case 'sent':
      return {
        text: `Allocation letter ${letter.number} emailed to ${s.buyer.name}`,
        tone: 'success',
        share: false,
      }
    case 'skipped': {
      const done = `${s.unit.number} allocated · ${letter.number}`
      const text = emailAsked ? `${done}. ${noEmail(s.buyer.name)}` : done
      return { text, tone: 'success', share: true }
    }
    case 'failed':
      return {
        text: `${s.unit.number} allocated. The letter wasn't emailed. Share it or try again.`,
        tone: 'error',
        share: true,
      }
  }
}

/** "Allocation letter reissued · AL-0031 v2", and what happened to its email. */
export function reissuedToast(
  letter: AllocateOutput['letter'],
  buyerName: string,
  emailAsked: boolean,
): AllocateToast {
  const text = `Allocation letter reissued · ${letter.number} v${letter.version}`
  if (letter.emailed === 'skipped' && emailAsked) {
    return { text: `${text}. ${noEmail(buyerName)}`, tone: 'success', share: true }
  }
  if (letter.emailed === 'failed') {
    return {
      text: `${text}. It wasn't emailed. Share it or try again.`,
      tone: 'error',
      share: true,
    }
  }
  return { text, tone: 'success', share: letter.emailed === 'skipped' }
}

/** "Allocated on 12 Mar 2025 · recorded from your sales register · no letter". */
export function importedLine(a: SubscriptionDetail['allocation']): string {
  const on = a.allocatedOn ? ` on ${dueDateText(a.allocatedOn)}` : ''
  return `Allocated${on} · recorded from your sales register · no letter`
}

/** The newest version's number (the list is newest first, but never trusted to be). */
export function latestVersion(letters: readonly { version: number }[]): number {
  return letters.reduce((top, l) => Math.max(top, l.version), 0)
}

/** Reissue is refused at the cap; the card says so instead of offering it. */
export const atVersionCap = (latestVersion: number) =>
  latestVersion >= ALLOCATION_LETTER_VERSIONS_MAX

export const VERSION_CAP_LINE = `This letter has ${ALLOCATION_LETTER_VERSIONS_MAX} versions, the most it can have, so it can't be reissued again.`

/** The reissue confirm's explanation, with how many versions a letter may have. */
export function reissueBody(projectName: string, current: number): string {
  const next = current + 1
  const last =
    next === ALLOCATION_LETTER_VERSIONS_MAX
      ? ` This is its last version: a letter can have ${ALLOCATION_LETTER_VERSIONS_MAX}.`
      : ` A letter can have up to ${ALLOCATION_LETTER_VERSIONS_MAX} versions.`
  return `Version ${next} uses today's payments and ${possessive(projectName)} current terms. Version ${current} is kept as superseded, and the allocation doesn't change.${last}`
}
