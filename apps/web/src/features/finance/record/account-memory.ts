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

/**
 * The first remembered account that's on offer, else the first offered. `key` keeps another
 * sheet's memory apart (Record payment on a bill remembers what it paid from).
 */
export function rememberedAccount(offered: readonly { id: string }[], key = KEY): string {
  return rememberedOnly(offered, key) || (offered[0]?.id ?? '')
}

/** The last account this device used among those offered, or '' when none was. */
export function rememberedOnly(offered: readonly { id: string }[], key = KEY): string {
  const ids = readJson(key, isIds) ?? []
  return ids.find((id) => offered.some((a) => a.id === id)) ?? ''
}

export function rememberAccount(id: string, key = KEY): void {
  const ids = readJson(key, isIds) ?? []
  writeJson(key, [id, ...ids.filter((x) => x !== id)].slice(0, KEEP))
}
