import type { ApprovalActionKey } from '@vento/shared'
import { billApprovalPlugin } from '@/modules/finance/bills/approvals'
import { paymentReversalPlugin } from '@/modules/finance/bills/payment-reversal-approval'
import { billVoidPlugin } from '@/modules/finance/bills/void-approval'
import { connectPlugin } from '@/modules/finance/paystack/connect-approval'
import { remittanceReversalPlugin } from '@/modules/finance/taxes/remittance-reversal-approval'
import { ownerInvitationPlugin } from '@/modules/invitations/approvals'
import { encumbranceClearPlugin } from '@/modules/land/approvals'
import { reopenPlugin } from '@/modules/ledger/close/approvals'
import { journalPlugin } from '@/modules/ledger/manual/approvals'
import { openingsPlugin } from '@/modules/ledger/openings/approvals'
import { makeOwnerPlugin } from '@/modules/members/approvals'
import { bankAccountShowPlugin } from '@/modules/payments/account-show.approvals'
import { receiptReversePlugin } from '@/modules/payments/receipt-reverse.approvals'
import { boqChangePlugin } from '@/modules/projects/boq-change.approvals'
import { poApprovePlugin } from '@/modules/projects/po.approvals'
import { roleUpdatePlugin } from '@/modules/roles/approvals'
import { discountApprovePlugin } from '@/modules/sales/discount.approvals'
import { endPlugin } from '@/modules/sales/ending/end.approvals'
import { priceListApprovePlugin } from '@/modules/sales/price-list.approvals'
import { reschedulePlugin } from '@/modules/sales/reschedule/reschedule.approvals'
import { type RegisteredPlugin, registerPlugin } from './plugin'

/**
 * Every approvable action's plug-in, by catalog key. The type makes a missing key a compile
 * error; registry.test.ts checks each plug-in claims its own key and has a service test.
 */
export function approvalPlugins(): Readonly<Record<ApprovalActionKey, RegisteredPlugin>> {
  return {
    'access.role.update': registerPlugin(roleUpdatePlugin),
    'access.member.make_owner': registerPlugin(makeOwnerPlugin),
    'access.invitation.owner': registerPlugin(ownerInvitationPlugin),
    'land.encumbrance.clear': registerPlugin(encumbranceClearPlugin),
    'projects.boq.change': registerPlugin(boqChangePlugin),
    'projects.po.approve': registerPlugin(poApprovePlugin),
    'sales.price_list.approve': registerPlugin(priceListApprovePlugin),
    'sales.discount.approve': registerPlugin(discountApprovePlugin),
    'finance.receipt.reverse': registerPlugin(receiptReversePlugin),
    'sales.subscription.end': registerPlugin(endPlugin),
    'sales.schedule.reschedule': registerPlugin(reschedulePlugin),
    'finance.opening_balances.post': registerPlugin(openingsPlugin),
    'finance.journal.post': registerPlugin(journalPlugin),
    'finance.period.reopen': registerPlugin(reopenPlugin),
    'finance.bill.approve': registerPlugin(billApprovalPlugin),
    'finance.bill.void': registerPlugin(billVoidPlugin),
    'finance.bill_payment.reverse': registerPlugin(paymentReversalPlugin),
    'finance.wht_remittance.reverse': registerPlugin(remittanceReversalPlugin),
    'finance.paystack.connect': registerPlugin(connectPlugin),
    'finance.bank_account.show': registerPlugin(bankAccountShowPlugin),
  }
}
