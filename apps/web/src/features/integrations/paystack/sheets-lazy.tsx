import { lazy, Suspense } from 'react'
import type { AccountsPanelProps } from './accounts-panel'
import type { ConnectSheetProps } from './connect-sheet'
import type { SettlementSheetProps } from './settlement-sheet'

/*
 * Integrations' sheets each come in their own chunk, fetched on the way to their button (hover
 * or focus) and kept once fetched. A failed download (offline) is forgotten, so the next try
 * fetches again. Nothing renders for a sheet never opened or fetched.
 */

function once<T>(load: () => Promise<T>) {
  let promise: Promise<T> | null = null
  return {
    fetch: () => {
      promise ??= load().catch((error: unknown) => {
        promise = null
        throw error
      })
      return promise
    },
    started: () => promise !== null,
  }
}

const connect = once(() => import('./connect-sheet'))
const settlement = once(() => import('./settlement-sheet'))
const accounts = once(() => import('./accounts-panel'))

export const preloadConnect = () => void connect.fetch().catch(() => {})
export const preloadSettlement = () => void settlement.fetch().catch(() => {})
export const preloadAccounts = () => void accounts.fetch().catch(() => {})

const Connect = lazy(() => connect.fetch().then((m) => ({ default: m.ConnectSheet })))
const Settlement = lazy(() => settlement.fetch().then((m) => ({ default: m.SettlementSheet })))
const Accounts = lazy(() => accounts.fetch().then((m) => ({ default: m.AccountsPanel })))

export function LazyConnect(props: ConnectSheetProps) {
  if (!props.open && !connect.started()) return null
  return (
    <Suspense fallback={null}>
      <Connect {...props} />
    </Suspense>
  )
}

export function LazySettlement(props: SettlementSheetProps) {
  if (!props.open && !settlement.started()) return null
  return (
    <Suspense fallback={null}>
      <Settlement {...props} />
    </Suspense>
  )
}

export function LazyAccounts(props: AccountsPanelProps) {
  if (!props.open && !accounts.started()) return null
  return (
    <Suspense fallback={null}>
      <Accounts {...props} />
    </Suspense>
  )
}
