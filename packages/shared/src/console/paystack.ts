import { z } from 'zod'
import { id, paginated, paginationInput } from '../common/schemas'
import { HIDDEN_CHARACTERS_MESSAGE, hasHiddenCharacters } from '../common/text'
import { activityRow, changeOf, organizationRef } from './schema'

// Payments → Paystack on or off (three ways to get paid, plan §9a; B6). Three controls: all
// Paystack for everyone, Vento's Paystack for everyone (V4; shown, not yet changeable), and one
// company. Each change takes effect at once, needs a reason, and is in Vento's activity.

const datetime = z.iso.datetime()
const name = z.string()

/** What companies see (their Paystack card, the owners' email): never the internal reason. */
export const paystackCustomerMessage = z
  .string()
  .trim()
  .min(3, { message: 'Add the words the company will see.' })
  .max(200, { message: 'Keep it to 200 characters or fewer.' })
  .refine((v) => !hasHiddenCharacters(v), { message: HIDDEN_CHARACTERS_MESSAGE })

export const paystackSwitchState = z.object({
  isOn: z.boolean(),
  /** null: never changed (the starting state: `all` on, `vento` off). */
  changedAt: datetime.nullable(),
  byName: name.nullable(),
  reason: z.string().nullable(),
  /** What companies' cards say while it's off. */
  customerMessage: z.string().nullable(),
})
export type PaystackSwitchState = z.infer<typeof paystackSwitchState>

export const paystackSwitchesPage = z.object({
  all: paystackSwitchState,
  /** Vento's Paystack (V4). `available` stays false until it exists; the control is read-only. */
  vento: paystackSwitchState.extend({ available: z.boolean() }),
  /** Companies stopped by themselves now. */
  stopped: z.number().int().min(0),
  /** Companies with a live Paystack connection now (what the everyone switch reaches). */
  connected: z.number().int().min(0),
  /** The last 10 Paystack changes, newest first. */
  recentChanges: z.array(activityRow),
})
export type PaystackSwitchesPage = z.infer<typeof paystackSwitchesPage>

export const paystackStopRow = z.object({
  id,
  organization: organizationRef,
  company: z.object({ id, name }),
  since: datetime,
  byName: name.nullable(),
  reason: z.string(),
  customerMessage: z.string(),
  /** The company has a live Paystack connection now. */
  connected: z.boolean(),
})
export type PaystackStopRow = z.infer<typeof paystackStopRow>

/** Stopped companies, newest first. */
export const listPaystackStopsInput = paginationInput.strict()
export const paystackStopPage = paginated(paystackStopRow)

/** One organization's companies, to pick the one to stop (bounded by the company limit). */
export const paystackCompaniesInput = z.strictObject({ organizationId: id })
export const paystackCompanyOption = z.object({
  id,
  name,
  archived: z.boolean(),
  connected: z.boolean(),
  /** The live stop, or null when it isn't stopped. */
  stopId: id.nullable(),
})
export type PaystackCompanyOption = z.infer<typeof paystackCompanyOption>

/**
 * All Paystack, everyone. Only `all` for now: Vento's Paystack (`vento`) gets its control with
 * V4, once something uses it. Turning it off needs the words companies will see.
 */
export const setPaystackSwitch = changeOf(
  {
    scope: z.literal('all'),
    isOn: z.boolean(),
    customerMessage: paystackCustomerMessage.optional(),
  },
  z.object({ switchId: id.nullable() }),
)

const companyFields = {
  organizationId: id,
  entityId: id,
  customerMessage: paystackCustomerMessage,
}

/** Stop one company: `expected.stopId` is null (it isn't stopped). */
export const stopPaystackCompany = changeOf(companyFields, z.object({ stopId: id.nullable() }))
/** Start it again: `expected.stopId` is the live stop. */
export const startPaystackCompany = changeOf(companyFields, z.object({ stopId: id }))
