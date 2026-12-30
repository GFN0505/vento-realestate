import { QueryClient } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'
import { orpc } from '@/lib/orpc'
import { approvedToast, refreshRecords } from './use-decide'

describe('refreshing records after a decision', () => {
  it('refreshes the sale, its unit and the refund once an ending is decided or cancelled', () => {
    const queryClient = new QueryClient()
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries')

    refreshRecords(queryClient, 'sales.subscription.end')

    expect(invalidate).toHaveBeenCalledWith({ queryKey: orpc.sales.key() })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: orpc.finance.key() })
  })

  it('refreshes Accounting and the checklist once opening balances are decided or cancelled', () => {
    const queryClient = new QueryClient()
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries')

    refreshRecords(queryClient, 'finance.opening_balances.post')

    expect(invalidate).toHaveBeenCalledWith({ queryKey: orpc.accounting.key() })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: orpc.checklist.key() })
  })

  it('refreshes Accounting once a manual journal is decided or its request cancelled', () => {
    const queryClient = new QueryClient()
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries')

    refreshRecords(queryClient, 'finance.journal.post')

    expect(invalidate).toHaveBeenCalledWith({ queryKey: orpc.accounting.key() })
  })

  it('leaves sales and finance alone for an unrelated action', () => {
    const queryClient = new QueryClient()
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries')

    refreshRecords(queryClient, 'access.role.update')

    expect(invalidate).not.toHaveBeenCalledWith({ queryKey: orpc.sales.key() })
    expect(invalidate).not.toHaveBeenCalledWith({ queryKey: orpc.finance.key() })
  })
})

describe('the Approve toast', () => {
  const reschedule = { title: 'Reschedule SUB-0098', actionKey: 'sales.schedule.reschedule' }

  it('says what reached the buyer once a reschedule ran, in the server’s words', () => {
    const notice = 'New schedule approved · emailed to Tunde'
    expect(approvedToast(reschedule, { notice, ran: true })).toEqual({
      title: notice,
      description: undefined,
    })
  })

  it('says what started once opening balances are approved and posted', () => {
    const notice =
      'Books started for Victoria Gardens Dev. Ltd · posting 214 records since 1 Dec 2026'
    const title = 'Post opening balances for Victoria Gardens Dev. Ltd'
    const openings = { title, actionKey: 'finance.opening_balances.post' }
    expect(approvedToast(openings, { notice, ran: true })).toEqual({
      title: notice,
      description: undefined,
    })
  })

  it('says Approved over the title for a step that only moved on, or another action', () => {
    const out = { notice: 'Reschedule SUB-0098 approved · now with Owner', ran: false }
    expect(approvedToast(reschedule, out)).toEqual({
      title: 'Approved',
      description: 'Reschedule SUB-0098',
    })
    const role = { title: 'Site engineer: permissions', actionKey: 'access.role.update' }
    expect(approvedToast(role, { notice: 'x approved', ran: true }).title).toBe('Approved')
  })

  it('says the posted journal’s number once the last approval posts it', () => {
    const notice = 'JE-0231 posted for Victoria Gardens Dev. Ltd'
    const journal = {
      title: 'Post journal · Prepaid site insurance',
      actionKey: 'finance.journal.post',
    }
    expect(approvedToast(journal, { notice, ran: true })).toEqual({
      title: notice,
      description: undefined,
    })
  })

  it('says which entry reverses which once a bill payment’s reversal is approved', () => {
    const notice = 'Payment on BILL-0001 reversed · JE-0231 reverses JE-0224'
    const reversal = {
      title: 'Reverse the 20 Dec 2026 payment on BILL-0001 · BUA Distributors Ltd',
      actionKey: 'finance.bill_payment.reverse',
    }
    expect(approvedToast(reversal, { notice, ran: true })).toEqual({
      title: notice,
      description: undefined,
    })
  })

  it('says what a WHT remittance’s reversal did once it’s approved, credit notes cancelled', () => {
    const notice =
      'December WHT to the NRS reversed · JE-0251 reverses JE-0240 · 2 credit notes cancelled'
    const reversal = {
      title: 'Reverse December 2026 WHT to the NRS, paid 15 Jan 2027',
      actionKey: 'finance.wht_remittance.reverse',
    }
    expect(approvedToast(reversal, { notice, ran: true })).toEqual({
      title: notice,
      description: undefined,
    })
    expect(approvedToast(reversal, { notice, ran: false })).toEqual({
      title: 'Approved',
      description: reversal.title,
    })
  })
})
