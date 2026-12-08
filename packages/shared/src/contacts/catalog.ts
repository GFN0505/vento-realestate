// Contacts (decision 0036): every outside person or company is one contact with roles; each
// role's details live in its own table. No zod here, so screens can import the lists alone.

export const CONTACT_KINDS = ['company', 'individual'] as const
export type ContactKind = (typeof CONTACT_KINDS)[number]

export const CONTACT_KIND_LABELS: Record<ContactKind, string> = {
  company: 'Company',
  individual: 'Person',
}

/**
 * Append only: each is a value of the `contact_role` enum, added by the module that needs it
 * (Projects: vendor and contractor; Sales adds its own).
 */
export const CONTACT_ROLES = ['vendor', 'contractor'] as const
export type ContactRole = (typeof CONTACT_ROLES)[number]

export const CONTACT_ROLE_LABELS: Record<ContactRole, string> = {
  vendor: 'Vendor',
  contractor: 'Contractor',
}

/**
 * The roles the vendor sheet sets. Its edits touch only these and keep the contact's others
 * (Sales slice 2 plan, risk 2), so editing a vendor never drops a role another module gave.
 */
export const VENDOR_ROLES = ['vendor', 'contractor'] as const satisfies readonly ContactRole[]
export type VendorRole = (typeof VENDOR_ROLES)[number]

/** Whether a role is one the vendor sheet manages. */
export function isVendorRole(role: ContactRole): role is VendorRole {
  return (VENDOR_ROLES as readonly string[]).includes(role)
}

export const CONTACT_NAME_MIN = 2
export const CONTACT_NAME_MAX = 120
export const CONTACT_PHONE_MAX = 20
export const CONTACT_EMAIL_MAX = 254
export const CONTACT_ADDRESS_MAX = 300
/** RC number and TIN. */
export const CONTACT_CODE_MAX = 20

/**
 * A person's tax ID is their NIN (Nigeria Tax Administration Act 2025), and ID numbers are kept
 * encrypted (DOMAIN, NDPA). Until an encrypted ID store exists, Vento Real Estate keeps a TIN
 * only for companies.
 */
export const TIN_FOR_PERSON_MESSAGE =
  "Leave TIN blank for a person. A person's tax ID is their NIN, and we don't store it yet."

/** Whether this kind of contact may hold a TIN (companies only, for now). */
export function tinAllowed(kind: ContactKind, tin: string | null | undefined): boolean {
  return kind === 'company' || tin == null || tin === ''
}
