import { Decimal, toMoneyString } from '../common/decimal'
import type { Currency } from '../common/schemas'
import { hasHiddenCharacters } from '../common/text'
import { CONTACT_NAME_MAX, CONTACT_NAME_MIN } from '../contacts/catalog'
import { E164_PATTERN, phoneKey } from '../contacts/phone'
import { COUNTRIES, countryByCode } from '../geo/countries'
import {
  parseCountryCell,
  parseCurrencyCell,
  parseDateCell,
  parseMoneyCell,
  parseNumber,
  parsePercentCell,
} from '../import/cells'
import type { ImportProblem } from '../import/schema'
import { normaliseRcNumber, rcNumberWarning } from '../organization/schema'
import { amountNgn } from '../payments/money'
import { buildSchedule } from '../payments/schedule'
import { type DepositInput, scheduleInput } from '../payments/schedule-schema'
import { dueDateText, moneyText } from '../payments/words'
import { type FxRateSource, TYPE_NAME_MAX, TYPE_NAME_MIN } from './catalog'
import type {
  CheckedRegisterRow,
  RegisterBuyerValues,
  RegisterCells,
  RegisterCheckContext,
  RegisterRowFixes,
  RegisterRowValues,
  RegisterSaleValues,
  RegisterUnitValues,
} from './register-import'
import { sizeSqm } from './schema'
import { isUnitNumber, normaliseUnitNumber, unitNumberKey } from './units'

// The sales register's row checker (plan §2, §4), pure and shared: the preview suggests with it
// and the server runs it again on every staged row, so nothing the browser worked out is trusted.
// Each problem has a code the preview groups and fixes by; `error` blocks Import, `note` is shown
// and kept. Never a buyer's name, phone or email in a code; messages show them only to the person
// importing (they never reach logs or audit).

type Row = { rowNumber: number; cells: RegisterCells; fixes: RegisterRowFixes }

type Problems = {
  list: ImportProblem[]
  error: (field: string, code: string, message: string) => void
  note: (field: string, code: string, message: string) => void
}

function problems(): Problems {
  const list: ImportProblem[] = []
  return {
    list,
    error: (field, code, message) => list.push({ field, code, message, severity: 'error' }),
    note: (field, code, message) => list.push({ field, code, message, severity: 'note' }),
  }
}

const clean = (v: string | undefined): string => (v ?? '').replace(/\s+/g, ' ').trim()
const SOLD_STATUSES = new Set(['subscribed', 'allocated', 'handed_over'])

// ---------------------------------------------------------------------------------------------
// Unit

const SIZE_UNIT = /\s*(m2|m²|sqm|sq\.?\s?m|square met(re|er)s?)$/i

function sizeOf(p: Problems, cell: string, fallback: string | null, newType: string | null) {
  const text = cell.replace(SIZE_UNIT, '').replace(/,/g, '')
  if (!text) {
    if (fallback) return fallback
    if (newType) {
      p.error('sizeSqm', 'size_needed', `Enter the size in m²: ${newType} is a new type.`)
    }
    return null
  }
  const parsed = sizeSqm.safeParse(text)
  if (parsed.success) return parsed.data
  p.error('sizeSqm', 'size_invalid', `Can't read "${cell}" as a size. Type it in m², like 180.`)
  return null
}

function typeOf(
  p: Problems,
  cells: RegisterCells,
  fixes: RegisterRowFixes,
  ctx: RegisterCheckContext,
): RegisterUnitValues['type'] {
  const name = clean(cells.unitType)
  if (fixes.type && 'unitTypeId' in fixes.type) {
    const id = fixes.type.unitTypeId
    const chosen = ctx.types.find((t) => t.id === id)
    if (chosen) return { id: chosen.id, name: chosen.name }
    p.error('unitType', 'type_unknown', 'That type is no longer on this project. Pick again.')
    return null
  }
  if (!name) {
    p.error('unitType', 'type_missing', 'Enter the unit type.')
    return null
  }
  const found = ctx.types.find((t) => t.name.toLowerCase() === name.toLowerCase())
  if (found) return { id: found.id, name: found.name }
  if (fixes.type && 'createKind' in fixes.type) {
    if (hasHiddenCharacters(name) || name.length < TYPE_NAME_MIN || name.length > TYPE_NAME_MAX) {
      p.error(
        'unitType',
        'type_name_invalid',
        `A type name needs ${TYPE_NAME_MIN} to ${TYPE_NAME_MAX} characters and no hidden characters.`,
      )
      return null
    }
    return { newName: name, kind: fixes.type.createKind }
  }
  p.error('unitType', 'type_unknown', `${name} isn't a type on this project.`)
  return null
}

function areaOf(
  p: Problems,
  cells: RegisterCells,
  fixes: RegisterRowFixes,
  ctx: RegisterCheckContext,
) {
  if (fixes.areaId === null) return null
  if (typeof fixes.areaId === 'string') {
    const chosen = ctx.areas.find((a) => a.id === fixes.areaId)
    if (chosen) return chosen.id
    p.error('block', 'block_unknown', 'That block is no longer on this project. Pick again.')
    return null
  }
  const name = clean(cells.block)
  if (!name) return null
  const found = ctx.areas.find((a) => a.name.toLowerCase() === name.toLowerCase())
  if (!found) {
    p.error(
      'block',
      'block_unknown',
      `No block called ${name} on this project. Pick one or leave it blank.`,
    )
  }
  return found?.id ?? null
}

/** The existing unit's state, as a problem for a sold row (or a note for an unsold one). */
function existingUnit(
  p: Problems,
  number: string,
  existing: NonNullable<ReturnType<RegisterCheckContext['units']['get']>>,
  sold: boolean,
) {
  if (!sold) {
    p.note('unitNumber', 'unit_exists', `${number} is already in Vento Real Estate: no change.`)
    return
  }
  if (existing.archived) {
    p.error(
      'unitNumber',
      'unit_taken',
      `${number} is archived. Restore it first, or skip this row.`,
    )
  } else if (existing.status === 'reserved') {
    p.error(
      'unitNumber',
      'unit_reserved',
      `${number} is reserved. Release the reservation first, or skip this row.`,
    )
  } else if (SOLD_STATUSES.has(existing.status) || existing.held) {
    p.error('unitNumber', 'unit_taken', `${number} is already sold in Vento Real Estate.`)
  }
}

function unitOf(
  p: Problems,
  row: Row,
  ctx: RegisterCheckContext,
  sold: boolean,
  newTypeSizes: ReadonlyMap<string, string>,
): RegisterUnitValues {
  const c = row.cells
  const text = clean(c.unitNumber)
  let number: string | null = null
  if (!text) p.error('unitNumber', 'unit_missing', 'Enter the unit number.')
  else if (!isUnitNumber(text)) {
    p.error(
      'unitNumber',
      'unit_number_invalid',
      'Use letters, digits, - or /, up to 12 characters, like A-14.',
    )
  } else number = normaliseUnitNumber(text)
  const typeName = clean(c.unitType) || null
  const blockName = clean(c.block) || null
  const found = number ? (ctx.units.get(unitNumberKey(number)) ?? null) : null
  if (number && found) {
    existingUnit(p, number, found, sold)
    // An existing unit keeps its type, block and size.
    const existing = { id: found.id, status: found.status }
    return { number, existing, type: null, typeName, areaId: null, blockName, sizeSqm: null }
  }
  const type = typeOf(p, c, row.fixes, ctx)
  const areaId = areaOf(p, c, row.fixes, ctx)
  const known = type && 'id' in type ? ctx.types.find((t) => t.id === type.id) : null
  const newName = type && 'newName' in type ? type.newName : null
  const fallback =
    known?.sizeSqm ?? (newName ? (newTypeSizes.get(newName.toLowerCase()) ?? null) : null)
  const size = sizeOf(p, clean(c.sizeSqm), fallback, newName)
  return { number, existing: null, type, typeName, areaId, blockName, sizeSqm: size }
}

// ---------------------------------------------------------------------------------------------
// Buyer

/** Longest dialling code first ("+1876" is Jamaica before "+1"); one country only, or null. */
function countryOfPhone(e164: string): string | null {
  const digits = e164.slice(1)
  const fits = COUNTRIES.filter((c) => digits.startsWith(c.dial))
  const longest = Math.max(0, ...fits.map((c) => c.dial.length))
  const best = fits.filter((c) => c.dial.length === longest)
  return best.length === 1 ? (best[0]?.code ?? null) : null
}

/**
 * The phone in E.164: "+…" or "00…" as international; a Nigerian mobile written nationally
 * ("0803…", "803…", "234803…"); otherwise the country's dialling code before the national
 * number ("07911 123456" in GB). Null when it can't be made one.
 */
export function registerPhone(raw: string, country: string | null): string | null {
  const t = raw.trim()
  const digits = t.replace(/\D/g, '')
  if (!digits) return null
  let intl: string | null
  if (t.startsWith('+')) intl = digits
  else if (digits.startsWith('00')) intl = digits.slice(2)
  else if (/^234[789][01]\d{8}$/.test(digits)) intl = digits
  else if (/^0?[789][01]\d{8}$/.test(digits)) intl = phoneKey(digits)
  else {
    const dial = countryByCode(country)?.dial
    intl = dial ? `${dial}${digits.replace(/^0+/, '')}` : null
  }
  const out = intl ? `+${intl}` : null
  return out && E164_PATTERN.test(out) ? out : null
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function buyerOf(
  p: Problems,
  cells: RegisterCells,
  fixes: RegisterRowFixes,
  ctx: RegisterCheckContext,
): RegisterBuyerValues {
  const name = clean(cells.buyerName)
  if (!name) p.error('buyerName', 'name_missing', "Enter the buyer's name.")
  else if (hasHiddenCharacters(name)) {
    p.error('buyerName', 'hidden_characters', 'Remove the hidden characters from this name.')
  } else if (name.length < CONTACT_NAME_MIN || name.length > CONTACT_NAME_MAX) {
    p.error(
      'buyerName',
      'name_length',
      `Use ${CONTACT_NAME_MIN} to ${CONTACT_NAME_MAX} characters.`,
    )
  }
  const emailText = clean(cells.email).toLowerCase()
  const email = emailText && EMAIL.test(emailText) && emailText.length <= 254 ? emailText : null
  if (emailText && !email) {
    p.error('email', 'email_invalid', `Can't read "${clean(cells.email)}" as an email.`)
  }
  const countryCell = parseCountryCell(cells.country)
  if (countryCell && !countryCell.ok) {
    p.error(
      'country',
      'country_unknown',
      `Can't find the country "${clean(cells.country)}". Use its name or a code like GB.`,
    )
  }
  const typedCountry = countryCell?.ok ? countryCell.value : null
  const phoneText = clean(cells.phone)
  const phone = phoneText ? registerPhone(phoneText, typedCountry) : null
  const country = typedCountry ?? (phone ? countryOfPhone(phone) : null)
  const keyPhone = phone ? phoneKey(phone) : null
  const key = keyPhone
    ? `phone:${keyPhone}`
    : email
      ? `email:${email}`
      : `row:${name.toLowerCase()}`
  const found =
    (keyPhone ? ctx.matches.get(`phone:${keyPhone}`) : undefined) ??
    (email ? ctx.matches.get(`email:${email}`) : undefined) ??
    null
  const setAside = Boolean(found) && fixes.buyer === 'new'
  const match = found && !setAside ? found : null
  const rcText = clean(cells.rcNumber)
  const rcNumber = rcText ? rcNumberOf(p, rcText) : null
  const base = {
    key,
    name: name || null,
    kind: (rcText ? 'company' : 'individual') as RegisterBuyerValues['kind'],
    phone,
    email,
    country,
    timeZone: null as string | null,
    rcNumber,
    matchSetAside: setAside,
    setAsideMatch: setAside && found ? { contactId: found.contactId, via: found.via } : null,
  }
  if (match) {
    p.note(
      'buyerName',
      'buyer_match',
      `Matches ${match.name} · same ${match.via === 'phone' ? 'phone' : 'email'}`,
    )
    if (!match.isBuyer && !match.reachable) {
      p.error(
        'phone',
        'phone_needed',
        `${match.name} has no phone or country in Vento Real Estate. Add them on the contact, or choose Not the same person.`,
      )
    }
    const { contactId, name: matchName, via, isBuyer } = match
    return { ...base, match: { contactId, name: matchName, via, isBuyer } }
  }
  if (!phone) {
    p.error(
      'phone',
      'phone_needed',
      phoneText
        ? `Can't read "${phoneText}" as a phone. Add the country code, like +44 7911 123456.`
        : 'Enter the buyer’s phone number.',
    )
  }
  if (!country && phone && !countryCell) {
    p.error('country', 'country_needed', 'Enter the country the buyer lives in.')
  }
  return { ...base, timeZone: timeZoneOf(p, country, fixes), match: null }
}

/** A country with several zones needs one chosen (Add buyer asks the same). */
function timeZoneOf(p: Problems, country: string | null, fixes: RegisterRowFixes): string | null {
  const zones = countryByCode(country)?.zones ?? []
  if (fixes.timeZone) {
    if (zones.includes(fixes.timeZone)) return fixes.timeZone
    p.error('country', 'time_zone_needed', 'Pick the buyer’s time zone again.')
    return null
  }
  if (zones.length > 1) {
    p.error('country', 'time_zone_needed', 'Pick the buyer’s time zone.')
    return null
  }
  return zones[0] ?? null
}

// ---------------------------------------------------------------------------------------------
// Sale

type MoneyRead = { value: string; currency: Currency | null } | null

/** A money cell as a problem or a value; a k/m/bn figure is always noted. */
/**
 * An RC number as the company profile keeps it ("RC 1789234"). Eleven digits is a NIN or BVN in
 * the wrong column: refused outright, since the register carries no ID numbers (plan §2).
 */
function rcNumberOf(p: Problems, text: string): string | null {
  if (
    /^\d{11}$/.test(
      text
        .toUpperCase()
        .replace(/^RC/, '')
        .replace(/[\s-]+/g, ''),
    )
  ) {
    p.error(
      'rcNumber',
      'rc_number_invalid',
      'This looks like a NIN or BVN. Leave ID numbers out of the file: KYC is collected later.',
    )
    return null
  }
  if (rcNumberWarning(text)) {
    p.error('rcNumber', 'rc_number_invalid', 'RC numbers are digits, like RC 1789234.')
    return null
  }
  return normaliseRcNumber(text)
}

function moneyOf(p: Problems, field: string, text: string, fallback: Currency): MoneyRead {
  const read = parseMoneyCell(text)
  if (!read) return null
  if (!read.ok) {
    if (read.reason === 'ambiguous') {
      p.error(
        field,
        'money_ambiguous',
        `Can't tell where the point is in "${text}". Use 1,234.56 or 1234.56.`,
      )
    } else if (read.reason === 'negative') {
      p.error(field, 'money_unreadable', `"${text}" reads as a negative amount. Enter 0 or more.`)
    } else if (read.reason === 'too_large') {
      p.error(
        field,
        'money_unreadable',
        'This amount is too large: use up to 12 digits before the point.',
      )
    } else {
      p.error(field, 'money_unreadable', `Can't read "${text}" as an amount. Type the figure.`)
    }
    return null
  }
  if (read.suffix) {
    p.note(
      field,
      'money_read_as',
      `Read ${text} as ${moneyText(read.value, read.currency ?? fallback)}`,
    )
  }
  if (read.rounded) p.note(field, 'money_rounded', 'Rounded to the kobo.')
  return { value: read.value, currency: read.currency }
}

/** A date cell; `field`'s words in the messages. */
function dateOf(p: Problems, field: string, words: string, text: string): string | null {
  const read = parseDateCell(text)
  if (!read) return null
  if (!read.ok) {
    p.error(
      field,
      'date_unreadable',
      read.reason === 'invalid'
        ? `"${text}" isn't a real date. Dates are day first: 15/03/2025.`
        : `Can't read "${text}" as ${words}. Use day/month/year, like 15/03/2025.`,
    )
    return null
  }
  return read.value
}

const FX_SOURCE_WORDS: readonly [RegExp, FxRateSource][] = [
  [/^(cbn|cbn official|official|central bank)$/i, 'cbn_official'],
  [/^(bank|bank rate)$/i, 'bank'],
  [/^(manual|agreed|other)$/i, 'manual'],
]

function fxOf(
  p: Problems,
  cells: RegisterCells,
  currency: Currency,
  subscribedOn: string | null,
): RegisterSaleValues['fx'] {
  if (currency === 'NGN') return null
  const rateText = clean(cells.fxRate)
  const rate = parseNumber(rateText, 6, 12)
  if (!rate?.ok || new Decimal(rate.value).lte(0)) {
    p.error('fxRate', 'fx_needed', `Enter the naira rate for 1 ${currency}, like 1960.`)
    return null
  }
  if (new Decimal(rate.value).lt(1)) {
    p.error(
      'fxRate',
      'fx_needed',
      `Enter naira per 1 ${currency}, like 1960, not the other way round.`,
    )
    return null
  }
  if (rate.rounded) p.note('fxRate', 'fx_rounded', 'Rate rounded to 6 decimal places.')
  const sourceText = clean(cells.fxRateSource)
  const source = sourceText
    ? (FX_SOURCE_WORDS.find(([r]) => r.test(sourceText))?.[1] ?? null)
    : 'manual'
  if (!source) {
    p.error('fxRateSource', 'fx_source_unknown', 'Use CBN, Bank or Manual for the rate source.')
  }
  const dateText = clean(cells.fxRateDate)
  const date = dateText ? dateOf(p, 'fxRateDate', 'the rate date', dateText) : subscribedOn
  if (!date || !source) return null
  return { rate: rate.value, source, date }
}

type DepositRead = { input: DepositInput; percent: string } | null

/** "30%" or a bare "30" is a percentage; a larger figure or one with a sign is an amount. */
function depositOf(p: Problems, text: string, price: string, currency: Currency): DepositRead {
  if (!text) return null
  const percent = parsePercentCell(text)
  const money = parseMoneyCell(text)
  const asPercent =
    percent?.ok &&
    (percent.explicit ||
      (money?.ok && !money.currency && !money.suffix && new Decimal(money.value).lte(100)))
  if (asPercent && percent?.ok) {
    if (new Decimal(percent.value).lt(1)) {
      p.error('deposit', 'deposit_range', 'Enter a deposit from 1% to 100% of the price.')
      return null
    }
    return { input: { by: 'percent', percent: percent.value }, percent: percent.value }
  }
  const read = moneyOf(p, 'deposit', text, currency)
  if (!read) return null
  if (read.currency && read.currency !== currency) {
    p.error('deposit', 'currency_conflict', `The deposit must be in ${currency}, like the price.`)
    return null
  }
  const amount = new Decimal(read.value)
  if (amount.lte(0) || amount.gt(price)) {
    p.error(
      'deposit',
      'deposit_range',
      `Enter a deposit above 0 and up to ${moneyText(price, currency)}.`,
    )
    return null
  }
  // Floored, so the stored minimum never asks more than the deposit actually paid.
  const pct = amount.times(100).div(price).toDecimalPlaces(2, Decimal.ROUND_DOWN)
  if (pct.lt(1)) {
    p.error('deposit', 'deposit_range', 'A deposit must be at least 1% of the price.')
    return null
  }
  return { input: { by: 'amount', amount: read.value }, percent: pct.toFixed(2) }
}

/** "24", "24 months", "24 mths", "Outright" (0). */
function monthsOf(p: Problems, text: string): number | null {
  if (!text) return null
  if (/^(outright|full payment|full|one-off|one off)$/i.test(text)) return 0
  const m = /^(\d{1,3})\s*(months?|mths?|mos?|m)?$/i.exec(text)
  if (!m) {
    p.error(
      'months',
      'months_range',
      `Can't read "${text}" as months. Type a number from 0 to 120.`,
    )
    return null
  }
  const n = Number(m[1])
  if (n > 120) {
    p.error('months', 'months_range', 'Enter 120 months or fewer.')
    return null
  }
  return n
}

function scheduleProblems(
  p: Problems,
  sale: Omit<RegisterSaleValues, 'scheduleDigest' | 'depositAmount'>,
) {
  const parsed = scheduleInput.safeParse({
    contractPrice: sale.contractPrice,
    currency: sale.currency,
    ngnRate: sale.fx?.rate ?? null,
    depositMinPercent: sale.depositMinPercent,
    maxMonths: sale.months,
    deposit: sale.deposit,
    months: sale.months,
    depositDueOn: sale.subscribedOn,
    firstInstalmentOn: sale.firstInstalmentOn,
    charges: [],
  })
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    const field = String(issue?.path[0] ?? 'contractPrice')
    const dates = field === 'depositDueOn' || field === 'firstInstalmentOn'
    p.error(
      dates ? (field === 'depositDueOn' ? 'subscribedOn' : 'firstDueOn') : field,
      dates ? 'date_out_of_range' : 'schedule_invalid',
      issue?.message ?? 'Check the plan.',
    )
    return null
  }
  const built = buildSchedule(parsed.data)
  const first = built.errors[0]
  if (first) {
    const field = first.field === 'firstInstalmentOn' ? 'firstDueOn' : first.field
    p.error(field, `schedule_${first.field}`, first.message)
    return null
  }
  return built
}

/** The sale's price, plan and schedule, or null with problems. */
function saleOf(
  p: Problems,
  cells: RegisterCells,
  ctx: RegisterCheckContext,
): RegisterSaleValues | null {
  const currencyCell = parseCurrencyCell(cells.currency)
  if (currencyCell && !currencyCell.ok) {
    p.error('currency', 'currency_unknown', 'Use NGN, USD, GBP or EUR.')
  }
  const priceText = clean(cells.contractPrice)
  const typed = currencyCell?.ok ? currencyCell.value : null
  const price = priceText ? moneyOf(p, 'contractPrice', priceText, typed ?? 'NGN') : null
  if (!priceText) p.error('contractPrice', 'price_missing', 'Enter the contract price.')
  else if (price && new Decimal(price.value).isZero()) {
    p.error('contractPrice', 'price_missing', 'Enter a contract price above 0.')
  }
  if (typed && price?.currency && typed !== price.currency) {
    p.error(
      'currency',
      'currency_conflict',
      `The price is in ${price.currency} but the currency column says ${typed}.`,
    )
  }
  const currency: Currency = typed ?? price?.currency ?? 'NGN'
  const subText = clean(cells.subscribedOn)
  const subscribedOn = subText ? dateOf(p, 'subscribedOn', 'the subscription date', subText) : null
  if (!subText) p.error('subscribedOn', 'date_missing', 'Enter the subscription date.')
  else if (subscribedOn && subscribedOn > ctx.today) {
    p.error('subscribedOn', 'date_future', 'The subscription date is after today.')
  } else if (subscribedOn && subscribedOn >= ctx.importDay) {
    // An import records sales that already happened: one made today skips the KYC gate otherwise.
    p.error(
      'subscribedOn',
      'sale_not_before_import',
      'Only sales made before today can be imported. Record new sales with Reserve or Subscribe.',
    )
  }
  const fx = fxOf(p, cells, currency, subscribedOn)
  const firstText = clean(cells.firstDueOn)
  const firstDue = firstText ? dateOf(p, 'firstDueOn', 'the first due date', firstText) : null
  if (firstDue && subscribedOn && firstDue <= subscribedOn) {
    p.error(
      'firstDueOn',
      'first_due_before_sale',
      'The first instalment must fall after the subscription date.',
    )
  }
  if (!price || new Decimal(price.value).isZero() || !subscribedOn) return null
  if (currency !== 'NGN' && !fx) return null
  return planOf(p, cells, ctx, {
    currency,
    contractPrice: price.value,
    fx,
    subscribedOn,
    firstDue,
  })
}

function planOf(
  p: Problems,
  cells: RegisterCells,
  ctx: RegisterCheckContext,
  s: {
    currency: Currency
    contractPrice: string
    fx: RegisterSaleValues['fx']
    subscribedOn: string
    firstDue: string | null
  },
): RegisterSaleValues | null {
  let contractPriceNgn: string
  try {
    contractPriceNgn = s.fx ? amountNgn(s.contractPrice, s.fx.rate) : s.contractPrice
  } catch {
    p.error('contractPrice', 'money_unreadable', 'The price at this rate is too large to store.')
    return null
  }
  const planText = clean(cells.plan)
  const named = planText
    ? (ctx.templates.find((t) => t.name.toLowerCase() === planText.toLowerCase()) ?? null)
    : null
  let months = monthsOf(p, clean(cells.months))
  if (months === null && !named && planText) months = monthsOf(p, planText.replace(/\s*plan$/i, ''))
  if (months === null && named) months = named.maxMonths
  let deposit = depositOf(p, clean(cells.deposit), s.contractPrice, s.currency)
  if (!deposit && !clean(cells.deposit)) {
    if (months === 0) deposit = { input: { by: 'percent', percent: '100.00' }, percent: '100.00' }
    else if (named) {
      deposit = {
        input: { by: 'percent', percent: named.depositMinPercent },
        percent: named.depositMinPercent,
      }
    } else p.error('deposit', 'deposit_missing', 'Enter the deposit, as a % or an amount.')
  }
  if (months === null) {
    if (!p.list.some((x) => x.field === 'months')) {
      p.error('months', 'months_missing', 'Enter the number of months, or 0 for outright.')
    }
    return null
  }
  if (!deposit) return null
  const fits =
    named && new Decimal(deposit.percent).gte(named.depositMinPercent) && months <= named.maxMonths
  if (named && !fits) {
    p.note(
      'plan',
      'plan_not_fitting',
      `${named.name} doesn't fit this deposit and months, so the sale keeps its own plan.`,
    )
  }
  const plan = fits ? named : null
  const sale = {
    currency: s.currency,
    contractPrice: s.contractPrice,
    contractPriceNgn,
    fx: s.fx,
    subscribedOn: s.subscribedOn,
    planTemplateId: plan?.id ?? null,
    planName: plan?.name ?? (months === 0 ? 'Outright' : `${months} months`),
    depositMinPercent: deposit.percent,
    deposit: deposit.input,
    months,
    firstInstalmentOn: months === 0 ? null : s.firstDue,
  }
  const built = scheduleProblems(p, sale)
  if (!built?.totals) return null
  return { ...sale, depositAmount: built.totals.deposit, scheduleDigest: built.digest }
}

/** Paid to date as at a date: never above the price, never before the sale or after today. */
function openingOf(
  p: Problems,
  cells: RegisterCells,
  fixes: RegisterRowFixes,
  sale: RegisterSaleValues | null,
  ctx: RegisterCheckContext,
): RegisterRowValues['opening'] {
  const text = clean(cells.paidToDate)
  if (!text) return null
  const read = moneyOf(p, 'paidToDate', text, sale?.currency ?? 'NGN')
  if (!read || new Decimal(read.value).isZero()) return null
  if (sale && read.currency && read.currency !== sale.currency) {
    p.error(
      'paidToDate',
      'currency_conflict',
      `Paid to date must be in ${sale.currency}, like the price.`,
    )
    return null
  }
  const asAtText = clean(cells.paidAsAt)
  const asAt =
    fixes.asAt ?? (asAtText ? dateOf(p, 'paidAsAt', 'the paid-as-at date', asAtText) : null)
  if (!asAt && !asAtText) {
    p.error('paidAsAt', 'as_at_missing', 'Add the date this amount was paid up to.')
  }
  if (!sale) return null
  const over = new Decimal(read.value).minus(sale.contractPrice)
  if (over.gt(0)) {
    p.error(
      'paidToDate',
      'paid_over_total',
      `${moneyText(toMoneyString(over), sale.currency)} more than the price: check the figure.`,
    )
    return null
  }
  if (!asAt) return null
  if (asAt < sale.subscribedOn) {
    p.error(
      'paidAsAt',
      'as_at_before_sale',
      `Paid as at ${dueDateText(asAt)} is before the subscription date.`,
    )
    return null
  }
  if (asAt > ctx.today) {
    p.error('paidAsAt', 'date_future', 'Paid as at is after today.')
    return null
  }
  return { amount: read.value, currency: sale.currency, asAt }
}

/**
 * Allocated on (slice 6 question 7): an allocation made on paper before Vento Real Estate, taken
 * as it is (no threshold: the developer already allocated). Never before the sale, and, like the
 * sale, before the day the import started: one made that day or later is allocated in Vento Real
 * Estate, with its letter.
 */
function allocatedOnOf(
  p: Problems,
  cells: RegisterCells,
  sale: RegisterSaleValues | null,
  opening: RegisterRowValues['opening'],
  ctx: RegisterCheckContext,
): string | null {
  const text = clean(cells.allocatedOn)
  if (!text) return null
  const on = dateOf(p, 'allocatedOn', 'the allocation date', text)
  if (!on) return null
  if (on > ctx.today) {
    p.error('allocatedOn', 'date_future', 'Allocated on is after today.')
    return null
  }
  if (on >= ctx.importDay) {
    p.error(
      'allocatedOn',
      'allocated_after_import_day',
      `Allocated on ${dueDateText(on)} is on or after the day this import started. Allocate it in Vento Real Estate instead.`,
    )
    return null
  }
  if (!sale) return null
  if (on < sale.subscribedOn) {
    p.error(
      'allocatedOn',
      'allocated_before_sale',
      `Allocated on ${dueDateText(on)} is before the subscription date.`,
    )
    return null
  }
  p.note('allocatedOn', 'allocated_before_vento', 'Allocated before Vento Real Estate · no letter')
  if (opening && on > opening.asAt) {
    // Not wrong: payments made between the as-at date and the allocation aren't in the figure.
    p.note(
      'paidAsAt',
      'paid_before_allocation',
      `Paid to date is as at ${dueDateText(opening.asAt)}; record payments since then.`,
    )
  }
  return on
}

// ---------------------------------------------------------------------------------------------
// Rows

const SALE_FIELDS = [
  'contractPrice',
  'subscribedOn',
  'deposit',
  'months',
  'plan',
  'paidToDate',
  'allocatedOn',
] as const

/**
 * One row, checked. `newTypeSizes` carries the size of a type the file creates from the first row
 * that states one, so its other rows needn't repeat it (checkRegisterRows fills it).
 */
export function checkRegisterRow(
  row: Row,
  ctx: RegisterCheckContext,
  newTypeSizes: ReadonlyMap<string, string> = new Map(),
): CheckedRegisterRow {
  const p = problems()
  const c = row.cells
  const sold = [c.buyerName, c.phone, c.email].some((v) => clean(v) !== '')
  const unit = unitOf(p, row, ctx, sold, newTypeSizes)
  let buyer: RegisterBuyerValues | null = null
  let sale: RegisterSaleValues | null = null
  let opening: RegisterRowValues['opening'] = null
  let allocatedOn: string | null = null
  if (sold) {
    buyer = buyerOf(p, c, row.fixes, ctx)
    sale = saleOf(p, c, ctx)
    opening = openingOf(p, c, row.fixes, sale, ctx)
    allocatedOn = allocatedOnOf(p, c, sale, opening, ctx)
    if (ctx.landBlocked) {
      p.note(
        'unitNumber',
        'blocked_land',
        allocatedOn
          ? 'On land under a caveat: this records an existing sale and its allocation; new sales and allocations stay blocked.'
          : 'On land under a caveat: this records an existing sale; new sales stay blocked.',
      )
    }
  } else if (SALE_FIELDS.some((f) => clean(c[f]) !== '')) {
    p.error(
      'buyerName',
      'buyer_missing',
      "Fill the buyer's name and phone, or clear the sale columns.",
    )
  }
  const errors = p.list.some((x) => x.severity === 'error')
  return {
    rowNumber: row.rowNumber,
    status: row.fixes.skip ? 'skipped' : errors ? 'needs_fix' : 'ready',
    sold,
    values: { unit, buyer, sale, opening, allocatedOn },
    problems: p.list,
  }
}

/**
 * Every staged row in file order: each is checked, a unit number used twice is refused after its
 * first row, and a type the file creates takes its size from the first row that gives one.
 */
export function checkRegisterRows(
  rows: readonly Row[],
  ctx: RegisterCheckContext,
): CheckedRegisterRow[] {
  const ordered = [...rows].sort((a, b) => a.rowNumber - b.rowNumber)
  const newTypeSizes = new Map<string, string>()
  for (const row of ordered) {
    const name = clean(row.cells.unitType).toLowerCase()
    const size = sizeSqm.safeParse(
      clean(row.cells.sizeSqm).replace(SIZE_UNIT, '').replace(/,/g, ''),
    )
    if (name && size.success && !newTypeSizes.has(name)) newTypeSizes.set(name, size.data)
  }
  const seen = new Map<string, number>()
  return ordered.map((row) => {
    const checked = checkRegisterRow(row, ctx, newTypeSizes)
    const number = checked.values.unit.number
    if (!number || row.fixes.skip) return checked
    const key = unitNumberKey(number)
    const first = seen.get(key)
    if (first === undefined) {
      seen.set(key, row.rowNumber)
      return checked
    }
    return {
      ...checked,
      status: 'needs_fix',
      problems: [
        ...checked.problems,
        {
          field: 'unitNumber',
          code: 'unit_duplicate',
          message: `${number} is also on row ${first}. Skip one of them.`,
          severity: 'error',
        },
      ],
    }
  })
}

export type RegisterGroup = {
  kind: 'type' | 'block' | 'asAt'
  /** Lower case: the type or block name, or `missing` for rows without a paid-as-at date. */
  key: string
  /** As the file first wrote it. */
  label: string
  rows: number
}

export type RegisterCounts = {
  ready: number
  needsFix: number
  skipped: number
  units: { new: number; existing: number }
  sales: number
  /** Ready sales with an Allocated on date: Import records them allocated. */
  allocated: number
  buyers: { new: number; matched: number }
  paid: { currency: Currency; amount: string }[]
  /** Ready sales on blocked land (they import with a note). */
  blockedRows: number
  groups: RegisterGroup[]
}

const GROUP_CODES: Readonly<Record<string, RegisterGroup['kind']>> = {
  type_unknown: 'type',
  block_unknown: 'block',
  as_at_missing: 'asAt',
}

function groupOf(
  row: CheckedRegisterRow,
  kind: RegisterGroup['kind'],
): { key: string; label: string } | null {
  if (kind === 'asAt') return { key: 'missing', label: 'No paid-as-at date' }
  const label = kind === 'type' ? row.values.unit.typeName : row.values.unit.blockName
  return label ? { key: label.toLowerCase(), label } : null
}

/** The preview's strip and the Import step's counts. Units, sales, buyers and money: ready rows. */
export function countRegisterRows(rows: readonly CheckedRegisterRow[]): RegisterCounts {
  const counts = { ready: 0, needsFix: 0, skipped: 0 }
  const units = { new: 0, existing: 0 }
  const newBuyers = new Set<string>()
  const matched = new Set<string>()
  const paid = new Map<Currency, Decimal>()
  const groups = new Map<string, RegisterGroup>()
  let sales = 0
  let allocated = 0
  let blockedRows = 0
  for (const r of rows) {
    if (r.status === 'skipped') counts.skipped += 1
    else if (r.status === 'needs_fix') counts.needsFix += 1
    else counts.ready += 1
    if (r.status === 'needs_fix') {
      for (const pr of r.problems) {
        const kind = GROUP_CODES[pr.code]
        const g = kind ? groupOf(r, kind) : null
        if (!kind || !g) continue
        const id = `${kind}:${g.key}`
        const was = groups.get(id)
        groups.set(id, { kind, ...g, label: was?.label ?? g.label, rows: (was?.rows ?? 0) + 1 })
      }
    }
    if (r.status !== 'ready') continue
    if (r.values.unit.existing) units.existing += 1
    else units.new += 1
    const { buyer, sale, opening } = r.values
    if (!r.sold || !buyer || !sale) continue
    sales += 1
    if (r.values.allocatedOn) allocated += 1
    if (buyer.match) matched.add(buyer.match.contactId)
    else newBuyers.add(buyer.key)
    if (r.problems.some((x) => x.code === 'blocked_land')) blockedRows += 1
    if (opening) {
      paid.set(
        opening.currency,
        (paid.get(opening.currency) ?? new Decimal(0)).plus(opening.amount),
      )
    }
  }
  return {
    ...counts,
    units,
    sales,
    allocated,
    buyers: { new: newBuyers.size, matched: matched.size },
    paid: [...paid.entries()].map(([currency, amount]) => ({
      currency,
      amount: toMoneyString(amount),
    })),
    blockedRows,
    groups: [...groups.values()],
  }
}
