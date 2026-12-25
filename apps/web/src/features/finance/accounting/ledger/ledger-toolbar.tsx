import { type UseQueryResult, useQuery } from '@tanstack/react-query'
import { lagosTodayIso, ledgerPresets } from '@vento/shared'
import { Combobox } from '@vento/ui/components/combobox'
import { Button } from '@vento/ui/ui/button'
import { useEffect, useMemo, useRef } from 'react'
import { organizationQuery } from '@/features/organization/profile/organization-queries'
import { PeriodPicker } from '../period-picker'
import { type LedgerAccountOption, ledgerAccountGroups } from './ledger-accounts'
import { LEDGER_COPY } from './ledger-words'
import type { useLedgerAddress } from './use-ledger-address'

type Props = {
  accounts: UseQueryResult<LedgerAccountOption[]>
  accountId: string | undefined
  accountLabel: string | undefined
  period: { from: string; to: string }
  ledgerStartOn: string | null
  address: ReturnType<typeof useLedgerAddress>
  /** A bank account from Bank accounts is being looked up: no focus, it's about to be filled. */
  finding: boolean
  /** That bank account had no ledger account in this company. */
  bankMissing: boolean
}

export const ACCOUNT_PICKER_ID = 'ledger-account'
const MISSING_ID = 'ledger-bank-missing'

/**
 * The account (by code or name, archived and switched-off accounts marked) and the period
 * (presets, then From / To). With no account yet, the picker has focus: it's the page's question.
 */
export function LedgerToolbar({
  accounts,
  accountId,
  accountLabel,
  period,
  ledgerStartOn,
  address,
  finding,
  bankMissing,
}: Props) {
  const fyStart = useQuery(organizationQuery()).data?.financialYearStartMonth ?? 1
  const presets = useMemo(
    () => ledgerPresets(lagosTodayIso(), ledgerStartOn, fyStart),
    [ledgerStartOn, fyStart],
  )
  const picker = useRef<HTMLButtonElement>(null)
  const ready = accounts.data !== undefined
  useEffect(() => {
    if (!accountId && ready && !finding) picker.current?.focus()
  }, [accountId, ready, finding])
  const groups = useMemo(() => ledgerAccountGroups(accounts.data ?? []), [accounts.data])
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-end">
      <div className="flex min-w-0 flex-col gap-1.5 sm:w-96">
        <label htmlFor={ACCOUNT_PICKER_ID} className="font-medium text-[13px]">
          {LEDGER_COPY.accountLabel}
        </label>
        {accounts.isError && !ready ? (
          <div className="flex items-center gap-3 text-[13px] text-muted-foreground" role="alert">
            <span>{LEDGER_COPY.accountsError}</span>
            <Button
              id={ACCOUNT_PICKER_ID}
              variant="outline"
              size="sm"
              onClick={() => void accounts.refetch()}
              disabled={accounts.isFetching}
              className="max-md:h-11"
            >
              Try again
            </Button>
          </div>
        ) : (
          <Combobox
            id={ACCOUNT_PICKER_ID}
            name="account"
            ref={picker}
            value={accountId ?? ''}
            onChange={(id) => id && id !== accountId && address.account(id)}
            groups={groups}
            loading={!ready}
            loadingText={LEDGER_COPY.accountsLoading}
            valueLabel={accountLabel}
            placeholder={LEDGER_COPY.accountPlaceholder}
            searchLabel="Search accounts"
            searchPlaceholder={LEDGER_COPY.accountSearch}
            emptyText={LEDGER_COPY.accountEmpty}
            className="md:h-10"
            aria-describedby={bankMissing && !accountId ? MISSING_ID : undefined}
          />
        )}
        {bankMissing && !accountId && (
          <p id={MISSING_ID} role="status" className="text-muted-foreground text-xs">
            {LEDGER_COPY.bankMissing}
          </p>
        )}
      </div>
      <PeriodPicker
        value={period}
        onChange={(p) => p.from && p.to && address.period(p.from, p.to)}
        presets={presets}
        className="w-full sm:w-64"
      />
    </div>
  )
}
