import { useSuspenseQuery } from '@tanstack/react-query'
import type { Me } from '@vento/shared'
import { useVentoClient } from './client-context'
import { meQuery } from './me-query'

/** The signed-in person. Each app's guard has always loaded it before its shell renders. */
export function useMe(): Me {
  return useSuspenseQuery(meQuery(useVentoClient().orpc)).data
}
