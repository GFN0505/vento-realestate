import { useQuery, useQueryClient } from '@tanstack/react-query'
import { PageHeader } from '@vento/ui/components/page-header'
import { Button } from '@vento/ui/ui/button'
import { DownloadIcon } from 'lucide-react'
import { useEffect } from 'react'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { usePageTitle } from '@/features/shell/use-page-title'
import { client, orpc } from '@/lib/orpc'
import { can } from '@/lib/permissions'
import { booksListQuery } from '../books/books-queries'
import { BooksNotice } from '../books-notice'
import { booksStatusOf } from '../books-status-of'
import { useBooksExport } from '../use-books-export'
import { ledgerAccountsQuery } from './ledger-accounts'
import { LedgerBody } from './ledger-body'
import { lastPage, ledgerInput, ledgerQuery } from './ledger-queries'
import { type LedgerSearch, ledgerPeriod } from './ledger-search'
import { LedgerToolbar } from './ledger-toolbar'
import { accountName, LEDGER_COPY } from './ledger-words'
import { useBankAccount } from './use-bank-account'
import { useLedgerAddress } from './use-ledger-address'

type Props = { entityId: string; search: LedgerSearch }

/**
 * Finance → Accounting → Account ledger (`pattern`, needs-design: no board): one account's lines
 * in a company, oldest first, with the balance after each line; the period's opening, debits,
 * credits and closing above them. 50 a page, each page after the first headed by the balance
 * brought forward; Latest jumps to the last.
 */
export function LedgerPage({ entityId, search }: Props) {
  const address = useLedgerAddress()
  const queryClient = useQueryClient()
  const accounts = useQuery(ledgerAccountsQuery(entityId))
  // The books' state comes from Books settings' list, so the notice shows before any account
  // is picked; the lines' own status replaces it once they're read.
  const company = useQuery(booksListQuery()).data?.items.find((b) => b.entityId === entityId)
  const bank = useBankAccount(search.bank, accounts, address)
  const period = ledgerPeriod(search)
  const page = search.page ?? 1
  const input = ledgerInput(entityId, search.account ?? '', period, page)
  const ledger = useQuery({ ...ledgerQuery(input), enabled: search.account !== undefined })
  const data = search.account ? ledger.data : undefined
  const settled = data !== undefined && !ledger.isPlaceholderData
  const last = data ? lastPage(data.total) : 1
  useEffect(() => {
    if (settled && page > last) address.correct({ page: last > 1 ? last : undefined })
  }, [settled, page, last, address])
  const picked = accounts.data?.find((a) => a.id === search.account)
  usePageTitle(
    data ? `${accountName(data.account)} · ${data.books.companyName}` : LEDGER_COPY.title,
    { module: 'finance', recent: data !== undefined },
  )
  const canExport = can(useEffectiveAccess().permissions, 'accounting', 'export')
  const exporter = useBooksExport({
    read: (i: typeof input) =>
      client.accounting.ledger.export({
        entityId: i.entityId,
        accountId: i.accountId,
        from: i.from,
        to: i.to,
      }),
    name: (i) => `account-ledger-${data?.account.code ?? 'account'}-${i.from}-to-${i.to}.csv`,
    done: LEDGER_COPY.exported,
    limit: LEDGER_COPY.exportLimit,
  })
  const books = data?.books ?? (company ? booksStatusOf(company) : undefined)
  const companyName = books?.companyName
  const unstarted = books?.state === 'not_started' || books?.state === 'sent'

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={LEDGER_COPY.title}
        description={
          <span className={companyName ? undefined : 'invisible'}>{companyName ?? 'Loading'}</span>
        }
        actions={
          canExport &&
          data &&
          data.total > 0 && (
            <Button
              variant="outline"
              onClick={() => exporter.mutate(input)}
              // The figures on screen are another period's until the new read lands.
              disabled={exporter.isPending || !settled}
              className="max-md:h-11"
            >
              <DownloadIcon aria-hidden />
              {LEDGER_COPY.export}
            </Button>
          )
        }
      />
      {books && (
        <BooksNotice
          books={books}
          onSettled={() =>
            void queryClient.invalidateQueries({ queryKey: orpc.accounting.ledger.key() })
          }
        />
      )}
      {!unstarted && (
        <>
          <LedgerToolbar
            accounts={accounts}
            accountId={search.account}
            accountLabel={picked ? `${picked.code} ${picked.name}` : undefined}
            period={period}
            ledgerStartOn={books?.ledgerStartOn ?? null}
            address={address}
            finding={bank.finding}
            bankMissing={bank.missing}
          />
          <LedgerBody
            query={ledger}
            data={data}
            picked={search.account !== undefined}
            page={page}
            retained={picked?.roles.includes('retained_earnings') ?? false}
            address={address}
          />
        </>
      )}
    </div>
  )
}
