import {
  companyTinLast4,
  DECLARED_ON_FUTURE_MESSAGE,
  DECLARED_ON_REQUIRED_MESSAGE,
  Decimal,
  lagosTodayIso,
  normaliseTaxId,
  SMALL_COMPANY_ONLY_MESSAGE,
  STATE_REQUIRED_MESSAGE,
  smallSupplierRuleText,
  TAX_ID_FORM_LABELS,
  TAX_ID_NOT_FOR_COMPANY_MESSAGE,
  taxIdProblem,
  type UpdateVendorTaxInput,
  VENDOR_TAX_STALE_MESSAGE,
  type VendorTaxDetails,
  type VendorTaxSummary,
  vendorTaxArchivedMessage,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { actorOf, type ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { vendorProfiles } from '@/db/schema'
import { badRequest, conflict, isGuardViolation, notFound } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { sealIdNumber } from '@/pii/id-numbers'
import { keyring } from '@/pii/keyring'
import { lockKycIds } from '@/pii/rotation'
import { rulesFrom } from '@/platform/statutory'

// Vendor tax details (Finance slice 8 plan §5, decision 0081). Vendors are organization data, not
// a company's, so any member with Finance view reads them. A company's TIN stays on its contact;
// a person's NIN or Tax ID is sealed under the organization's data key (field `tin`), matched by
// its keyed hash and shown only as its form and last 4. The number travels only in the update's
// body, is checked with words that never repeat it, and never comes back.

type Ctx = Pick<ServiceContext, 'db' | 'organizationId' | 'user'>

type VendorTaxRow = {
  id: string
  name: string
  kind: 'company' | 'individual'
  roles: VendorTaxSummary['roles']
  trades: VendorTaxSummary['trades']
  archived: boolean
  tin: string | null
  vatRegistered: boolean
  resident: boolean
  state: VendorTaxSummary['state']
  smallBusiness: boolean
  declaredOn: string | null
  taxIdForm: 'nin' | 'tax_id' | null
  taxIdLast4: string | null
  version: number
}

/** The vendor's contact and profile in this organization; null when there is none. */
async function readRow(
  tx: DbOrTx,
  organizationId: string,
  vendorId: string,
  lock = false,
): Promise<VendorTaxRow | null> {
  const result = await tx.execute<VendorTaxRow>(sql`
    select c.id, c.name, c.kind::text as kind, c.roles::text[] as roles,
      v.trades::text[] as trades,
      (c.archived_at is not null or v.archived_at is not null) as archived,
      c.tin, c.vat_registered as "vatRegistered", v.tax_resident as resident, v.tax_state as state,
      v.small_business as "smallBusiness", v.small_company_declared_on::text as "declaredOn",
      v.tax_id_form::text as "taxIdForm",
      v.tax_id_last4 as "taxIdLast4", v.version
    from vendor_profiles v
    join contacts c on c.organization_id = v.organization_id and c.id = v.contact_id
    where v.organization_id = ${organizationId} and v.contact_id = ${vendorId}
    ${lock ? sql`for update of v` : sql``}
  `)
  return result.rows[0] ?? null
}

/** What is shown of the tax ID: a company's TIN from its contact, or the sealed form and last 4. */
function shownTaxId(r: VendorTaxRow): VendorTaxSummary['taxId'] {
  if (r.kind === 'company') {
    const tin = r.tin?.trim()
    return tin ? { form: 'company_tin', last4: companyTinLast4(tin) } : null
  }
  return r.taxIdForm && r.taxIdLast4 ? { form: r.taxIdForm, last4: r.taxIdLast4 } : null
}

export function toVendorTaxSummary(r: VendorTaxRow): VendorTaxSummary {
  return {
    id: r.id,
    name: r.name,
    kind: r.kind,
    roles: r.roles,
    trades: r.trades,
    archived: r.archived,
    vatRegistered: r.vatRegistered,
    resident: r.resident,
    state: r.state,
    smallBusiness: r.smallBusiness,
    taxId: shownTaxId(r),
  }
}

/** The vendor's tax summary for a bill, New bill or the approval; null outside the organization. */
export async function vendorTaxSummaryOf(
  tx: DbOrTx,
  organizationId: string,
  vendorId: string,
): Promise<VendorTaxSummary | null> {
  const row = await readRow(tx, organizationId, vendorId)
  return row ? toVendorTaxSummary(row) : null
}

async function details(tx: DbOrTx, r: VendorTaxRow, today: string): Promise<VendorTaxDetails> {
  // The vendor's side of 0083: the declared small supplier's rule, named from the day it exempts.
  const rules = await rulesFrom(tx, 'wht.small_supplier_multiplier', today)
  const exempting = rules.find((r) => new Decimal(r.value).isZero())
  return {
    vendorId: r.id,
    name: r.name,
    kind: r.kind,
    resident: r.resident,
    state: r.state,
    smallBusiness: r.smallBusiness,
    smallCompanyDeclaredOn: r.declaredOn,
    smallBusinessRule: exempting ? smallSupplierRuleText(exempting.effectiveFrom) : null,
    taxId: shownTaxId(r),
    vatRegistered: r.vatRegistered,
    version: r.version,
  }
}

/** `vendorTax.get`: NOT_FOUND outside the organization. */
export async function readVendorTax(
  ctx: Pick<ServiceContext, 'db' | 'organizationId'>,
  vendorId: string,
  today: string = lagosTodayIso(),
): Promise<VendorTaxDetails> {
  const row = await readRow(ctx.db, ctx.organizationId, vendorId)
  if (!row) throw notFound()
  return details(ctx.db, row, today)
}

type Sealed = {
  taxIdCiphertext: Buffer | null
  taxIdKeyId: string | null
  taxIdHash: Buffer | null
  taxIdLast4: string | null
  taxIdForm: 'nin' | 'tax_id' | null
}

const NO_TAX_ID: Sealed = {
  taxIdCiphertext: null,
  taxIdKeyId: null,
  taxIdHash: null,
  taxIdLast4: null,
  taxIdForm: null,
}

/** The new sealed columns, or undefined to keep them. Refuses before anything is sealed. */
async function nextTaxId(
  tx: DbOrTx,
  ctx: Ctx,
  row: VendorTaxRow,
  taxId: UpdateVendorTaxInput['taxId'],
): Promise<Sealed | undefined> {
  if (taxId.action === 'keep') return undefined
  if (taxId.action === 'remove') return NO_TAX_ID
  if (row.kind === 'company') {
    throw badRequest('tax_id_not_for_company', TAX_ID_NOT_FOR_COMPANY_MESSAGE, { field: 'taxId' })
  }
  const problem = taxIdProblem(taxId.form, taxId.number)
  if (problem) throw badRequest('tax_id_format', problem, { field: 'taxId' })
  const number = normaliseTaxId(taxId.number)
  const sealed = await sealIdNumber(
    tx,
    { organizationId: ctx.organizationId, contactId: row.id },
    { type: taxId.form, country: null, number },
    keyring(),
    'tin',
  )
  return {
    taxIdCiphertext: sealed.ciphertext,
    taxIdKeyId: sealed.keyId,
    taxIdHash: sealed.hash,
    taxIdLast4: sealed.last4,
    taxIdForm: taxId.form,
  }
}

/** How the tax ID changed, as the audit trail's markers allow (never a value or its last 4). */
function taxIdChange(before: VendorTaxRow, next: Sealed | undefined): string | null {
  if (next === undefined) return null
  const had = before.taxIdForm !== null
  if (next.taxIdForm === null) return had ? 'Removed' : null
  return had ? 'Changed' : 'Added'
}

/**
 * `vendorTax.update` in one transaction: the profile FOR UPDATE at the version seen; a set tax ID
 * checked, normalised and sealed; a resident person with a tax ID needs a state. NOT_FOUND,
 * CONFLICT `vendor_archived`, `stale`, BAD_REQUEST `tax_id_format`, `tax_id_not_for_company`, `state_required`.
 */
export async function updateVendorTax(
  ctx: Ctx,
  input: UpdateVendorTaxInput,
  today: string = lagosTodayIso(),
): Promise<VendorTaxDetails> {
  return ctx.db.transaction(async (tx) => {
    const org = ctx.organizationId
    // Sealing reads the active data key: one seal or rotation at a time per organization, taken
    // first as KYC saves take it (kyc.service.ts), so a rotation never misses this number.
    if (input.taxId.action === 'set') await lockKycIds(tx, org)
    const row = await readRow(tx, org, input.vendorId, true)
    if (!row) throw notFound()
    if (row.archived) throw conflict('vendor_archived', vendorTaxArchivedMessage(row.name))
    if (row.version !== input.version) throw conflict('stale', VENDOR_TAX_STALE_MESSAGE)
    // Decision 0083: a small *company* exemption, so never for a person.
    if (input.smallBusiness && row.kind === 'individual') {
      throw badRequest('small_company_only', SMALL_COMPANY_ONLY_MESSAGE)
    }
    // The tick and the day it was declared go together, never after today.
    const declaredOn = input.smallBusiness ? (input.smallCompanyDeclaredOn ?? null) : null
    if (input.smallBusiness && !declaredOn) {
      throw badRequest('declared_on_required', DECLARED_ON_REQUIRED_MESSAGE)
    }
    if (declaredOn && declaredOn > today) {
      throw badRequest('declared_on_required', DECLARED_ON_FUTURE_MESSAGE)
    }
    const sealed = await nextTaxId(tx, ctx, row, input.taxId)
    const holdsTaxId = sealed === undefined ? row.taxIdForm !== null : sealed.taxIdForm !== null
    if (row.kind === 'individual' && input.resident && holdsTaxId && input.state === null) {
      throw badRequest('state_required', STATE_REQUIRED_MESSAGE, { field: 'state' })
    }
    const change = taxIdChange(row, sealed)
    const before = {
      resident: row.resident,
      state: row.state,
      smallBusiness: row.smallBusiness,
      smallCompanyDeclaredOn: row.declaredOn,
    }
    const after = {
      resident: input.resident,
      state: input.state,
      smallBusiness: input.smallBusiness,
      smallCompanyDeclaredOn: declaredOn,
    }
    const moved = (Object.keys(before) as (keyof typeof before)[]).filter(
      (k) => before[k] !== after[k],
    )
    if (moved.length === 0 && change === null) return details(tx, row, today)
    await tx
      .update(vendorProfiles)
      .set({
        taxResident: input.resident,
        taxState: input.state,
        smallBusiness: input.smallBusiness,
        smallCompanyDeclaredOn: declaredOn,
        ...(sealed ?? {}),
        version: sql`${vendorProfiles.version} + 1`,
      })
      .where(and(eq(vendorProfiles.organizationId, org), eq(vendorProfiles.contactId, row.id)))
      .catch((error: unknown) => {
        // The guard backs up the kind check: the contact became a company in between.
        if (isGuardViolation(error, 'vendor_profiles_tax_id')) {
          throw badRequest('tax_id_not_for_company', TAX_ID_NOT_FOR_COMPANY_MESSAGE, {
            field: 'taxId',
          })
        }
        throw error
      })
    await recordAudit(tx, {
      organizationId: org,
      action: 'finance.vendor_tax.updated',
      actor: actorOf(ctx),
      target: { type: 'vendor', id: row.id, label: row.name },
      before: Object.fromEntries(moved.map((k) => [k, before[k]])),
      after: Object.fromEntries(moved.map((k) => [k, after[k]])),
      metadata: change
        ? {
            taxIdChange: change,
            form: TAX_ID_FORM_LABELS[sealed?.taxIdForm ?? row.taxIdForm ?? 'tax_id'],
          }
        : null,
    })
    const next = await readRow(tx, org, row.id)
    if (!next) throw new Error('vendor vanished under its lock')
    return details(tx, next, today)
  })
}
