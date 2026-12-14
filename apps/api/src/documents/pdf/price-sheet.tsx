import { Document, Image, Link, Page, Text, View } from '@react-pdf/renderer'
import { PRICE_SHEET_WORDS } from '@vento/shared'
import type { ReactNode } from 'react'
import {
  type CombinedView,
  type SheetContactItem,
  type SheetPalette,
  type SheetRowView,
  type SheetTableView,
  type SheetView,
  safeHref,
} from '@/documents/price-sheet-view'
import { DOCUMENT_FONT } from './render'
import { BODY_LINE } from './theme'

// The price sheet PDFs (design price-sheet.md §8): A4 portrait, a full-bleed band on page 1, then
// one plain table per project (home type, price with finish, units left, plan names), the
// validity note, and the contact bar at the foot of the last page. The single-project and the
// combined sheet differ only in the band's title and the number of tables. They lay out a view
// only: no maths, no colour decisions (contrast.ts made them), and no unit numbers, sizes or
// blocks, which the view doesn't carry.

export type SheetPdfLogo = { data: Buffer; format: 'png' | 'jpg'; width: number; height: number }

const SIDE = 42.5
const PAGE_TOP = 40
/** Room for the footer line. */
const PAGE_BOTTOM = 60
const PAGE_CONTENT_H = 841.89 - PAGE_TOP - PAGE_BOTTOM
/** Status rose (5.9:1 on any tint1): "Sold out" is always the word, never colour alone. */
const SOLD_OUT = '#BE123C'
const COLS = { type: 1.7, price: 2.6, left: 0.9, plans: 2 }
const GAP = 10
/**
 * A table this tall stays whole (moving to the next page when it must). A taller one starts on a
 * new page and is split between rows, each part under the heading with "continued" and the
 * header row (§8.3). Rows are about 34 pt with a finish line and up to two lines of name, so the
 * estimate is generous: a part that still overflows only moves on.
 */
const ROW_H = 40
const HEAD_H = 26
const HEADING_H = 46
/**
 * The body's line spacing (see BODY_LINE), on each top-level block: they can't share a wrapper,
 * because react-pdf honours a table part's `break` only on the Page's own children.
 */
const BODY = { lineHeight: BODY_LINE }

type AnyView = SheetView | CombinedView

function logoBox(logo: SheetPdfLogo): { width: number; height: number } {
  const scale = Math.min(140 / logo.width, 30 / logo.height)
  return { width: logo.width * scale, height: logo.height * scale }
}

function Band({
  view,
  logo,
  title,
  sub,
}: {
  view: AnyView
  logo: SheetPdfLogo | null
  title: string
  sub: string | null
}) {
  const p = view.palette
  return (
    <View
      style={{
        ...BODY,
        backgroundColor: p.band,
        color: p.bandText,
        marginTop: -PAGE_TOP,
        marginHorizontal: -SIDE,
        paddingTop: 26,
        paddingBottom: 30,
        paddingHorizontal: SIDE,
        borderBottomWidth: 4,
        borderBottomColor: p.accent,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        {logo ? (
          <View
            style={{
              backgroundColor: '#FFFFFF',
              borderRadius: 8,
              paddingVertical: 6,
              paddingHorizontal: 10,
              minHeight: 40,
              justifyContent: 'center',
              marginRight: 12,
            }}
          >
            <Image src={{ data: logo.data, format: logo.format }} style={logoBox(logo)} />
          </View>
        ) : null}
        <View style={{ flex: 1 }}>
          <Text style={{ fontSize: logo ? 11 : 18, fontWeight: 600, lineHeight: 1.2 }}>
            {view.organizationName}
          </Text>
          {view.tagline ? <Text style={{ fontSize: 9, marginTop: 2 }}>{view.tagline}</Text> : null}
        </View>
      </View>
      <Text
        style={{
          marginTop: 26,
          fontSize: title.length > 40 ? 22 : 28,
          fontWeight: 600,
          lineHeight: 1.15,
          maxLines: 2,
          textOverflow: 'ellipsis',
        }}
      >
        {title}
      </Text>
      {sub ? <Text style={{ fontSize: 11, marginTop: 6 }}>{sub}</Text> : null}
      <Text style={{ fontSize: 9, marginTop: 2 }}>{view.asAtLine}</Text>
      {p.bandNeedsEdge ? (
        <View
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: 0,
            height: 1,
            backgroundColor: p.rule,
          }}
        />
      ) : null}
    </View>
  )
}

function HeaderRow({ p }: { p: SheetPalette }) {
  const [type, price, left, plans] = PRICE_SHEET_WORDS.columns
  const head = {
    fontSize: 7.5,
    fontWeight: 600,
    letterSpacing: 0.6,
    textTransform: 'uppercase' as const,
    color: p.mutedOnTint,
  }
  return (
    <View
      style={{
        flexDirection: 'row',
        paddingVertical: 7,
        paddingHorizontal: 12,
        borderBottomWidth: 0.75,
        borderBottomColor: p.tint3,
      }}
    >
      <Text style={{ ...head, flex: COLS.type }}>{type}</Text>
      <Text style={{ ...head, flex: COLS.price, textAlign: 'right', marginLeft: GAP }}>
        {price}
      </Text>
      <Text style={{ ...head, flex: COLS.left, textAlign: 'center', marginLeft: GAP }}>{left}</Text>
      <Text style={{ ...head, flex: COLS.plans, marginLeft: GAP }}>{plans}</Text>
    </View>
  )
}

function Row({ r, p, first }: { r: SheetRowView; p: SheetPalette; first: boolean }) {
  return (
    <View
      wrap={false}
      style={{
        flexDirection: 'row',
        alignItems: 'flex-start',
        paddingVertical: 9,
        paddingHorizontal: 12,
        borderTopWidth: first ? 0 : 0.75,
        borderTopColor: p.tint3,
      }}
    >
      <Text style={{ flex: COLS.type, fontSize: 9.5, fontWeight: 600 }}>{r.name}</Text>
      <View style={{ flex: COLS.price, alignItems: 'flex-end', marginLeft: GAP }}>
        {r.price ? (
          <Text
            style={{
              fontSize: 9.5,
              fontWeight: r.soldOut ? 400 : 600,
              color: r.soldOut ? p.mutedOnTint : p.ink,
            }}
          >
            {r.price}
          </Text>
        ) : null}
        {r.finish ? <Text style={{ fontSize: 8.5, color: p.mutedOnTint }}>{r.finish}</Text> : null}
      </View>
      <Text
        style={{
          flex: COLS.left,
          marginLeft: GAP,
          textAlign: 'center',
          fontSize: 9.5,
          fontWeight: 600,
          color: r.soldOut ? SOLD_OUT : p.ink,
        }}
      >
        {r.left}
      </Text>
      <Text style={{ flex: COLS.plans, marginLeft: GAP, fontSize: 8.5, color: p.mutedOnTint }}>
        {r.plans}
      </Text>
    </View>
  )
}

function Heading({
  name,
  location,
  p,
}: {
  name: string
  location: string | null
  p: SheetPalette
}) {
  return (
    <View style={{ marginBottom: 10 }}>
      <Text
        style={{
          fontSize: 15,
          fontWeight: 600,
          lineHeight: 1.25,
          maxLines: 2,
          textOverflow: 'ellipsis',
        }}
      >
        {name}
      </Text>
      {location ? (
        <Text style={{ fontSize: 10, color: p.mutedOnTint, marginTop: 1 }}>{location}</Text>
      ) : null}
    </View>
  )
}

function Card({ rows, p }: { rows: SheetRowView[]; p: SheetPalette }) {
  return (
    <View
      style={{
        backgroundColor: p.tint1,
        borderWidth: 0.75,
        // A near-white brand gives a near-white card: the rule keeps its edge visible.
        borderColor: p.bandNeedsEdge ? p.rule : p.tint3,
        borderRadius: 10,
        overflow: 'hidden',
      }}
    >
      <HeaderRow p={p} />
      {rows.map((r, i) => (
        <Row key={r.name} r={r} p={p} first={i === 0} />
      ))}
    </View>
  )
}

/** Rows per part of a long table, each part a page. */
function partsOf(rows: SheetRowView[]): SheetRowView[][] {
  const perPage = Math.max(1, Math.floor((PAGE_CONTENT_H - HEADING_H - HEAD_H) / ROW_H))
  const out: SheetRowView[][] = []
  for (let i = 0; i < rows.length; i += perPage) out.push(rows.slice(i, i + perPage))
  return out
}

/**
 * One project's table under its heading (the location only on the combined sheet: the band says
 * where on a single-project sheet). Returned as direct children of the page, because react-pdf
 * honours `break` there and nowhere deeper.
 */
function Table({
  t,
  p,
  showLocation,
}: {
  t: SheetTableView
  p: SheetPalette
  showLocation: boolean
}) {
  const location = showLocation ? t.location : null
  const fits = HEADING_H + HEAD_H + t.rows.length * ROW_H <= PAGE_CONTENT_H
  if (fits) {
    return (
      <View wrap={false} style={{ ...BODY, marginBottom: 30 }}>
        <Heading name={t.name} location={location} p={p} />
        <Card rows={t.rows} p={p} />
      </View>
    )
  }
  const parts = partsOf(t.rows)
  return (
    <>
      {parts.map((rows, n) => (
        <View
          // biome-ignore lint/suspicious/noArrayIndexKey: parts are fixed slices of an ordered list
          key={n}
          break
          wrap={false}
          style={{ ...BODY, marginBottom: n === parts.length - 1 ? 30 : 0 }}
        >
          <Heading
            name={t.name}
            location={n === 0 ? location : PRICE_SHEET_WORDS.continued(location)}
            p={p}
          />
          <Card rows={rows} p={p} />
        </View>
      ))}
    </>
  )
}

/**
 * The contact bar, closing the sheet (design §8.2). In the flow under the validity note: react-pdf
 * tells a View its page number but not the page count, so it can't be pinned to the last page's
 * foot as the design draws it (logged in CHANGES).
 */
function ContactBar({ items, p }: { items: SheetContactItem[]; p: SheetPalette }) {
  if (items.length === 0) return null
  return (
    <View
      wrap={false}
      style={{
        ...BODY,
        marginTop: 18,
        flexDirection: 'row',
        flexWrap: 'wrap',
        justifyContent: 'space-between',
        backgroundColor: p.band,
        borderRadius: 10,
        paddingVertical: 9,
        paddingHorizontal: 14,
        ...(p.bandNeedsEdge ? { borderWidth: 1, borderColor: p.rule } : {}),
      }}
    >
      {items.map((item) => (
        <Text key={item.label} style={{ fontSize: 8.5, color: p.bandText, marginRight: 8 }}>
          {item.label ? <Text style={{ fontWeight: 600 }}>{`${item.label} `}</Text> : null}
          {safeHref(item.href) ? (
            <Link
              src={safeHref(item.href) ?? ''}
              style={{ color: p.bandText, textDecoration: 'none' }}
            >
              {item.value}
            </Link>
          ) : (
            item.value
          )}
        </Text>
      ))}
    </View>
  )
}

function RunningHeader({ title, view }: { title: string; view: AnyView }) {
  const p = view.palette
  return (
    <View
      fixed
      style={{ position: 'absolute', top: 0, left: 0, right: 0 }}
      render={({ pageNumber }) =>
        pageNumber > 1 ? (
          <View>
            <View style={{ height: 3, backgroundColor: p.band }} />
            <View
              style={{
                flexDirection: 'row',
                justifyContent: 'space-between',
                paddingHorizontal: SIDE,
                paddingTop: 11,
              }}
            >
              <Text style={{ fontSize: 8, color: p.muted }}>{title}</Text>
              <Text style={{ fontSize: 8, color: p.muted }}>as at {view.asAtDay}</Text>
            </View>
          </View>
        ) : null
      }
    />
  )
}

function Footer({ view }: { view: AnyView }) {
  const p = view.palette
  return (
    <View
      fixed
      style={{
        position: 'absolute',
        bottom: 22,
        left: SIDE,
        right: SIDE,
        flexDirection: 'row',
        justifyContent: 'space-between',
        borderTopWidth: 0.5,
        borderTopColor: p.rule,
        paddingTop: 5,
      }}
    >
      <Text
        style={{
          fontSize: 8,
          color: p.muted,
          flex: 1,
          marginRight: 12,
          maxLines: 1,
          textOverflow: 'ellipsis',
        }}
      >
        {view.footer}
      </Text>
      <Text
        style={{ fontSize: 8, color: p.muted }}
        render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}`}
      />
    </View>
  )
}

/**
 * Metadata names the company, never the renderer or the platform (design §7.7). Every body block
 * among the Page's direct children spreads BODY itself: no single wrapper, because react-pdf
 * honours a table part's `break` only on the Page's own children, and the Page can't carry the
 * lineHeight without pushing the footer's page number off the page (see BODY_LINE).
 */
function SheetDocument({
  view,
  title,
  children,
}: {
  view: AnyView
  title: string
  children: ReactNode
}) {
  return (
    <Document
      title={title}
      author={view.companyName}
      subject={view.asAtLine}
      creator={view.companyName}
      producer={view.companyName}
    >
      <Page
        size="A4"
        style={{
          fontFamily: DOCUMENT_FONT,
          fontSize: 9.5,
          color: view.palette.ink,
          paddingTop: PAGE_TOP,
          paddingBottom: PAGE_BOTTOM,
          paddingHorizontal: SIDE,
        }}
      >
        <RunningHeader title={title} view={view} />
        <Footer view={view} />
        {children}
        <ContactBar items={view.contact} p={view.palette} />
      </Page>
    </Document>
  )
}

export function PriceSheetDocument({ view, logo }: { view: SheetView; logo: SheetPdfLogo | null }) {
  const p = view.palette
  return (
    <SheetDocument view={view} title={view.title}>
      <Band view={view} logo={logo} title={view.projectName} sub={view.location} />
      <View style={{ marginTop: 30 }} />
      {view.state === 'ready' ? (
        <Table t={view.table} p={p} showLocation={false} />
      ) : (
        <Text style={{ ...BODY, fontSize: 11, marginBottom: 20 }}>{view.emptyMessage}</Text>
      )}
      <Text style={{ fontSize: 8, color: p.muted, lineHeight: 1.4 }}>{view.validity}</Text>
    </SheetDocument>
  )
}

export function CombinedSheetDocument({
  view,
  logo,
}: {
  view: CombinedView
  logo: SheetPdfLogo | null
}) {
  const p = view.palette
  return (
    <SheetDocument view={view} title={view.title}>
      <Band view={view} logo={logo} title={view.title} sub={null} />
      <View style={{ marginTop: 30 }} />
      {view.tables.map((t) => (
        <Table key={t.name} t={t} p={p} showLocation />
      ))}
      <Text style={{ fontSize: 8, color: p.muted, lineHeight: 1.4 }}>{view.validity}</Text>
    </SheetDocument>
  )
}
