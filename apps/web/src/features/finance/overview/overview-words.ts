import {
  type CashTile,
  type CollectedTile,
  type Currency,
  Decimal,
  foreignNairaWords,
  moneyText,
  type OverdueBucket,
  type OwedTile,
  type YouOweTile,
} from '@vento/shared'
import { compactNaira } from '@/features/projects/costs/money-words'

/*
 * The Finance overview's words (Finance spec *UI copy* → Overview, plan §6). Headline figures are
 * short ("₦184m"), with the exact amount for screen readers and on hover. Say "company", never
 * "entity" (decision 0018). Money always with its currency; never a float.
 */

export const OVERVIEW_COPY = {
  title: 'Finance',
  collected: 'Collected this month',
  owed: 'Owed to you',
  noMoneyIn: 'No money in yet this month.',
  nothingOwed: 'Nothing overdue or due this week.',
  byCompany: 'By company',
  loadError: 'Couldn’t load the overview.',
  record: 'Record receipt',
  cash: 'Cash',
  youOwe: 'You owe',
  nothingToPay: 'No bills due this week or overdue.',
} as const

const n = (count: number) => count.toLocaleString('en-NG')
const plural = (count: number, one: string, many = `${one}s`) =>
  `${n(count)} ${count === 1 ? one : many}`

/** "₦184m" over "₦184,000,000.00": the headline and its exact figure. */
export type Figure = { short: string; exact: string }

const naira = (amount: string, approximate = false): Figure => {
  const approx = approximate ? '≈ ' : ''
  return {
    short: `${approx}${compactNaira(amount)}`,
    exact: `${approximate ? 'About ' : ''}${moneyText(amount, 'NGN')}`,
  }
}

const isZero = (amount: string) => new Decimal(amount).isZero()

/** "1–30 days" … "90+ days", as the bucket badges say it. */
export function bucketText(bucket: OverdueBucket): string {
  return bucket === '90+' ? '90+ days' : `${bucket.replace('-', '–')} days`
}

export type TileWords = {
  value: Figure
  /** Lines under the value, most important first. */
  lines: string[]
  /** Nothing to show yet: the tile says so and offers its next step. */
  empty: boolean
}

/**
 * Collected this month: "₦184m" · "23 receipts · last month ₦151m", a line per foreign currency
 * ("£12,600.00 · 1 receipt"), and "₦6m held for review" only when some is held. Nothing in yet:
 * "No money in yet this month." with last month still beside it.
 */
export function collectedWords(tile: CollectedTile): TileWords {
  const { thisMonth, lastMonth } = tile
  const last = `last month ${compactNaira(lastMonth.amountNgn)}`
  if (thisMonth.count === 0) {
    return {
      value: naira('0.00'),
      lines: [OVERVIEW_COPY.noMoneyIn, capitalise(last)],
      empty: true,
    }
  }
  const foreign = thisMonth.byCurrency
    .filter((c) => c.currency !== 'NGN')
    .map((c) => `${moneyText(c.amount, c.currency as Currency)} · ${plural(c.count, 'receipt')}`)
  const held = isZero(thisMonth.heldNgn)
    ? []
    : [`${compactNaira(thisMonth.heldNgn)} held for review`]
  return {
    value: naira(thisMonth.amountNgn),
    lines: [`${plural(thisMonth.count, 'receipt')} · ${last}`, ...foreign, ...held],
    empty: false,
  }
}

/**
 * Owed to you: "≈ ₦42.6m" · "9 buyers late · oldest 61–90 days", or "Nobody late · ₦4.2m due
 * this week" when only instalments falling due are in it; a line per foreign currency. Nothing
 * owed: "Nothing overdue or due this week."
 */
export function owedWords(tile: OwedTile): TileWords {
  if (isZero(tile.amountNgnApprox)) {
    return { value: naira('0.00'), lines: [OVERVIEW_COPY.nothingOwed], empty: true }
  }
  // The figure's two parts first, so the tile reconciles with Buyers who owe's header.
  const part = (t: OwedTile['overdue'], label: string) =>
    isZero(t.amountNgnApprox)
      ? []
      : [`${t.approximate ? '≈ ' : ''}${compactNaira(t.amountNgnApprox)} ${label}`]
  const split = [...part(tile.overdue, 'overdue'), ...part(tile.dueSoon, 'due this week')]
  const late =
    tile.buyersLate > 0 && tile.oldestBucket
      ? `${plural(tile.buyersLate, 'buyer')} late · oldest ${bucketText(tile.oldestBucket)}`
      : 'Nobody late'
  const foreign = tile.byCurrency
    .filter((c) => c.currency !== 'NGN')
    .map((c) => `${moneyText(c.amount, c.currency as Currency)} · ${plural(c.sales, 'sale')}`)
  return {
    value: naira(tile.amountNgnApprox, tile.approximate),
    lines: [split.join(' · '), late, ...foreign].filter(Boolean),
    empty: false,
  }
}

export type CompanyLine = { key: string; name: string; value: Figure }

/** Under All companies: each company's naira, largest first (the server's order). */
export function collectedByCompany(tile: CollectedTile): CompanyLine[] {
  return tile.byEntity.map((e) => ({ key: e.entityId, name: e.name, value: naira(e.amountNgn) }))
}

export function owedByCompany(tile: OwedTile): CompanyLine[] {
  return tile.byEntity.map((e) => ({
    key: e.entityId,
    name: e.name,
    value: naira(e.amountNgnApprox, e.approximate),
  }))
}

const capitalise = (text: string) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`

/**
 * Cash (Finance slice 4, decision 0073): "₦1.27bn" · "4 accounts", a line per foreign currency
 * ("£168,450.00 at booked rates"), the companies whose books haven't started, and the ones still
 * posting. Stopped ones are the warning: their figures are missing records.
 */
export function cashWords(tile: CashTile): TileWords & { warnings: string[] } {
  const foreign = tile.byCurrency
    .filter((c) => c.currency !== 'NGN')
    .map((c) => `${moneyText(c.amount, c.currency)} ${foreignNairaWords(c)}`)
  const first = tile.notStarted[0]
  const notStarted =
    tile.notStarted.length > 1
      ? [`${n(tile.notStarted.length)} companies’ books haven’t started`]
      : first
        ? [`${first.name}’s books haven’t started`]
        : []
  const posting = tile.unfinished
    .filter((u) => u.state === 'posting')
    .map((u) => `Still posting for ${u.name}`)
  return {
    value: naira(tile.amountNgn),
    lines: [plural(tile.accounts, 'account'), ...foreign, ...notStarted, ...posting],
    warnings: tile.unfinished
      .filter((u) => u.state === 'stopped')
      .map((u) => `Posting stopped for ${u.name}, so Cash is missing records`),
    empty: false,
  }
}

export function cashByCompany(tile: CashTile): CompanyLine[] {
  return tile.byEntity.map((e) => ({ key: e.entityId, name: e.name, value: naira(e.amountNgn) }))
}

/**
 * You owe (Finance slice 8): approved bills due within the week or overdue. "₦47.9m" · "3 bills
 * due this week", the overdue ones beneath ("1 bill overdue · ₦8.1m"), then what the same bills
 * owe after the week ("₦3.7m more due later"). None: "No bills due this week or overdue."
 */
export function youOweWords(tile: YouOweTile): TileWords {
  const later = tile.dueLater ? [`${compactNaira(tile.dueLater.amountNgn)} more due later`] : []
  if (tile.count === 0) {
    return { value: naira('0.00'), lines: [OVERVIEW_COPY.nothingToPay, ...later], empty: true }
  }
  const week =
    tile.dueThisWeek.count > 0 ? [`${plural(tile.dueThisWeek.count, 'bill')} due this week`] : []
  const overdue =
    tile.overdue.count > 0
      ? [`${plural(tile.overdue.count, 'bill')} overdue · ${compactNaira(tile.overdue.amountNgn)}`]
      : []
  return { value: naira(tile.amountNgn), lines: [...week, ...overdue, ...later], empty: false }
}

export function youOweByCompany(tile: YouOweTile): CompanyLine[] {
  return tile.byEntity.map((e) => ({ key: e.entityId, name: e.name, value: naira(e.amountNgn) }))
}
