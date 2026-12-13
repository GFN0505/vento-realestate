import { getRouteApi } from '@tanstack/react-router'

/** The one receipts route: `/finance/receipts` (no id) and `/finance/receipts/<id>`. */
export const receiptsRoute = getRouteApi('/_app/_shell/finance/receipts/{-$receiptId}')
