import type { ContractRouterClient } from '@orpc/contract'
import type { RouterUtils } from '@orpc/tanstack-query'
import type { Contract } from '@vento/shared'
import { createContext, type ReactNode, useContext } from 'react'

/** The personal procedures (`account.*`): who is signed in, their security, sessions, passkeys. */
export type PersonalClient = ContractRouterClient<Pick<Contract, 'account'>>
export type PersonalQueryUtils = RouterUtils<PersonalClient>

/**
 * The API client the account layer calls through. Each app supplies its own (plan §6): the
 * customer app its tab-organization client, the console a plain same-origin one. Nothing in
 * this package builds or imports a client itself.
 */
export type VentoClient = { client: PersonalClient; orpc: PersonalQueryUtils }

const VentoClientContext = createContext<VentoClient | null>(null)

export function VentoClientProvider({
  value,
  children,
}: {
  value: VentoClient
  children: ReactNode
}) {
  return <VentoClientContext.Provider value={value}>{children}</VentoClientContext.Provider>
}

export function useVentoClient(): VentoClient {
  const value = useContext(VentoClientContext)
  if (!value) throw new Error('No VentoClientProvider')
  return value
}
