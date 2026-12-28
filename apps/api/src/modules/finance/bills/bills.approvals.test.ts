import { describe, expect, it } from 'vitest'
import { withRollback } from '@/test/db'
import { contextFor, createMember, createOrganization } from '@/test/factories'
import { BILL_TARGET, billApprovalPlugin } from './approvals'
import { billsWorld } from './bills.test-world'

// The approval plug-in PR 1 registers (Finance slice 8 plan §5, rule 11): it describes the bill,
// keeps whoever made or changed it from approving, and answers which company the bill is in.
// Sending and approving (execute) are PR 2's, which extends this file.

const T = { timeout: 60_000 }

describe('finance.bill.approve (PR 1: describe, exclusions, company)', () => {
  it('describes the bill and keeps its maker and changers from approving it', T, () =>
    withRollback(async (tx) => {
      const w = await billsWorld(tx)
      const made = await w
        .client()
        .finance.bills.create(w.poBill({ invoiceTotal: '10535000.00' }, { quantity: '1000' }))
      const ada = await createMember(tx, w.org, { role: 'finance', name: 'Ada Eze' })
      const { entityId: _company, ...fields } = w.poBill(
        { invoiceTotal: '10535000.00', note: 'Checked against the waybill' },
        { quantity: '1000' },
      )
      await w.client(ada.user).finance.bills.update({ ...fields, id: made.id, version: 1 })
      const ctx = await w.ctx(w.org.owner)
      const payload = { billId: made.id, version: 2, vatOnCosts: 'add_to_cost' as const }
      const described = await billApprovalPlugin.describe(tx, ctx, payload)
      expect(described).toMatchObject({
        entityId: w.victoria.id,
        summary: {
          recordLabel: 'BILL-0001',
          amount: { value: '10535000.00', currency: 'NGN' },
          actionLabel: 'Approve ₦10,535,000.00 bill',
        },
      })
      expect(described.summary.title).toContain('BUA Distributors Ltd')
      expect(await billApprovalPlugin.excluded?.(tx, ctx, payload)).toEqual([
        { userId: w.tunde.user.id, reason: 'You made this bill, so someone else approves it.' },
        { userId: ada.user.id, reason: 'You changed this bill, so someone else approves it.' },
      ])
      expect(
        await billApprovalPlugin.appliesTo?.(tx, ctx, { type: BILL_TARGET, id: made.id }),
      ).toEqual({ applies: true, entityId: w.victoria.id })
    }),
  )

  it('finds no bill outside the organization or the member’s companies', T, () =>
    withRollback(async (tx) => {
      const w = await billsWorld(tx)
      const made = await w
        .client()
        .finance.bills.create(w.poBill({ invoiceTotal: '10535000.00' }, { quantity: '1000' }))
      const payload = { billId: made.id, version: 1, vatOnCosts: 'add_to_cost' as const }
      const other = await createOrganization(tx)
      const theirs = await contextFor(tx, other.owner, other)
      await expect(billApprovalPlugin.describe(tx, theirs, payload)).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      const kemi = await createMember(tx, w.org, { role: 'finance', entityIds: [w.parkview.id] })
      await expect(
        billApprovalPlugin.describe(tx, await w.ctx(kemi.user), payload),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }),
  )

  it('shows a person’s tax ID only as on file, never its last 4', T, () =>
    withRollback(async (tx) => {
      const w = await billsWorld(tx)
      await w.client(w.org.owner).finance.vendorTax.update({
        vendorId: w.roofer.id,
        version: 1,
        resident: true,
        state: 'Lagos',
        smallBusiness: false,
        taxId: { action: 'set', form: 'tax_id', number: '7391-0026-40417' },
      })
      const made = await w.client().finance.bills.create({
        ...w.poBill({ vendorId: w.roofer.id, purchaseOrderId: null, invoiceTotal: '500000.00' }),
        lines: [
          {
            kind: 'project',
            projectId: w.project.id,
            phaseId: w.project.phaseOf('roofing').id,
            costRole: 'wip_construction',
            description: 'Roof labour',
            amount: '500000.00',
            vat: 'none',
            noVatReason: 'Not VAT registered',
            whtCategory: 'building_construction',
          },
        ],
      })
      const described = await billApprovalPlugin.describe(tx, await w.ctx(w.org.owner), {
        billId: made.id,
        version: made.version,
        vatOnCosts: 'add_to_cost',
      })
      const vendor = described.summary.changes.find((c) => c.field === 'Vendor')?.after ?? ''
      expect(vendor).toContain('Tax ID on file')
      expect(JSON.stringify(described.summary)).not.toContain('0417')
    }),
  )
})
