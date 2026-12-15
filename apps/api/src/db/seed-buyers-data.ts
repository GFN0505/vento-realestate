import type { ContactKind, KycIdType, KycSourceOfFunds } from '@vento/shared'

// The golden thread's buyers (Sales slice 2 plan §9). Every person, phone and ID number is made
// up: NINs start with 000 and passports with X, so none can be a real one. Expiry dates count
// from the seed day.

export type BuyerKycSeed = {
  directorName?: string
  idType: KycIdType
  idIssuingCountry?: string
  idNumber: string
  /** Days from the seed day (passports and licences). */
  expiresInDays?: number
  occupation?: string
  sourceOfFunds?: KycSourceOfFunds
  pep: boolean
  /** What Ngozi does after Grace saves it; none leaves it pending. */
  review?: { outcome: 'verified' } | { outcome: 'flagged'; note: string }
}

export type BuyerSeed = {
  kind: ContactKind
  name: string
  phone: string
  email?: string
  country: string
  city?: string
  timeZone?: string
  address?: string
  rcNumber?: string
  kyc?: BuyerKycSeed
}

export const BUYER_SEEDS: readonly BuyerSeed[] = [
  {
    kind: 'individual',
    name: 'Adaeze Okonkwo',
    phone: '+2348034127781',
    email: 'adaeze.okonkwo@example.com',
    country: 'NG',
    city: 'Lekki',
    address: '7 Fola Osibo Road, Lekki Phase 1, Lagos',
    kyc: {
      idType: 'nin',
      idNumber: '00012343921',
      occupation: 'Architect',
      sourceOfFunds: 'employment',
      pep: false,
      review: { outcome: 'verified' },
    },
  },
  {
    kind: 'individual',
    name: 'Chidi Eze',
    phone: '+447911123456',
    email: 'chidi.eze@example.com',
    country: 'GB',
    city: 'Manchester',
    timeZone: 'Europe/London',
    address: '12 Deansgate, Manchester M3 2BW',
    kyc: {
      idType: 'passport',
      idIssuingCountry: 'NG',
      idNumber: 'X00004921',
      expiresInDays: 3 * 365,
      occupation: 'Engineer',
      sourceOfFunds: 'employment',
      pep: false,
      review: { outcome: 'verified' },
    },
  },
  {
    kind: 'individual',
    name: 'Ifeoma Nnaji',
    phone: '+447700900123',
    email: 'ifeoma.nnaji@example.com',
    country: 'GB',
    city: 'London',
    address: '40 Peckham High Street, London SE15 5DT',
    kyc: {
      idType: 'passport',
      idIssuingCountry: 'NG',
      idNumber: 'X00007730',
      expiresInDays: 5 * 365,
      occupation: 'Nurse',
      sourceOfFunds: 'savings_investments',
      pep: false,
    },
  },
  {
    kind: 'individual',
    name: 'Tunde Bakare',
    phone: '+2348051182290',
    // Slice 7: Send reminder emails him in J-SAL-04 (fictional, as every seeded address).
    email: 'tunde.bakare@example.com',
    country: 'NG',
    city: 'Ikeja',
    address: '22 Allen Avenue, Ikeja, Lagos',
    kyc: {
      idType: 'nin',
      idNumber: '00051182290',
      occupation: 'Trader',
      sourceOfFunds: 'business',
      pep: false,
      review: { outcome: 'verified' },
    },
  },
  // Payments slice 2: a Lekki Pearl buyer whose large cash payment is held for AML review.
  {
    kind: 'individual',
    name: 'Kelechi Nwosu',
    phone: '+2348023345561',
    email: 'kelechi.nwosu@example.com',
    country: 'NG',
    city: 'Lagos',
    address: '7 Admiralty Way, Lekki Phase 1, Lagos',
    kyc: {
      idType: 'nin',
      idNumber: '00023345561',
      occupation: 'Importer',
      sourceOfFunds: 'business',
      pep: false,
      review: { outcome: 'verified' },
    },
  },
  { kind: 'individual', name: 'Bola Ade', phone: '+2348097710042', country: 'NG' },
  // Sales slice 7: Femi Adebayo's Lekki Pearl sale was defaulted, his refund part paid.
  {
    kind: 'individual',
    name: 'Femi Adebayo',
    phone: '+2348031207745',
    email: 'femi.adebayo@example.com',
    country: 'NG',
    city: 'Lagos',
    address: '14 Bourdillon Road, Ikoyi, Lagos',
    kyc: {
      idType: 'nin',
      idNumber: '00031207745',
      occupation: 'Engineer',
      sourceOfFunds: 'employment',
      pep: false,
      review: { outcome: 'verified' },
    },
  },
  // Sales slice 7: Yusuf Bello's offer, nothing received, is the one the e2e cancels at once.
  { kind: 'individual', name: 'Yusuf Bello', phone: '+2348065521184', country: 'NG' },
  {
    kind: 'company',
    name: 'Ebube Holdings Ltd',
    phone: '+23412704455',
    email: 'accounts@ebubeholdings.example.com',
    country: 'NG',
    rcNumber: 'RC 1567234',
    address: '5 Adeola Odeku Street, Victoria Island, Lagos',
    kyc: {
      directorName: 'Ebube Nwosu',
      idType: 'nin',
      idNumber: '00015672340',
      sourceOfFunds: 'business',
      pep: false,
      review: {
        outcome: 'flagged',
        note: "Name on the CAC certificate doesn't match the RC search. Asked for the certified copy.",
      },
    },
  },
]
