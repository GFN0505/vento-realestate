import { useQuery } from '@tanstack/react-query'
import {
  type BankBalances,
  type CollectionAccountRow,
  foreignNairaWords,
  moneyText,
  type UnfinishedCompany,
} from '@vento/shared'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { balancesQuery } from './accounts-queries'

/*
 * Bank accounts' balances (Finance slice 4 plan §7, decision 0073): the ledger balance of each
 * account's own ledger account, foreign ones at the rates they were booked at. With the ledger
 * switched off there are none, and the page is as it was.
 */

type BankBalance = BankBalances['items'][number]
type CompanyBalance = BankBalances['companies'][number]

export type Balances = {
  /** Undefined while they load (a skeleton holds the figure's place). */
  of: (accountId: string) => BankBalance | undefined
  /** A started company's total, as Cash counts it (an archived account holding money too). */
  company: (entityId: string) => CompanyBalance | undefined
  /** A company still posting its history, or stopped: said in its header. */
  unfinished: (entityId: string) => UnfinishedCompany | undefined
  loading: boolean
  /** Companies whose books haven't started: "Balances show once the books start". */
  notStarted: ReadonlySet<string>
  on: boolean
}

export function useBalances(rows: readonly CollectionAccountRow[]): Balances {
  const on = useEffectiveAccess().features.has('finance.ledger')
  const ids = rows.map((r) => r.id)
  const query = useQuery({ ...balancesQuery(ids), enabled: on && ids.length > 0 })
  const data = query.data
  const byId = new Map(data?.items.map((b) => [b.collectionAccountId, b]))
  const byCompany = new Map(data?.companies.map((c) => [c.entityId, c]))
  const unfinished = new Map(data?.unfinished.map((u) => [u.entityId, u]))
  return {
    of: (id) => byId.get(id),
    company: (id) => byCompany.get(id),
    unfinished: (id) => unfinished.get(id),
    loading: on && ids.length > 0 && !data && !query.isError,
    notStarted: new Set(data?.notStarted.map((c) => c.entityId)),
    on: on && !query.isError,
  }
}

/**
 * "₦612,480,150.00"; foreign "£168,450.00" over "₦330,162,000.00 at booked rates", or "… at the
 * 31 Dec 2026 rate" once revalued ("… revalued 31 Dec 2026, later money at booked rates").
 */
export function balanceParts(b: BankBalance): { own: string; naira: string | null } {
  const ngn = moneyText(b.balance.ngn, 'NGN')
  if (!b.balance.currency) return { own: ngn, naira: null }
  return {
    own: moneyText(b.balance.currency.amount, b.balance.currency.code),
    naira: `${ngn} ${foreignNairaWords(b)}`,
  }
}

/** A company card's "₦796,701,050.00 in 2 accounts", the server's total. */
export function companyTotalText(c: CompanyBalance): string {
  const n = c.accounts
  return `${moneyText(c.amountNgn, 'NGN')} in ${n.toLocaleString('en-NG')} ${n === 1 ? 'account' : 'accounts'}`
}

/**
 * Under a company still filling its books: "Still posting: 40 of 120 records", or amber
 * "Posting stopped, so balances are missing records" (Books settings says where).
 */
export function unfinishedText(u: UnfinishedCompany): { text: string; stopped: boolean } {
  if (u.state === 'stopped') {
    return { text: 'Posting stopped, so balances are missing records', stopped: true }
  }
  const of = `${u.done.toLocaleString('en-NG')} of ${u.total.toLocaleString('en-NG')}`
  return { text: `Still posting: ${of} records`, stopped: false }
}
