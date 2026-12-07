import type { QueryClient } from '@tanstack/react-query'
import type { GoodsSetup } from '@vento/shared'
import { client } from '@/lib/orpc'
import { markDeviceUser } from '@/lib/site-diary-device'
import { siteDb } from '../site-diary/outbox/db'
import { entryPhotos, getEntry } from '../site-diary/outbox/outbox'
import type { GoodsEntry, OutboxPhoto, Owner } from '../site-diary/outbox/types'
import { ownerFrom, setupFromServerOrPhone } from '../site-diary/setup/load-setup'
import { forgetSetups } from '../site-diary/setup/setup-cache'

// The receive form's loader (slice 4, plan §9): the open POs in the member's scope with what's
// left on each line, from the server and kept on the phone per person, so the form opens with
// no signal (decision 0031). Edit and send again also reads the refused delivery it reopens.

export type EditingDelivery = { entry: GoodsEntry; photos: OutboxPhoto[] }

export type GoodsData = {
  setup: GoodsSetup
  owner: Owner
  fromPhone: boolean
  /** "Purchasing isn't available in Vento Homes Ltd right now." names it. */
  organizationName: string
  /** Edit and send again: the refused delivery, its values and photos. */
  editing: EditingDelivery | null
}

export async function saveGoodsSetup(owner: Owner, setup: GoodsSetup, now = new Date()) {
  const db = await siteDb()
  await db.put('goodsSetup', { ...owner, savedAt: now.toISOString(), setup })
  markDeviceUser(owner.userId)
}

export async function cachedGoodsSetup(owner: Owner): Promise<GoodsSetup | null> {
  const db = await siteDb()
  const record = await db.get('goodsSetup', [owner.userId, owner.organizationId])
  return record?.setup ?? null
}

/** This person's own refused delivery, never anyone else's, nor one waiting or on its way. */
export async function deliveryToEdit(
  owner: Owner,
  clientId: string,
): Promise<EditingDelivery | null> {
  const entry = await getEntry(clientId)
  if (
    entry?.kind !== 'goods' ||
    entry.userId !== owner.userId ||
    entry.organizationId !== owner.organizationId ||
    entry.status !== 'refused'
  ) {
    return null
  }
  return { entry, photos: await entryPhotos(clientId) }
}

export async function loadGoodsSetup(queryClient: QueryClient, from?: string): Promise<GoodsData> {
  const { me, owner } = ownerFrom(queryClient)
  const [loaded, editing] = await Promise.all([
    setupFromServerOrPhone(owner, {
      fetch: (signal) => client.projects.goods.setup({}, { signal }),
      cached: cachedGoodsSetup,
      save: saveGoodsSetup,
      forget: forgetSetups,
    }),
    from ? deliveryToEdit(owner, from).catch(() => null) : null,
  ])
  return { ...loaded, owner, organizationName: me.organization?.name ?? '', editing }
}
