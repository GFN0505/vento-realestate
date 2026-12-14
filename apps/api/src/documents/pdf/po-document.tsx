import { Document, Page, Text, View } from '@react-pdf/renderer'
import { lagosTodayIso } from '@vento/shared'
import type { PoSnapshot } from '@/modules/projects/po-snapshot'
import { dateText, nairaText, percentText, quantityText } from './format'
import { Letterhead } from './letterhead'
import { RULE, styles } from './theme'

// The purchase order PDF (board DocPO, plan §9): drawn only from the snapshot frozen at
// approval. Departures from the board, as planned: no "less WHT 2%" (Finance applies WHT on the
// bill) and no verify link (the Documents brick).

const TERMS = [
  ['Quote.', 'Your price, quantity and the PO number must appear on the invoice.'],
  [
    'Short or damaged.',
    'We only pay for goods received in good order and signed for on a goods-received note.',
  ],
  [
    'Bank details.',
    'We pay only to the account confirmed with us in writing. We never accept changes by email.',
  ],
] as const

const COLUMNS = { item: '52%', qty: '16%', rate: '16%', amount: '16%' } as const

function Fact({ label, children }: { label: string; children: string }) {
  return (
    <View style={{ ...styles.row, marginBottom: 4 }}>
      <Text style={{ ...styles.muted, width: 90 }}>{label}</Text>
      <Text style={{ flex: 1 }}>{children}</Text>
    </View>
  )
}

function Cell({
  width,
  right,
  strong,
  children,
}: {
  width: string
  right?: boolean
  strong?: boolean
  children: string
}) {
  return (
    <Text style={{ width, textAlign: right ? 'right' : 'left', fontWeight: strong ? 600 : 400 }}>
      {children}
    </Text>
  )
}

function TotalRow({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <View style={{ ...styles.row, justifyContent: 'flex-end', paddingVertical: 3 }}>
      <Text
        style={{ width: '20%', textAlign: 'right', ...(strong ? styles.strong : styles.muted) }}
      >
        {label}
      </Text>
      <Text style={{ width: '16%', textAlign: 'right', fontWeight: strong ? 600 : 400 }}>
        {value}
      </Text>
    </View>
  )
}

function Signature({ name, role, note }: { name: string; role: string; note?: string }) {
  return (
    <View style={{ width: '46%', borderTopWidth: 1, borderTopColor: RULE, paddingTop: 6 }}>
      {note ? <Text style={{ ...styles.muted, fontSize: 8 }}>{note}</Text> : null}
      <Text style={styles.strong}>{name}</Text>
      <Text style={styles.muted}>{role}</Text>
    </View>
  )
}

export function PoDocument({ snapshot: s }: { snapshot: PoSnapshot }) {
  const contact = [s.deliverTo.siteContactName, s.deliverTo.siteContactPhone].filter(Boolean)
  const deliverTo = [
    [s.deliverTo.project, s.deliverTo.area].filter(Boolean).join(', '),
    ...(contact.length ? [contact.join(', ')] : []),
  ].join(' · ')
  const vendorIds = [s.vendor.rcNumber, s.vendor.tin ? `TIN ${s.vendor.tin}` : null].filter(Boolean)
  const requested = s.requestedBy.map((r) => `${r.reference} · ${r.name}`).join(', ')
  const approvers = s.approvedBy.length ? s.approvedBy.map((a) => a.name).join(', ') : s.issuedBy
  return (
    <Document title={`Purchase order ${s.reference}`} author={s.company.organizationName}>
      <Page size="A4" style={styles.page}>
        <View style={styles.body}>
          <Letterhead company={s.company} />
          <View style={{ ...styles.row, justifyContent: 'space-between', marginBottom: 14 }}>
            <View style={{ width: '55%' }}>
              <Text style={styles.strong}>{s.vendor.name}</Text>
              {s.vendor.address ? <Text style={styles.muted}>{s.vendor.address}</Text> : null}
              {vendorIds.length ? <Text style={styles.muted}>{vendorIds.join(' · ')}</Text> : null}
            </View>
            <View style={{ alignItems: 'flex-end' }}>
              <Text style={styles.muted}>Our ref: {s.reference}</Text>
              <Text style={styles.muted}>{dateText(s.poDate)}</Text>
            </View>
          </View>
          <Text style={{ fontSize: 16, lineHeight: 1.25, fontWeight: 600, marginBottom: 10 }}>
            Purchase order {s.reference}
          </Text>
          <View style={{ marginBottom: 14 }}>
            <Fact label="Deliver to">{deliverTo}</Fact>
            <Fact label="Deliver by">{dateText(s.deliverBy)}</Fact>
            {s.paymentTerms ? <Fact label="Payment terms">{s.paymentTerms}</Fact> : null}
          </View>
          <View
            style={{
              ...styles.row,
              ...styles.muted,
              borderBottomWidth: 1,
              borderBottomColor: RULE,
              paddingBottom: 4,
            }}
          >
            <Cell width={COLUMNS.item}>Item</Cell>
            <Cell width={COLUMNS.qty} right>
              Qty
            </Cell>
            <Cell width={COLUMNS.rate} right>
              Rate
            </Cell>
            <Cell width={COLUMNS.amount} right>
              Amount
            </Cell>
          </View>
          {s.lines.map((l) => (
            <View
              key={l.position}
              wrap={false}
              style={{
                ...styles.row,
                paddingVertical: 4,
                borderBottomWidth: 1,
                borderBottomColor: RULE,
              }}
            >
              <Cell width={COLUMNS.item}>{l.description}</Cell>
              <Cell width={COLUMNS.qty} right>
                {`${quantityText(l.quantity)} ${l.unit}`}
              </Cell>
              <Cell width={COLUMNS.rate} right>
                {nairaText(l.rate)}
              </Cell>
              <Cell width={COLUMNS.amount} right>
                {nairaText(l.amount)}
              </Cell>
            </View>
          ))}
          <View style={{ marginTop: 6, marginBottom: 16 }} wrap={false}>
            {s.vat ? <TotalRow label="Subtotal" value={nairaText(s.subtotal)} /> : null}
            {s.vat ? (
              <TotalRow label={`VAT ${percentText(s.vat.rate)}%`} value={nairaText(s.vat.amount)} />
            ) : null}
            <TotalRow label="Total" value={nairaText(s.total)} strong />
          </View>
          <View style={{ marginBottom: 20 }} wrap={false}>
            {TERMS.map(([title, body], i) => (
              <Text key={title} style={{ marginBottom: 3 }}>
                <Text style={styles.strong}>{`${i + 1}. ${title} `}</Text>
                {body}
              </Text>
            ))}
          </View>
          <View style={{ ...styles.row, justifyContent: 'space-between' }} wrap={false}>
            <Signature
              name={requested || s.issuedBy}
              role={requested ? 'Requested by' : 'Raised by'}
            />
            <Signature
              name={approvers}
              role={s.approvedBy.length ? 'Approved by' : 'Issued by'}
              note={`Approved ${dateText(lagosTodayIso(new Date(s.approvedAt)))}`}
            />
          </View>
        </View>
        <View style={styles.footer} fixed>
          <Text
            render={({ pageNumber, totalPages }) =>
              `${s.reference} · Page ${pageNumber} of ${totalPages}`
            }
          />
          <Text>{s.company.name}</Text>
        </View>
      </Page>
    </Document>
  )
}
