import { keepPreviousData } from '@tanstack/react-query'
import { consoleOrpc } from '../api'

export const STOPS_PAGE_SIZE = 10

/** The two everyone switches, the counts and the last changes (one read). */
export const paystackSwitchesQuery = () => consoleOrpc.console.paystack.get.queryOptions()

export const paystackStopsQuery = (page: number) =>
  consoleOrpc.console.paystack.stops.queryOptions({
    input: { page, pageSize: STOPS_PAGE_SIZE },
    placeholderData: keepPreviousData,
  })

export const paystackCompaniesQuery = (organizationId: string) =>
  consoleOrpc.console.paystack.companies.queryOptions({ input: { organizationId } })

/** Up to 5 organizations matching what's typed, for the Stop a company sheet. */
export const organizationMatchesQuery = (search: string) =>
  consoleOrpc.console.organizations.list.queryOptions({
    input: { search, pageSize: 5, page: 1, filter: 'all' },
    placeholderData: keepPreviousData,
  })
