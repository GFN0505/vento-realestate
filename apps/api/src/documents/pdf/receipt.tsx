import { Document, Image, Page, Text, View } from '@react-pdf/renderer'
import { dueDateText, FX_RATE_SOURCE_LABELS, moneyText, RECEIPT_METHOD_LABELS } from '@vento/shared'
import { paidThroughPaystackDay, type ReceiptSnapshot } from '@/modules/payments/receipt-snapshot'
import { fxRateText } from './format'
import { DOCUMENT_FONT } from './render'
import { INK, MUTED, RULE } from './theme'

// A receipt (payments plan §7, decision 0037): drawn from its snapshot only, in the developer's
// branding (decision 0045: their logo or name, their colour band, no Vento mark). One page. A
// reversed receipt is re-drawn with "Reversed on … · approved by …"; the original file stays.

export type ReceiptPdfLogo = { data: Buffer; format: 'png' | 'jpg'; width: number; height: number }

export type ReceiptReversalMark = { reversedOn: string; approvedBy: string[] }

const SIDE = 44

function logoBox(logo: ReceiptPdfLogo): { width: number; height: number } {
  const scale = Math.min(140 / logo.width, 34 / logo.height)
  return { width: logo.width * scale, height: logo.height * scale }
}

function Band({ s, logo }: { s: ReceiptSnapshot; logo: ReceiptPdfLogo | null }) {
  const ids = [s.company.rcNumber, s.company.tin ? `TIN ${s.company.tin}` : null].filter(Boolean)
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
          {s.company.organizationName}
        </Text>
      )}
      <View style={{ alignItems: 'flex-end' }}>
        <Text style={{ color: s.brand.onPrimary, fontSize: 9, fontWeight: 600 }}>
          {s.company.name}
        </Text>
        {ids.length ? (
          <Text style={{ color: s.brand.onPrimary, fontSize: 8 }}>{ids.join(' · ')}</Text>
        ) : null}
      </View>
    </View>
  )
}

function Line({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <View
      style={{
        flexDirection: 'row',
        justifyContent: 'space-between',
        paddingVertical: 4,
        borderBottomWidth: 1,
        borderBottomColor: RULE,
      }}
    >
      <Text style={{ color: strong ? INK : MUTED, fontWeight: strong ? 600 : 400 }}>{label}</Text>
      <Text style={{ fontWeight: strong ? 600 : 400 }}>{value}</Text>
    </View>
  )
}

function Heading({ children, accent }: { children: string; accent: string }) {
  return (
    <View style={{ marginTop: 14, marginBottom: 6, flexDirection: 'row', alignItems: 'center' }}>
      <View style={{ width: 3, height: 11, backgroundColor: accent, marginRight: 6 }} />
      <Text style={{ fontSize: 10.5, fontWeight: 600 }}>{children}</Text>
    </View>
  )
}

function Reversed({ mark }: { mark: ReceiptReversalMark }) {
  const by = mark.approvedBy.length ? ` · approved by ${mark.approvedBy.join(', ')}` : ''
  return (
    <View
      style={{
        borderWidth: 1,
        borderColor: '#BE123C',
        borderRadius: 4,
        padding: 8,
        marginBottom: 12,
      }}
    >
      <Text style={{ color: '#BE123C', fontWeight: 600 }}>
        Reversed on {dueDateText(mark.reversedOn)}
        {by}
      </Text>
      <Text style={{ color: MUTED }}>This receipt no longer counts towards the balance.</Text>
    </View>
  )
}

function Footer({ s }: { s: ReceiptSnapshot }) {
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

function Body({ s }: { s: ReceiptSnapshot }) {
  const cur = s.currency
  const money = (v: string) => moneyText(v, cur)
  const fx = s.fx
  const ref = s.bankReference ? ` · ref ${s.bankReference}` : ''
  const paidOn = paidThroughPaystackDay(s)
  return (
    <>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 14 }}>
        <View>
          <Text style={{ fontSize: 17, lineHeight: 1.25, fontWeight: 600 }}>Receipt</Text>
          <Text style={{ color: MUTED }}>
            {s.number} · {s.subscriptionNumber}
          </Text>
        </View>
        <Text style={{ color: MUTED }}>{dueDateText(s.recordedOn)}</Text>
      </View>
      <Text>Received from</Text>
      <Text style={{ fontWeight: 600 }}>{s.buyer.name}</Text>
      <Text style={{ fontSize: 20, lineHeight: 1.25, fontWeight: 600, marginTop: 10 }}>
        {money(s.amount)}
      </Text>
      {fx ? (
        <Text style={{ color: MUTED }}>
          ≈ {moneyText(s.amountNgn, 'NGN')} at ₦{fxRateText(fx.rate)}/{cur} (
          {FX_RATE_SOURCE_LABELS[fx.source]}, {dueDateText(fx.date)})
        </Text>
      ) : null}
      <Text style={{ marginTop: 8 }}>
        For Unit {s.unit.number}, {s.project.name}. Received {dueDateText(s.receivedOn)} by{' '}
        {RECEIPT_METHOD_LABELS[s.method].toLowerCase()} into {s.account.bankName}{' '}
        {s.account.accountTail}
        {ref}.
      </Text>
      {paidOn ? (
        <Text style={{ color: MUTED }}>{`Paid ${dueDateText(paidOn)} through Paystack.`}</Text>
      ) : null}

      <Heading accent={s.brand.accent}>Applied to</Heading>
      {s.lines.map((l) => (
        <Line
          key={l.label}
          label={`${l.label} (${l.leftAfter === '0.00' ? 'paid' : `${money(l.leftAfter)} left`})`}
          value={money(l.amount)}
        />
      ))}
      {s.credit !== '0.00' ? <Line label="Kept as credit" value={money(s.credit)} /> : null}

      <Heading accent={s.brand.accent}>Your account</Heading>
      <Line label="Contract total" value={money(s.after.contractTotal)} />
      <Line label="Received to date" value={money(s.after.received)} />
      <Line label="Balance" value={money(s.after.balance)} strong />
      {s.after.nextDue ? (
        <Line
          label={`Next due ${dueDateText(s.after.nextDue.dueOn)}`}
          value={money(s.after.nextDue.amount)}
        />
      ) : null}

      <Text style={{ marginTop: 18, color: MUTED }}>
        Recorded by {s.recordedByName}. Keep this receipt for your records.
      </Text>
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

export function ReceiptDocument({
  snapshot: s,
  logo,
  reversed,
}: {
  snapshot: ReceiptSnapshot
  logo: ReceiptPdfLogo | null
  reversed: ReceiptReversalMark | null
}) {
  return (
    <Document title={`${s.number} receipt`} author={s.company.name} creator={s.company.name}>
      <Page size="A4" style={page}>
        <Band s={s} logo={logo} />
        {reversed ? <Reversed mark={reversed} /> : null}
        <Body s={s} />
        <Footer s={s} />
      </Page>
    </Document>
  )
}
