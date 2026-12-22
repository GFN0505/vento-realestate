import { useQuery } from '@tanstack/react-query'
import type { NigerianState, ParcelDetail, ParcelStatus } from '@vento/shared'
import { parcelQuery } from '@/features/land/parcels-queries'
import { candidateNotes } from '../parcel-notes'
import type { ChosenParcel } from './project-values'

/** New project from a parcel's page: the parcel, chosen, and where and whose it is. */
export type StartingParcel = {
  chosen: ChosenParcel
  state: NigerianState
  lga: string
  area: string | null
  /** The parcel's company: New project's company when the viewer has it. */
  entityId: string
}

const NOT_ACQUIRED: readonly ParcelStatus[] = ['prospect', 'under_acquisition']

/** The parcel as the picker would have chosen it, with the same notes (spec question 6). */
export function startingParcel(parcel: ParcelDetail): StartingParcel {
  const notes = candidateNotes(
    {
      parcelId: parcel.id,
      reference: parcel.reference,
      name: parcel.name,
      status: parcel.status,
      entityId: parcel.entity.id,
      entityName: parcel.entity.name,
      // The project starts in the parcel's company.
      otherCompany: false,
      notAcquired: NOT_ACQUIRED.includes(parcel.status),
      blocked: parcel.blocked,
      encumbered: parcel.encumbrance !== null,
      linkedTo: (parcel.projects ?? []).map(({ id, name }) => ({ id, name })),
    },
    null,
  )
  return {
    chosen: {
      id: parcel.id,
      name: parcel.name,
      reference: parcel.reference,
      note: notes.join(' ') || null,
    },
    state: parcel.state,
    lga: parcel.lga,
    area: parcel.area,
    entityId: parcel.entity.id,
  }
}

/**
 * `?parcel=` on New project: the parcel's page already holds it, so the sheet opens at once;
 * from a shared link it waits for the parcel. One that can't load, or is archived (it can't be
 * linked), opens a blank New project instead.
 */
export function useStartingParcel(parcelId: string | undefined): {
  ready: boolean
  parcel: StartingParcel | undefined
} {
  const query = useQuery({ ...parcelQuery(parcelId ?? ''), enabled: parcelId !== undefined })
  if (parcelId === undefined) return { ready: true, parcel: undefined }
  const data = query.data
  return {
    ready: data !== undefined || query.isError,
    parcel: data && data.readOnly === null ? startingParcel(data) : undefined,
  }
}
