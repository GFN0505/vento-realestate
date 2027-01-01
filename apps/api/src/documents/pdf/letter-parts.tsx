import { Image, Page, Text, View } from '@react-pdf/renderer'
import {
  type LetterHead,
  OWN_ACCOUNT_AFTER_BANKS,
  PAYSTACK_PROCESSOR_NOTICE_LINE,
  VIRTUAL_ACCOUNT_HEADING,
  VIRTUAL_ACCOUNT_MATCHED,
  VIRTUAL_ACCOUNT_OR_PAY_TO,
} from '@vento/shared'
import type { ReactNode } from 'react'
import { DOCUMENT_FONT } from './render'
import { BODY_LINE, INK, MUTED, RULE } from './theme'

// The parts every buyer letter shares (letter of offer, allocation letter; decision 0037; the
// statement of account too): the developer's colour band, the footer with its page number, the
// VOID mark, the label/value line, the section heading and the terms. All drawn from the snapshot's letterhead only, in the
// developer's branding (decision 0045: their logo or name, their colours, no Vento mark).

export type LetterPdfLogo = { data: Buffer; format: 'png' | 'jpg'; width: number; height: number }

/** What every letter document takes: its snapshot, the logo (loaded at render) and VOID. */
export type LetterDocumentProps<S extends LetterHead> = {
  snapshot: S
  logo: LetterPdfLogo | null
  isVoid: boolean
}

const SIDE = 44

/** What the band and the footer read: the developer's brand and company, nothing about the sale. */
export type PageHead = Pick<LetterHead, 'brand' | 'company'>

/** A letter's footer label: "LO-0031 v1". */
export const letterLabel = (s: Pick<LetterHead, 'number' | 'letterVersion'>) =>
  `${s.number} v${s.letterVersion}`

/** The Page style. No lineHeight here: it would reach the footer's page number (BODY_LINE). */
const letterPage = {
  fontFamily: DOCUMENT_FONT,
  fontSize: 9.5,
  color: INK,
  paddingTop: 40,
  paddingBottom: 56,
  paddingHorizontal: SIDE,
}

/** Wraps the body, never the footer (see BODY_LINE). */
const letterBody = { lineHeight: BODY_LINE }

function logoBox(logo: LetterPdfLogo): { width: number; height: number } {
  const scale = Math.min(140 / logo.width, 34 / logo.height)
  return { width: logo.width * scale, height: logo.height * scale }
}

export function Band({ s, logo }: { s: PageHead; logo: LetterPdfLogo | null }) {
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

/**
 * The contact line and "LO-0031 v1 · Page 1 of 2" (`label` · Page n of N). A direct child of the Page, a sibling of the
 * body view, and the `render` text a direct child of this `fixed` view: nothing above the page
 * number may carry a lineHeight (BODY_LINE), or react-pdf draws it off the page.
 */
function Footer({ s, label }: { s: PageHead; label: string }) {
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
        render={({ pageNumber, totalPages }) => `${label} · Page ${pageNumber} of ${totalPages}`}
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

export function Line({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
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

/** A section heading. `keepWithNext` moves it to the next page rather than leave it at a foot. */
export function Heading({
  children,
  accent,
  keepWithNext,
}: {
  children: ReactNode
  accent: string
  keepWithNext?: boolean
}) {
  return (
    <View
      minPresenceAhead={keepWithNext ? 48 : undefined}
      style={{ marginTop: 14, marginBottom: 6, flexDirection: 'row', alignItems: 'center' }}
    >
      <View style={{ width: 3, height: 11, backgroundColor: accent, marginRight: 6 }} />
      <Text style={{ fontSize: 10.5, fontWeight: 600 }}>{children}</Text>
    </View>
  )
}

/** The project's letter terms; "DRAFT TERMS" over the placeholder. */
export function Terms({ s }: { s: LetterHead }) {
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

/**
 * One A4 page of a letter: the body (with BODY_LINE), then VOID and the footer as its siblings,
 * so every letter kind gets the page-number fix by construction. `label` leads the page number.
 */
export function LetterPage({
  s,
  label,
  isVoid,
  children,
}: {
  s: PageHead
  label: string
  isVoid: boolean
  children: ReactNode
}) {
  return (
    <Page size="A4" style={letterPage}>
      <View style={letterBody}>{children}</View>
      {isVoid ? <Void /> : null}
      <Footer s={s} label={label} />
    </Page>
  )
}

type PayAccount = { bankName: string; accountName: string; accountNumber: string; kind?: 'virtual' }

/**
 * The accounts under *How to pay*. From B1 (decision 0091) the company's bank accounts lead and
 * the buyer's own virtual account follows under "Or use your own account for payments", with
 * "Transfers to it are matched to you." and the processor notice. A snapshot stored between
 * Finance slice 11 and B1 lists the buyer's own account first (decision 0088) and draws as it was
 * issued: it leads, the bank accounts follow under "Or pay to". One without it draws as before.
 */
/**
 * `reference` (the narration line with the payment reference) goes right under the company's bank
 * accounts, before the buyer's own account, so it reads as part of paying the bank (J-FIN-02).
 */
export function PayAccounts({
  accounts,
  reference,
}: {
  accounts: readonly PayAccount[]
  reference?: ReactNode
}) {
  const own = accounts.find((a) => a.kind === 'virtual')
  const banks = accounts.filter((a) => a.kind !== 'virtual')
  const line = (a: PayAccount) => (
    <Line
      key={`${a.bankName}-${a.accountNumber}`}
      label={a.bankName}
      value={`${a.accountName} · ${a.accountNumber}`}
    />
  )
  if (!own)
    return (
      <>
        {banks.map(line)}
        {reference}
      </>
    )
  const ownPart = (heading: string, top: number) => (
    <>
      <Text style={{ marginTop: top, fontWeight: 600 }}>{heading}</Text>
      {line(own)}
      <Text style={{ marginTop: 4 }}>{VIRTUAL_ACCOUNT_MATCHED}</Text>
      <Text style={{ marginTop: 2, color: MUTED }}>{PAYSTACK_PROCESSOR_NOTICE_LINE}</Text>
    </>
  )
  if (accounts[0]?.kind !== 'virtual') {
    return (
      <>
        {banks.map(line)}
        {reference}
        {ownPart(OWN_ACCOUNT_AFTER_BANKS, 8)}
      </>
    )
  }
  return (
    <>
      {ownPart(VIRTUAL_ACCOUNT_HEADING, 0)}
      {banks.length > 0 ? (
        <Text style={{ marginTop: 8, fontWeight: 600 }}>{VIRTUAL_ACCOUNT_OR_PAY_TO}</Text>
      ) : null}
      {banks.map(line)}
      {reference}
    </>
  )
}
