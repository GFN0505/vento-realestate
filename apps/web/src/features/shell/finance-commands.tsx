import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useRouter, useRouterState } from '@tanstack/react-router'
import { CommandGroup, CommandHint, CommandItem } from '@vento/ui/ui/command'
import {
  ArrowRightLeftIcon,
  BanknoteIcon,
  BookCheckIcon,
  BookOpenIcon,
  BookOpenTextIcon,
  BookPlusIcon,
  CalendarClockIcon,
  FileUpIcon,
  InboxIcon,
  LandmarkIcon,
  LoaderCircleIcon,
  NotebookPenIcon,
  ReceiptIcon,
  ReceiptTextIcon,
  ScaleIcon,
} from 'lucide-react'
import {
  canAddFxRates,
  canChangeChart,
  canDraftJournals,
  canEditBooks,
  canOpenAccounting,
} from '@/features/finance/accounting/accounting-nav'
import { validateJournalsSearch } from '@/features/finance/accounting/journals/journals-search'
import { seesStatements } from '@/features/finance/statements/statement-access'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { orpc } from '@/lib/orpc'
import { useOverlayHistory } from '@/lib/overlay-history'
import { can } from '@/lib/permissions'
import { useDebouncedValue } from '@/lib/use-debounced-value'
import { AccountingReportCommands } from './accounting-report-commands'
import { BillCommands } from './bill-commands'
import { FxCommands } from './fx-commands'
import { JournalCommands } from './journal-commands'
import { canViewModule } from './nav'
import { PaystackCommands } from './paystack-commands'
import { TaxCommands } from './tax-commands'

const MIN_SEARCH = 2
const FOUND = 5
/** The pages Finance's Go to commands open (⌘K leaves them out of Recently opened). */
export const FINANCE_GO_PATHS = [
  '/finance',
  '/finance/buyers-who-owe',
  '/finance/receipts',
  '/finance/unmatched',
  '/finance/bills',
  '/finance/taxes',
  '/finance/bank-accounts',
  '/finance/accounting/journals',
  '/finance/accounting/trial-balance',
  '/finance/accounting/month-locking',
  '/finance/accounting/fx-rates',
  '/finance/accounting/revaluation',
  '/finance/accounting/ledger',
  '/finance/accounting/chart',
  '/finance/accounting/books',
] as const
const SUBSCRIPTION_ROUTE = '/_app/_shell/sales/subscriptions/{-$subscriptionId}'

/** The subscription's id when ⌘K was opened on one: Record receipt then opens there, filled. */
function useSubscriptionPageId(): string | undefined {
  return useRouterState({
    select: (s) => s.matches.find((m) => m.routeId === SUBSCRIPTION_ROUTE)?.params.subscriptionId,
  })
}

/**
 * Finance in ⌘K (payments slice 2 plan §7): **Record receipt** (Finance create; on a subscription
 * it opens there, filled, otherwise over Receipts with the subscription picker), **Go to Buyers
 * who owe** (Finance slice 1; the module's **Go to Finance** opens the overview), **Go to Receipts**,
 * **Go to Unmatched money in** (Finance slice 12, with `finance.paystack` or slice 14's
 * `finance.bank_import`), **Go to Transfers to check** (three ways to get paid B4, with
 * `finance.payment_page`), **Import statement** (slice 14, Finance create), **Go to Paystack
 * settlements** (slice 13: Integrations with the panel on the top bar's company or the first one), **Go to Bank accounts**, **Add bank account** (Finance edit), **Go to Chart of accounts** and
 * **Add account to the chart** (Finance slice 2: Accounting view; edit with every company), **Go to
 * Journals**, **New journal** (Finance slice 5: Accounting create), **Go to FX rates**, **Add FX
 * rate** and **Revalue foreign balances** (Finance slice 7, `fx-commands.tsx`), **Go to Trial balance**, **Go to Account ledger** and a typed JE number (Finance slice 4, `journal-commands.tsx`), **Go to
 * Books settings** and **Start the books** (Finance slice 3: Accounting view; edit), **New bill**,
 * **Go to Bills to pay** and bills by number (Finance slice 8, `bill-commands.tsx`), **Go to Taxes**
 * and **Record WHT remittance** (Finance slice 10, `tax-commands.tsx`), **Connect Paystack** (Finance
 * slice 11, `paystack-commands.tsx`) and receipts the server
 * finds by number, buyer or reference ("RCT-0031 · Adaeze Okonkwo"). Lives in the shell and talks
 * to the client directly, so Home's first load names no Finance chunk.
 */
export function FinanceCommands({ search, close }: { search: string; close: () => void }) {
  const access = useEffectiveAccess()
  const router = useRouter()
  const viewable = canViewModule(access, 'finance')
  const canCreate = viewable && can(access.permissions, 'finance', 'create')
  const canEdit = viewable && can(access.permissions, 'finance', 'edit')
  const accounting = viewable && canOpenAccounting(access)
  const changeChart = accounting && canChangeChart(access)
  const editBooks = accounting && canEditBooks(access)
  const draftJournals = accounting && canDraftJournals(access)
  const bills =
    viewable && access.features.has('finance.vendor_bills') && access.projectLimited !== true
  // Taxes (slice 10) are company-level, as bills.
  const taxes = viewable && access.features.has('finance.tax') && access.projectLimited !== true
  // Unmatched money in (slice 12) is company money, read with Finance view: Paystack's rows, and
  // bank statement lines with `finance.bank_import` (slice 14).
  const statements = viewable && seesStatements(access)
  const paystackRows =
    viewable && access.features.has('finance.paystack') && access.projectLimited !== true
  const unmatched = paystackRows || statements
  // Transfers to check (three ways to get paid B4): buyers' "I've sent it", company money too.
  const transfers =
    viewable && access.features.has('finance.payment_page') && access.projectLimited !== true
  // Paystack (slice 11) is company-level too, and connecting is Finance edit.
  const paystack =
    canEdit && access.features.has('finance.paystack') && access.projectLimited !== true
  // The picked company's books: started ones offer Adjust opening balances instead.
  const entity = useRouterState({
    select: (st) => (st.location.search as { entity?: string }).entity,
  })
  const books = useQuery({
    ...orpc.accounting.books.get.queryOptions({ input: { entityId: entity ?? '' } }),
    enabled: editBooks && Boolean(entity),
    staleTime: 30_000,
  }).data
  const started = books !== undefined && books.state !== 'not_started'
  const subscriptionId = useSubscriptionPageId()
  const q = useDebouncedValue(search.trim(), 200)
  const asking = viewable && q.length >= MIN_SEARCH
  const results = useQuery({
    ...orpc.finance.receipts.list.queryOptions({
      input: { q, page: 1, pageSize: FOUND, sort: 'newest' },
      staleTime: 30_000,
      placeholderData: keepPreviousData,
    }),
    enabled: asking,
  })
  const overlay = useOverlayHistory()
  if (!viewable) return null
  const go = (fn: () => Promise<void>) => () => {
    close()
    void fn()
  }
  const receipts = (sheet?: 'record-receipt') =>
    router.navigate({
      to: '/finance/receipts/{-$receiptId}',
      params: { receiptId: undefined },
      search: (prev) => ({ entity: prev.entity, sheet }),
    })
  // The picked company's, or the sheet asks for one under All companies. Already on Journals it
  // opens over the list as it is, like the page's own button, so Back closes it.
  const newJournal = () => {
    const onJournals = /^\/finance\/accounting\/journals\/?$/.test(router.state.location.pathname)
    const opening = router.navigate({
      to: '/finance/accounting/journals/{-$entryId}',
      params: { entryId: undefined },
      search: (prev) => ({
        ...(onJournals && validateJournalsSearch(prev)),
        entity: prev.entity,
        journal: 'new',
      }),
    })
    if (onJournals) overlay.opened(opening)
    return opening
  }
  const items = asking ? (results.data?.items ?? []) : []
  const searching =
    asking && (q !== search.trim() || (results.isFetching && results.isPlaceholderData))
  return (
    <>
      <CommandGroup heading="Finance">
        {canCreate && (
          <CommandItem
            value="finance:record-receipt"
            keywords={[
              'Record receipt',
              'payment received money in deposit instalment transfer cash',
            ]}
            onSelect={go(() =>
              subscriptionId
                ? router.navigate({
                    to: '/sales/subscriptions/{-$subscriptionId}',
                    params: { subscriptionId },
                    search: (prev) => ({ entity: prev.entity, sheet: 'record-receipt' }),
                  })
                : receipts('record-receipt'),
            )}
          >
            <ReceiptTextIcon aria-hidden />
            Record receipt
          </CommandItem>
        )}
        <CommandItem
          value="finance:buyers-who-owe"
          keywords={[
            'Go to Buyers who owe',
            'owed overdue due this week debtors late payments chase',
          ]}
          onSelect={go(() =>
            router.navigate({
              to: '/finance/buyers-who-owe',
              search: (prev) => ({ entity: prev.entity, project: prev.project }),
            }),
          )}
        >
          <CalendarClockIcon aria-hidden />
          Go to Buyers who owe
        </CommandItem>
        <CommandItem
          value="finance:receipts"
          keywords={['Go to Receipts', 'finance payments RCT held reversed']}
          onSelect={go(() => receipts())}
        >
          <ReceiptIcon aria-hidden />
          Go to Receipts
        </CommandItem>
        {unmatched && (
          <CommandItem
            value="finance:unmatched"
            keywords={[
              'Go to Unmatched money in',
              'paystack suspense unknown payment transfer card queue unmatched receipts match buyer',
            ]}
            onSelect={go(() =>
              router.navigate({
                to: '/finance/unmatched',
                search: (prev) => ({ entity: prev.entity }),
              }),
            )}
          >
            <InboxIcon aria-hidden />
            Go to Unmatched money in
          </CommandItem>
        )}
        {transfers && (
          <CommandItem
            value="finance:transfers-to-check"
            keywords={[
              'Go to Transfers to check',
              'bank transfer sent it buyer told us notice not in the bank check payment page',
            ]}
            onSelect={go(() =>
              router.navigate({
                to: '/finance/transfers-to-check',
                search: (prev) => ({ entity: prev.entity }),
              }),
            )}
          >
            <ArrowRightLeftIcon aria-hidden />
            Go to Transfers to check
          </CommandItem>
        )}
        {statements && canCreate && (
          <CommandItem
            value="finance:import-statement"
            keywords={[
              'Import statement',
              'bank statement csv excel upload reconcile match lines wema gtbank access zenith',
            ]}
            onSelect={go(() =>
              router.navigate({
                to: '/finance/bank-accounts/import',
                search: (prev) => ({ entity: prev.entity }),
              }),
            )}
          >
            <FileUpIcon aria-hidden />
            Import statement
          </CommandItem>
        )}
        {paystackRows && (
          <CommandItem
            value="finance:paystack-settlements"
            keywords={[
              'Go to Paystack settlements',
              'paystack payout settlement fees clearing bank flagged short',
            ]}
            onSelect={go(() =>
              router.navigate({
                to: '/settings/integrations',
                search: (prev) => ({ entity: prev.entity, panel: 'settlements' }),
              }),
            )}
          >
            <BanknoteIcon aria-hidden />
            Go to Paystack settlements
          </CommandItem>
        )}
        <CommandItem
          value="finance:bank-accounts"
          keywords={['Go to Bank accounts', 'finance collection accounts banks cash balances']}
          onSelect={go(() => router.navigate({ to: '/finance/bank-accounts' }))}
        >
          <LandmarkIcon aria-hidden />
          Go to Bank accounts
        </CommandItem>
        {taxes && <TaxCommands close={close} canCreate={canCreate} />}
        {paystack && <PaystackCommands close={close} />}
        {canEdit && (
          <CommandItem
            value="finance:add-account"
            keywords={['Add bank account', 'new collection account bank']}
            onSelect={go(() =>
              router.navigate({ to: '/finance/bank-accounts', search: { account: 'new' } }),
            )}
          >
            <LandmarkIcon aria-hidden />
            Add bank account
          </CommandItem>
        )}
        {accounting && (
          <CommandItem
            value="finance:journals"
            keywords={['Go to Journals', 'accounting ledger entries JE posted books gl']}
            onSelect={go(() =>
              router.navigate({
                to: '/finance/accounting/journals/{-$entryId}',
                params: { entryId: undefined },
                search: (prev) => ({ entity: prev.entity }),
              }),
            )}
          >
            <BookOpenTextIcon aria-hidden />
            Go to Journals
          </CommandItem>
        )}
        {draftJournals && (
          <CommandItem
            value="finance:new-journal"
            keywords={[
              'New journal',
              'manual journal entry JE accrual prepayment correction adjust ledger',
            ]}
            onSelect={go(() => newJournal())}
          >
            <NotebookPenIcon aria-hidden />
            New journal
          </CommandItem>
        )}
        {accounting && (
          <AccountingReportCommands
            close={close}
            between={access.features.has('finance.intercompany')}
            monthLocking={
              access.features.has('finance.close') ? (editBooks ? 'lock' : 'view') : 'none'
            }
          />
        )}
        {accounting && <FxCommands close={close} canAdd={canAddFxRates(access)} />}
        {accounting && (
          <CommandItem
            value="finance:chart"
            keywords={['Go to Chart of accounts', 'accounting ledger codes accounts books gl']}
            onSelect={go(() =>
              router.navigate({
                to: '/finance/accounting/chart',
                search: (prev) => ({ entity: prev.entity }),
              }),
            )}
          >
            <BookOpenIcon aria-hidden />
            Go to Chart of accounts
          </CommandItem>
        )}
        {changeChart && (
          <CommandItem
            value="finance:add-chart-account"
            keywords={['Add account to the chart', 'new ledger account code accounting']}
            onSelect={go(() =>
              router.navigate({
                to: '/finance/accounting/chart',
                search: (prev) => ({ entity: prev.entity, sheet: 'add-account' }),
              }),
            )}
          >
            <BookPlusIcon aria-hidden />
            Add account to the chart
          </CommandItem>
        )}
        {accounting && (
          <CommandItem
            value="finance:books"
            keywords={[
              'Go to Books settings',
              'accounting start date vat on costs opening balances',
            ]}
            onSelect={go(() =>
              router.navigate({
                to: '/finance/accounting/books',
                search: (prev) => ({ entity: prev.entity }),
              }),
            )}
          >
            <BookCheckIcon aria-hidden />
            Go to Books settings
          </CommandItem>
        )}
        {editBooks && (
          <CommandItem
            value="finance:start-books"
            keywords={[
              started ? 'Adjust opening balances' : 'Start the books',
              'opening balances trial balance import go live ledger',
            ]}
            onSelect={go(() =>
              // With a company picked, straight to its opening balances; else pick one first.
              entity
                ? router.navigate({ to: '/finance/accounting/books/opening', search: { entity } })
                : router.navigate({ to: '/finance/accounting/books' }),
            )}
          >
            <ScaleIcon aria-hidden />
            {started ? 'Adjust opening balances' : 'Start the books'}
          </CommandItem>
        )}
      </CommandGroup>
      {bills && <BillCommands search={search} close={close} canCreate={canCreate} />}
      {accounting && <JournalCommands search={search} close={close} />}
      {(items.length > 0 || searching) && (
        <CommandGroup heading="Receipts found">
          {searching && items.length === 0 && (
            <CommandItem
              value="rct:searching"
              keywords={[search.trim()]}
              disabled
              className="text-muted-foreground"
            >
              <LoaderCircleIcon aria-hidden className="animate-spin motion-reduce:animate-none" />
              Searching receipts…
            </CommandItem>
          )}
          {items.map((r) => (
            <CommandItem
              key={r.id}
              value={`rct:${r.id}`}
              keywords={[`${r.number} ${r.buyerName} ${r.unitNumber}`, search.trim()]}
              className={searching ? 'opacity-60' : undefined}
              onSelect={go(() =>
                router.navigate({
                  to: '/finance/receipts/{-$receiptId}',
                  params: { receiptId: r.id },
                }),
              )}
            >
              <ReceiptIcon aria-hidden />
              <span className="truncate">
                {r.number} · {r.buyerName}
              </span>
              <CommandHint>{r.unitNumber}</CommandHint>
            </CommandItem>
          ))}
        </CommandGroup>
      )}
    </>
  )
}
