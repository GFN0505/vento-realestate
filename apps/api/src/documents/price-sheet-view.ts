import {
  type BrandColours,
  type CombinedSheetModel,
  DOC_INK,
  DOC_MUTED,
  DOC_MUTED_ON_TINT,
  DOC_RULE,
  FINISH_STATE_LABELS,
  PRICE_SHEET_WORDS,
  type PriceSheetCard,
  type PriceSheetContact,
  type PriceSheetModel,
  sheetPriceRange,
  whatsappText,
} from '@vento/shared'
import { formatDate, formatTime } from '@/lib/format'

// The price sheet's view model (design price-sheet.md §8): every word and colour the PDFs and the
// public page draw, worked out once from the read model and the resolved brand. The renderers
// only lay it out, so restyling never touches the numbers, and the same words reach all three.
// Like the model, it holds nothing a buyer shouldn't see: no unit number, size or block.

export type SheetPalette = {
  band: string
  bandText: string
  accent: string
  tint1: string
  tint2: string
  tint3: string
  ink: string
  muted: string
  mutedOnTint: string
  rule: string
  bandNeedsEdge: boolean
}

/** A row: the type, its price with the finish under it, what's left, the plan names. */
export type SheetRowView = {
  name: string
  price: string | null
  finish: string | null
  /** "8", or "Sold out". */
  left: string
  soldOut: boolean
  plans: string
}

export type SheetTableView = {
  name: string
  location: string | null
  rows: SheetRowView[]
}

/** One part of the contact bar: "WhatsApp +234 801 234 5678"; `href` on the public page. */
export type SheetContactItem = { label: string | null; value: string; href: string | null }

type SheetCommon = {
  palette: SheetPalette
  organizationName: string
  tagline: string | null
  /** "8 Dec 2026, 14:05": the validity note's time. */
  asAt: string
  /** "Prices as at 8 Dec 2026". */
  asAtLine: string
  asAtDay: string
  validity: string
  contact: SheetContactItem[]
  /** "Victoria Gardens Dev. Ltd · RC 1652310". */
  footer: string
  /** The company, for the PDF's metadata (never the platform's name, design §7.7). */
  companyName: string
}

export type SheetView = SheetCommon & {
  state: PriceSheetModel['state']
  projectName: string
  location: string | null
  /** The document title: "Victoria Gardens Phase 2 · Available units and prices". */
  title: string
  table: SheetTableView
  emptyMessage: string | null
  ogDescription: string
}

export type CombinedView = SheetCommon & {
  /** "Available units · December 2026". */
  title: string
  tables: SheetTableView[]
}

export function paletteOf(colours: BrandColours): SheetPalette {
  return {
    band: colours.primary,
    bandText: colours.onPrimary,
    accent: colours.accent,
    tint1: colours.tint1,
    tint2: colours.tint2,
    tint3: colours.tint3,
    ink: DOC_INK,
    muted: DOC_MUTED,
    mutedOnTint: DOC_MUTED_ON_TINT,
    rule: DOC_RULE,
    bandNeedsEdge: colours.bandNeedsEdge,
  }
}

export function tableView(card: PriceSheetCard): SheetTableView {
  const plans = card.plans.length ? card.plans.join(' · ') : PRICE_SHEET_WORDS.noPlans
  return {
    name: card.name,
    location: card.location,
    rows: card.types.map((t) => ({
      name: t.name,
      price:
        t.minPrice !== null && t.maxPrice !== null ? sheetPriceRange(t.minPrice, t.maxPrice) : null,
      finish: t.finishState === null ? null : FINISH_STATE_LABELS[t.finishState],
      left: t.available === 0 ? PRICE_SHEET_WORDS.soldOut : String(t.available),
      soldOut: t.available === 0,
      plans,
    })),
  }
}

const SOCIALS = [
  {
    key: 'instagram',
    label: 'Instagram',
    at: true,
    url: (h: string) => `https://instagram.com/${h}`,
  },
  {
    key: 'facebook',
    label: 'Facebook',
    at: false,
    url: (h: string) => `https://facebook.com/${h}`,
  },
  { key: 'xHandle', label: 'X', at: true, url: (h: string) => `https://x.com/${h}` },
  { key: 'tiktok', label: 'TikTok', at: true, url: (h: string) => `https://www.tiktok.com/@${h}` },
] as const

/** A handle as a link: Facebook page names with spaces aren't addresses. */
const socialHref = (url: (h: string) => string, handle: string) =>
  /^[A-Za-z0-9._-]+$/.test(handle) ? url(handle) : null

/** Only our own kinds of address are ever a link: https, tel and mailto. */
const SAFE_HREF = /^(https:\/\/[^\s"'<>]+|tel:\+?[0-9]+|mailto:[^\s"'<>]+)$/

/** The address when it's one of ours, else null (shown as plain text): page and PDF alike. */
export function safeHref(href: string | null): string | null {
  return href && SAFE_HREF.test(href) ? href : null
}

const websiteLabel = (url: string) => url.replace(/^https:\/\//, '').replace(/\/$/, '')

/**
 * The contact bar (design §7.4, §8.2): WhatsApp, up to three socials, then the website; the phone
 * stands in for WhatsApp when there is none. Empty when branding has none of them.
 */
export function contactOf(contact: PriceSheetContact | null): SheetContactItem[] {
  if (!contact) return []
  const items: SheetContactItem[] = []
  if (contact.whatsapp) {
    items.push({
      label: 'WhatsApp',
      value: whatsappText(contact.whatsapp),
      href: `https://wa.me/${contact.whatsapp.replace(/^\+/, '')}`,
    })
  } else if (contact.phone) {
    items.push({
      label: 'Call',
      value: contact.phone,
      href: `tel:${contact.phone.replace(/[^+\d]/g, '')}`,
    })
  }
  const socials = SOCIALS.flatMap((s) => {
    const handle = contact[s.key]
    return handle
      ? [{ label: s.label, value: s.at ? `@${handle}` : handle, href: socialHref(s.url, handle) }]
      : []
  })
  items.push(...socials.slice(0, 3))
  if (contact.website) {
    items.push({ label: null, value: websiteLabel(contact.website), href: contact.website })
  }
  return items.map((i) => ({ ...i, href: safeHref(i.href) }))
}

/** The legal footer: the company's name and RC number (the pay pages use it too). */
export function footerOf(company: { name: string; rcNumber: string | null }): string {
  const rc = company.rcNumber ? ` · RC ${company.rcNumber.replace(/^RC\s*/i, '')}` : ''
  return `${company.name}${rc}`
}

const MONTH = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Lagos',
  month: 'long',
  year: 'numeric',
})

type Brand = { colours: BrandColours; tagline: string | null }

function common(
  model: Pick<PriceSheetModel, 'organizationName' | 'company' | 'asAt' | 'contact'>,
  brand: Brand,
): SheetCommon {
  const at = new Date(model.asAt)
  const asAt = `${formatDate(at)}, ${formatTime(at)}`
  return {
    palette: paletteOf(brand.colours),
    organizationName: model.organizationName,
    tagline: brand.tagline,
    asAt,
    asAtLine: PRICE_SHEET_WORDS.asAtDay(formatDate(at)),
    asAtDay: formatDate(at),
    validity: PRICE_SHEET_WORDS.validity(asAt),
    contact: contactOf(model.contact),
    footer: footerOf(model.company),
    companyName: model.company.name,
  }
}

export function sheetView(model: PriceSheetModel, brand: Brand): SheetView {
  const empty =
    model.state === 'no_list'
      ? PRICE_SHEET_WORDS.noPricesPublic
      : model.state === 'none_available'
        ? PRICE_SHEET_WORDS.allTaken(model.card.name)
        : null
  return {
    ...common(model, brand),
    state: model.state,
    projectName: model.card.name,
    location: model.card.location,
    title: `${model.card.name} · ${PRICE_SHEET_WORDS.eyebrow}`,
    table: { ...tableView(model.card), name: PRICE_SHEET_WORDS.homes },
    emptyMessage: empty,
    ogDescription:
      model.state === 'ready'
        ? PRICE_SHEET_WORDS.unitsAvailable(model.card.available)
        : (empty ?? ''),
  }
}

export function combinedView(model: CombinedSheetModel, brand: Brand): CombinedView {
  return {
    ...common(model, brand),
    title: PRICE_SHEET_WORDS.combinedTitle(MONTH.format(new Date(model.asAt))),
    tables: model.cards.map(tableView),
  }
}
