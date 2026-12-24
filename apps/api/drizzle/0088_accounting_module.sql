-- Finance slice 2 PR 1 (plan §3, decision 0060): the Accounting permission module and the
-- ledger's enums.
--
-- The migrator runs every pending migration in one transaction, and Postgres refuses to use an
-- enum value added in a transaction that hasn't committed ("unsafe use of new value"). 0090's
-- backfill gives Owner, Admin and Finance the new `accounting` value, so it would fail when
-- 0088–0090 deploy together. So this migration adds the value first and commits it, then opens a
-- new transaction for the rest of the run (the migrator's own COMMIT or ROLLBACK closes it).
-- What commits early is only the migrations before this one (complete, with their journal rows)
-- and the enum value. If anything after fails, the run stops with 0088 not journalled, and running
-- it again is safe: IF NOT EXISTS skips the value and the types below were rolled back.
ALTER TYPE "public"."permission_module" ADD VALUE IF NOT EXISTS 'accounting' BEFORE 'facility';
--> statement-breakpoint
COMMIT;
--> statement-breakpoint
BEGIN;
--> statement-breakpoint
CREATE TYPE "public"."ledger_account_class" AS ENUM('asset', 'liability', 'equity', 'income', 'expense');--> statement-breakpoint
CREATE TYPE "public"."ledger_account_subtype" AS ENUM('bank', 'cash', 'clearing', 'prepayment', 'tax_receivable', 'land_held', 'property_under_development', 'completed_property', 'fixed_asset', 'intercompany_receivable', 'payable', 'accrual', 'goods_not_billed', 'retention', 'contract_liability', 'refund_liability', 'suspense', 'tax_payable', 'payroll_payable', 'loan', 'intercompany_payable', 'equity_capital', 'retained_earnings', 'opening_equity', 'revenue', 'other_income', 'cost_of_sales', 'operating_expense', 'finance_cost', 'fx', 'rounding', 'income_tax');--> statement-breakpoint
CREATE TYPE "public"."ledger_dimension" AS ENUM('project', 'phase', 'subscription', 'contact', 'counterparty_entity', 'bank_account');--> statement-breakpoint
CREATE TYPE "public"."ledger_event" AS ENUM('recorded', 'reversed', 'reversed_covered', 'due', 'paid', 'received', 'imported', 'undone', 'posted');--> statement-breakpoint
CREATE TYPE "public"."ledger_posting_role" AS ENUM('bank_ngn', 'bank_foreign', 'paystack_clearing', 'wht_receivable', 'input_vat', 'land_held', 'wip_construction', 'wip_professional_fees', 'wip_borrowing_costs', 'wip_infrastructure', 'completed_property', 'due_from_related', 'trade_payables', 'grni', 'retentions_payable', 'contract_liability', 'buyer_charges_held', 'refunds_payable', 'suspense', 'wht_payable_federal', 'wht_payable_state', 'output_vat', 'paye_payable', 'pension_payable', 'nhf_payable', 'cit_payable', 'levy_payable', 'stamp_duty_payable', 'construction_loans', 'loan_interest_payable', 'due_to_related', 'retained_earnings', 'opening_balance_equity', 'revenue_property', 'revenue_land', 'deductions_kept', 'buyer_charges_earned', 'rent_income', 'service_charge_income', 'interest_income', 'cost_of_property_sold', 'cost_of_land_sold', 'salaries', 'commissions', 'bank_charges', 'payment_processing_fees', 'interest_expense', 'fx_realised', 'fx_unrealised', 'rounding', 'cit_expense', 'levy_expense');--> statement-breakpoint
CREATE TYPE "public"."ledger_source" AS ENUM('receipt', 'refund', 'refund_payment', 'grn', 'opening_position', 'opening_balance', 'manual_journal');--> statement-breakpoint
CREATE TYPE "public"."posting_outcome" AS ENUM('posted', 'covered', 'empty');
