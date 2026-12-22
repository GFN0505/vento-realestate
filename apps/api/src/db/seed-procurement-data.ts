import type { ContactKind, ContactRole, RegistrationBody, VendorTrade } from '@vento/shared'

// The golden thread's vendors and contractors (plan §10, PR 2). Fictional: names, RC numbers,
// TINs and phone numbers are made up. Expiry dates count from the run day, so Bayo's CORBON is
// always 10 days from expiring and Ikeja Piling's COREN always 60 days past.

export type VendorSeed = {
  name: string
  kind: ContactKind
  roles: ContactRole[]
  trades: VendorTrade[]
  rcNumber?: string
  tin?: string
  vatRegistered: boolean
  phone?: string
  paymentTerms?: string
  registration?: { body: RegistrationBody; number: string; expiresInDays: number }
  /** A quote dated the run day, through Add quote with the vendor (cement and rebar, J-PRJ-03). */
  quotes?: { material: string; rate: string }[]
}

export const VENDOR_SEEDS: readonly VendorSeed[] = [
  {
    name: 'BUA Distributors Ltd',
    kind: 'company',
    roles: ['vendor'],
    trades: ['cement_blocks'],
    rcNumber: 'RC 1029384',
    tin: '20417765-0001',
    vatRegistered: true,
    phone: '0803 000 4101',
    paymentTerms: '30 days after delivery',
    // ₦9,800 a bag, the library's latest: the best recent price PO-0007 is raised at.
    quotes: [{ material: 'Cement 42.5R', rate: '9800' }],
  },
  {
    name: 'African Steel Mills',
    kind: 'company',
    roles: ['vendor'],
    trades: ['steel'],
    rcNumber: 'RC 884120',
    tin: '18833021-0001',
    vatRegistered: true,
    phone: '0805 000 2290',
    paymentTerms: 'Payment before loading',
    quotes: [{ material: 'Y12 rebar', rate: '1250000' }],
  },
  {
    name: 'Lekki Building Supplies',
    kind: 'company',
    roles: ['vendor'],
    trades: ['aggregates', 'cement_blocks'],
    vatRegistered: false,
    phone: '0809 000 3318',
  },
  {
    name: 'Lagos Roofing Co.',
    kind: 'company',
    roles: ['vendor', 'contractor'],
    trades: ['roofing'],
    rcNumber: 'RC 1550672',
    vatRegistered: true,
    registration: { body: 'coren', number: 'R.48213', expiresInDays: 240 },
  },
  {
    name: 'Bayo Finishes Ltd',
    kind: 'company',
    roles: ['contractor'],
    trades: ['finishing'],
    vatRegistered: false,
    registration: { body: 'corbon', number: 'CB/LA/2291', expiresInDays: 10 },
  },
  {
    name: 'Ikeja Piling Services',
    kind: 'company',
    roles: ['contractor'],
    trades: ['piling_foundations'],
    rcNumber: 'RC 670045',
    vatRegistered: true,
    registration: { body: 'coren', number: 'R.30577', expiresInDays: -60 },
  },
]
