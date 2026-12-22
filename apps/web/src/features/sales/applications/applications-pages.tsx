import { useEffect, useState } from 'react'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { can } from '@/lib/permissions'
import { ApplicationsPage } from './applications-page'
import { applicationsRoute } from './applications-route'
import { validateApplicationsSearch } from './applications-search'
import { LazyReview } from './review/review-lazy'
import { LazySendSheet, type SendOutcome } from './send-sheet-lazy'
import { useApplicationsAddress } from './use-applications-address'
import { useLinkActions } from './use-link-actions'
import { useOpenSend } from './use-open-send'

type Shell = { entity?: string; project?: string }

/**
 * `/sales/applications`: the list, and `/sales/applications/<id>` an application's review (its
 * own chunk), with the Send sheet over either. A link just made (by the sheet,
 * or **Send again** on a row) is held here, in memory only: it's shown once and never goes in the
 * address or the browser's storage.
 */
export function ApplicationsPages() {
  const { applicationId } = applicationsRoute.useParams()
  const raw = applicationsRoute.useSearch() as Record<string, unknown> & Shell
  const search = { ...validateApplicationsSearch(raw), entity: raw.entity, project: raw.project }
  const address = useApplicationsAddress()
  const openSend = useOpenSend()
  const [result, setResult] = useState<SendOutcome | null>(null)
  // Only people who may send forms get the sheet; for anyone else `?sheet=send` is dropped.
  const canSend = can(useEffectiveAccess().permissions, 'sales', 'create')
  const asked = search.sheet === 'send'
  const open = asked && canSend
  useEffect(() => {
    if (asked && !canSend) address.dropSheet()
  }, [asked, canSend, address])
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
      {applicationId ? (
        <LazyReview key={applicationId} id={applicationId} sheet={search.sheet} links={links} />
      ) : (
        <ApplicationsPage search={search} links={links} onSend={() => openSend()} />
      )}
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
