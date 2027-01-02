import type {
  PaystackCompanyCard,
  PreparePaystackOutput,
  SettlementRow,
  VirtualAccountRow,
} from '@vento/shared'

// Fictional golden-thread data for the Integrations tests (docs/journeys/00-golden-thread.md).

export const VG = '0190a0c0-0000-7000-8000-00000000a001'
export const PARKVIEW = '0190a0c0-0000-7000-8000-00000000a002'
export const WEMA = '0190a0c0-0000-7000-8000-00000000b001'
export const GTB = '0190a0c0-0000-7000-8000-00000000b002'
export const CONNECTION = '0190a0c0-0000-7000-8000-00000000c001'
export const PENDING = '0190a0c0-0000-7000-8000-00000000c002'
export const REQUEST = '0190a0c0-0000-7000-8000-00000000d001'
export const CHIDI = '0190a0c0-0000-7000-8000-00000000e001'
export const ADAEZE = '0190a0c0-0000-7000-8000-00000000e002'
export const WEBHOOK = `https://app.realestate.ventoerp.com/api/webhooks/paystack/${CONNECTION}`

/** No settlement read yet (Finance slice 13): the card's settlements line before the first one. */
export const NO_SETTLEMENTS = {
  lastSettledOn: null,
  lastPaid: null,
  currency: null,
  lastCheck: null,
  readAt: null,
  failing: false,
  flagged: 0,
  flag: null,
} as const

const NOW = new Date()
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString()

export function cardFixture(overrides: Partial<PaystackCompanyCard> = {}): PaystackCompanyCard {
  return {
    entity: { id: VG, name: 'Victoria Gardens Dev. Ltd' },
    canConnect: true,
    connection: null,
    pending: null,
    settlementOptions: [{ id: WEMA, label: 'Wema Bank ··6789' }],
    paused: null,
    ...overrides,
  }
}

type Connection = NonNullable<PaystackCompanyCard['connection']>

export function connectionFixture(overrides: Partial<Connection> = {}): Connection {
  return {
    id: CONNECTION,
    status: 'live',
    mode: 'live',
    keyLast4: 'a91c',
    settlesTo: { id: WEMA, label: 'Wema Bank ··6789' },
    webhookUrl: WEBHOOK,
    webhookReachable: true,
    connectedAt: ago(3 * 86_400_000),
    connectedBy: 'Olumide Bankole',
    lastEventAt: ago(2 * 60_000),
    flag: null,
    dva: { status: 'available', bankName: 'Wema Bank', message: null },
    virtualAccounts: { active: 210, pending: 0, failed: 2, needed: 212 },
    payments: { lastReceiptAt: null, stuck: 0, settlements: NO_SETTLEMENTS },
    settlementRequest: null,
    endedAt: null,
    endedBy: null,
    version: 1,
    ...overrides,
  }
}

export function waitingFixture(): PaystackCompanyCard {
  return cardFixture({
    pending: {
      id: PENDING,
      mode: 'live',
      keyLast4: 'a91c',
      settlesTo: { id: WEMA, label: 'Wema Bank ··6789' },
      sameAccount: null,
      buyersExpected: 212,
      request: { id: REQUEST, waitingFor: 'Olumide Bankole' },
      preparedAt: ago(60_000),
      webhookUrl: WEBHOOK,
    },
  })
}

export function preparedFixture(overrides: Partial<PreparePaystackOutput> = {}) {
  return {
    pendingId: PENDING,
    mode: 'live',
    keyLast4: 'a91c',
    dva: { status: 'available', bankName: 'Wema Bank', message: null },
    sameAccount: null,
    buyersExpected: 212,
    overLimit: false,
    ...overrides,
  } satisfies PreparePaystackOutput
}

export function accountRowFixture(overrides: Partial<VirtualAccountRow> = {}): VirtualAccountRow {
  return {
    id: '0190a0c0-0000-7000-8000-00000000f001',
    contact: { id: CHIDI, name: 'Chidi Eze' },
    status: 'failed',
    reason: { code: 'missing_phone', words: 'No phone number' },
    account: null,
    updatedAt: ago(60_000),
    ...overrides,
  }
}

export const SETTLEMENT = '0190a0c0-0000-7000-8000-00000000f101'

/** Settlement 3090024: ₦6,968,167.00 into Wema ··6789, adding up (golden thread). */
export function settlementFixture(overrides: Partial<SettlementRow> = {}): SettlementRow {
  return {
    id: SETTLEMENT,
    settledOn: '2027-01-02',
    paid: '6968167.00',
    currency: 'NGN',
    payments: 3,
    expected: '6968167.00',
    difference: '0.00',
    deductions: null,
    check: 'agrees',
    checkWords: 'adds up',
    unknownReferences: [],
    bankAccount: { id: WEMA, label: 'Wema Bank ··6789' },
    entry: { id: '0190a0c0-0000-7000-8000-00000000f201', number: 'JE-0140' },
    explained: null,
    ...overrides,
  }
}

/** The ₦2,000.00 short one on 14 Jan 2027. */
export const shortSettlement = () =>
  settlementFixture({
    id: '0190a0c0-0000-7000-8000-00000000f102',
    settledOn: '2027-01-14',
    paid: '2477167.00',
    expected: '2479167.00',
    difference: '-2000.00',
    check: 'differs',
    checkWords: '₦2,000.00 short of its payments',
  })
