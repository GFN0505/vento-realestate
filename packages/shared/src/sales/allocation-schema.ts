import { z } from 'zod'
import { id, isoDate } from '../common/schemas'
import { ALLOCATION_NOT_READY_REASONS, ALLOCATION_SOURCES, ALLOCATION_STATES } from './catalog'
import { salesReason } from './reservations-schema'

// Allocation (slice 6 plan §4, decision 0049): Issue allocation letter and Reissue letter, and
// where a sale stands on allocation. Both writes need Sales edit within the sale's company and
// project; readiness is the server's (the same rule as Home and the list chip).

export const allocationSource = z.enum(ALLOCATION_SOURCES)
export const allocationNotReadyReason = z.enum(ALLOCATION_NOT_READY_REASONS)

export const allocateInput = z.strictObject({
  id,
  /** The subscription's version the page showed: a different one is `stale`. */
  expectedVersion: z.number().int().min(1),
  emailLetter: z.boolean(),
})
export type AllocateInput = z.input<typeof allocateInput>

export const reissueAllocationInput = z.strictObject({
  id,
  expectedVersion: z.number().int().min(1),
  reason: salesReason,
  emailLetter: z.boolean(),
})
export type ReissueAllocationInput = z.input<typeof reissueAllocationInput>

/** The detail's allocation block: what the header and the Documents card show. */
export const subscriptionAllocation = z.object({
  state: z.enum(ALLOCATION_STATES),
  /** Why it isn't ready (`not_ready` only). */
  reason: allocationNotReadyReason.nullable(),
  /** The reason in words ("38% paid · allocation from 50%"); null unless `not_ready`. */
  reasonText: z.string().nullable(),
  /** As payments reads it: held cash counts. */
  percentPaid: z.number().int().min(0).max(100),
  /** Held AML cash left out: what the threshold is compared with. */
  clearedPercentPaid: z.number().int().min(0).max(100),
  /** Today's threshold; once allocated by letter, the one it was issued under. */
  thresholdPercent: z.number().int().min(1).max(100),
  allocatedOn: isoDate.nullable(),
  /** The issuer, or whoever imported it. */
  allocatedByName: z.string().nullable(),
  source: allocationSource.nullable(),
  /** The allocation letter (the `letter` source): its id for links. */
  letterId: id.nullable(),
  /** The % paid recorded when it was allocated by letter. */
  allocatedAtPercent: z.number().int().min(0).max(100).nullable(),
})
export type SubscriptionAllocation = z.infer<typeof subscriptionAllocation>
