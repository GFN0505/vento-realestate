import { useQuery } from '@tanstack/react-query'
import { useEffect } from 'react'
import { PoFormPage } from './po-form-page'
import { PoPage } from './po-page'
import { poRoute } from './po-route'
import { poQuery } from './procurement-queries'

/**
 * `/purchase-orders/new` drafts a PO; `/purchase-orders/<id>` is its page, and `?edit=1` its
 * form while it's a draft nobody is deciding (otherwise the page shows, with why).
 */
export function PoPages() {
  const { poId } = poRoute.useParams()
  const { edit } = poRoute.useSearch()
  if (poId === 'new') return <PoFormPage />
  return edit ? <EditPo key={poId} poId={poId} /> : <PoPage key={poId} poId={poId} />
}

function EditPo({ poId }: { poId: string }) {
  const query = useQuery(poQuery(poId))
  const navigate = poRoute.useNavigate()
  const po = query.data
  const editable = po !== undefined && po.status === 'draft' && !po.waiting && po.can.edit
  // A PO that can't be edited (sent, issued, or not theirs to edit) drops `?edit=1` quietly.
  useEffect(() => {
    if (po && !editable) void navigate({ search: {}, replace: true })
  }, [po, editable, navigate])
  if (editable) return <PoFormPage po={po} onReload={() => query.refetch()} />
  return <PoPage poId={poId} />
}
