import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'
import { LazyBillFormPage } from './bill-form-lazy'
import { BillPage } from './bill-page'
import { BillsPage } from './bills-page'
import { billQuery } from './bills-queries'
import { billsRoute } from './bills-route'
import { validateBillsSearch } from './bills-search'
import { useBillsAddress } from './use-bills-address'

type Shell = { entity?: string }

/**
 * `/finance/bills` is the list, `/finance/bills/new` New bill, `/finance/bills/<id>` a bill and
 * `?edit=1` a draft's form: one route; the form in its own chunk.
 */
export function BillsPages() {
  const { billId } = billsRoute.useParams()
  const raw = billsRoute.useSearch() as Record<string, unknown> & Shell
  const search = { ...validateBillsSearch(raw), entity: raw.entity }
  if (billId === undefined) return <BillsPage search={search} />
  if (billId === 'new') return <LazyBillFormPage search={search} />
  return search.edit ? (
    <EditBill key={billId} billId={billId} />
  ) : (
    <BillPage key={billId} billId={billId} sheet={search.sheet} payment={search.payment} />
  )
}

/** A draft's form; anything else drops `?edit=1` quietly and shows the bill, with why. */
function EditBill({ billId }: { billId: string }) {
  const query = useQuery(billQuery(billId))
  const address = useBillsAddress()
  const bill = query.data
  const editable = bill !== undefined && bill.status === 'draft' && bill.can.edit
  const leave = bill !== undefined && !editable
  const stop = address.stopEditing
  const stopRef = useRef(stop)
  stopRef.current = stop
  // Once, when the bill turns out not to be an editable draft (address changes each render).
  useEffect(() => {
    if (leave) stopRef.current()
  }, [leave])
  if (editable) return <LazyBillFormPage bill={bill} onReload={() => query.refetch()} />
  return <BillPage billId={billId} />
}
