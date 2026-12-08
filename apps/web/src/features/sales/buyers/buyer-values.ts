import {
  type ContactDetail,
  type ContactKind,
  type ContactMatch,
  type CreateBuyerInput,
  dialCountry,
  needsTimeZone,
  newBuyerInput,
  toE164,
  type UpdateBuyerInput,
  updateBuyerInput,
  useExistingBuyerInput,
} from '@vento/shared'

/** The buyer sheet's fields as typed; checked with the shared schemas before sending. */
export type BuyerFields = {
  kind: ContactKind
  name: string
  rcNumber: string
  /** The phone's country code, as the country it dials ("GB" for +44). */
  phoneCountry: string
  /** The number without its country code, as typed ("07911 123456"). */
  phoneNational: string
  email: string
  /** Country of residence; '' until chosen. */
  country: string
  city: string
  /** Only for countries with several zones; '' otherwise. */
  timeZone: string
  address: string
}

export type BuyerField = keyof BuyerFields | 'phone' | 'reason'
export type BuyerProblems = Partial<Record<BuyerField, string>>

/** The order fields sit in on the sheet: the first problem in it gets focus. */
export const FIELD_ORDER: readonly BuyerField[] = [
  'kind',
  'name',
  'rcNumber',
  'phone',
  'email',
  'country',
  'city',
  'timeZone',
  'address',
  'reason',
]

/** A new buyer: a person in Nigeria unless this device remembers otherwise. */
export const blankBuyer = (last?: { phoneCountry?: string }): BuyerFields => ({
  kind: 'individual',
  name: '',
  rcNumber: '',
  phoneCountry: last?.phoneCountry ?? 'NG',
  phoneNational: '',
  email: '',
  country: '',
  city: '',
  timeZone: '',
  address: '',
})

/** "+447911123456" → GB and "7911123456"; the contact's own country first when it shares a code. */
export function splitPhone(
  phone: string | null,
  country: string | null,
): { phoneCountry: string; phoneNational: string } {
  if (!phone?.startsWith('+')) return { phoneCountry: country ?? 'NG', phoneNational: phone ?? '' }
  const dials = dialCountry(phone)
  if (!dials) return { phoneCountry: country ?? 'NG', phoneNational: phone }
  const sameCode = country && toE164(country, phone.slice(1 + dials.dial.length)) === phone
  return {
    phoneCountry: sameCode && country ? country : dials.code,
    phoneNational: phone.slice(1 + dials.dial.length),
  }
}

export function buyerFields(c: ContactDetail): BuyerFields {
  return {
    kind: c.kind,
    name: c.name,
    rcNumber: c.rcNumber ?? '',
    ...splitPhone(c.phone, c.country),
    email: c.email ?? '',
    country: c.country ?? '',
    city: c.city ?? '',
    timeZone: c.timeZone && needsTimeZone(c.country) ? c.timeZone : '',
    address: c.address ?? '',
  }
}

/** The phone as the API takes it: E.164 when it makes one, else as typed (so the schema says why). */
export function phoneOf(f: Pick<BuyerFields, 'phoneCountry' | 'phoneNational'>): string {
  return toE164(f.phoneCountry, f.phoneNational) ?? f.phoneNational
}

/** A zod error's issues, as the shared schemas return them. */
type Issues = { issues: readonly { path: readonly PropertyKey[]; message: string }[] }

function problemsOf(error: Issues): BuyerProblems {
  const problems: BuyerProblems = {}
  for (const issue of error.issues) {
    const [head, sub] = issue.path
    const key = (head === 'duplicateOverride' && sub === 'reason' ? 'reason' : head) as BuyerField
    if (FIELD_ORDER.includes(key) && !problems[key]) problems[key] = issue.message
  }
  return problems
}

type Checked<T> = { ok: true; input: T } | { ok: false; problems: BuyerProblems }

const fail = (error: Issues) => ({ ok: false as const, problems: problemsOf(error) })

/** **Create anyway**: the reason and the contacts the sheet showed (those it may name). */
export type Override = { reason: string; matches: readonly ContactMatch[] } | null

function overrideOf(override: Override) {
  if (!override) return undefined
  const contactIds = override.matches.flatMap((m) => (m.id ? [m.id] : []))
  return { reason: override.reason, contactIds }
}

/** The zone is asked only where the country has several; elsewhere the API sets it. */
const zoneOf = (f: BuyerFields) => (needsTimeZone(f.country) ? f.timeZone : undefined)

export function createValues(f: BuyerFields, override: Override): Checked<CreateBuyerInput> {
  const company = f.kind === 'company'
  const input = {
    kind: f.kind,
    name: f.name,
    phone: phoneOf(f),
    email: f.email,
    address: f.address,
    rcNumber: company ? f.rcNumber : '',
    country: f.country,
    city: f.city,
    timeZone: zoneOf(f),
    duplicateOverride: overrideOf(override),
  }
  const parsed = newBuyerInput.safeParse(input)
  return parsed.success ? { ok: true, input } : fail(parsed.error)
}

/**
 * Edit buyer: only the fields changed since the sheet opened, against the version it read. A
 * blank optional field clears it.
 */
export function updateValues(
  initial: BuyerFields,
  f: BuyerFields,
  contact: Pick<ContactDetail, 'id' | 'version'>,
  override: Override,
): Checked<UpdateBuyerInput> {
  const changed = (k: keyof BuyerFields) => initial[k] !== f[k]
  const phone = phoneOf(f)
  const input: UpdateBuyerInput = { id: contact.id, expectedVersion: contact.version }
  if (changed('name')) input.name = f.name
  if (phone !== phoneOf(initial)) input.phone = phone
  if (changed('email')) input.email = f.email
  if (changed('address')) input.address = f.address
  if (changed('rcNumber') && f.kind === 'company') input.rcNumber = f.rcNumber
  if (changed('country')) input.country = f.country
  if (changed('city')) input.city = f.city
  if (changed('country') || changed('timeZone')) input.timeZone = zoneOf(f)
  if (override) input.duplicateOverride = overrideOf(override)
  const parsed = updateBuyerInput.safeParse(input)
  return parsed.success ? { ok: true, input } : fail(parsed.error)
}

/**
 * **Use {name}** and **Add as buyer**: the buyer role on an existing contact. Only blanks are
 * filled (owner answer 13), so this sends what the sheet knows and the server keeps the rest.
 */
export function existingValues(
  contactId: string,
  f: BuyerFields,
): Checked<{
  contactId: string
  email?: string
  country?: string
  city?: string
  timeZone?: string
}> {
  const input = {
    contactId,
    email: f.email || undefined,
    country: f.country || undefined,
    city: f.city || undefined,
    timeZone: zoneOf(f) || undefined,
  }
  const parsed = useExistingBuyerInput.safeParse(input)
  return parsed.success ? { ok: true, input } : fail(parsed.error)
}

const KEPT_WORDS: Record<string, string> = {
  email: 'email',
  country: 'country',
  city: 'city',
  timeZone: 'time zone',
}

/** "Kept their email and country." after Use existing filled only blanks; null when none kept. */
export function keptLine(kept: readonly string[]): string | null {
  const words = kept.map((k) => KEPT_WORDS[k] ?? k)
  if (words.length === 0) return null
  const list =
    words.length === 1 ? words[0] : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`
  return `Kept their ${list}.`
}

const FIELD_LABELS: Partial<Record<keyof BuyerFields, string>> = {
  name: 'name',
  rcNumber: 'RC number',
  phoneNational: 'phone',
  phoneCountry: 'phone',
  email: 'email',
  country: 'country',
  city: 'city',
  timeZone: 'time zone',
  address: 'address',
}

/**
 * Check the latest: the buyer as someone else just saved them, with only this person's own
 * changes on top. `both` names the fields both changed differently (theirs stays on screen).
 */
export function rebaseBuyer(
  initial: BuyerFields,
  current: BuyerFields,
  latest: BuyerFields,
): { fields: BuyerFields; both: string[] } {
  const fields = { ...latest }
  const both = new Set<string>()
  for (const key of Object.keys(current) as (keyof BuyerFields)[]) {
    if (current[key] === initial[key]) continue
    Object.assign(fields, { [key]: current[key] })
    if (latest[key] !== initial[key] && latest[key] !== current[key]) {
      both.add(FIELD_LABELS[key] ?? key)
    }
  }
  return { fields, both: [...both] }
}
