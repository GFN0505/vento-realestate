import type { SendApplicationOutput } from '@vento/shared'
import { useEffect, useState } from 'react'
import { ApplicationsPage } from './applications-page'
import { applicationsRoute } from './applications-route'
import { validateApplicationsSearch } from './applications-search'
import { LazySendSheet } from './send-sheet-lazy'
import { useApplicationsAddress } from './use-applications-address'
import { useLinkActions } from './use-link-actions'
import { useOpenSend } from './use-open-send'

type Shell = { entity?: string; project?: string }

/**
 * `/sales/applications`: the list, with the Send sheet over it. A link just made (by the sheet,
 * or **Send again** on a row) is held here, in memory only: it's shown once and never goes in the
 * address or the browser's storage.
 */
export function ApplicationsPages() {
  const raw = applicationsRoute.useSearch() as Record<string, unknown> & Shell
  const search = { ...validateApplicationsSearch(raw), entity: raw.entity, project: raw.project }
  const address = useApplicationsAddress()
  const openSend = useOpenSend()
  const [result, setResult] = useState<SendApplicationOutput | null>(null)
  const open = search.sheet === 'send'
  const links = useLinkActions((resent) => {
    setResult(resent)
    if (!open) address.openSheet()
  })
  // Closed by Back as well as by its buttons: the link goes with it.
  useEffect(() => {
    if (!open) setResult(null)
  }, [open])
  return (
    <>
      <ApplicationsPage search={search} links={links} onSend={() => openSend()} />
      <LazySendSheet
        open={open}
        start={{
          projectId: search.project,
          unit: search.unit,
          type: search.type,
          plan: search.plan,
        }}
        result={result}
        onResult={setResult}
        onClose={address.closeSheet}
      />
    </>
  )
}
