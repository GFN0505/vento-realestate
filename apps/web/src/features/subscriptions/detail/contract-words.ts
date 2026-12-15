import { type ContractVersion, dueDateText, type SubscriptionDetail } from '@vento/shared'
import { formatDate } from '@/lib/format'

/* The signed contract of sale's words on a subscription (Sales slice 6 plan §6). */

type Current = NonNullable<NonNullable<SubscriptionDetail['contract']>['current']>

/** "Signed 3 Jan 2027 · uploaded 4 Jan 2027 by Grace Umeh" (no signed date: "Uploaded …"). */
export function contractLine(v: Pick<Current, 'signedOn' | 'uploadedAt' | 'uploadedByName'>) {
  const uploaded = `${formatDate(v.uploadedAt)} by ${v.uploadedByName}`
  return v.signedOn
    ? `Signed ${dueDateText(v.signedOn)} · uploaded ${uploaded}`
    : `Uploaded ${uploaded}`
}

/** "Removed 5 Jan 2027 by Olumide Bankole: Wrong buyer's file" (removers only see these). */
export function removedLine(removed: NonNullable<ContractVersion['removed']>) {
  return `Removed ${formatDate(removed.at)} by ${removed.byName}: ${removed.reason}`
}

/** "Signed contract on file · v2": what people without Compliance view see. */
export const onFileLine = (versionNo: number) => `Signed contract on file · v${versionNo}`

export const NO_CONTRACT = 'No signed contract yet.'

/** "Signed contract uploaded · v2" */
export const uploadedToast = (versionNo: number) => `Signed contract uploaded · v${versionNo}`

/** "Contract v2 removed" */
export const removedToast = (versionNo: number) => `Contract v${versionNo} removed`

/**
 * The remove confirm's consequence: hidden, kept, and what becomes current. `next` is the
 * version that takes its place (null when it was the only one).
 */
export function removeBody(versionNo: number, next: number | null, current: boolean): string {
  const kept = `Version ${versionNo} is hidden from everyone but owners and admins, and kept in the history.`
  if (!current) return kept
  return next
    ? `${kept} Version ${next} becomes the current contract.`
    : `${kept} The sale will have no signed contract on file.`
}

/** The sheet's description: "Contract of sale · A-14 · Adaeze Okonkwo". */
export const uploadSubtitle = (s: Pick<SubscriptionDetail, 'unit' | 'buyer'>) =>
  `Contract of sale · ${s.unit.number} · ${s.buyer.name}`

/** The signed date's checks, as the server words them; null when fine (it's optional). */
export function signedOnProblem(signedOn: string, saleDate: string, today: string): string | null {
  if (!signedOn) return null
  if (signedOn > today) return "The signed date can't be after today."
  if (signedOn < saleDate) {
    return `The signed date can't be before the sale was made on ${dueDateText(saleDate)}.`
  }
  return null
}
