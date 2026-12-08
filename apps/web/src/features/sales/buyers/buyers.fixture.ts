import type { ContactDetail, ContactMatch, KycDetail } from '@vento/shared'

/** A buyer's contact as the API returns it: Chidi Eze in Manchester. */
export function contactFixture(over: Partial<ContactDetail> = {}): ContactDetail {
  return {
    id: '0193a000-0000-7000-8000-000000000101',
    name: 'Chidi Eze',
    kind: 'individual',
    roles: ['buyer'],
    phone: '+447911123456',
    email: 'chidi.eze@example.com',
    address: '12 Deansgate, Manchester',
    rcNumber: null,
    country: 'GB',
    city: 'Manchester',
    timeZone: 'Europe/London',
    segment: 'diaspora_uk',
    version: 3,
    createdAt: '2026-10-12T09:00:00.000Z',
    buyer: {
      since: '2026-10-12T09:00:00.000Z',
      archivedAt: null,
      can: { edit: true, archive: false, restore: false },
      sharedFieldsLocked: null,
    },
    vendor: null,
    can: { addBuyerRole: false },
    ...over,
  }
}

export function matchFixture(over: Partial<ContactMatch> = {}): ContactMatch {
  return {
    id: '0193a000-0000-7000-8000-000000000201',
    name: 'BUA Distributors Ltd',
    kind: 'company',
    matchedOn: ['phone'],
    roles: ['vendor'],
    buyerSince: null,
    buyerArchived: false,
    canOpen: true,
    canCreateAnyway: true,
    ...over,
  }
}

/** Ifeoma's KYC, saved by Grace and waiting for someone else to verify. */
export function kycFixture(over: Partial<KycDetail> = {}): KycDetail {
  return {
    contactId: '0193a000-0000-7000-8000-000000000101',
    status: 'pending',
    directorName: null,
    idType: 'passport',
    idIssuingCountry: 'NG',
    idMasked: '•••••4921',
    idExpiresOn: '2030-03-03',
    idExpired: false,
    idScan: {
      fileId: '0193a000-0000-7000-8000-000000000301',
      name: 'ID scan',
      contentType: 'image/jpeg',
      sizeBytes: 120_000,
      addedAt: '2026-12-07T10:00:00.000Z',
    },
    cacCertificate: null,
    address: '40 Peckham High Street, London',
    occupation: 'Nurse',
    sourceOfFunds: 'savings_investments',
    sourceOfFundsNote: null,
    pep: false,
    pepNote: null,
    savedAt: '2026-12-07T10:00:00.000Z',
    savedBy: { name: 'Grace Umeh' },
    decision: null,
    reviews: [],
    sourceOfFundsRequired: true,
    missing: [],
    version: 2,
    can: { save: true, verify: true, flag: true, openFiles: true },
    refusals: {},
    ...over,
  }
}
