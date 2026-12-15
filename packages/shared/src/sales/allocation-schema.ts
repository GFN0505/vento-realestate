import { z } from 'zod'
import { id, isoDate } from '../common/schemas'
import { HIDDEN_CHARACTERS_IN_TEXT_MESSAGE, hasHiddenCharactersInText } from '../common/text'
import {
  ALLOCATION_NOT_READY_REASONS,
  ALLOCATION_SOURCES,
  ALLOCATION_STATES,
  SALES_CONTRACT_VERSIONS_MAX,
} from './catalog'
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
  /**
   * Why the issued allocation letter can't be reissued now (the version cap, or KYC, placeholder
   * terms, an archived project or company), in the words Reissue would refuse with; null when it
   * can be, or when there's no issued letter to reissue.
   */
  reissueReasonText: z.string().nullable(),
})
export type SubscriptionAllocation = z.infer<typeof subscriptionAllocation>

// Signed contract of sale (slice 6 plan §2, §4; question 8): one per subscription with versions,
// PDF only. Uploading needs Sales edit; opening needs Sales view and Compliance view (Facility is
// left out); removing a wrong upload needs Sales delete (Owner, Admin) and only hides it.

/** One upload of the signed contract. File names are never returned (they may name the buyer). */
export const contractVersion = z.object({
  id,
  subscriptionId: id,
  versionNo: z.number().int().min(1).max(SALES_CONTRACT_VERSIONS_MAX),
  /** The day the parties signed, when the uploader knew it. */
  signedOn: isoDate.nullable(),
  note: z.string().nullable(),
  sizeBytes: z.number().int().min(0),
  uploadedAt: z.iso.datetime(),
  uploadedByName: z.string(),
  /** The newest version that isn't removed. */
  current: z.boolean(),
  /** Hidden as a wrong upload (seen only by people who can remove). */
  removed: z.object({ at: z.iso.datetime(), byName: z.string(), reason: z.string() }).nullable(),
})
export type ContractVersion = z.infer<typeof contractVersion>

const contractNote = z
  .string()
  .trim()
  .min(1, { message: 'Add a note, or leave it out' })
  .max(300, { message: 'Use 300 characters or fewer' })
  .refine((v) => !hasHiddenCharactersInText(v), { message: HIDDEN_CHARACTERS_IN_TEXT_MESSAGE })

export const addContractInput = z.strictObject({
  subscriptionId: id,
  /** The caller's finished `sales_contract` upload (files.startUpload → completeUpload). */
  fileId: id,
  signedOn: isoDate.optional(),
  note: contractNote.optional(),
})
export type AddContractInput = z.input<typeof addContractInput>

export const listContractsInput = z.strictObject({ subscriptionId: id })

/** Always a download (security review): a file someone outside signed is never opened inline. */
export const contractLinkInput = z.strictObject({ id })

export const removeContractInput = z.strictObject({ id, reason: salesReason })
export type RemoveContractInput = z.input<typeof removeContractInput>

/** The detail's contract summary (Compliance view only): the current version, and how many. */
export const subscriptionContract = z.object({
  current: contractVersion
    .pick({
      id: true,
      versionNo: true,
      signedOn: true,
      uploadedAt: true,
      uploadedByName: true,
      sizeBytes: true,
    })
    .nullable(),
  /** Versions not removed. */
  versions: z.number().int().min(0),
})
export type SubscriptionContract = z.infer<typeof subscriptionContract>
