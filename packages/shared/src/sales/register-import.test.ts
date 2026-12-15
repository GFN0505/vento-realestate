import { describe, expect, it } from 'vitest'
import { checkRegisterRow, checkRegisterRows, countRegisterRows } from './register-check'
import {
  REGISTER_FIELD_SYNONYMS,
  REGISTER_FIELDS,
  type RegisterCells,
  type RegisterCheckContext,
  type RegisterRowFixes,
  registerMappingProblem,
  suggestRegisterField,
} from './register-import'

// The sales register's row checker (plan §8): every problem code, the plan and schedule it works
// out, and the mapping rules. Parkview Residences: types "Terrace 3-bed" and "Detached 5-bed",
// Block A, the 24-month plan (30% at least), today 14 Dec 2026 in Lagos.

const TODAY = '2026-12-14'

const ctx = (over: Partial<RegisterCheckContext> = {}): RegisterCheckContext => ({
  today: TODAY,
  importDay: TODAY,
  landBlocked: false,
  units: new Map([
    ['a-01', { id: 'u1', number: 'A-01', status: 'available', archived: false, held: false }],
    ['a-02', { id: 'u2', number: 'A-02', status: 'reserved', archived: false, held: true }],
    ['a-03', { id: 'u3', number: 'A-03', status: 'subscribed', archived: false, held: true }],
  ]),
  types: [
    { id: 't1', name: 'Terrace 3-bed', kind: 'house', sizeSqm: '180.00' },
    { id: 't2', name: 'Detached 5-bed', kind: 'house', sizeSqm: '350.00' },
  ],
  areas: [{ id: 'b1', name: 'Block A' }],
  templates: [{ id: 'p24', name: '24 months', depositMinPercent: '30.00', maxMonths: 24 }],
  matches: new Map([
    [
      'phone:2348031234567',
      { contactId: 'c1', name: 'Chidi Eze', via: 'phone', isBuyer: true, reachable: true },
    ],
  ]),
  ...over,
})

const sold: RegisterCells = {
  unitNumber: 'B-01',
  unitType: 'Terrace 3-bed',
  buyerName: 'Amaka Obi',
  phone: '0805 555 0101',
  contractPrice: '85m',
  subscribedOn: '01/06/2026',
  plan: '24 months',
  deposit: '30%',
  months: '24',
  paidToDate: '₦40,000,000',
  paidAsAt: '30/11/2026',
}

const check = (cells: RegisterCells, fixes: RegisterRowFixes = {}, c = ctx()) =>
  checkRegisterRow({ rowNumber: 2, cells, fixes }, c)
const codes = (cells: RegisterCells, fixes: RegisterRowFixes = {}, c = ctx()) =>
  check(cells, fixes, c).problems.map((p) => p.code)

describe('checkRegisterRow: a sold row', () => {
  it('reads a sale on the 24-month plan with paid to date', () => {
    const row = check(sold)
    expect(row.status).toBe('ready')
    expect(row.values.unit).toMatchObject({ number: 'B-01', existing: null, type: { id: 't1' } })
    expect(row.values.unit.sizeSqm).toBe('180.00')
    expect(row.values.buyer).toMatchObject({ phone: '+2348055550101', country: 'NG', match: null })
    expect(row.values.sale).toMatchObject({
      contractPrice: '85000000.00',
      currency: 'NGN',
      planTemplateId: 'p24',
      planName: '24 months',
      depositMinPercent: '30.00',
      depositAmount: '25500000.00',
      months: 24,
    })
    expect(row.values.opening).toEqual({
      amount: '40000000.00',
      currency: 'NGN',
      asAt: '2026-11-30',
    })
    expect(row.problems.map((p) => [p.code, p.severity])).toEqual([['money_read_as', 'note']])
    expect(row.problems[0]?.message).toBe('Read 85m as ₦85,000,000.00')
  })

  it('notes a buyer already in Vento Real Estate, and sets the match aside on request', () => {
    const cells = { ...sold, phone: '08031234567' }
    expect(check(cells).problems.find((p) => p.code === 'buyer_match')?.message).toBe(
      'Matches Chidi Eze · same phone',
    )
    const aside = check(cells, { buyer: 'new' }).values.buyer
    expect(aside).toMatchObject({ match: null, matchSetAside: true })
  })

  it('refuses a reserved unit and a sold one, and reuses an available one', () => {
    expect(codes({ ...sold, unitNumber: 'A-02' })).toContain('unit_reserved')
    expect(codes({ ...sold, unitNumber: 'a-03' })).toContain('unit_taken')
    expect(check({ ...sold, unitNumber: 'A-01' }).values.unit.existing).toEqual({
      id: 'u1',
      status: 'available',
    })
  })

  it('asks for a type that is not on the project, and creates it on a fix', () => {
    const cells = { ...sold, unitType: 'Terrace 4-bed', sizeSqm: '200' }
    expect(codes(cells)).toContain('type_unknown')
    const fixed = check(cells, { type: { createKind: 'house' } })
    expect(fixed.status).toBe('ready')
    expect(fixed.values.unit.type).toEqual({ newName: 'Terrace 4-bed', kind: 'house' })
  })

  it('refuses an unknown block until one is picked or left blank', () => {
    expect(codes({ ...sold, block: 'Block Z' })).toContain('block_unknown')
    expect(check({ ...sold, block: 'Block Z' }, { areaId: null }).status).toBe('ready')
    expect(check({ ...sold, block: 'block a' }).values.unit.areaId).toBe('b1')
  })

  it('refuses a price it cannot place the point in', () => {
    expect(codes({ ...sold, contractPrice: '1.234,56' })).toContain('money_ambiguous')
  })

  it('needs a rate for a foreign price, and stores its naira value', () => {
    const gbp = { ...sold, contractPrice: '£250k', paidToDate: '', paidAsAt: '' }
    expect(codes(gbp)).toContain('fx_needed')
    const rated = check({ ...gbp, fxRate: '1,960', fxRateSource: 'CBN' })
    expect(rated.values.sale).toMatchObject({
      currency: 'GBP',
      contractPrice: '250000.00',
      contractPriceNgn: '490000000.00',
      fx: { rate: '1960.000000', source: 'cbn_official', date: '2026-06-01' },
    })
  })

  it('refuses unreadable and future dates', () => {
    expect(codes({ ...sold, subscribedOn: '06/15/2026' })).toContain('date_unreadable')
    expect(codes({ ...sold, subscribedOn: '15/12/2026' })).toContain('date_future')
  })

  it('refuses a sale made on the import day or after it', () => {
    expect(codes({ ...sold, subscribedOn: '14/12/2026' })).toContain('sale_not_before_import')
    // Started yesterday, checked today: yesterday's sale is new too.
    const started = ctx({ importDay: '2026-12-13' })
    expect(codes({ ...sold, subscribedOn: '13/12/2026' }, {}, started)).toContain(
      'sale_not_before_import',
    )
    expect(codes({ ...sold, subscribedOn: '12/12/2026' }, {}, started)).not.toContain(
      'sale_not_before_import',
    )
  })

  it('refuses a first instalment on or before the sale date', () => {
    expect(codes({ ...sold, firstDueOn: '01/06/2026' })).toContain('first_due_before_sale')
  })

  it('reads 30% and 30 as a percentage, and 25,500,000 as an amount', () => {
    expect(check({ ...sold, deposit: '30' }).values.sale?.deposit).toEqual({
      by: 'percent',
      percent: '30.00',
    })
    const amount = check({ ...sold, deposit: '25,500,000' }).values.sale
    expect(amount).toMatchObject({
      deposit: { by: 'amount', amount: '25500000.00' },
      depositMinPercent: '30.00',
    })
  })

  it('refuses a deposit amount in another currency than the price', () => {
    const problem = check({ ...sold, deposit: '£25,000' }).problems.find(
      (x) => x.field === 'deposit',
    )
    expect(problem).toMatchObject({
      code: 'currency_conflict',
      message: 'The deposit must be in NGN, like the price.',
    })
  })

  it('notes a rate rounded to 6 decimal places', () => {
    const gbp = {
      ...sold,
      contractPrice: '£250k',
      paidToDate: '',
      paidAsAt: '',
      fxRateSource: 'CBN',
    }
    expect(codes({ ...gbp, fxRate: '1960.1234567' })).toContain('fx_rounded')
    expect(codes({ ...gbp, fxRate: '1960.123456' })).not.toContain('fx_rounded')
  })

  it('keeps an RC number in the profile’s form, and refuses anything else or an ID number', () => {
    expect(check({ ...sold, rcNumber: 'rc-1789234' }).values.buyer?.rcNumber).toBe('RC 1789234')
    expect(codes({ ...sold, rcNumber: 'BN 12345' })).toContain('rc_number_invalid')
    const nin = check({ ...sold, rcNumber: '12345678901' })
    expect(nin.problems.find((x) => x.field === 'rcNumber')?.message).toMatch(/NIN or BVN/)
    expect(nin.values.buyer?.rcNumber ?? null).toBeNull()
  })

  it('refuses a deposit or months out of range', () => {
    expect(codes({ ...sold, deposit: '0.5%' })).toContain('deposit_range')
    expect(codes({ ...sold, deposit: '₦90m' })).toContain('deposit_range')
    expect(codes({ ...sold, months: '121' })).toContain('months_range')
  })

  it('reads an outright sale with 0 months, and refuses 0 months with a part deposit', () => {
    const outright = check({ ...sold, plan: '', deposit: '', months: 'Outright', paidToDate: '' })
    expect(outright.values.sale).toMatchObject({
      months: 0,
      planName: 'Outright',
      planTemplateId: null,
    })
    expect(codes({ ...sold, deposit: '30%', months: '0' })).toContain('schedule_months')
    const own = check({ ...sold, plan: '', months: '12' }).values.sale
    expect(own).toMatchObject({ planTemplateId: null, planName: '12 months' })
  })

  it('refuses paid to date above the price, before the sale, or in the future', () => {
    const over = check({ ...sold, paidToDate: '₦86,000,000' }).problems
    expect(over.find((p) => p.code === 'paid_over_total')?.message).toBe(
      '₦1,000,000.00 more than the price: check the figure.',
    )
    expect(codes({ ...sold, paidAsAt: '31/05/2026' })).toContain('as_at_before_sale')
    expect(codes({ ...sold, paidAsAt: '15/12/2026' })).toContain('date_future')
  })

  it('asks for the as-at date, and takes it from a fix', () => {
    expect(codes({ ...sold, paidAsAt: '' })).toContain('as_at_missing')
    const fixed = check({ ...sold, paidAsAt: '' }, { asAt: '2026-11-30' })
    expect(fixed.values.opening?.asAt).toBe('2026-11-30')
  })

  it('needs a phone it can use, and a time zone where the country has several', () => {
    expect(codes({ ...sold, phone: '12' })).toContain('phone_needed')
    const us = { ...sold, phone: '+1 212 555 0101', country: 'United States' }
    expect(codes(us)).toContain('time_zone_needed')
    expect(check(us, { timeZone: 'America/New_York' }).status).toBe('ready')
  })

  it('notes a sale on blocked land, and imports it all the same', () => {
    const row = check(sold, {}, ctx({ landBlocked: true }))
    expect(row.status).toBe('ready')
    expect(row.problems.map((p) => p.code)).toContain('blocked_land')
  })

  it('refuses sale columns without a buyer', () => {
    expect(codes({ unitNumber: 'B-02', unitType: 'Terrace 3-bed', contractPrice: '85m' })).toEqual([
      'buyer_missing',
    ])
  })
})

describe('checkRegisterRow: Allocated on', () => {
  it('records an allocation made before Vento Real Estate, with a note and no threshold', () => {
    // ₦40m of ₦85m paid (47%): a paper allocation is taken as it is.
    const row = check({ ...sold, allocatedOn: '15/09/2026' })
    expect(row.status).toBe('ready')
    expect(row.values.allocatedOn).toBe('2026-09-15')
    expect(row.problems).toContainEqual({
      field: 'allocatedOn',
      code: 'allocated_before_vento',
      message: 'Allocated before Vento Real Estate · no letter',
      severity: 'note',
    })
  })

  it('leaves a row without the column unallocated', () => {
    expect(check(sold).values.allocatedOn).toBeNull()
  })

  it('refuses an unreadable date, one before the sale, and one after today', () => {
    expect(codes({ ...sold, allocatedOn: '31/02/2026' })).toContain('date_unreadable')
    expect(codes({ ...sold, allocatedOn: '31/05/2026' })).toContain('allocated_before_sale')
    expect(codes({ ...sold, allocatedOn: '15/12/2026' })).toContain('date_future')
  })

  it('refuses the import day and after it, as for the sale', () => {
    const c = ctx({ importDay: '2026-12-10' })
    expect(check({ ...sold, allocatedOn: '09/12/2026' }, {}, c).status).toBe('ready')
    for (const day of ['10/12/2026', '11/12/2026']) {
      const row = check({ ...sold, allocatedOn: day }, {}, c)
      expect(row.problems.map((p) => p.code)).toContain('allocated_after_import_day')
      expect(row.problems.find((p) => p.code === 'allocated_after_import_day')?.message).toMatch(
        /on or after the day this import started/,
      )
      expect(row.values.allocatedOn).toBeNull()
    }
  })

  it('notes paid to date as at a day before the allocation, and still imports it', () => {
    const row = check({ ...sold, paidAsAt: '31/08/2026', allocatedOn: '15/09/2026' })
    expect(row.status).toBe('ready')
    expect(row.problems).toContainEqual({
      field: 'paidAsAt',
      code: 'paid_before_allocation',
      message: 'Paid to date is as at 31 Aug 2026; record payments since then.',
      severity: 'note',
    })
    expect(codes({ ...sold, allocatedOn: '15/09/2026' })).not.toContain('paid_before_allocation')
  })

  it('mentions the allocation in the blocked-land note', () => {
    const c = ctx({ landBlocked: true })
    const note = check({ ...sold, allocatedOn: '15/09/2026' }, {}, c).problems.find(
      (p) => p.code === 'blocked_land',
    )
    expect(note?.message).toBe(
      'On land under a caveat: this records an existing sale and its allocation; new sales and allocations stay blocked.',
    )
  })

  it('refuses it on a row without a buyer', () => {
    const row = check({ unitNumber: 'B-09', unitType: 'Terrace 3-bed', allocatedOn: '15/09/2026' })
    expect(row.problems.map((p) => p.code)).toEqual(['buyer_missing'])
    expect(row.values.allocatedOn).toBeNull()
  })

  it('counts the ready allocated sales', () => {
    const rows = checkRegisterRows(
      [
        { rowNumber: 2, cells: { ...sold, allocatedOn: '15/09/2026' }, fixes: {} },
        { rowNumber: 3, cells: { ...sold, unitNumber: 'B-02' }, fixes: {} },
        {
          rowNumber: 4,
          cells: { ...sold, unitNumber: 'B-03', allocatedOn: '15/09/2026' },
          fixes: { skip: true },
        },
      ],
      ctx(),
    )
    expect(countRegisterRows(rows).allocated).toBe(1)
  })
})

describe('checkRegisterRow: an unsold row', () => {
  it('adds an available unit with its type’s size, or leaves an existing one', () => {
    const row = check({ unitNumber: 'b-09', unitType: 'Detached 5-bed' })
    expect(row).toMatchObject({ status: 'ready', sold: false })
    expect(row.values.unit).toMatchObject({ number: 'B-09', sizeSqm: '350.00' })
    expect(codes({ unitNumber: 'A-03', unitType: 'Terrace 3-bed' })).toEqual(['unit_exists'])
  })
})

describe('checkRegisterRows', () => {
  it('refuses a unit number used twice and gives a new type the first stated size', () => {
    const rows = checkRegisterRows(
      [
        {
          rowNumber: 3,
          cells: { unitNumber: 'C-01', unitType: 'Loft' },
          fixes: { type: { createKind: 'flat' } },
        },
        {
          rowNumber: 2,
          cells: { unitNumber: 'C-01', unitType: 'Loft', sizeSqm: '90' },
          fixes: { type: { createKind: 'flat' } },
        },
      ],
      ctx(),
    )
    expect(rows.map((r) => r.status)).toEqual(['ready', 'needs_fix'])
    expect(rows[1]?.values.unit.sizeSqm).toBe('90.00')
    expect(rows[1]?.problems.at(-1)?.message).toBe('C-01 is also on row 2. Skip one of them.')
  })

  it('counts ready rows, shared buyers, money per currency and groups to fix', () => {
    const rows = checkRegisterRows(
      [
        { rowNumber: 2, cells: sold, fixes: {} },
        { rowNumber: 3, cells: { ...sold, unitNumber: 'B-02' }, fixes: {} },
        { rowNumber: 4, cells: { ...sold, unitNumber: 'B-03', unitType: 'Loft' }, fixes: {} },
        { rowNumber: 5, cells: { unitNumber: 'A-01', unitType: 'Terrace 3-bed' }, fixes: {} },
      ],
      ctx(),
    )
    expect(countRegisterRows(rows)).toEqual({
      ready: 3,
      needsFix: 1,
      skipped: 0,
      units: { new: 2, existing: 1 },
      sales: 2,
      allocated: 0,
      buyers: { new: 1, matched: 0 },
      paid: [{ currency: 'NGN', amount: '80000000.00' }],
      blockedRows: 0,
      groups: [{ kind: 'type', key: 'loft', label: 'Loft', rows: 1 }],
    })
  })
})

describe('mapping and headings', () => {
  it('maps a typical register’s headings', () => {
    const headings = [
      'Plot No',
      'House Type',
      'Client Name',
      'Phone',
      'Amount Paid',
      'Tenure',
      '1st Due',
    ]
    expect(headings.map(suggestRegisterField)).toEqual([
      'unitNumber',
      'unitType',
      'buyerName',
      'phone',
      'paidToDate',
      'months',
      'firstDueOn',
    ])
  })

  it('has no field for an ID number, BVN or NIN', () => {
    for (const heading of ['BVN', 'NIN', 'ID number', 'National ID', 'Passport number']) {
      expect(suggestRegisterField(heading)).toBeNull()
    }
    const words = REGISTER_FIELDS.flatMap((f) => [f, ...REGISTER_FIELD_SYNONYMS[f]])
    expect(words.filter((w) => /bvn|nin\b|passport|identity|\bid number/i.test(w))).toEqual([])
  })

  it('needs the unit, the sale columns with a buyer, and finance rights for paid to date', () => {
    expect(registerMappingProblem({ unitNumber: 'A' }, { paidAllowed: true })?.message).toBe(
      'Map a column to Unit type.',
    )
    const sale = { unitNumber: 'A', unitType: 'B', buyerName: 'C', phone: 'D', contractPrice: 'E' }
    expect(registerMappingProblem(sale, { paidAllowed: true })?.message).toBe(
      'Map a column to Subscription date.',
    )
    const paid = { ...sale, subscribedOn: 'F', paidToDate: 'G' }
    expect(registerMappingProblem(paid, { paidAllowed: false })?.code).toBe(
      'paid_to_date_not_allowed',
    )
    expect(registerMappingProblem(paid, { paidAllowed: true })).toBeNull()
    expect(
      registerMappingProblem({ unitNumber: 'A', unitType: 'A' }, { paidAllowed: true })?.message,
    ).toBe('Map each column to one field only.')
  })

  it('maps Allocated on by its headings, and only with the sale columns', () => {
    for (const h of ['Allocated on', 'Allocation date', 'Date allocated', 'Date of allocation']) {
      expect(suggestRegisterField(h)).toBe('allocatedOn')
    }
    // Too loose: a register's "Allocated" column is often a yes/no.
    expect(suggestRegisterField('Allocated')).toBeNull()
    const unitOnly = { unitNumber: 'A', unitType: 'B', allocatedOn: 'C' }
    expect(registerMappingProblem(unitOnly, { paidAllowed: true })?.message).toBe(
      'Map the buyer and sale columns to import Allocated on.',
    )
  })
})
