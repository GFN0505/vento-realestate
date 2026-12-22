import { z } from 'zod'
import { id } from '../common/schemas'
import { HIDDEN_CHARACTERS_IN_TEXT_MESSAGE, hasHiddenCharactersInText } from '../common/text'
import { newBuyerInput } from './buyers-schema'
import {
  REASON_MAX,
  REASON_MIN,
  RESERVATION_NOTE_MAX,
  RESERVATION_RELEASE_REASONS,
  RESERVATION_STATUSES,
} from './catalog'

// Reservations (Sales slice 3 plan §2, §5): a hold on one unit for one buyer contact. Reserve,
// extend once, release (with Undo), expire. The unit row is where two agents meet: the second
// gets "A-14 was just reserved by Grace Umeh. Pick another unit."

export const reservationStatus = z.enum(RESERVATION_STATUSES)
export const reservationReleaseReason = z.enum(RESERVATION_RELEASE_REASONS)

/** "Why?" on an extension, an offer extension or a discount: 3–300 characters. */
export const salesReason = z
  .string()
  .trim()
  .min(REASON_MIN, { message: 'Say why, in a few words' })
  .max(REASON_MAX, { message: `Use ${REASON_MAX} characters or fewer` })
  .refine((v) => !hasHiddenCharactersInText(v), { message: HIDDEN_CHARACTERS_IN_TEXT_MESSAGE })

/** The buyer: picked, or added on the spot (the slice 2 duplicate check runs). */
export const reservationBuyerInput = z.union([
  z.strictObject({ contactId: id }),
  z.strictObject({ quickAdd: newBuyerInput }),
])

export const createReservationInput = z.strictObject({
  unitId: id,
  buyer: reservationBuyerInput,
  note: z
    .string()
    .trim()
    .max(RESERVATION_NOTE_MAX, { message: `Use ${RESERVATION_NOTE_MAX} characters or fewer` })
    .refine((v) => !hasHiddenCharactersInText(v), { message: HIDDEN_CHARACTERS_IN_TEXT_MESSAGE })
    .transform((v) => (v === '' ? null : v))
    .nullish(),
})
export type CreateReservationInput = z.input<typeof createReservationInput>

export const extendReservationInput = z.strictObject({
  id,
  expectedVersion: z.number().int().min(1),
  reason: salesReason,
})

export const reservationById = z.strictObject({ id })

export const reservationView = z.object({
  id,
  status: reservationStatus,
  unit: z.object({ id, number: z.string(), projectId: id, projectName: z.string() }),
  buyer: z.object({ id, name: z.string() }),
  heldUntil: z.iso.datetime(),
  note: z.string().nullable(),
  createdByName: z.string(),
  extension: z.object({ at: z.iso.datetime(), byName: z.string(), reason: z.string() }).nullable(),
  endedAt: z.iso.datetime().nullable(),
  releasedReason: reservationReleaseReason.nullable(),
  /** A discount waiting for approval holds the unit through this reservation. */
  approvalRequestId: id.nullable(),
  subscriptionId: id.nullable(),
  version: z.number().int().min(1),
  can: z.object({
    extend: z.boolean(),
    release: z.boolean(),
    undo: z.boolean(),
    /**
     * **Start subscription** for the held buyer: whoever made the hold, or someone who approves
     * sales. Others see who holds it and whom to ask (PR 6 review).
     */
    subscribe: z.boolean(),
  }),
})
export type ReservationView = z.infer<typeof reservationView>
