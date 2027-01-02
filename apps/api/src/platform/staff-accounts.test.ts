import { eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { accounts, sessions, staffInvitations, twoFactors, users, verifications } from '@/db/schema'
import { withRollback } from '@/test/db'
import {
  createSession,
  createStaffAccount,
  createStaffInvitation,
  createSuperAdmin,
} from '@/test/factories'
import {
  closeStaffAccount,
  discardUnfinishedStaffAccounts,
  staffAccountState,
} from './staff-accounts'

// Staff account states and the clean-up of unfinished sign-ups (admin-console plan §1b.4).

describe('staffAccountState', () => {
  it('reads active, joining and closed', () =>
    withRollback(async (tx) => {
      const active = await createStaffAccount(tx, { state: 'active' })
      const joining = await createStaffAccount(tx, { state: 'joining' })
      const closed = await createStaffAccount(tx, { state: 'closed' })
      expect(await staffAccountState(tx, active.id)).toBe('active')
      expect(await staffAccountState(tx, joining.id)).toBe('joining')
      expect(await staffAccountState(tx, closed.id)).toBe('closed')
    }))
})

describe('discarding unfinished staff accounts', () => {
  it('deletes a never-joined account whose invitation expired, with its sessions and password', () =>
    withRollback(async (tx) => {
      const invitation = await createStaffInvitation(tx, { status: 'expired', started: true })
      if (!invitation.user) throw new Error('started invitation has no account')
      const userId = invitation.user.id
      await createSession(tx, invitation.user)
      await discardUnfinishedStaffAccounts(tx)
      expect(await tx.select().from(users).where(eq(users.id, userId))).toEqual([])
      expect(await tx.select().from(sessions).where(eq(sessions.userId, userId))).toEqual([])
      expect(await tx.select().from(accounts).where(eq(accounts.userId, userId))).toEqual([])
      const [row] = await tx
        .select()
        .from(staffInvitations)
        .where(eq(staffInvitations.id, invitation.id))
      expect(row).toMatchObject({ userId: null, startedAt: null })
    }))

  it('keeps an account whose invitation is still open, and active super-admins', () =>
    withRollback(async (tx) => {
      const joining = await createStaffAccount(tx, { state: 'joining' })
      const active = await createSuperAdmin(tx)
      await discardUnfinishedStaffAccounts(tx)
      expect(await tx.select().from(users).where(eq(users.id, joining.id))).toHaveLength(1)
      expect(await tx.select().from(users).where(eq(users.id, active.id))).toHaveLength(1)
    }))

  it('closes, never deletes, a former super-admin re-invited who stopped half-way', () =>
    withRollback(async (tx) => {
      const former = await createSuperAdmin(tx, {}, { revoked: true })
      await createStaffInvitation(tx, { status: 'expired', email: former.email })
      await tx
        .update(staffInvitations)
        .set({ userId: former.id, startedAt: new Date() })
        .where(eq(staffInvitations.email, former.email))
      await discardUnfinishedStaffAccounts(tx)
      expect(await tx.select().from(users).where(eq(users.id, former.id))).toHaveLength(1)
      expect(await staffAccountState(tx, former.id)).toBe('closed')
    }))

  // Nothing a never-joined account can have written may block its delete (risk §1b.20).
  it('meets no restricting foreign key: every reference to users cascades or is cleared first', () =>
    withRollback(async (tx) => {
      const result = await tx.execute<{ table: string; column: string; rule: string }>(sql`
        select c.conrelid::regclass::text as table, a.attname as column, c.confdeltype as rule
        from pg_constraint c
        join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey)
        where c.confrelid = 'users'::regclass and c.contype = 'f'`)
      const restricting = result.rows
        .filter((r) => r.rule !== 'c' && r.rule !== 'n')
        .map((r) => `${r.table}.${r.column}`)
      // Each is something only a member, a super-admin or an inviter writes: a never-joined staff
      // account is none of those, and its own invitation link is cleared before the delete.
      expect(restricting.sort()).toEqual(
        [
          'approval_decisions.user_id',
          'approval_requests.maker_user_id',
          'audit_events.actor_user_id',
          // Bank statements and their lines (Finance slice 14) are imported and matched only
          // through `member` procedures.
          'bank_statement_lines.left_by_user_id',
          'bank_statement_lines.matched_by_user_id',
          'bank_statements.imported_by_user_id',
          // Bill payments and their reversals (Finance slice 9) are written only through `member`
          // procedures and approvals.
          'bill_payment_reversals.asked_by_user_id',
          'bill_payment_reversals.reversed_by_user_id',
          'bill_payments.recorded_by_user_id',
          // The BoQ and the material library (slice 3), like the rest of Projects, are written
          // only through `member` procedures.
          'boq_items.created_by_user_id',
          'boq_items.updated_by_user_id',
          // Branding and price sheet links (Sales slice 3): only through `member` procedures.
          'brandings.updated_by_user_id',
          'budget_baselines.kept_by_user_id',
          // Buyers and KYC (Sales slice 2), like the rest of Sales, only through `member` procedures.
          'buyer_kyc.decided_by_user_id',
          'buyer_kyc.saved_by_user_id',
          'buyer_kyc_documents.added_by_user_id',
          'buyer_kyc_documents.replaced_by_user_id',
          'buyer_kyc_reviews.decided_by_user_id',
          'buyer_profiles.archived_by_user_id',
          'buyer_profiles.created_by_user_id',
          // Vendors (slice 4), like the rest of Projects, are written only through `member`
          // procedures.
          'contacts.archived_by_user_id',
          'contacts.created_by_user_id',
          // The site diary, like the rest of Projects, is written only through `member` procedures.
          'diary_entries.archived_by_user_id',
          'diary_entries.author_user_id',
          'diary_photos.hidden_by_user_id',
          // Encumbrances, like the rest of Land & title, come only through `member` procedures.
          'encumbrances.cleared_by_user_id',
          'encumbrances.recorded_by_user_id',
          'entities.archived_by_user_id',
          'feature_releases.changed_by_user_id',
          // Uploads come only through `member` procedures, which staff accounts never reach.
          'files.uploaded_by_user_id',
          // FX rates and revaluation runs (Finance slice 7) come only through `member` procedures.
          'fx_rates.entered_by_user_id',
          'fx_rates.withdrawn_by_user_id',
          'fx_revaluations.posted_by_user_id',
          'goods_receipts.recorded_by_user_id',
          'goods_receipts.reversed_by_user_id',
          // Imports (BoQ, slice 3) are started, imported and undone only through `member` procedures.
          'import_jobs.created_by_user_id',
          'import_jobs.imported_by_user_id',
          'import_jobs.undone_by_user_id',
          'invitations.invited_by_user_id',
          // Manual journal drafts (Finance slice 5): drafted, sent and discarded only through
          // `member` procedures (and the seed).
          'journal_drafts.created_by_user_id',
          'journal_drafts.discarded_by_user_id',
          'journal_drafts.sent_by_user_id',
          'journal_drafts.updated_by_user_id',
          // The ledger (Finance slice 2): set up, changed and posted to only inside `member`
          // procedures (and the seed), never by a staff account.
          'journal_entries.posted_by_user_id',
          'ledger_account_companies.switched_off_by_user_id',
          'ledger_accounts.archived_by_user_id',
          'ledger_accounts.created_by_user_id',
          'ledger_charts.created_by_user_id',
          'material_rates.entered_by_user_id',
          'material_rates.withdrawn_by_user_id',
          // Requests and POs (slice 4), like the rest of Projects, only through `member` procedures.
          'material_requests.cancelled_by_user_id',
          'material_requests.requested_by_user_id',
          'materials.archived_by_user_id',
          'materials.created_by_user_id',
          'members.removed_by_user_id',
          'members.user_id',
          // Projects records, like Land & title's, are written only through `member` procedures.
          'milestone_evidence.added_by_user_id',
          // Opening balances (Finance slice 3): written only through `member` procedures.
          'opening_balances.created_by_user_id',
          'opening_balances.sent_by_user_id',
          'organization_add_ons.cancelled_by_user_id',
          'organization_add_ons.created_by_user_id',
          'organization_overrides.cleared_by_user_id',
          'organization_overrides.created_by_user_id',
          'organization_trials.cancelled_by_user_id',
          'organization_trials.created_by_user_id',
          'organizations.single_company_confirmed_by_user_id',
          'paid_twice_checks.checked_by_user_id',
          // Land & title records, like uploads, are written only through `member` procedures.
          'parcel_boundaries.set_by_user_id',
          'parcels.archived_by_user_id',
          // Payment plan templates (payments slice 1), like Sales, only through `member` procedures.
          'payment_plan_templates.created_by_user_id',
          'payment_plan_templates.retired_by_user_id',
          'payment_reminder_requests.user_id',
          'payment_reminders.sent_by_user_id',
          'payment_settings.reminders_changed_by_user_id',
          // Paystack connections (finance slice 11), only through `member` procedures.
          // Paystack on or off (three ways to get paid B6) is changed only from an open console
          // window, which a never-joined staff account can't have.
          'paystack_company_stops.cleared_by_user_id',
          'paystack_company_stops.stopped_by_user_id',
          'paystack_connections.ended_by_user_id',
          'paystack_connections.prepared_by_user_id',
          'paystack_connections.requested_by_user_id',
          'paystack_settlements.explained_by_user_id',
          'paystack_switches.changed_by_user_id',
          'period_locks.by_user_id',
          // Refund payments (payments slice 5), only through `member` procedures.
          'refund_payments.recorded_by_user_id',
          'plan_versions.published_by_user_id',
          'platform_admins.granted_by_user_id',
          'platform_admins.revoked_by_user_id',
          'platform_admins.user_id',
          'platform_audit_events.actor_user_id',
          // Sales (slice 1), like the rest of the modules, only through `member` procedures.
          'price_lists.created_by_user_id',
          'price_sheet_links.created_by_user_id',
          'price_sheet_links.turned_off_by_user_id',
          'project_issues.raised_by_user_id',
          'project_issues.resolved_by_user_id',
          'project_milestones.created_by_user_id',
          'project_milestones.done_by_user_id',
          'project_parcels.linked_by_user_id',
          'project_phases.updated_by_user_id',
          'projects.archived_by_user_id',
          'projects.budget_baselined_by_user_id',
          'projects.created_by_user_id',
          'purchase_orders.approved_by_user_id',
          'purchase_orders.cancelled_by_user_id',
          'purchase_orders.closed_by_user_id',
          'purchase_orders.created_by_user_id',
          'purchase_orders.updated_by_user_id',
          'sales_settings.updated_by_user_id',
          'staff_invitations.invited_by_user_id',
          'staff_invitations.user_id',
          'staff_invitations.withdrawn_by_user_id',
          'title_document_versions.removed_by_user_id',
          'title_document_versions.uploaded_by_user_id',
          'title_documents.created_by_user_id',
          'title_stages.updated_by_user_id',
          'transfer_notices.closed_by_user_id',
          'unit_types.created_by_user_id',
          'units.archived_by_user_id',
          'units.created_by_user_id',
          // Unmatched money in (finance slice 13), only through `member` procedures.
          'unmatched_money.cleared_by_user_id',
          'unmatched_money.closed_by_user_id',
          'unmatched_money.left_by_user_id',
          'unmatched_money.resolved_by_user_id',
          'vendor_profiles.archived_by_user_id',
          // Vendor bills (Finance slice 8), only through `member` procedures.
          'vendor_bills.approved_by_user_id',
          'vendor_bills.created_by_user_id',
          'vendor_bills.updated_by_user_id',
          'vendor_bills.voided_by_user_id',
          'vendor_registrations.added_by_user_id',
          'vendor_registrations.removed_by_user_id',
          // Reserve and subscribe (Sales slice 3), only through `member` procedures.
          'project_letter_terms.updated_by_user_id',
          'reservations.created_by_user_id',
          'reservations.ended_by_user_id',
          'reservations.extended_by_user_id',
          'sales_documents.issued_by_user_id',
          // Endings (Sales slice 7), only through `member` procedures.
          'subscription_endings.requested_by_user_id',
          // Reschedules (Sales slice 8), written by a member's approved request.
          'schedule_reschedules.requested_by_user_id',
          'subscriptions.offer_extended_by_user_id',
          'subscriptions.sales_agent_user_id',
          // Receipts and bank accounts (payments slice 2), only through `member` procedures.
          'collection_accounts.archived_by_user_id',
          'collection_accounts.created_by_user_id',
          'receipt_reversals.requested_by_user_id',
          'receipts.cleared_by_user_id',
          'receipts.recorded_by_user_id',
          // The buyer application form (Sales slice 4), only through `member` procedures.
          'application_form_options.updated_by_user_id',
          'sales_applications.decided_by_user_id',
          'sales_applications.sent_by_user_id',
          'sales_applications.withdrawn_by_user_id',
          // Calls with buyers (Sales slice 7): only through `member` procedures.
          'sales_calls.logged_by_user_id',
          'sales_calls.note_removed_by_user_id',
          // Allocation and the signed contract (Sales slice 6), only through `member` procedures.
          'sales_contract_versions.removed_by_user_id',
          'sales_contract_versions.uploaded_by_user_id',
          'unit_allocations.allocated_by_user_id',
          // WHT remittances (Finance slice 10), only through `member` procedures.
          'wht_credit_notes.email_requested_by_user_id',
          'wht_remittance_reversals.asked_by_user_id',
          'wht_remittance_reversals.reversed_by_user_id',
          'wht_remittances.recorded_by_user_id',
        ].sort(),
      )
    }))
})

describe('closing a staff account', () => {
  it('removes every session, the authenticator, the password and any password link, and keeps the row', () =>
    withRollback(async (tx) => {
      const tunde = await createStaffAccount(tx)
      await tx.insert(twoFactors).values({ userId: tunde.id, secret: 'x', backupCodes: 'x' })
      await createSession(tx, tunde)
      await tx.insert(verifications).values({
        identifier: 'reset-password:old-link',
        value: tunde.id,
        expiresAt: new Date(Date.now() + 30 * 60_000),
      })
      await closeStaffAccount(tx, tunde.id)
      // A password link sent before must not outlive the closure (audit L1).
      expect(
        await tx.select().from(verifications).where(eq(verifications.value, tunde.id)),
      ).toEqual([])
      expect(await tx.select().from(sessions).where(eq(sessions.userId, tunde.id))).toEqual([])
      expect(await tx.select().from(twoFactors).where(eq(twoFactors.userId, tunde.id))).toEqual([])
      expect(await tx.select().from(accounts).where(eq(accounts.userId, tunde.id))).toEqual([])
      const [row] = await tx.select().from(users).where(eq(users.id, tunde.id))
      expect(row?.twoFactorEnabled).toBe(false)
    }))
})
