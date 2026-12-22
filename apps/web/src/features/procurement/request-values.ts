import {
  addDays,
  type BoqItemRow,
  type CreateRequestInput,
  createRequestInput,
  lineAmount,
} from '@vento/shared'
import { cleanQuantity } from '@/features/projects/costs/item-values'

/*
 * Request materials (plan §9): the lines as typed, checked with the shared schema before
 * sending. A BoQ line carries its item (words, unit and BoQ rate); a typed line its own words.
 */

export type RequestLine = {
  key: string
  item: Pick<BoqItemRow, 'id' | 'description' | 'unit' | 'rate' | 'quantity'> | null
  description: string
  unit: string
  /** As typed: "2,000". */
  quantity: string
}

export type RequestForm = {
  lines: RequestLine[]
  neededBy: string
  areaId: string | null
  note: string
}

/** "Needed on site by" starts 3 days out (plan §9). */
export const NEEDED_BY_DAYS = 3

let next = 0
const key = () => `req-line-${++next}`

export const blankRequest = (today: string): RequestForm => ({
  lines: [],
  neededBy: addDays(today, NEEDED_BY_DAYS),
  areaId: null,
  note: '',
})

export const itemLine = (item: RequestLine['item'] & object): RequestLine => ({
  key: key(),
  item,
  description: item.description,
  unit: item.unit,
  quantity: '',
})

export const typedRequestLine = (): RequestLine => ({
  key: key(),
  item: null,
  description: '',
  unit: '',
  quantity: '',
})

const QUANTITY = /^\d{1,11}(\.\d{1,3})?$/

/**
 * "Estimate at BoQ rates": Σ quantity × BoQ rate over the BoQ lines that read as numbers, with
 * how many typed lines it leaves out. Decimal on the kobo (the shared `lineAmount`), never floats.
 */
export function requestEstimate(lines: readonly RequestLine[]): {
  estimate: string
  notInBoq: number
} {
  let kobo = BigInt(0)
  for (const l of lines) {
    const q = cleanQuantity(l.quantity)
    if (!l.item || !QUANTITY.test(q)) continue
    const [w = '0', f = ''] = lineAmount(q, l.item.rate).split('.')
    kobo += BigInt(`${w}${`${f}00`.slice(0, 2)}`)
  }
  const whole = kobo / BigInt(100)
  const cents = (kobo % BigInt(100)).toString().padStart(2, '0')
  return { estimate: `${whole}.${cents}`, notInBoq: lines.filter((l) => !l.item).length }
}

export type RequestProblems = Record<string, string>

type Parsed = { ok: true; input: CreateRequestInput } | { ok: false; problems: RequestProblems }

export function requestInput(projectId: string, f: RequestForm): Parsed {
  const parsed = createRequestInput.safeParse({
    projectId,
    neededBy: f.neededBy,
    areaId: f.areaId,
    note: f.note,
    lines: f.lines.map((l) =>
      l.item
        ? { boqItemId: l.item.id, quantity: cleanQuantity(l.quantity) }
        : { description: l.description, unit: l.unit, quantity: cleanQuantity(l.quantity) },
    ),
  })
  if (parsed.success) return { ok: true, input: parsed.data }
  const problems: RequestProblems = {}
  f.lines.forEach((l, i) => {
    if (l.quantity.trim() === '') problems[`lines.${i}.quantity`] = 'Enter the quantity'
  })
  for (const issue of parsed.error.issues) {
    const path = issue.path.map(String)
    // A line that fails the union: the messages of its own arm (BoQ or typed) are the useful ones.
    const line = path[0] === 'lines' ? f.lines[Number(path[1])] : undefined
    const arm = 'errors' in issue && line ? issue.errors[line.item ? 0 : 1] : undefined
    const found = arm
      ? arm.map((e) => [[...path, ...e.path.map(String)].join('.'), e.message] as const)
      : [[path.join('.'), issue.message] as const]
    for (const [at, message] of found) if (at && !problems[at]) problems[at] = message
  }
  return { ok: false, problems }
}
