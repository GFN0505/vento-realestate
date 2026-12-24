import { keepPreviousData, type QueryClient } from '@tanstack/react-query'
import type { Bbox, ParcelDetail, ParcelsMapInput } from '@vento/shared'
import { uuidParam } from '@vento/ui/lib/search-params'
import { orpc } from '@/lib/orpc'
import { parcelsListInput } from './parcels-list'
import type { ParcelsSearch } from './parcels-search'

/*
 * Land & title queries, shared by the list, the detail page, the sheets, ⌘K and Home. In the
 * entry with the routes' loaders: no zod and no copy here.
 */

/** A repeat visit shows cached rows at once (spec: under 1 s on slow 3G), then refreshes. */
const LIST_STALE_MS = 30_000

/** One page of parcels for an address. */
export function parcelsListQuery(search: ParcelsSearch) {
  return orpc.land.parcels.list.queryOptions({
    input: parcelsListInput(search),
    staleTime: LIST_STALE_MS,
    // One quiet retry, then "Parcels couldn't load" with Try again: a weak network shouldn't
    // wait through the default three.
    retry: 1,
    // A chip, a sort or a search keeps the old rows on screen until the new ones arrive.
    placeholderData: keepPreviousData,
  })
}

/** ⌘K's Parcels group: the server's name and reference search, five at a time. */
export function parcelSearchQuery(q: string, entityId: string | undefined) {
  return orpc.land.parcels.list.queryOptions({
    input: { q, pageSize: 5, entityId },
    staleTime: LIST_STALE_MS,
    placeholderData: keepPreviousData,
  })
}

export function parcelQuery(id: string) {
  return orpc.land.parcels.get.queryOptions({ input: { id }, staleTime: LIST_STALE_MS, retry: 1 })
}

/** shared's MAP_PAGE_SIZE, written out so this chunk doesn't load the map schema (a test keeps them equal). */
export const MAP_PAGE = 200

/**
 * The Map view's request (slice 3 plan §4): the list's `q`, chip and company, page 1 of up to
 * 200, and the viewport once the map has asked for one (absent: the whole filter, to fit it).
 */
export function parcelsMapInput(search: ParcelsSearch, bbox?: Bbox): ParcelsMapInput {
  return {
    q: search.q,
    filter: search.filter ?? 'all',
    entityId: uuidParam(search.entity),
    page: 1,
    pageSize: MAP_PAGE,
    ...(bbox && { bbox: bbox.map((v) => Math.round(v * 1e5) / 1e5) as Bbox }),
  }
}

export function parcelsMapQuery(search: ParcelsSearch, bbox?: Bbox) {
  return orpc.land.parcels.map.queryOptions({
    input: parcelsMapInput(search, bbox),
    staleTime: LIST_STALE_MS,
    retry: 1,
    // Panning keeps the drawn parcels until the next ones arrive.
    placeholderData: keepPreviousData,
  })
}

/** Platform configuration that changes by deploy: kept for the session. */
const SETUP_STALE_MS = 60 * 60 * 1000

/**
 * `land.mapSetup`: tile URLs and attribution (null in development and CI: the plain grid), the
 * offered coordinate systems and each state's default, shared by every map and boundary form.
 */
export function mapSetupQuery() {
  return orpc.land.mapSetup.queryOptions({
    input: {},
    staleTime: SETUP_STALE_MS,
    gcTime: SETUP_STALE_MS,
    retry: 2,
  })
}

/** A parcel's boundary with its overlaps (worked out on read); null without one. */
export function boundaryQuery(parcelId: string) {
  return orpc.land.boundaries.get.queryOptions({
    input: { parcelId },
    staleTime: LIST_STALE_MS,
    retry: 1,
  })
}

/** The duplicate-name hint on Add / Edit parcel. */
export function parcelNameTakenQuery(name: string, excludeId?: string) {
  return orpc.land.parcels.nameTaken.queryOptions({
    input: { name, excludeId },
    staleTime: LIST_STALE_MS,
  })
}

export const ACTIVITY_PAGE_SIZE = 25

/** A parcel's activity, newest first. */
export function parcelActivityQuery(id: string, page = 1) {
  return orpc.land.parcels.activity.queryOptions({
    input: { id, page, pageSize: ACTIVITY_PAGE_SIZE },
    staleTime: LIST_STALE_MS,
    placeholderData: keepPreviousData,
  })
}

/** Every version of one vault document, removed ones included. */
export function documentVersionsQuery(documentId: string) {
  return orpc.land.documents.versions.queryOptions({
    input: { documentId },
    staleTime: LIST_STALE_MS,
  })
}

/** The Land & legal home: tile, pipeline and queue, within the switcher's company. */
export function landHomeQuery(entityId: string | undefined) {
  return orpc.land.home.queryOptions({ input: { entityId }, staleTime: LIST_STALE_MS })
}

/** Blocked parcels for the owner's and admins' *Needs attention*, within the switcher's company. */
export function landBlockersQuery(entityId: string | undefined) {
  return orpc.land.blockers.queryOptions({ input: { entityId }, staleTime: LIST_STALE_MS })
}

/**
 * Everything that lists parcels or counts them: the list, ⌘K, the name hint, Home and the
 * owner's *Needs attention* (blocked parcels).
 */
export function invalidateParcelLists(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({ queryKey: orpc.land.parcels.list.key() })
  void queryClient.invalidateQueries({ queryKey: orpc.land.parcels.nameTaken.key() })
  void queryClient.invalidateQueries({ queryKey: orpc.land.home.key() })
  void queryClient.invalidateQueries({ queryKey: orpc.land.blockers.key() })
}

/**
 * After any write that answers with the parcel (add, edit, stage update, upload…): the detail
 * shows the answer at once, lists and Home refresh, and the activity picks up the new event.
 */
export function refreshParcel(queryClient: QueryClient, parcel: ParcelDetail): void {
  queryClient.setQueryData(parcelQuery(parcel.id).queryKey, parcel)
  invalidateParcelLists(queryClient)
  void queryClient.invalidateQueries({
    queryKey: orpc.land.parcels.activity.key({ input: { id: parcel.id } }),
  })
  // A stage update can file a new version of a document whose earlier ones are open.
  void queryClient.invalidateQueries({ queryKey: orpc.land.documents.versions.key() })
  // Its status, stage or encumbrance colours the map; a new boundary (Add parcel) shows there.
  void queryClient.invalidateQueries({ queryKey: orpc.land.parcels.map.key() })
  void queryClient.invalidateQueries({ queryKey: boundaryQuery(parcel.id).queryKey })
}

/**
 * After a boundary is set or removed: the parcel's header fact and version, its activity, the
 * map, and the overlaps other parcels' boundaries show.
 */
export function invalidateBoundary(queryClient: QueryClient, parcelId: string): void {
  void queryClient.invalidateQueries({ queryKey: parcelQuery(parcelId).queryKey })
  void queryClient.invalidateQueries({
    queryKey: orpc.land.parcels.activity.key({ input: { id: parcelId } }),
  })
  void queryClient.invalidateQueries({ queryKey: orpc.land.parcels.map.key() })
  void queryClient.invalidateQueries({ queryKey: orpc.land.boundaries.get.key() })
}

/** After a write that doesn't answer with the parcel (archive, restore, a version removed). */
export function invalidateParcel(queryClient: QueryClient, id: string): void {
  void queryClient.invalidateQueries({ queryKey: parcelQuery(id).queryKey })
  // Archived or restored, it leaves or joins the map, and others' overlaps.
  void queryClient.invalidateQueries({ queryKey: orpc.land.parcels.map.key() })
  void queryClient.invalidateQueries({ queryKey: orpc.land.boundaries.get.key() })
  void queryClient.invalidateQueries({
    queryKey: orpc.land.parcels.activity.key({ input: { id } }),
  })
  void queryClient.invalidateQueries({ queryKey: orpc.land.documents.versions.key() })
  invalidateParcelLists(queryClient)
}

let visited = false

/** True once per page load: the first visit waits for its rows, later ones keep the old rows. */
export function firstParcelsVisit(): boolean {
  if (visited) return false
  visited = true
  return true
}
