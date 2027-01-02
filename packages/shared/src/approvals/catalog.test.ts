import { describe, expect, it } from 'vitest'
import { defaultRoleAllows, SYSTEM_ROLE_KEYS } from '../access/default-roles'
import { PERMISSION_MODULES } from '../access/permissions'
import { Decimal } from '../common/decimal'
import { FEATURE_KEYS } from '../features/catalog'
import {
  APPROVAL_ACTION_KEYS,
  APPROVAL_ACTIONS,
  COMPANY_LEVEL_ACTION_KEYS,
  isApprovalActionKey,
  RULE_ACTION_KEYS,
  ruleActionKey,
} from './catalog'

const entries = APPROVAL_ACTION_KEYS.map((k) => [k, APPROVAL_ACTIONS[k]] as const)

describe('approvals catalog', () => {
  it('uses keys shaped like module.record.action', () => {
    for (const key of APPROVAL_ACTION_KEYS) expect(key).toMatch(/^[a-z]+\.[a-z_]+\.[a-z_]+$/)
  })

  it.each(entries)('files %s under a permission module', (_key, meta) => {
    expect(PERMISSION_MODULES).toContain(meta.module)
  })

  it.each(entries)('gives %s a label, a chip and an approve button', (_key, meta) => {
    expect(meta.label).not.toBe('')
    expect(meta.doing).not.toBe('')
    expect(meta.chip).not.toBe('')
    expect(
      meta.approveLabel({ title: 'T', recordLabel: 'Aisha Bello', amountText: null }),
    ).not.toBe('')
  })

  it.each(entries)(
    'has %s defaults name only built-in roles that can approve in its module',
    (_key, meta) => {
      for (const rule of meta.defaults) {
        expect(rule.steps.length).toBeGreaterThanOrEqual(1)
        expect(rule.steps.length).toBeLessThanOrEqual(3)
        for (const step of rule.steps) {
          expect(step.length).toBeGreaterThanOrEqual(1)
          for (const role of step) {
            expect(SYSTEM_ROLE_KEYS).toContain(role)
            expect(
              defaultRoleAllows(role, meta.module, 'approve'),
              `${role} in ${meta.module}`,
            ).toBe(true)
          }
        }
      }
    },
  )

  it.each(entries)('gives %s thresholds only when it has an amount', (_key, meta) => {
    for (const rule of meta.defaults) {
      if (rule.minAmount === null) continue
      expect(meta.hasAmount).toBe(true)
      expect(new Decimal(rule.minAmount).gt(0)).toBe(true)
    }
  })

  it('points rulesFrom only at actions with rules of their own, and gives such actions no defaults', () => {
    for (const [key, meta] of entries) {
      if (meta.rulesFrom === null) continue
      expect(APPROVAL_ACTIONS[meta.rulesFrom].rulesFrom, key).toBeNull()
      expect(APPROVAL_ACTIONS[meta.rulesFrom].module, key).toBe(meta.module)
      expect(meta.defaults, key).toEqual([])
    }
  })

  it.each(entries)('says what %s does without a rule, and which feature it needs', (key, meta) => {
    expect(['run', 'refuse']).toContain(meta.whenNoRule)
    if (meta.feature !== null) expect(FEATURE_KEYS).toContain(meta.feature)
    // Platform actions are in every plan; module actions belong to their module's feature.
    expect(meta.feature === null, key).toBe(key.startsWith('access.'))
  })

  it('keeps 0024 for the platform actions: no rule, no approval', () => {
    expect(APPROVAL_ACTIONS['access.role.update'].whenNoRule).toBe('run')
    expect(APPROVAL_ACTIONS['access.member.make_owner'].whenNoRule).toBe('run')
    expect(APPROVAL_ACTIONS['access.invitation.owner'].whenNoRule).toBe('run')
  })

  it('never clears an encumbrance on one person’s word (decision 0026)', () => {
    const meta = APPROVAL_ACTIONS['land.encumbrance.clear']
    expect(meta).toMatchObject({
      module: 'land',
      feature: 'land',
      whenNoRule: 'refuse',
      whenNoApprover: 'refuse',
      hasAmount: false,
    })
    expect(meta.defaults).toEqual([
      { minAmount: null, steps: [['land_legal', 'finance', 'admin'], ['owner']] },
    ])
  })

  it('names the clearing effect from the request, with a plain fallback', () => {
    const meta = APPROVAL_ACTIONS['land.encumbrance.clear']
    const input = { title: 'Clear caveat · Plot 22', recordLabel: 'Caveat', amountText: null }
    expect(meta.approveLabel({ ...input, actionLabel: 'Clear caveat and unblock sales' })).toBe(
      'Clear caveat and unblock sales',
    )
    expect(meta.approveLabel(input)).toBe('Clear encumbrance')
  })

  it('ships the two brick 4 defaults: role changes by owner or admin, owners by owner', () => {
    expect(APPROVAL_ACTIONS['access.role.update'].defaults).toEqual([
      { minAmount: null, steps: [['owner', 'admin']] },
    ])
    expect(APPROVAL_ACTIONS['access.member.make_owner'].defaults).toEqual([
      { minAmount: null, steps: [['owner']] },
    ])
  })

  it('lets an owner invitation follow the make-owner rules, so inviting cannot bypass them', () => {
    expect(ruleActionKey('access.invitation.owner')).toBe('access.member.make_owner')
    expect(ruleActionKey('access.role.update')).toBe('access.role.update')
    expect(RULE_ACTION_KEYS).toEqual([
      'access.role.update',
      'access.member.make_owner',
      'land.encumbrance.clear',
      'projects.boq.change',
      'projects.po.approve',
      'sales.price_list.approve',
      'sales.discount.approve',
      'finance.receipt.reverse',
      'sales.subscription.end',
      'sales.schedule.reschedule',
      'finance.opening_balances.post',
      'finance.journal.post',
      'finance.period.reopen',
      'finance.bill.approve',
      'finance.bill.void',
      'finance.bill_payment.reverse',
      'finance.wht_remittance.reverse',
      'finance.paystack.connect',
      'finance.bank_account.show',
    ])
  })

  it('posts opening balances only on an Owner’s approval, refused with no rule (Finance slice 3)', () => {
    const meta = APPROVAL_ACTIONS['finance.opening_balances.post']
    expect(meta).toMatchObject({
      module: 'accounting',
      feature: 'finance.ledger',
      label: 'Post opening balances',
      chip: 'Books',
      hasAmount: true,
      irreversible: true,
      whenNoApprover: 'sole_owner',
      whenNoRule: 'refuse',
      extraCondition: null,
      rulesFrom: null,
      defaults: [{ minAmount: null, steps: [['owner']] }],
    })
    const label = meta.approveLabel({
      title: 'Post opening balances for Victoria Gardens Dev. Ltd',
      recordLabel: 'Victoria Gardens Dev. Ltd',
      amountText: '₦1,903,000,000.00',
    })
    expect(label).toBe('Approve opening balances')
  })

  it('posts a manual journal only on Finance’s or an Owner’s approval, never the drafter’s (Finance slice 5)', () => {
    const meta = APPROVAL_ACTIONS['finance.journal.post']
    expect(meta).toMatchObject({
      module: 'accounting',
      feature: 'finance.ledger',
      label: 'Post a manual journal',
      chip: 'Journals',
      hasAmount: true,
      irreversible: false,
      whenNoApprover: 'refuse',
      whenNoRule: 'refuse',
      extraCondition: 'Not whoever drafted it',
      rulesFrom: null,
      defaults: [{ minAmount: null, steps: [['finance', 'owner']] }],
    })
    const post = { title: 'Post journal · Prepaid site insurance', recordLabel: 'Victoria Gardens' }
    expect(meta.approveLabel({ ...post, amountText: '₦1,250,000.00' })).toBe(
      'Approve ₦1,250,000.00 journal',
    )
    expect(meta.approveLabel({ ...post, amountText: null })).toBe('Approve journal')
    const reverse = { title: 'Reverse JE-0231 · Prepaid site insurance', recordLabel: 'VG' }
    expect(meta.approveLabel({ ...reverse, amountText: '₦1,250,000.00' })).toBe('Approve reversal')
  })

  it('reopens a month only on an Owner’s approval, a sole owner confirming their own (Finance slice 6)', () => {
    const meta = APPROVAL_ACTIONS['finance.period.reopen']
    expect(meta).toMatchObject({
      module: 'accounting',
      companyLevel: true,
      feature: 'finance.close',
      label: 'Reopen a month',
      doing: 'Reopening a month',
      chip: 'Books',
      hasAmount: false,
      irreversible: false,
      whenNoApprover: 'sole_owner',
      whenNoRule: 'refuse',
      extraCondition: 'Not whoever asked for it',
      rulesFrom: null,
      defaults: [{ minAmount: null, steps: [['owner']] }],
    })
    const s = { title: 'Reopen October 2026 · VG', recordLabel: 'VG', amountText: null }
    expect(meta.approveLabel({ ...s, actionLabel: 'Reopen from October 2026' })).toBe(
      'Approve: Reopen from October 2026',
    )
    expect(meta.approveLabel(s)).toBe('Approve reopening')
  })

  it('sends a reschedule to Finance, never anyone else and never the maker (Sales slice 8)', () => {
    const meta = APPROVAL_ACTIONS['sales.schedule.reschedule']
    expect(meta).toMatchObject({
      module: 'sales',
      feature: 'finance',
      label: 'Reschedule a payment plan',
      chip: 'Reschedules',
      hasAmount: true,
      irreversible: false,
      whenNoApprover: 'refuse',
      whenNoRule: 'refuse',
      rulesFrom: null,
      defaults: [{ minAmount: null, steps: [['finance']] }],
    })
    expect(
      meta.approveLabel({
        title: 'Reschedule SUB-0098',
        recordLabel: 'SUB-0098',
        amountText: null,
      }),
    ).toBe('Approve new schedule')
  })

  it('never ends a sale with money received on one word: Finance, then Owner (decision 0051)', () => {
    const meta = APPROVAL_ACTIONS['sales.subscription.end']
    expect(meta).toMatchObject({
      module: 'sales',
      feature: 'sales',
      hasAmount: true,
      irreversible: true,
      whenNoApprover: 'refuse',
      whenNoRule: 'refuse',
      defaults: [{ minAmount: null, steps: [['finance'], ['owner']] }],
    })
    const label = (title: string) =>
      meta.approveLabel({ title, recordLabel: 'SUB-0098', amountText: null })
    expect(label('Default SUB-0098 · Tunde Bakare')).toBe('Approve default')
    expect(label('Cancel SUB-0098 · Tunde Bakare')).toBe('Approve cancellation')
  })

  it('sends every price list to Finance, refusing when nobody else can approve (decision 0040)', () => {
    const meta = APPROVAL_ACTIONS['sales.price_list.approve']
    expect(meta).toMatchObject({
      module: 'sales',
      feature: 'sales',
      label: 'Change a price list',
      chip: 'Prices',
      hasAmount: false,
      whenNoRule: 'run',
      whenNoApprover: 'refuse',
    })
    expect(meta.defaults).toEqual([{ minAmount: null, steps: [['finance']] }])
    expect(meta.approveLabel({ title: 'T', recordLabel: 'Phase 3 prices', amountText: null })).toBe(
      'Approve Phase 3 prices',
    )
  })

  it('sends POs over ₦5m to Finance, and over ₦20m to Finance then Owner (plan §7)', () => {
    const meta = APPROVAL_ACTIONS['projects.po.approve']
    expect(meta).toMatchObject({
      module: 'projects',
      feature: 'projects.procurement',
      hasAmount: true,
      whenNoRule: 'run',
      whenNoApprover: 'refuse',
    })
    expect(meta.defaults).toEqual([
      { minAmount: '5000000.00', steps: [['finance']] },
      { minAmount: '20000000.00', steps: [['finance'], ['owner']] },
    ])
    expect(
      meta.approveLabel({ title: 'PO-0007', recordLabel: 'PO-0007', amountText: '₦21,070,000' }),
    ).toBe('Approve ₦21,070,000 PO')
  })

  it('waits for an owner or admin on any budget change after the baseline (decision 0038)', () => {
    expect(APPROVAL_ACTIONS['projects.boq.change']).toMatchObject({
      module: 'projects',
      feature: 'projects.costs',
      hasAmount: true,
      whenNoRule: 'run',
      // A developer with one owner can still change its BoQ (marked in the audit).
      whenNoApprover: 'sole_owner',
    })
    expect(APPROVAL_ACTIONS['projects.boq.change'].defaults).toEqual([
      { minAmount: null, steps: [['owner', 'admin']] },
    ])
  })

  it('lets a role change go ahead when nobody else can approve (spec question 4)', () => {
    expect(APPROVAL_ACTIONS['access.role.update'].whenNoApprover).toBe('proceed')
  })

  it('lets a new owner through without an approver only for a sole owner (security M1)', () => {
    expect(APPROVAL_ACTIONS['access.member.make_owner'].whenNoApprover).toBe('sole_owner')
    expect(APPROVAL_ACTIONS['access.invitation.owner'].whenNoApprover).toBe('sole_owner')
  })

  it('names the effect on the approve button', () => {
    const input = { title: 'Owner', recordLabel: 'Aisha Bello', amountText: null }
    expect(APPROVAL_ACTIONS['access.role.update'].approveLabel(input)).toBe('Approve role change')
    expect(APPROVAL_ACTIONS['access.member.make_owner'].approveLabel(input)).toBe(
      'Make Aisha Bello an owner',
    )
  })

  it('recognises its own keys only', () => {
    expect(isApprovalActionKey('access.role.update')).toBe(true)
    expect(isApprovalActionKey('finance.receipt.refund')).toBe(false)
  })

  it('marks the Accounting actions, bills and WHT remittances company-level only (0060, slice 8 Q13), and nothing else', () => {
    expect(COMPANY_LEVEL_ACTION_KEYS).toEqual([
      'finance.opening_balances.post',
      'finance.journal.post',
      'finance.period.reopen',
      'finance.bill.approve',
      'finance.bill.void',
      'finance.bill_payment.reverse',
      'finance.wht_remittance.reverse',
      'finance.paystack.connect',
      'finance.bank_account.show',
    ])
    // Bills, their payments, WHT remittances and Paystack are Finance's, at company level all
    // the same.
    for (const key of COMPANY_LEVEL_ACTION_KEYS.filter(
      (k) =>
        !k.startsWith('finance.bill') &&
        !k.startsWith('finance.wht') &&
        !k.startsWith('finance.paystack') &&
        !k.startsWith('finance.bank_account'),
    ))
      expect(APPROVAL_ACTIONS[key].module).toBe('accounting')
  })

  it('reverses a WHT remittance on Finance or an Owner, refused with no rule (decision 0086)', () => {
    const meta = APPROVAL_ACTIONS['finance.wht_remittance.reverse']
    expect(meta).toMatchObject({
      module: 'finance',
      companyLevel: true,
      feature: 'finance.tax',
      label: 'Reverse a WHT remittance',
      chip: 'Taxes',
      hasAmount: true,
      irreversible: false,
      whenNoApprover: 'refuse',
      whenNoRule: 'refuse',
      extraCondition: 'Not whoever asked or recorded it',
      defaults: [{ minAmount: null, steps: [['finance', 'owner']] }],
    })
    expect(
      meta.approveLabel({
        title: 'T',
        recordLabel: 'December 2026 · NRS',
        amountText: '₦892,000.00',
      }),
    ).toBe('Approve reversal of ₦892,000.00')
  })

  it('approves a bill on Finance or an Owner, refused with no rule (Finance slice 8)', () => {
    const meta = APPROVAL_ACTIONS['finance.bill.approve']
    expect(meta).toMatchObject({
      module: 'finance',
      feature: 'finance.vendor_bills',
      hasAmount: true,
      irreversible: false,
      whenNoApprover: 'refuse',
      whenNoRule: 'refuse',
      defaults: [{ minAmount: null, steps: [['finance', 'owner']] }],
    })
    const label = { title: 'Bill', recordLabel: 'BILL-0001', amountText: '₦21,070,000.00' }
    expect(meta.approveLabel(label)).toBe('Approve ₦21,070,000.00 bill')
  })

  it('voids an approved bill on Finance or an Owner, refused with no rule (decision 0082)', () => {
    const meta = APPROVAL_ACTIONS['finance.bill.void']
    expect(meta).toMatchObject({
      module: 'finance',
      companyLevel: true,
      feature: 'finance.vendor_bills',
      hasAmount: true,
      whenNoApprover: 'refuse',
      whenNoRule: 'refuse',
      rulesFrom: null,
      defaults: [{ minAmount: null, steps: [['finance', 'owner']] }],
    })
    const label = { title: 'Void', recordLabel: 'BILL-0001', amountText: '₦2,107,000.00' }
    expect(meta.approveLabel(label)).toBe('Void ₦2,107,000.00 bill')
    expect(meta.approveLabel({ ...label, amountText: null })).toBe('Approve void')
  })

  it('connects Paystack only on an Owner’s approval, a sole owner confirming their own (slice 11)', () => {
    const meta = APPROVAL_ACTIONS['finance.paystack.connect']
    expect(meta).toMatchObject({
      module: 'finance',
      companyLevel: true,
      feature: 'finance.paystack',
      label: 'Connect or change Paystack',
      chip: 'Paystack',
      hasAmount: false,
      // The approver attests to the processor notice; Disconnect undoes the connection.
      irreversible: false,
      confirmOnApprove: true,
      whenNoApprover: 'sole_owner',
      whenNoRule: 'refuse',
      rulesFrom: null,
      defaults: [{ minAmount: null, steps: [['owner']] }],
    })
    const base = { title: 'T', recordLabel: 'Victoria Gardens Dev. Ltd', amountText: null }
    expect(meta.approveLabel(base)).toBe('Approve connection')
    expect(meta.approveLabel({ ...base, actionLabel: 'Approve settlement account' })).toBe(
      'Approve settlement account',
    )
  })
})
