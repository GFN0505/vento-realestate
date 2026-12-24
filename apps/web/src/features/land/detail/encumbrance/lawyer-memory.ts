import type { ParcelDetail } from '@vento/shared'
import { readJson, writeJson } from '@vento/ui/lib/storage'

/*
 * Add encumbrance pre-fills the lawyer last used: remembered per person and organization on this
 * device (office PCs are shared; sign-out clears every `vento:land:` key), else the newest one on
 * this parcel. Firms use one or two lawyers for every claim. Never sent.
 */

/** Whose memory: both ids, or null before `me` has loaded. */
export type LawyerOwner = { organizationId: string; userId: string } | null

const key = ({ organizationId, userId }: NonNullable<LawyerOwner>) =>
  `vento:land:encumbrance-lawyer:${organizationId}:${userId}`

const isMemory = (value: unknown): value is { lawyer?: unknown } =>
  typeof value === 'object' && value !== null

export function lastLawyer(owner: LawyerOwner, parcel: ParcelDetail): string | null {
  const stored = owner ? readJson(key(owner), isMemory) : null
  if (typeof stored?.lawyer === 'string' && stored.lawyer.trim()) return stored.lawyer
  const newest = [...parcel.encumbrances]
    .filter((e) => e.lawyer)
    .sort((a, b) => (a.recordedAt < b.recordedAt ? 1 : -1))[0]
  return newest?.lawyer ?? null
}

export function rememberLawyer(owner: LawyerOwner, lawyer: string): void {
  if (owner && lawyer.trim()) writeJson(key(owner), { lawyer: lawyer.trim() })
}
