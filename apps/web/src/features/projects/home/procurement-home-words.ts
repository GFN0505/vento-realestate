import type { ProcurementQueueItem, ProjectsHome } from '@vento/shared'
import { daysText, shortDate } from '../project-words'
import type { ProjectQueueRow } from './projects-home-words'

/*
 * Purchasing's words on the PM's Home (slice 4, plan §8): its queue rows, the *POs in approval*
 * tile's line and *Today on site*'s deliveries.
 */

type Procurement = NonNullable<NonNullable<ProjectsHome['pm']>['procurement']>

/** "Ikeja Piling's COREN expires in 17 days", "… expires today", "… expired 3 days ago". */
function expiryTitle(item: Extract<ProcurementQueueItem, { kind: 'registration_expiring' }>) {
  const who = `${item.vendorName}'s ${item.body}`
  if (item.days > 0) return `${who} expires in ${daysText(item.days)}`
  if (item.days === 0) return `${who} expires today`
  return `${who} expired ${daysText(-item.days)} ago`
}

/**
 * Slice 4's PM queue rows (plan §8): "MR-0012 waiting for a PO · needed by 5 Dec" → **Raise PO**;
 * "Delivery due today · PO-0007" → **Receive goods** (or **Open PO** for those who can't receive);
 * "PO-0007 rejected by Aisha Bello" → **Open PO**; "Ikeja Piling's COREN expires in 17 days" →
 * **Open vendor**.
 */
export function procurementQueueRow(
  item: ProcurementQueueItem,
  today: string,
  canReceive = false,
): ProjectQueueRow {
  switch (item.kind) {
    case 'request_waiting':
      return {
        key: `request:${item.requestId}`,
        title: `${item.reference} waiting for a PO`,
        meta: `${item.summary} · ${item.projectName}`,
        due: {
          text: `Needed by ${shortDate(item.due, today)}`,
          tone: item.tone,
          badge: item.due < today ? 'Late' : 'Request',
        },
        action: 'Raise PO',
        link: { kind: 'raise_po', projectId: item.projectId, requestId: item.requestId },
        sortOn: item.due,
      }
    case 'delivery_due':
      return {
        key: `delivery:${item.poId}`,
        title: `Delivery ${item.due < today ? `due ${shortDate(item.due, today)}` : 'due today'} · ${item.reference}, ${item.summary}`,
        meta: `${item.vendorName} · ${item.projectName}`,
        due: {
          text: item.due < today ? `Due ${shortDate(item.due, today)}` : 'Today',
          tone: item.tone,
          badge: item.due < today ? 'Late' : 'Delivery',
        },
        action: canReceive ? 'Receive goods' : 'Open PO',
        link: { kind: canReceive ? 'receive' : 'po', poId: item.poId },
        sortOn: item.due,
      }
    case 'po_rejected':
      return {
        key: `rejected:${item.poId}`,
        title:
          item.outcome === 'rejected'
            ? `${item.reference} rejected${item.byName ? ` by ${item.byName}` : ''}`
            : `${item.reference}'s approval request expired`,
        meta: `${item.projectName} · edit it, then send it again`,
        due: {
          text: shortDate(item.due, today),
          // A rejection is a problem to fix (rose); an expiry only needs sending again.
          tone: item.outcome === 'rejected' ? 'rose' : item.tone,
          badge: item.outcome === 'rejected' ? 'Rejected' : 'Expired',
        },
        action: 'Open PO',
        link: { kind: 'po', poId: item.poId },
        sortOn: item.due,
      }
    case 'registration_expiring':
      return {
        key: `registration:${item.vendorId}`,
        title: expiryTitle(item),
        meta: 'New POs to them stop once it expires',
        due: {
          text: `${item.days < 0 ? 'Expired' : 'Expires'} ${shortDate(item.expiresOn, today)}`,
          tone: item.tone,
          badge: 'Registration',
        },
        action: 'Open vendor',
        link: { kind: 'vendor', vendorId: item.vendorId },
        sortOn: item.due,
      }
  }
}

/** *POs in approval*: "PO-0007 with Olumide Bankole", "3 POs · oldest PO-0005 with Finance". */
export function posInApprovalDetail(inApproval: Procurement['inApproval']): string {
  const f = inApproval.focus
  if (inApproval.count === 0 || !f) return 'Nothing waiting'
  if (inApproval.count === 1) return `${f.reference} with ${f.waitingOn}`
  return `${inApproval.count} POs · oldest ${f.reference} with ${f.waitingOn}`
}

/** *Today on site*'s deliveries: "Delivery due · PO-0007 · BUA Distributors · 2,000 bag". */
export function deliveryText(d: { reference: string; vendorName: string; summary: string }) {
  return `Delivery due · ${d.reference} · ${d.vendorName} · ${d.summary}`
}
