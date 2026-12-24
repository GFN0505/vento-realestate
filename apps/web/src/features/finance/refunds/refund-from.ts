import { lagosDay } from '@vento/ui/lib/format'

/**
 * The first day a refund payment may be dated: the later of the day the ending took effect and the
 * Lagos day it was recorded, as the server checks it (refund-payments.service, migration 0085).
 */
export function refundFrom(endedOn: string, endedAt: string): string {
  const recordedOn = lagosDay.format(new Date(endedAt))
  return recordedOn > endedOn ? recordedOn : endedOn
}
