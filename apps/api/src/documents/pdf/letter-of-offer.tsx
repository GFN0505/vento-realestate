import { Document, Image, Page, Text, View } from '@react-pdf/renderer'
import {
  dueDateText,
  FX_RATE_SOURCE_LABELS,
  LETTER_PAYMENTS_MISSING,
  type LetterOfOfferSnapshot,
  moneyText,
} from '@vento/shared'
import type { ReactNode } from 'react'
import { fxRateText } from './format'
import { DOCUMENT_FONT } from './render'
import { BODY_LINE, INK, MUTED, RULE } from './theme'

// The letter of offer (slice 3 plan §9, decision 0037): drawn from its snapshot only, in the
// developer's branding (decision 0045: their logo or name, their colour band, no Vento mark).
// Page 1 is the letter; the schedule annex follows. A void letter carries "VOID" on every page.

export type LetterPdfLogo = { data: Buffer; format: 'png' | 'jpg'; width: number; height: number }

const SIDE = 44

function logoBox(logo: LetterPdfLogo): { width: number; height: number } {
  const scale = Math.min(140 / logo.width, 34 / logo.height)
  return { width: logo.width * scale, height: logo.height * scale }
}

function Band({ s, logo }: { s: LetterOfOfferSnapshot; logo: LetterPdfLogo | null }) {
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
        {s.brand.tagline ? (
          <Text style={{ color: s.brand.onPrimary, fontSize: 8 }}>{s.brand.tagline}</Text>
        ) : null}
      </View>
    </View>
  )
}

function Footer({ s }: { s: LetterOfOfferSnapshot }) {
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
      <Text
        render={({ pageNumber, totalPages }) =>
          `${s.number} v${s.letterVersion} · Page ${pageNumber} of ${totalPages}`
        }
      />
    </View>
  )
}

function Void() {
  return (
    <View
      fixed
      style={{
        position: 'absolute',
        top: 330,
        left: 0,
        right: 0,
        alignItems: 'center',
        transform: 'rotate(-30deg)',
      }}
    >
      {/* The body's line spacing, as when the Page carried it: the mark sits where it always has. */}
      <Text
        style={{
          fontSize: 110,
          lineHeight: BODY_LINE,
          fontWeight: 600,
          color: '#BE123C',
          opacity: 0.22,
        }}
      >
        VOID
      </Text>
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

function Heading({ children, accent }: { children: ReactNode; accent: string }) {
  return (
    <View style={{ marginTop: 14, marginBottom: 6, flexDirection: 'row', alignItems: 'center' }}>
      <View style={{ width: 3, height: 11, backgroundColor: accent, marginRight: 6 }} />
      <Text style={{ fontSize: 10.5, fontWeight: 600 }}>{children}</Text>
    </View>
  )
}

function Letter({ s }: { s: LetterOfOfferSnapshot }) {
  const cur = s.price.currency
  const ngn = (v: string) => moneyText(v, 'NGN')
  const foreign = s.price.fx
  const charges = s.price.charges
  const changeLabel = `${s.price.planName} plan (${s.price.planChangePercent}%)`
  const unitWords = [s.unit.typeName, `${s.unit.sizeSqm} sqm`, s.unit.block]
    .filter(Boolean)
    .join(' · ')
  return (
    <>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 14 }}>
        <View>
          <Text style={{ fontSize: 17, lineHeight: 1.25, fontWeight: 600 }}>Letter of offer</Text>
          <Text style={{ color: MUTED }}>
            {s.number}
            {s.letterVersion > 1 ? ` · version ${s.letterVersion}` : ''} · {s.subscriptionNumber}
          </Text>
        </View>
        <Text style={{ color: MUTED }}>{dueDateText(s.issuedOn)}</Text>
      </View>
      <Text style={{ fontWeight: 600 }}>{s.buyer.name}</Text>
      {s.buyer.address ? <Text style={{ color: MUTED }}>{s.buyer.address}</Text> : null}
      <Text style={{ marginTop: 12 }}>
        We are pleased to offer you Unit {s.unit.number} at {s.project.name}, {s.project.location},
        on the terms below. This offer stands until {dueDateText(s.deposit.dueOn)}: your deposit of{' '}
        {moneyText(s.deposit.amount, cur)} is due by then.
      </Text>
      {s.paymentInstructions.missing ? (
        <Text style={{ marginTop: 6, fontWeight: 600 }}>{LETTER_PAYMENTS_MISSING}</Text>
      ) : null}

      <Heading accent={s.brand.accent}>The unit</Heading>
      <Line label="Unit" value={`${s.unit.number} · ${unitWords}`} />
      <Line label="Project" value={s.project.name} />
      {s.titleStage ? <Line label="Title" value={s.titleStage} /> : null}

      <Heading accent={s.brand.accent}>Price</Heading>
      <Line label="List price" value={ngn(s.price.listPrice)} />
      {s.price.discountAmount !== '0.00' ? (
        <Line
          label={`Discount${s.price.discountReason ? ` (${s.price.discountReason})` : ''}`}
          value={`−${ngn(s.price.discountAmount)}`}
        />
      ) : null}
      {s.price.planChangeAmount !== '0.00' ? (
        <Line label={changeLabel} value={ngn(s.price.planChangeAmount)} />
      ) : null}
      <Line label="Contract price" value={ngn(s.price.contractPriceNgn)} strong />
      {foreign ? (
        <Line
          label={`Contract price in ${cur} at ₦${fxRateText(foreign.rate)}/${cur} (${FX_RATE_SOURCE_LABELS[foreign.source]}, ${dueDateText(foreign.date)})`}
          value={moneyText(s.price.contractPrice, cur)}
          strong
        />
      ) : null}
      {charges.map((c) => (
        <Line key={c.name} label={`${c.name} · ${c.due}`} value={moneyText(c.amount, cur)} />
      ))}

      <Heading accent={s.brand.accent}>Payment plan</Heading>
      <Line
        label="Deposit"
        value={`${moneyText(s.deposit.amount, cur)} by ${dueDateText(s.deposit.dueOn)}`}
      />
      <Line
        label="Instalments"
        value={
          s.plan.months === 0
            ? 'Paid in full with the deposit'
            : `${s.plan.months} monthly from ${s.plan.firstInstalmentOn ? dueDateText(s.plan.firstInstalmentOn) : '—'}`
        }
      />
      <Line label="Total payable" value={moneyText(s.schedule.total, cur)} strong />
      <Text style={{ color: MUTED, marginTop: 4 }}>The full schedule is in the annex.</Text>

      {!s.paymentInstructions.missing ? (
        <>
          <Heading accent={s.brand.accent}>How to pay</Heading>
          {s.paymentInstructions.accounts.map((a) => (
            <Line
              key={`${a.bankName}-${a.accountNumber}`}
              label={a.bankName}
              value={`${a.accountName} · ${a.accountNumber}`}
            />
          ))}
          <Text style={{ marginTop: 4 }}>{s.paymentInstructions.narration}</Text>
        </>
      ) : null}

      <Text style={{ marginTop: 18 }}>Yours faithfully,</Text>
      <Text style={{ marginTop: 14, fontWeight: 600 }}>{s.issuedByName}</Text>
      <Text style={{ color: MUTED }}>For {s.company.name}</Text>
    </>
  )
}

function Terms({ s }: { s: LetterOfOfferSnapshot }) {
  return (
    <>
      <Heading accent={s.brand.accent}>Terms</Heading>
      {s.terms.isPlaceholder ? (
        <Text style={{ color: '#BE123C', fontWeight: 600, marginBottom: 4 }}>DRAFT TERMS</Text>
      ) : null}
      {s.terms.body.split(/\n{2,}/).map((para, i) => (
        // Paragraphs of plain text, in the order the lawyers wrote them.
        // biome-ignore lint/suspicious/noArrayIndexKey: static text, never reordered
        <Text key={i} style={{ marginBottom: 6 }}>
          {para}
        </Text>
      ))}
    </>
  )
}

function Annex({ s }: { s: LetterOfOfferSnapshot }) {
  const cur = s.price.currency
  const withNgn = cur !== 'NGN'
  const cell = { paddingVertical: 4, borderBottomWidth: 1, borderBottomColor: RULE }
  return (
    <>
      <Text style={{ fontSize: 14, lineHeight: 1.25, fontWeight: 600, marginBottom: 2 }}>
        Annex: payment schedule
      </Text>
      <Text style={{ color: MUTED, marginBottom: 10 }}>
        {s.number} · Unit {s.unit.number}, {s.project.name}
      </Text>
      <View style={{ flexDirection: 'row', ...cell, borderBottomColor: INK }}>
        <Text style={{ flex: 2, fontWeight: 600 }}>Payment</Text>
        <Text style={{ flex: 1.4, fontWeight: 600 }}>Due</Text>
        <Text style={{ flex: 1.6, fontWeight: 600, textAlign: 'right' }}>Amount</Text>
        {withNgn ? (
          <Text style={{ flex: 1.6, fontWeight: 600, textAlign: 'right' }}>≈ ₦</Text>
        ) : null}
      </View>
      {s.schedule.rows.map((r) => (
        <View key={`${r.label}-${r.dueOn}`} style={{ flexDirection: 'row', ...cell }} wrap={false}>
          <Text style={{ flex: 2 }}>{r.label}</Text>
          <Text style={{ flex: 1.4 }}>{dueDateText(r.dueOn)}</Text>
          <Text style={{ flex: 1.6, textAlign: 'right' }}>{moneyText(r.amount, cur)}</Text>
          {withNgn ? (
            <Text style={{ flex: 1.6, textAlign: 'right', color: MUTED }}>
              {r.amountNgn ? moneyText(r.amountNgn, 'NGN') : '—'}
            </Text>
          ) : null}
        </View>
      ))}
      <View style={{ flexDirection: 'row', paddingVertical: 5 }}>
        <Text style={{ flex: 3.4, fontWeight: 600 }}>Total</Text>
        <Text style={{ flex: 1.6, fontWeight: 600, textAlign: 'right' }}>
          {moneyText(s.schedule.total, cur)}
        </Text>
        {withNgn ? (
          <Text style={{ flex: 1.6, textAlign: 'right', color: MUTED }}>
            {s.schedule.totalNgn ? moneyText(s.schedule.totalNgn, 'NGN') : '—'}
          </Text>
        ) : null}
      </View>
      {withNgn ? (
        <Text style={{ color: MUTED, marginTop: 4 }}>
          Amounts are fixed in {cur}; the naira figures are for reference at the letter's rate.
        </Text>
      ) : null}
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
}

/** Wraps the body, never the footer (see BODY_LINE). */
const body = { lineHeight: BODY_LINE }

export function LetterOfOfferDocument({
  snapshot: s,
  logo,
  isVoid,
}: {
  snapshot: LetterOfOfferSnapshot
  logo: LetterPdfLogo | null
  isVoid: boolean
}) {
  return (
    <Document
      title={`${s.number} letter of offer`}
      author={s.company.name}
      creator={s.company.name}
    >
      <Page size="A4" style={page}>
        <View style={body}>
          <Band s={s} logo={logo} />
          <Letter s={s} />
          <Terms s={s} />
        </View>
        {isVoid ? <Void /> : null}
        <Footer s={s} />
      </Page>
      <Page size="A4" style={page}>
        <View style={body}>
          <Annex s={s} />
        </View>
        {isVoid ? <Void /> : null}
        <Footer s={s} />
      </Page>
    </Document>
  )
}
