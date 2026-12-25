import { FEATURE_KEYS, featureDef, featureLabel } from '@vento/shared'
import {
  type AskModel,
  AskModelError,
  type AskRoundRequest,
  type AskRoundResponse,
  type AskUsage,
} from './model'
import { recordAnswer, recordCall, recordTarget } from './scripted-records'

// The scripted model (decision 0069): what Vitest and Playwright run against, and local dev
// without ANTHROPIC_API_KEY. It never calls Claude. It does call the real tools, so a test sees
// real figures, real permission checks and real links. Rules, first match wins, on the question
// lower-cased (Playwright e2e can rely on these):
//
//   1. contains "[mock: fail]"                → the model fails (api_error): stored failed, not
//                                               counted, "Ask isn't answering right now…".
//   2. starts "how do i", "how can i", "how to" or "where do i"
//                                             → help_articles.search with the rest of the question;
//                                               an article: kind answered, its title and link; none:
//                                               kind no_help (the fixed copy, no links).
//   3. starts "do we have" or "is … switched on"
//                                             → no tool. A module named in the question (any word
//                                               of its name: "payroll" is HR & payroll): off →
//                                               kind not_available, "{Module} isn't switched on for
//                                               {organization}. The Vento Real Estate team can
//                                               switch it on."; on → "Yes, {Module} is switched on."
//   4. "approve", "reject", "change", "delete", "cancel", "send", "record" or "remind"
//                                             → approvals_waiting.for_me, then kind cannot_change:
//                                               "I can only read …" with the approvals link.
//   4b. a sale or unit                       → record_lookup, one part, then an answer from it:
//       - the record: "SUB-0044" (also "sub 44"), a unit number ("B-12", "unit A14"), "this sale" /
//         "this unit", or "on this" / "it" on a sale's or unit's page ("" reference: the page);
//         a follow-up with "it" after an answer that named a SUB- reference uses that sale;
//       - the part: `sale` / `unit` when the question has owe, paid, pay, balance, left, status,
//         how much, price is, worth or percent and none of who, why, when, happened, history,
//         rescheduled, changed, activity; also for undo and buyer-details questions. Otherwise
//         `sale_history` / `unit_history`, with from/to for "this month" or "this week";
//       - the answer, first match: unavailable → "That isn’t available to you."; not_found →
//         its sentence (kind answered, no link); ambiguous or unclear → its sentence (kind
//         unclear); "undo" → kind cannot_change, "I can only read, so I can’t do that. You can
//         do it on {record}'s page."; phone, email, contact, address or buyer's name → kind
//         not_available, "Ask doesn't show buyers' names or contact details. Open {record} to
//         see them."; sale → "{record} has {balance} left to pay, {percent_paid} paid."; unit →
//         "{record} in {project} is {status}, at {price}."; history about a reschedule →
//         "{record} was rescheduled on {on}, from {m1} to {m2} months. Reason: {reason}
//         (“{why}”). {asked_by} asked and {approvers} approved."; history about a price →
//         "{record}'s price went {before} to {after} on {date} with {list}. {sent_by} sent it
//         and {approvers} approved it."; other history → "{n} things happened on {record}
//         {period}. The latest: “{what}” on {on} by {by}." (+ the part's `rest`, "That's the
//         latest 20. See the rest in Activity on {record}.", when more), or "Nothing was recorded on {record}
//         {period}.". Each with the part's basis and its subscription or unit link.
//   4c. a parcel or project (PR 2)            → record_lookup parcel_history / project_history:
//       - the record: "P-0007" (four or more digits), "this parcel" / "this project", "on this" /
//         "it" on their pages, or a capitalised name after "on" in a question with who, why,
//         when, happened, history, changed, activity, marked, done or did ("Who marked roofing
//         done on Parkview?", "What happened on Victoria Gardens Phase 2 this week?");
//       - the answer: problems as 4b; else the event whose words hold a word of the question
//         (four letters or more, or "c of o"): "{record}: “{what}” on {on} by {by}.", otherwise
//         4b's "{n} things happened …" line; with the part's basis and its parcel or project link.
//   5. "predict", "forecast", "will we", "next quarter", "next month" or "if everyone pays"
//                                             → collection_figures.due_soon, then kind answered:
//                                               the due-this-week figure and "I don't predict."
//                                               with the buyers_who_owe link.
//   6. "overdue" or "owe"                     → collection_figures.overdue, then kind answered:
//                                               "{amount} is overdue across N sales." ("1 sale") with its basis
//                                               and the overdue_buyers link. A part that is
//                                               unavailable answers "That isn't available to you."
//   7. "approval" or "waiting for me"         → approvals_waiting.for_me, kind answered.
//   8. anything else                          → kind unclear: a short question back.
//
// Each round reports a fixed usage (100 in, 50 out, 0 cache) so metering is testable.

const FIXED: AskUsage = {
  inputTokens: 100,
  outputTokens: 50,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
}

type Call = { name: string; input: Record<string, unknown> }
type Answer = {
  kind: string
  answer: string
  basis: string
  suggestions: string[]
  links: { key: string; ref: string }[]
}

const CHANGE = /\b(approve|reject|change|delete|cancel|send|record|remind)\b/
const PREDICT = /\b(predict|forecast|will we|next quarter|next month|if everyone pays)\b/
const HOW_TO = /^(how do i|how can i|how to|where do i)\b\s*/
const DO_WE_HAVE = /^(do we have|is .+ switched on)\b/

const MODULES = FEATURE_KEYS.filter((k) => featureDef(k).kind === 'module')

function contextValue(context: string, label: string): string {
  const line = context.split('\n').find((l) => l.startsWith(`${label}: `))
  return (line ?? '').slice(label.length + 2).replace(/\.$/, '')
}

function namedModule(question: string): string | null {
  const words = new Set(question.match(/[a-z]+/g) ?? [])
  for (const key of MODULES) {
    const label = featureLabel(key)
    const parts = label.toLowerCase().match(/[a-z]+/g) ?? []
    if (parts.some((p) => p.length > 2 && words.has(p))) return label
  }
  return null
}

function answer(a: Partial<Answer> & Pick<Answer, 'kind' | 'answer'>): Answer {
  return { basis: '', suggestions: [], links: [], ...a }
}

function lastResult(req: AskRoundRequest): Record<string, Record<string, unknown>> {
  const round = req.rounds.at(-1)
  const content = round?.results[0]?.content
  try {
    return content ? (JSON.parse(content) as Record<string, Record<string, unknown>>) : {}
  } catch {
    return {}
  }
}

type Rule =
  | 'how_to'
  | 'have'
  | 'change'
  | 'record'
  | 'predict'
  | 'overdue'
  | 'approvals'
  | 'unclear'

/** Which rule a question falls under, in the order the comment above lists them. */
function ruleOf(q: string, req: AskRoundRequest): Rule {
  if (HOW_TO.test(q)) return 'how_to'
  if (DO_WE_HAVE.test(q)) return 'have'
  if (CHANGE.test(q)) return 'change'
  if (recordTarget(q, req)) return 'record'
  if (PREDICT.test(q)) return 'predict'
  if (/\b(overdue|owe)\b/.test(q)) return 'overdue'
  if (/\b(approval|approvals|waiting for me)\b/.test(q)) return 'approvals'
  return 'unclear'
}

/** The first tool call for a question, or null to answer without one. */
function plan(q: string, req: AskRoundRequest): Call | null {
  const target = recordTarget(q, req)
  switch (ruleOf(q, req)) {
    case 'record':
      return target && recordCall(q, req, target)
    case 'how_to':
      return {
        name: 'help_articles',
        input: { parts: ['search'], query: q.replace(HOW_TO, '') },
      }
    case 'change':
    case 'approvals':
      return { name: 'approvals_waiting', input: { parts: ['for_me'] } }
    case 'predict':
      return collection('due_soon')
    case 'overdue':
      return collection('overdue')
    default:
      return null
  }
}

function collection(part: string): Call {
  return {
    name: 'collection_figures',
    input: { parts: [part], project: '', company: '', from: '', to: '' },
  }
}

/** "1 sale", "3 sales". */
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

const NOT_YOURS = answer({ kind: 'answered', answer: 'That isn’t available to you.' })

function answerFrom(q: string, req: AskRoundRequest): Answer {
  const r = lastResult(req)
  const rule = ruleOf(q, req)
  if (rule === 'record') {
    const call = req.rounds.at(-1)?.calls[0]?.input as { parts?: string[] } | undefined
    const part = call?.parts?.[0] ?? ''
    return recordAnswer(q, part, r[part])
  }
  if (rule === 'change') {
    const ref = String(r.for_me?.link ?? '')
    return answer({
      kind: 'cannot_change',
      answer: 'I can only read, so I can’t do that. You can do it on Approvals.',
      links: [{ key: 'approvals', ref }],
    })
  }
  if (rule === 'predict') {
    const due = r.due_soon
    if (!due || 'unavailable' in due) return NOT_YOURS
    const week = due.due_this_week as { amount: string }
    return answer({
      kind: 'answered',
      answer: `${week.amount} falls due in the next 7 days. I don't predict.`,
      basis: String(due.basis ?? ''),
      links: [{ key: 'buyers_who_owe', ref: String(due.link ?? '') }],
    })
  }
  if (rule === 'how_to') {
    const articles = (r.search?.articles ?? []) as { title: string; link: string | null }[]
    const best = articles[0]
    if (!best) return answer({ kind: 'no_help', answer: 'No help article covers that.' })
    // The key beside a ref is ignored: the server uses the link the tool minted.
    const links = best.link ? [{ key: 'approvals', ref: best.link }] : []
    return answer({ kind: 'answered', answer: `Follow “${best.title}”.`, links })
  }
  if (rule === 'overdue') {
    const od = r.overdue
    if (!od || 'unavailable' in od) return NOT_YOURS
    const total = od.overdue as { amount: string; sales: number }
    return answer({
      kind: 'answered',
      answer: `${total.amount} is overdue across ${plural(total.sales, 'sale', 'sales')}.`,
      basis: String(od.basis ?? ''),
      links: [{ key: 'overdue_buyers', ref: String(od.link ?? '') }],
    })
  }
  const waiting = r.for_me
  if (waiting && 'waiting_for_me' in waiting) {
    return answer({
      kind: 'answered',
      answer: `${plural(Number(waiting.waiting_for_me), 'request is', 'requests are')} waiting for you.`,
      basis: String(waiting.basis ?? ''),
      links: [{ key: 'approvals', ref: String(waiting.link ?? '') }],
    })
  }
  return answer({
    kind: 'unclear',
    answer: 'Which figure do you mean: overdue, sales or a project?',
  })
}

function haveAnswer(q: string, req: AskRoundRequest): Answer {
  const label = namedModule(q)
  if (!label) {
    return answer({ kind: 'unclear', answer: 'Which part of Vento Real Estate do you mean?' })
  }
  const off = contextValue(req.context, 'Modules not switched on').split(', ')
  if (off.includes(label)) {
    const org = contextValue(req.context, 'Organization')
    return answer({
      kind: 'not_available',
      answer: `${label} isn't switched on for ${org}. The Vento Real Estate team can switch it on.`,
    })
  }
  return answer({ kind: 'answered', answer: `Yes, ${label} is switched on.` })
}

export function scriptedAskModel(): AskModel {
  return {
    id: 'scripted',
    async round(req, signal): Promise<AskRoundResponse> {
      if (signal.aborted) throw new AskModelError('timeout', 'aborted')
      const q = req.question.trim().toLowerCase()
      if (q.includes('[mock: fail]'))
        throw new AskModelError('api_error', 'scripted failure', FIXED)
      if (req.rounds.length === 0 && !req.final) {
        if (ruleOf(q, req) === 'have') {
          return { type: 'answer', answer: haveAnswer(q, req), usage: FIXED }
        }
        const call = plan(q, req)
        if (call) {
          return {
            type: 'tools',
            assistant: { scripted: call.name },
            calls: [{ id: 'call_1', ...call }],
            usage: FIXED,
          }
        }
      }
      return { type: 'answer', answer: answerFrom(q, req), usage: FIXED }
    },
  }
}
