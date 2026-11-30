import { useQueryClient } from '@tanstack/react-query'
import { beaconName, type ParcelBoundary, type ParcelsMapOutput } from '@vento/shared'
import { useState } from 'react'
import { orpc } from '@/lib/orpc'
import { soundRing } from './boundary-values'
import type { BoundaryCheck } from './use-boundary-check'
import type { BoundaryDraftApi } from './use-boundary-draft'

type Ring = [number, number][]
type Preview = { ring: Ring; labels: string[] } | null

/**
 * The last ring the server placed, with its beacons' names: the preview keeps showing it while
 * the next check is on its way (the browser can't reproject; plan §2).
 */
export function usePreview(
  check: BoundaryCheck,
  api: BoundaryDraftApi,
  stored: ParcelBoundary | null,
) {
  const [preview, setPreview] = useState<Preview>(() =>
    stored ? { ring: stored.ring, labels: stored.beacons.map(beaconName) } : null,
  )
  const ring = check.current ? check.result?.ring : undefined
  if (ring && ring !== preview?.ring) {
    const names = (soundRing(api.draft) ?? []).map(beaconName)
    setPreview({ ring, labels: names })
  }
  return preview
}

/**
 * The outlines of the parcels this boundary overlaps, from the Map view's answers already in the
 * cache (UI review U12). The check names them without their rings (they may be another company's
 * neighbour), so without a cached map there's nothing to draw, and nothing is fetched for it.
 */
export function useOverlapOutlines(check: BoundaryCheck): Ring[] {
  const queryClient = useQueryClient()
  const ids = (check.result?.overlaps ?? []).map((o) => o.parcelId)
  if (ids.length === 0) return []
  const rings = new Map<string, Ring>()
  for (const [, data] of queryClient.getQueriesData<ParcelsMapOutput>({
    queryKey: orpc.land.parcels.map.key(),
  })) {
    for (const f of data?.items ?? []) rings.set(f.id, f.ring)
  }
  return ids.flatMap((id) => {
    const ring = rings.get(id)
    return ring ? [ring] : []
  })
}
