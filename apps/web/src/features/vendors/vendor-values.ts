import { ORPCError } from '@orpc/client'
import {
  type ContactKind,
  type CreateVendorInput,
  createVendorInput,
  TIN_FOR_PERSON_MESSAGE,
  type UpdateVendorInput,
  updateVendorInput,
  type VendorDetail,
  type VendorRole,
  type VendorTrade,
} from '@vento/shared'
import { errorReason } from '@vento/ui/lib/error-data'

/** The vendor sheet's fields as typed; checked with the shared schemas before sending. */
export type VendorFields = {
  kind: ContactKind
  name: string
  roles: VendorRole[]
  trades: VendorTrade[]
  phone: string
  email: string
  address: string
  rcNumber: string
  tin: string
  vatRegistered: boolean
  paymentTerms: string
}

export type VendorProblems = Partial<Record<keyof VendorFields, string>>

/** The order fields sit in on the sheet: the first problem in it gets focus. */
export const FIELD_ORDER: readonly (keyof VendorFields)[] = [
  'name',
  'kind',
  'roles',
  'trades',
  'phone',
  'email',
  'address',
  'rcNumber',
  'tin',
  'paymentTerms',
]

export const blankVendor = (): VendorFields => ({
  kind: 'company',
  name: '',
  roles: ['vendor'],
  trades: [],
  phone: '',
  email: '',
  address: '',
  rcNumber: '',
  tin: '',
  vatRegistered: false,
  paymentTerms: '',
})

export const vendorFields = (v: VendorDetail): VendorFields => ({
  kind: v.kind,
  name: v.name,
  roles: [...v.roles],
  trades: [...v.trades],
  phone: v.phone ?? '',
  email: v.email ?? '',
  address: v.address ?? '',
  rcNumber: v.rcNumber ?? '',
  tin: v.tin ?? '',
  vatRegistered: v.vatRegistered,
  paymentTerms: v.paymentTerms ?? '',
})

/** A person has no TIN here (decision 0036 notes): whatever was typed goes when kind is Person. */
const withTinRule = (f: VendorFields): VendorFields =>
  f.kind === 'individual' ? { ...f, tin: '' } : f

/** A zod error's issues, as the shared schemas return them (zod isn't a web dependency). */
type Issues = { issues: readonly { path: readonly PropertyKey[]; message: string }[] }

function problemsOf(error: Issues): VendorProblems {
  const problems: VendorProblems = {}
  for (const issue of error.issues) {
    const key = issue.path[0] as keyof VendorFields | undefined
    if (key && FIELD_ORDER.includes(key) && !problems[key]) problems[key] = issue.message
  }
  return problems
}

type Checked<T> = { ok: true; input: T } | { ok: false; problems: VendorProblems }

export function createValues(f: VendorFields): Checked<CreateVendorInput> {
  const parsed = createVendorInput.safeParse(withTinRule(f))
  return parsed.success ? { ok: true, input: withTinRule(f) } : fail(parsed.error)
}

const same = (a: unknown, b: unknown) =>
  Array.isArray(a) && Array.isArray(b) ? [...a].sort().join() === [...b].sort().join() : a === b

/** Edit vendor: only the fields changed since the sheet opened, against the latest version. */
export function updateValues(
  initial: VendorFields,
  f: VendorFields,
  vendor: Pick<VendorDetail, 'id' | 'version'>,
): Checked<UpdateVendorInput> {
  const next = withTinRule(f)
  const changes = Object.fromEntries(
    (Object.keys(next) as (keyof VendorFields)[])
      .filter((k) => !same(initial[k], next[k]))
      .map((k) => [k, next[k]]),
  )
  const input = { id: vendor.id, expectedVersion: vendor.version, ...changes }
  const parsed = updateVendorInput.safeParse(input)
  return parsed.success ? { ok: true, input } : fail(parsed.error)
}

const fail = (error: Issues) => ({ ok: false as const, problems: problemsOf(error) })

/** Another live vendor holds the name or RC number: the message, and the vendor to open. */
export type Clash = {
  field: 'name' | 'rcNumber'
  message: string
  vendor: { id: string; name: string } | null
}

export type FieldRefusal = Clash | { field: 'tin'; message: string; vendor?: undefined }

function clashVendor(error: ORPCError<string, unknown>): { id: string; name: string } | null {
  const data = error.data as { vendor?: { id?: unknown; name?: unknown } } | undefined
  const v = data?.vendor
  return typeof v?.id === 'string' && typeof v.name === 'string' ? { id: v.id, name: v.name } : null
}

/**
 * A refusal that belongs beside a field: the name or RC number taken (with the vendor to open,
 * offered as **Open it** beside the words), or a TIN for a person.
 */
export function fieldRefusal(error: unknown): FieldRefusal | null {
  if (!(error instanceof ORPCError)) return null
  const reason = errorReason(error)
  if (error.code === 'BAD_REQUEST' && reason === 'tin_not_for_people') {
    return { field: 'tin', message: TIN_FOR_PERSON_MESSAGE }
  }
  if (error.code !== 'CONFLICT' || (reason !== 'name_taken' && reason !== 'rc_number_taken')) {
    return null
  }
  const vendor = clashVendor(error)
  return {
    field: reason === 'name_taken' ? 'name' : 'rcNumber',
    vendor,
    // The link says "Open it", so the server's "Open it instead." isn't repeated in the words.
    message: vendor ? error.message.replace(/\s*Open it instead\.$/, '') : error.message,
  }
}

const FIELD_LABELS: Record<keyof VendorFields, string> = {
  kind: 'Kind',
  name: 'Name',
  roles: 'Works as',
  trades: 'Trades',
  phone: 'Phone',
  email: 'Email',
  address: 'Address',
  rcNumber: 'RC number',
  tin: 'TIN',
  vatRegistered: 'VAT registered',
  paymentTerms: 'Payment terms',
}

/**
 * Check the latest: the vendor as someone else just saved it, with only this person's own
 * changes on top. `both` names the fields both of them changed differently (theirs is kept on
 * screen, so they can look before saving again).
 */
export function rebaseVendor(
  initial: VendorFields,
  current: VendorFields,
  latest: VendorFields,
): { fields: VendorFields; both: string[] } {
  const fields = { ...latest }
  const both: string[] = []
  for (const key of Object.keys(current) as (keyof VendorFields)[]) {
    if (same(current[key], initial[key])) continue
    Object.assign(fields, { [key]: current[key] })
    if (!same(latest[key], initial[key]) && !same(latest[key], current[key])) {
      both.push(FIELD_LABELS[key])
    }
  }
  return { fields, both }
}
