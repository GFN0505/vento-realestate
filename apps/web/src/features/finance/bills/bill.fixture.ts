import type { Bill, BillDraft, Unbilled, VendorTaxSummary } from '@vento/shared'

/*
 * The golden thread's bill (Finance slice 8): BUA Distributors' invoice for 800 bags of cement
 * on PO-0007 for Victoria Gardens, in Victoria Gardens Dev. Ltd.
 */

export const ENTITY = '0193a000-0000-7000-8000-000000000101'
export const VENDOR = '0193a000-0000-7000-8000-000000000801'
export const PO = '0193a000-0000-7000-8000-000000000901'
export const PO_LINE = '0193a000-0000-7000-8000-000000000911'
export const PROJECT = '0193a000-0000-7000-8000-000000000301'
export const PHASE = '0193a000-0000-7000-8000-000000000311'
export const BILL = '0193a000-0000-7000-8000-000000000a01'
export const FILE = '0193a000-0000-7000-8000-000000000b01'

export function vendorTaxFixture(patch: Partial<VendorTaxSummary> = {}): VendorTaxSummary {
  return {
    id: VENDOR,
    name: 'BUA Distributors Ltd',
    kind: 'company',
    roles: ['vendor'],
    trades: ['cement_blocks'],
    archived: false,
    vatRegistered: true,
    resident: true,
    state: 'Lagos',
    smallBusiness: false,
    taxId: { form: 'company_tin', last4: '0001' },
    ...patch,
  }
}

export function unbilledFixture(patch: Partial<Unbilled> = {}): Unbilled {
  return {
    purchaseOrder: {
      id: PO,
      reference: 'PO-0007',
      status: 'partially_received',
      entityId: ENTITY,
      vendorId: VENDOR,
      project: { id: PROJECT, name: 'Victoria Gardens' },
    },
    lines: [
      {
        purchaseOrderLineId: PO_LINE,
        position: 1,
        kind: 'goods',
        description: 'Cement 42.5R',
        unit: 'bag',
        phase: { id: PHASE, phase: 'substructure' },
        rate: '4900.00',
        ordered: '2000.000',
        received: '2000.000',
        billed: '1200.000',
        held: '0.000',
        available: '800.000',
        deliveries: [],
      },
    ],
    vatOnPoRate: '7.5000',
    ...patch,
  }
}

export function draftFixture(patch: Partial<BillDraft> = {}): BillDraft {
  return {
    entityId: ENTITY,
    companyName: 'Victoria Gardens Dev. Ltd',
    books: 'ready',
    ledgerStartOn: '2026-01-01',
    lockedThrough: null,
    firstOpenDay: '2026-12-29',
    vendor: vendorTaxFixture(),
    purchaseOrders: [
      {
        id: PO,
        reference: 'PO-0007',
        projectName: 'Victoria Gardens',
        available: '800.000',
        received: '2000.000',
        unit: 'bag',
      },
    ],
    purchaseOrder: unbilledFixture(),
    vatRule: { rate: '7.5000', source: 'VAT Act', verified: true },
    billDate: '2026-12-29',
    dueDate: '2027-01-28',
    oldBooksBalance: null,
    ...patch,
  }
}

export function billFixture(patch: Partial<Bill> = {}): Bill {
  return {
    id: BILL,
    number: 'BILL-0001',
    entityId: ENTITY,
    companyName: 'Victoria Gardens Dev. Ltd',
    vendor: { id: VENDOR, name: 'BUA Distributors Ltd' },
    invoiceNumber: 'BUA-INV-55821',
    invoiceDate: '2026-12-20',
    billDate: '2026-12-20',
    dueDate: '2027-01-19',
    dueWords: 'Due 19 Jan 2027',
    overdue: false,
    total: '4214000.00',
    status: 'draft',
    purchaseOrder: 'PO-0007',
    waitingFor: null,
    version: 1,
    note: null,
    lines: [
      {
        id: '0193a000-0000-7000-8000-000000000a11',
        position: 1,
        kind: 'po',
        description: 'Cement 42.5R',
        unit: 'bag',
        quantity: '800.000',
        rate: '4900.00',
        poRate: '4900.00',
        rateDiffers: null,
        purchaseOrderLineId: PO_LINE,
        project: { id: PROJECT, name: 'Victoria Gardens' },
        phase: { id: PHASE, phase: 'substructure' },
        costRole: null,
        account: null,
        amount: '3920000.00',
        vat: 'standard',
        vatAmount: '294000.00',
        noVatReason: null,
        whtCategory: 'supply_goods',
        clearedNgn: null,
        takes: [],
      },
    ],
    totals: {
      subtotal: '3920000.00',
      vat: '294000.00',
      rounding: '0.00',
      total: '4214000.00',
      invoiceTotal: '4214000.00',
    },
    vatRule: { rate: '7.5000', source: 'VAT Act', verified: true },
    vatOnCosts: null,
    match: null,
    vatOnPo: null,
    whtPreview: null,
    vendorTax: vendorTaxFixture(),
    invoiceFile: {
      id: FILE,
      name: 'bua-inv-55821.pdf',
      contentType: 'application/pdf',
      sizeBytes: 182_000,
    },
    entry: null,
    voidEntry: null,
    voided: null,
    createdBy: 'Funke Adebayo',
    history: [{ kind: 'created', by: 'Funke Adebayo', at: '2026-12-20T09:00:00.000Z', note: null }],
    waiting: null,
    voidWaiting: null,
    voidEnded: null,
    cameBack: null,
    paid: '0.00',
    outstanding: '4214000.00',
    payments: [],
    can: { edit: true, send: true, void: false, pay: false, reversePayment: false },
    ...patch,
  }
}
