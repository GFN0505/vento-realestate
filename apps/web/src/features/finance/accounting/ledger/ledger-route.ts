import { getRouteApi } from '@tanstack/react-router'

export const ledgerRoute = getRouteApi('/_app/_shell/finance/accounting/ledger')

export const LEDGER = '/finance/accounting/ledger' as const
