import { VendorPage } from './vendor-page'
import { VendorsPage } from './vendors-page'
import { vendorsRoute } from './vendors-route'

/** `/vendors` is the list, `/vendors/<id>` a vendor's page: one route, one chunk for both. */
export function VendorsPages() {
  const { vendorId } = vendorsRoute.useParams()
  return vendorId ? <VendorPage key={vendorId} vendorId={vendorId} /> : <VendorsPage />
}
