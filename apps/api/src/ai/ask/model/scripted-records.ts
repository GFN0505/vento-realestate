import { addDays } from '@vento/shared'
import type { AskRoundRequest } from './model'

// The scripted model's record questions (Ask brick 2, plan §10 lane B): which record_lookup call
// a question makes, and the answer it writes from the part's result. Playwright relies on these;
// the rules are listed in scripted.ts.

export type RecordCall = { name: 'record_lookup'; input: Record<string, unknown> }
type Answer = {
  kind: string
  answer: string
  basis: string
  suggestions: string[]
  links: { key: string; ref: string }[]
}

const SALE_REF = /\bsub[-\s]?(\d{1,6})\b/i
// "B-12", "unit A14": a letter, a dash, digits (a bare "B12" only after "unit").
const UNIT_REF = /\bunit\s+([a-z]{1,3}-?\d{1,5}[a-z]?)\b|(?<![\w-])([a-z]{1,3}-\d{1,5}[a-z]?)\b/i
// "P-0007" (four digits or more, so a unit number like "P-01" stays a unit).
const PARCEL_REF = /\bp-?(\d{4,6})\b/i
const THIS_PARCEL = /\bthis (parcel|plot|land)\b/
const THIS_PROJECT = /\bthis project\b/
// "… on Parkview Residences this week?", "… on Parkview's purchase orders": a capitalised name
// after "on", in a history question only (so brick 1's "overdue on …" questions stay as they are).
const PROJECT_NAMED =
  /\bon ((?:[A-Z][\w.-]*)(?: [A-Z0-9][\w.-]*)*?)(?:['’]s\b| this (?:week|month)\b|\?|$)/
const PLACE_HISTORY = /\b(who|why|when|happened|history|changed|activity|marked|done|did)\b/
const THIS_SALE = /\bthis (sale|subscription)\b/
const THIS_UNIT = /\bthis unit\b/
const FOLLOW_UP = /\b(it|its|this one)\b/
const BUYER_DETAILS =
  /\b(phone|email|e-mail|contact|address|buyer'?s name|who (is|are) the buyer)\b/
const UNDO = /\bundo\b/
const FACTS = /\b(owe|owes|paid|pay|balance|left|status|how much|price is|worth|percent)\b/
const HISTORY = /\b(who|why|when|happened|history|rescheduled|changed|activity)\b/

export type RecordTarget = { kind: 'sale' | 'unit' | 'parcel' | 'project'; reference: string }

function contextValue(context: string, label: string): string {
  const line = context.split('\n').find((l) => l.startsWith(`${label}: `))
  return (line ?? '').slice(label.length + 2).replace(/\.$/, '')
}

/** The Lagos day from the context line "Today in Lagos: 25 Dec 2026 (2026-12-25)." */
function todayOf(context: string): string {
  return /\((\d{4}-\d{2}-\d{2})\)/.exec(contextValue(context, 'Today in Lagos'))?.[1] ?? ''
}

/** The record the question names, the page it's asked on, or the last answer's sale. */
export function recordTarget(q: string, req: AskRoundRequest): RecordTarget | null {
  const sale = SALE_REF.exec(q)
  if (sale?.[1]) return { kind: 'sale', reference: `SUB-${sale[1].padStart(4, '0')}` }
  const parcel = PARCEL_REF.exec(q)
  if (parcel?.[1]) return { kind: 'parcel', reference: `P-${parcel[1].padStart(4, '0')}` }
  const unit = UNIT_REF.exec(q)
  const number = unit?.[1] ?? unit?.[2]
  if (number) return { kind: 'unit', reference: number.toUpperCase() }
  if (THIS_SALE.test(q)) return { kind: 'sale', reference: '' }
  if (THIS_UNIT.test(q)) return { kind: 'unit', reference: '' }
  if (THIS_PARCEL.test(q)) return { kind: 'parcel', reference: '' }
  if (THIS_PROJECT.test(q)) return { kind: 'project', reference: '' }
  const looking = contextValue(req.context, 'Looking at')
  if (/\bon this\b/.test(q) || FOLLOW_UP.test(q)) {
    if (looking.startsWith('the subscription ')) return { kind: 'sale', reference: '' }
    if (looking.startsWith('the unit ')) return { kind: 'unit', reference: '' }
    if (looking.startsWith('the parcel ')) return { kind: 'parcel', reference: '' }
    if (looking.startsWith('the project ')) return { kind: 'project', reference: '' }
  }
  const project = PLACE_HISTORY.test(q) ? PROJECT_NAMED.exec(req.question) : null
  if (project?.[1]) return { kind: 'project', reference: project[1] }
  if (FOLLOW_UP.test(q)) {
    const last = req.history.at(-1)
    const earlier = last && SALE_REF.exec(`${last.question} ${last.answer}`)
    if (earlier?.[1]) return { kind: 'sale', reference: `SUB-${earlier[1].padStart(4, '0')}` }
  }
  return null
}

/** Facts or history: what the question asks about the record. */
function partOf(q: string, t: RecordTarget): string {
  if (t.kind === 'parcel') return 'parcel_history'
  if (t.kind === 'project') return 'project_history'
  const facts = BUYER_DETAILS.test(q) || UNDO.test(q) || (FACTS.test(q) && !HISTORY.test(q))
  if (t.kind === 'sale') return facts ? 'sale' : 'sale_history'
  return facts ? 'unit' : 'unit_history'
}

function periodOf(q: string, today: string): { from: string; to: string } {
  if (!today) return { from: '', to: '' }
  if (/\bthis month\b/.test(q)) return { from: `${today.slice(0, 7)}-01`, to: today }
  if (/\bthis week\b/.test(q)) {
    const dow = new Date(`${today}T00:00:00Z`).getUTCDay()
    return { from: addDays(today, -((dow + 6) % 7)), to: today }
  }
  return { from: '', to: '' }
}

export function recordCall(q: string, req: AskRoundRequest, t: RecordTarget): RecordCall {
  return {
    name: 'record_lookup',
    input: {
      parts: [partOf(q, t)],
      reference: t.reference,
      project: '',
      ...periodOf(q, todayOf(req.context)),
    },
  }
}

const answer = (a: Partial<Answer> & Pick<Answer, 'kind' | 'answer'>): Answer => ({
  basis: '',
  suggestions: [],
  links: [],
  ...a,
})

type Json = Record<string, unknown>

const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const names = (v: unknown): string =>
  Array.isArray(v) ? v.filter((n) => typeof n === 'string').join(' and ') : ''

/** not_found, ambiguous, unclear, unavailable or a bad period: said as the tool says it. */
function problemOf(r: Json): Answer | null {
  if ('unavailable' in r)
    return answer({ kind: 'answered', answer: 'That isn’t available to you.' })
  if ('not_found' in r) return answer({ kind: 'answered', answer: str(r.not_found) })
  if ('ambiguous' in r) return answer({ kind: 'unclear', answer: str(r.ambiguous) })
  if ('unclear' in r) return answer({ kind: 'unclear', answer: str(r.unclear) })
  if ('error' in r) return answer({ kind: 'unclear', answer: str(r.error) })
  return null
}

function rescheduleWords(record: string, s: Json): string {
  const months = str(s.months).split(' → ')
  const span =
    months.length === 2 ? `from ${months[0]} to ${months[1]} months` : `${months[0]} months`
  const why = str(s.why) ? ` (“${str(s.why)}”)` : ''
  const approvers = names(s.approved_by)
  const who = approvers
    ? `${str(s.asked_by)} asked and ${approvers} approved.`
    : `${str(s.asked_by)} asked.`
  return `${record} was rescheduled on ${str(s.on)}, ${span}. Reason: ${str(s.reason)}${why}. ${who}`
}

function eventsWords(r: Json): string {
  const record = str(r.record)
  const events = (Array.isArray(r.events) ? r.events : []) as Json[]
  const period = str(r.period) === 'whole history' ? '' : ` ${str(r.period)}`
  const latest = events[0]
  if (!latest) return `Nothing was recorded on ${record}${period}.`
  const n = events.length + Number(r.more ?? 0)
  const things = n === 1 ? '1 thing' : `${n} things`
  // The tool's own sentence for a history cut at 20, said as given.
  const more = str(r.rest) ? ` ${str(r.rest)}` : ''
  return `${things} happened on ${record}${period}. The latest: “${str(latest.what)}” on ${str(latest.on)} by ${str(latest.by)}.${more}`
}

function priceWords(r: Json, c: Json): string {
  const sent = str(c.sent_by)
  const approvers = names(c.approved_by)
  const who =
    sent && approvers
      ? ` ${sent} sent it and ${approvers} approved it.`
      : sent
        ? ` ${sent} sent it.`
        : ''
  return `${str(r.record)}'s price went ${str(c.price).replace(' → ', ' to ')} on ${str(c.effective_from)} with ${str(c.list)}.${who}`
}

const LINK_KEYS: Readonly<Record<string, string>> = {
  sale: 'subscription',
  sale_history: 'subscription',
  unit: 'unit',
  unit_history: 'unit',
  parcel_history: 'parcel',
  project_history: 'project',
}

const STOP = new Set(['what', 'when', 'which', 'happened', 'this', 'week', 'month', 'marked'])

/** The words a question asks about ("roofing", "c of o"), to find its event. */
function asked(q: string): string[] {
  const words = (q.match(/[a-z]{4,}/g) ?? []).filter((w) => !STOP.has(w))
  return /\bc of o\b/.test(q) ? ['c of o', ...words] : words
}

/** A parcel's or project's history: the event the question names, else the latest. */
function placeWords(q: string, r: Json): string {
  const events = (Array.isArray(r.events) ? r.events : []) as Json[]
  const keys = asked(q)
  const hit = events.find((e) => keys.some((k) => str(e.what).toLowerCase().includes(k)))
  if (!hit) return eventsWords(r)
  return `${str(r.record)}: “${str(hit.what)}” on ${str(hit.on)} by ${str(hit.by)}.`
}

/** The answer to a record question from the part's result. */
export function recordAnswer(q: string, part: string, r: Json | undefined): Answer {
  if (!r) return answer({ kind: 'unclear', answer: 'Which sale or unit do you mean?' })
  const problem = problemOf(r)
  if (problem) return problem
  const key = LINK_KEYS[part] ?? 'unit'
  const links = [{ key, ref: str(r.link) }]
  const basis = str(r.basis)
  const record = str(r.record)
  if (UNDO.test(q)) {
    return answer({
      kind: 'cannot_change',
      answer: `I can only read, so I can’t do that. You can do it on ${record}'s page.`,
      links,
    })
  }
  if (part === 'parcel_history' || part === 'project_history') {
    return answer({ kind: 'answered', answer: placeWords(q, r), basis, links })
  }
  if (BUYER_DETAILS.test(q)) {
    return answer({
      kind: 'not_available',
      answer: `Ask doesn't show buyers' names or contact details. Open ${record} to see them.`,
      links,
    })
  }
  if (part === 'sale') {
    return answer({
      kind: 'answered',
      answer: `${record} has ${str(r.balance)} left to pay, ${str(r.percent_paid)} paid.`,
      basis,
      links,
    })
  }
  if (part === 'unit') {
    const price = str(r.price) ? `, at ${str(r.price)}` : ''
    return answer({
      kind: 'answered',
      answer: `${record} in ${str(r.project)} is ${str(r.status)}${price}.`,
      basis,
      links,
    })
  }
  const reschedule = ((r.reschedules ?? []) as Json[])[0]
  const change = ((r.price_changes ?? []) as Json[])[0]
  // About reschedules or prices: that summary's basis (and, for prices, its link).
  if (reschedule && /resched/.test(q)) {
    const about = (r.for_reschedules ?? {}) as Json
    const text = rescheduleWords(record, reschedule)
    return answer({ kind: 'answered', answer: text, basis: str(about.basis), links })
  }
  if (change && /price/.test(q)) {
    const about = (r.for_prices ?? {}) as Json
    return answer({
      kind: 'answered',
      answer: priceWords(r, change),
      basis: str(about.basis),
      links: [{ key, ref: str(about.link) }],
    })
  }
  return answer({ kind: 'answered', answer: eventsWords(r), basis, links })
}
