import type { CloseCheck, CloseChecklist, CompanyLock, LockEvent } from '@vento/shared'

/* Month locking's test data: Victoria Gardens with October locked and November to lock. */

export const VG = '01900000-0000-7000-8000-00000000e001'
export const REQUEST = '01900000-0000-7000-8000-0000000000aa'
const ACCOUNT = '01900000-0000-7000-8000-000000002200'

export const lockedEvent = (over: Partial<LockEvent> = {}): LockEvent => ({
  id: '01900000-0000-7000-8000-00000000f001',
  kind: 'locked',
  span: { from: '2026-10-01', through: '2026-10-31', label: 'October 2026' },
  through: '2026-10-31',
  by: 'Aisha Bello',
  at: '2026-11-04T10:00:00+01:00',
  reason: null,
  openCount: 0,
  seen: [],
  approvedBy: null,
  noApprover: false,
  ...over,
})

export const company = (over: Partial<CompanyLock> = {}): CompanyLock => ({
  entityId: VG,
  companyName: 'Victoria Gardens Dev. Ltd',
  state: 'ready',
  ledgerStartOn: '2026-09-30',
  lockedThrough: '2026-10-31',
  lockable: ['2026-11-30'],
  blocked: null,
  firstLockableOn: '2026-12-01',
  reopenable: [{ from: '2026-10-01', label: 'October 2026' }],
  reopenWaiting: null,
  history: [lockedEvent()],
  canLock: true,
  canReopen: true,
  ...over,
})

export const check = (over: Partial<CloseCheck> = {}): CloseCheck => ({
  key: 'suspense',
  state: 'done',
  title: 'Suspense',
  detail: 'Nothing on suspense at 30 Nov 2026.',
  count: null,
  amount: '0.00',
  rows: [],
  more: 0,
  link: null,
  ...over,
})

export const HELD = check({
  key: 'aml_holds',
  state: 'open',
  title: 'Money held for AML review',
  detail: '2 receipts held for AML review · ₦14,000,000.00',
  count: 2,
  amount: '14000000.00',
  link: { kind: 'held_receipts', entityId: VG },
})

export const BUYER_MONEY = check({
  key: 'buyer_money',
  state: 'open',
  title: 'Buyer money held',
  detail: "1 sale differs from payments' record · ₦250,000.00",
  count: 1,
  amount: '250000.00',
  rows: [{ label: 'SUB-0142', amount: '-250000.00', subscriptionId: null }],
  link: {
    kind: 'account_ledger',
    entityId: VG,
    accountId: ACCOUNT,
    accountCode: '2200',
    accountName: 'Buyer deposits',
    from: '2026-11-01',
    to: '2026-11-30',
  },
})

export const checklist = (over: Partial<CloseChecklist> = {}): CloseChecklist => {
  const items = over.items ?? [check(), HELD]
  const open = items.filter((i) => i.state !== 'done').length
  return {
    entityId: VG,
    companyName: 'Victoria Gardens Dev. Ltd',
    span: { from: '2026-11-01', through: '2026-11-30', label: 'November 2026' },
    items,
    done: items.length - open,
    total: items.length,
    open,
    late: { count: 0, amount: '0.00', rows: [] },
    waiting: [],
    waitingMore: 0,
    waitingMoreBills: 0,
    ...over,
  }
}
