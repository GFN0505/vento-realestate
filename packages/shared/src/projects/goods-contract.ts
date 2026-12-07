import { z } from 'zod'
import { forFeature } from '../common/errors'
import { id, paginated } from '../common/schemas'
import {
  goodsPhotoLinksInput,
  goodsPhotoLinksOutput,
  goodsSetup,
  grnRow,
  listGoodsInput,
  receiveGoodsInput,
  receiveGoodsOutput,
  reverseGoodsInput,
  reverseGoodsOutput,
} from './goods-schema'

// Goods received (slice 4 PR 6, plan §5, §6). Gated on `projects.procurement`; every receipt
// reaches scope through its PO's project (projectScope): outside it, NOT_FOUND.
const procurement = forFeature('projects.procurement')

export const projectGoodsContract = {
  /** projects.create. The receive form's offline cache: up to 50 open POs in scope. */
  setup: procurement.input(z.strictObject({})).output(goodsSetup),
  /**
   * projects.create. Idempotent on `clientId` (decision 0031). CONFLICT `over_receipt` (names the
   * line and what's left), `po_not_open`, `client_id_taken`, `other_person`; BAD_REQUEST
   * `photo_needed`, `reject_reason_needed`, `date_out_of_window`, `before_approval`,
   * `file_unavailable` (with `fileIds`, so the outbox uploads them again).
   */
  receive: procurement.input(receiveGoodsInput).output(receiveGoodsOutput),
  /** projects.view. Newest received first. */
  list: procurement.input(listGoodsInput).output(paginated(grnRow)),
  /** projects.view. */
  get: procurement.input(z.strictObject({ id })).output(grnRow),
  /**
   * projects.delete. Stops it counting towards actual cost, the PO and the scorecard. CONFLICT
   * `already_reversed`, `po_closed`, `goods_billed` (once Finance bills deliveries).
   */
  reverse: procurement.input(reverseGoodsInput).output(reverseGoodsOutput),
  /**
   * projects.view. 5-minute inline links to a receipt's delivery-note photos (full and thumbnail),
   * in its photo order, reversed receipts included. NOT_FOUND outside scope.
   */
  photoLinks: procurement.input(goodsPhotoLinksInput).output(goodsPhotoLinksOutput),
}
