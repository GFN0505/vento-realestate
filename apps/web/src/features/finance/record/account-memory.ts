import { readJson, writeJson } from '@vento/ui/lib/storage'

/*
 * Record receipt remembers, on this device, the accounts last recorded into (ids only, most
 * recent first): the next receipt for that company starts there (spec *Receipt*). Never sent;
 * cleared on sign-out.
 */

const KEY = 'vento:finance:receipt-accounts'
const KEEP = 10

const isIds = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((v) => typeof v === 'string')

/** The first remembered account that's on offer, else the first offered. */
export function rememberedAccount(offered: readonly { id: string }[]): string {
  const ids = readJson(KEY, isIds) ?? []
  const hit = ids.find((id) => offered.some((a) => a.id === id))
  return hit ?? offered[0]?.id ?? ''
}

export function rememberAccount(id: string): void {
  const ids = readJson(KEY, isIds) ?? []
  writeJson(KEY, [id, ...ids.filter((x) => x !== id)].slice(0, KEEP))
}
