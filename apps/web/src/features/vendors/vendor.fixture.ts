import type { VendorDetail, VendorRegistration } from '@vento/shared'

/** A vendor as `vendors.get` returns it to someone with every company: BUA, cement, COREN. */
export function vendorFixture(patch: Partial<VendorDetail> = {}): VendorDetail {
  return {
    id: '0193a000-0000-7000-8000-000000000801',
    name: 'BUA Distributors Ltd',
    kind: 'company',
    roles: ['vendor'],
    trades: ['cement_blocks'],
    vatRegistered: true,
    registration: null,
    scorecard: {
      basedOn: 0,
      onTimePercent: null,
      priceVsLibraryPercent: null,
      acceptedPercent: null,
    },
    openPos: { count: 0, total: '0.00' },
    recentPos: [],
    archivedAt: null,
    phone: '0803 000 4101',
    email: 'sales@bua.ng',
    address: null,
    rcNumber: 'RC 1029384',
    tin: '20417765-0001',
    paymentTerms: '30 days after delivery',
    registrations: [],
    version: 2,
    can: { edit: true, archive: true },
    ...patch,
  }
}

export function registrationFixture(patch: Partial<VendorRegistration> = {}): VendorRegistration {
  return {
    id: '0193a000-0000-7000-8000-000000000901',
    body: 'coren',
    bodyOther: null,
    number: 'R.48213',
    expiresOn: '2027-03-31',
    state: 'valid',
    current: true,
    certificateFileId: '0193a000-0000-7000-8000-000000000a01',
    addedBy: { name: 'Kunle Ojo' },
    addedAt: '2026-11-20T09:00:00.000Z',
    removed: null,
    ...patch,
  }
}
