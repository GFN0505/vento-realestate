import { Document, Image, Page, Text, View } from '@react-pdf/renderer'
import {
  type CreditNoteSnapshot,
  creditNoteClosing,
  creditNoteRateText,
  dueDateText,
} from '@vento/shared'
import { nairaText } from './format'
import { DOCUMENT_FONT } from './render'
import { DANGER, INK, MUTED, RULE } from './theme'

// A WHT credit note (Finance slice 10 plan §5, board WHTCreditNote; decisions 0037, 0045, 0085):
// drawn from the snapshot frozen when the tax was remitted, in the developer's branding (their
// logo or name and colour band, no Vento mark). One page: who it is issued to, the transaction,
// the gross amount before VAT, the rate per category, the tax withheld, where and when it was
// paid, the authority's reference and the period. A person's TIN is only ever "••••4821": the
// snapshot holds nothing more (0041, 0081). Once its remittance is reversed (decision 0086) the
// note is drawn once more with "Cancelled on … · the remittance was reversed"; the original stays.

export type CreditNotePdfLogo = {
  data: Buffer
  format: 'png' | 'jpg'
  width: number
  height: number
}

const SIDE = 44

/** A cancelled note's mark: the Lagos day its remittance was reversed. */
export type CreditNoteCancelMark = { cancelledOn: string }

function Cancelled({ mark }: { mark: CreditNoteCancelMark }) {
  return (
    <View
      style={{
        borderWidth: 1,
        borderColor: DANGER,
        borderRadius: 4,
        padding: 8,
        marginBottom: 12,
      }}
    >
      <Text style={{ color: DANGER, fontWeight: 600 }}>
        {`Cancelled on ${dueDateText(mark.cancelledOn)} · the remittance was reversed`}
      </Text>
      <Text style={{ color: MUTED }}>This note no longer records tax remitted for you.</Text>
    </View>
  )
}

function logoBox(logo: CreditNotePdfLogo): { width: number; height: number } {
  const scale = Math.min(140 / logo.width, 34 / logo.height)
  return { width: logo.width * scale, height: logo.height * scale }
}

function Band({ s, logo }: { s: CreditNoteSnapshot; logo: CreditNotePdfLogo | null }) {
  const ids = [
    s.company.rcNumber,
    s.company.tin ? `TIN ${s.company.tin}` : null,
    s.company.address ?? null,
  ].filter(Boolean)
  return (
    <View
      style={{
        backgroundColor: s.brand.primary,
        marginHorizontal: -SIDE,
        marginTop: -40,
        paddingHorizontal: SIDE,
        paddingVertical: 18,
        marginBottom: 20,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
      }}
    >
      {logo ? (
        <View style={{ backgroundColor: '#FFFFFF', padding: 6, borderRadius: 4 }}>
          <Image src={{ data: logo.data, format: logo.format }} style={logoBox(logo)} />
        </View>
      ) : (
        <Text style={{ color: s.brand.onPrimary, fontSize: 15, lineHeight: 1.25, fontWeight: 600 }}>
          {s.company.name}
        </Text>
      )}
      <View style={{ alignItems: 'flex-end' }}>
        {logo ? (
          <Text style={{ color: s.brand.onPrimary, fontSize: 9, fontWeight: 600 }}>
            {s.company.name}
          </Text>
        ) : null}
        {ids.length ? (
          <Text style={{ color: s.brand.onPrimary, fontSize: 8 }}>{ids.join(' · ')}</Text>
        ) : null}
      </View>
    </View>
  )
}

function Fact({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <View
      style={{
        flexDirection: 'row',
        justifyContent: 'space-between',
        paddingVertical: 5,
        borderBottomWidth: 1,
        borderBottomColor: RULE,
      }}
    >
      <Text style={{ color: strong ? INK : MUTED, fontWeight: strong ? 600 : 400, width: '38%' }}>
        {label}
      </Text>
      <Text style={{ fontWeight: strong ? 600 : 400, width: '62%', textAlign: 'right' }}>
        {value}
      </Text>
    </View>
  )
}

/** "Supply of cement, invoice BUA-INV-55821 · PO-2291 · BILL-0001". */
function transactionText(s: CreditNoteSnapshot): string {
  const pos = s.bill.purchaseOrders.length ? ` · ${s.bill.purchaseOrders.join(', ')}` : ''
  return `${s.bill.description}, invoice ${s.bill.invoiceNumber}${pos} · ${s.bill.number}`
}

function Rates({ s }: { s: CreditNoteSnapshot }) {
  // One category: the rate alone, as the board. Several: each with its base and tax.
  if (s.lines.length === 1 && s.lines[0]) {
    return <Fact label="Rate" value={creditNoteRateText(s.lines[0])} />
  }
  return (
    <>
      {s.lines.map((l) => (
        <Fact
          key={`${l.category}-${l.rate}`}
          label={`Rate · ${creditNoteRateText(l)}`}
          value={`${nairaText(l.amount)} on ${nairaText(l.base)}`}
        />
      ))}
    </>
  )
}

function Footer({ s }: { s: CreditNoteSnapshot }) {
  const c = s.brand.contact
  const contact = [c?.phone, c?.email, c?.website].filter(Boolean).join(' · ')
  return (
    <View
      fixed
      style={{
        position: 'absolute',
        bottom: 22,
        left: SIDE,
        right: SIDE,
        borderTopWidth: 1,
        borderTopColor: RULE,
        paddingTop: 6,
        flexDirection: 'row',
        justifyContent: 'space-between',
        fontSize: 7.5,
        color: MUTED,
      }}
    >
      <Text>{contact || s.company.name}</Text>
      <Text>{s.number}</Text>
    </View>
  )
}

function Body({ s }: { s: CreditNoteSnapshot }) {
  return (
    <>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 14 }}>
        <Text style={{ fontSize: 17, lineHeight: 1.25, fontWeight: 600 }}>
          Withholding tax credit note
        </Text>
        <View style={{ alignItems: 'flex-end' }}>
          <Text style={{ fontWeight: 600 }}>{s.number}</Text>
          <Text style={{ color: MUTED }}>{dueDateText(s.issuedOn)}</Text>
        </View>
      </View>
      <Text style={{ color: MUTED }}>Issued to</Text>
      <Text style={{ fontWeight: 600, marginBottom: 12 }}>
        {`${s.vendor.name} · ${s.vendor.tin === 'No TIN' ? 'No TIN' : `TIN ${s.vendor.tin}`}`}
      </Text>

      <Fact label="Transaction" value={transactionText(s)} />
      <Fact
        label="Payment"
        value={`${nairaText(s.payment.settled)} on ${dueDateText(s.payment.paidOn)}`}
      />
      <Fact label="Gross amount (before VAT)" value={nairaText(s.totalBase)} />
      <Rates s={s} />
      <Fact label="Tax withheld" value={nairaText(s.totalWht)} strong />
      <Fact label="Paid to" value={`${s.authority.name} · ${dueDateText(s.remittedOn)}`} />
      <Fact label="Receipt reference" value={s.reference} />
      <Fact label="Period" value={s.period.label} />

      <Text style={{ marginTop: 16 }}>{creditNoteClosing(s.authority.name)}</Text>
      <Text style={{ marginTop: 18, color: MUTED }}>{`Prepared by ${s.preparedBy}`}</Text>
    </>
  )
}

const page = {
  fontFamily: DOCUMENT_FONT,
  fontSize: 9.5,
  color: INK,
  paddingTop: 40,
  paddingBottom: 56,
  paddingHorizontal: SIDE,
  lineHeight: 1.4,
}

export function WhtCreditNoteDocument({
  snapshot: s,
  logo,
  cancelled = null,
}: {
  snapshot: CreditNoteSnapshot
  logo: CreditNotePdfLogo | null
  cancelled?: CreditNoteCancelMark | null
}) {
  return (
    <Document
      title={`${s.number} withholding tax credit note`}
      author={s.company.name}
      creator={s.company.name}
    >
      <Page size="A4" style={page}>
        <Band s={s} logo={logo} />
        {cancelled ? <Cancelled mark={cancelled} /> : null}
        <Body s={s} />
        <Footer s={s} />
      </Page>
    </Document>
  )
}
