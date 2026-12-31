import type { PaystackCompanyCard } from '@vento/shared'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useReturnFocus } from '@/lib/use-return-focus'
import { DisconnectDialog } from './disconnect-dialog'
import { cardState, INTEGRATIONS_COPY } from './integrations-words'
import type { IntegrationsSearch } from './paystack-search'
import { LazyAccounts, LazyConnect, LazySettlement, LazySettlements } from './sheets-lazy'
import { useIntegrationsAddress } from './use-integrations-address'
import type { PaystackActions } from './use-paystack-actions'

type Props = {
  cards: readonly PaystackCompanyCard[]
  search: IntegrationsSearch
  actions: PaystackActions
  /** The cards on screen are the ones asked for, not the last ones kept while they load. */
  settled: boolean
}

/**
 * ⌘K's Connect Paystack with no company: the first one Finance can still connect, one with a
 * naira account to settle to before one that would have to add it first.
 */
export function firstToConnect(cards: readonly PaystackCompanyCard[]) {
  const open = cards.filter(
    (c) => c.canConnect && cardState(c) !== 'live' && cardState(c) !== 'waiting',
  )
  return open.find((c) => c.settlementOptions.length > 0) ?? open[0]
}

/** The first company with a Paystack connection: its settlements open from ⌘K. */
const withSettlements = (cards: readonly PaystackCompanyCard[]) =>
  cards.find((c) => c.connection?.status === 'live') ?? cards.find((c) => c.connection)

/** Where focus goes when what opened an overlay has gone: the card's own button or ⋯. */
const cardControl = (entityId: string | null) => {
  if (!entityId) return null
  const card = document.getElementById(`paystack-${entityId}`)?.closest('section')
  return card?.querySelector<HTMLElement>('button') ?? null
}

/**
 * Integrations' sheets and panel in the address (plan §7): Connect Paystack (also Change keys),
 * Change settlement account, the Disconnect confirm and the buyers' accounts panel. One that
 * can't open for the card as it is now drops from the address.
 */
export function IntegrationsSheets({ cards, search, actions, settled }: Props) {
  const address = useIntegrationsAddress()
  const card = cards.find((c) => c.entity.id === search.company)
  const live = card ? cardState(card) === 'live' : false
  const can = card?.canConnect === true
  const sheetFits =
    (search.sheet === 'connect' && can && card !== undefined && cardState(card) !== 'waiting') ||
    ((search.sheet === 'settlement' || search.sheet === 'disconnect') && can && live)
  // Settlements are read for an ended connection too (its last payouts).
  const panelFits =
    (search.panel === 'accounts' && live) ||
    (search.panel === 'settlements' && card?.connection != null)

  // Decided once per opening, on settled cards, and then open whatever the next read says (what's
  // typed is never lost); closing lets the next opening decide.
  const decided = useRef<string | null>(null)
  const [openFor, setOpenFor] = useState<string | null>(null)
  const opening = search.sheet ? `${search.sheet}:${search.company ?? ''}` : null
  if (!opening) decided.current = null
  if (!opening && openFor !== null) setOpenFor(null)
  useEffect(() => {
    if (!settled || !opening || decided.current === opening) return
    decided.current = opening
    if (search.sheet === 'connect' && !search.company) {
      const first = firstToConnect(cards)
      if (first) return address.pickCompany(first.entity.id)
      toast(INTEGRATIONS_COPY.nothingToConnect)
      return address.closeSheet()
    }
    if (sheetFits) setOpenFor(opening)
    else address.closeSheet()
  }, [settled, opening, search.sheet, search.company, cards, sheetFits, address])
  const panelDropped = useRef(false)
  useEffect(() => {
    if (!search.panel) panelDropped.current = false
    if (!settled || !search.panel || panelFits || panelDropped.current) return
    // ⌘K's Paystack settlements with no company: the first one with a connection.
    const first = search.panel === 'settlements' && !search.company && withSettlements(cards)
    if (first) return address.pickCompany(first.entity.id)
    panelDropped.current = true
    address.closePanel()
  }, [settled, search.panel, search.company, panelFits, cards, address])

  const open = (sheet: IntegrationsSearch['sheet']) => search.sheet === sheet && openFor === opening

  // Focus goes back to what opened a sheet or the panel (⋯ for its items), or to the card.
  const lastCompany = useRef<string | null>(null)
  if (search.company) lastCompany.current = search.company
  const anyOpen = open('connect') || open('settlement') || open('disconnect') || panelFits
  useReturnFocus(anyOpen, () => cardControl(lastCompany.current))
  // Disconnected: Connect again, once the card has it.
  const disconnected = useRef<string | null>(null)
  useEffect(() => {
    const id = disconnected.current
    const target = id ? document.getElementById(`paystack-connect-${id}`) : null
    if (!target) return
    disconnected.current = null
    target.focus()
  })
  return (
    <>
      <LazyConnect open={open('connect')} card={card ?? null} onClose={address.closeSheet} />
      <LazySettlement open={open('settlement')} card={card ?? null} onClose={address.closeSheet} />
      <DisconnectDialog
        open={open('disconnect')}
        card={card ?? null}
        actions={actions}
        onClose={address.closeSheet}
        onDisconnected={(id) => {
          disconnected.current = id
        }}
      />
      <LazySettlements
        open={panelFits && search.panel === 'settlements'}
        card={card ?? null}
        chip={search.show ?? 'flagged'}
        page={search.page ?? 1}
        actions={actions}
        onClose={address.closePanel}
      />
      <LazyAccounts
        open={panelFits && search.panel === 'accounts'}
        card={card ?? null}
        status={search.status ?? 'failed'}
        page={search.page ?? 1}
        actions={actions}
        onClose={address.closePanel}
      />
    </>
  )
}
