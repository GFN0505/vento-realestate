import { useQuery } from '@tanstack/react-query'
import { mapSetupQuery } from '../parcels-queries'

/** `land.mapSetup` for a map or a boundary form (the query lives with the other land queries). */
export function useMapSetup() {
  return useQuery(mapSetupQuery())
}
