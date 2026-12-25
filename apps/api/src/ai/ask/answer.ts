import {
  ASK_ANSWER_KINDS,
  ASK_COPY,
  ASK_LINK_KEYS,
  ASK_LINKS,
  type AskStoredLink,
  type AskStoredReply,
  askLinkParams,
} from '@vento/shared'
import { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import { AskModelError, type AskUsage } from './model/model'
import { linkFor, recordLinkInScope } from './reply'
import type { LinkBook } from './tools/parts'

// The model's answer (spec "How it works" 8): structured output `{ kind, answer, basis,
// suggestions, links }`. The JSON schema is strict with every field required and no unions (an
// empty basis means none; model/anthropic.ts has the live limits). Links name an ASK_LINKS key
// and, for a page a tool pointed at, that tool's `ref`; the server builds every URL itself and
// drops a link the person can't open. A basis line must be one a tool gave this question.

const MAX_ANSWER = 1200
const MAX_SUGGESTION = 160
const MAX_LINKS = 3

export const ANSWER_JSON_SCHEMA = {
  type: 'object',
  properties: {
    kind: {
      type: 'string',
      enum: [...ASK_ANSWER_KINDS],
      description:
        'answered; cannot_change (asked to change, approve, send or delete); unclear (you asked a short question back); not_available (a module that is off, or a figure Vento Real Estate does not have); no_help (no help article covers a how-to)',
    },
    answer: { type: 'string', description: 'The answer, in two or three short sentences.' },
    basis: {
      type: 'string',
      description: 'The basis line a tool gave for the main figure, copied exactly; "" if none.',
    },
    suggestions: {
      type: 'array',
      items: { type: 'string' },
      description: 'At most 3, only when asked for advice or a figure shows a clear problem.',
    },
    links: {
      type: 'array',
      description: 'At most 3 pages to act on.',
      items: {
        type: 'object',
        properties: {
          key: { type: 'string', enum: [...ASK_LINK_KEYS] },
          ref: { type: 'string', description: 'The tool result\'s link ref ("L2"), or "".' },
        },
        required: ['key', 'ref'],
        additionalProperties: false,
      },
    },
  },
  required: ['kind', 'answer', 'basis', 'suggestions', 'links'],
  additionalProperties: false,
} as const

/** Claude 5.5 models may change an enum's capitalisation (live docs): compare lower-case. */
const lower = <T extends readonly [string, ...string[]]>(values: T) =>
  z
    .string()
    .transform((s) => s.trim().toLowerCase())
    .pipe(z.enum(values))

export const modelAnswer = z.object({
  kind: lower(ASK_ANSWER_KINDS),
  answer: z.string().trim().min(1),
  basis: z.string().trim(),
  suggestions: z.array(z.string().trim()),
  links: z.array(z.object({ key: lower(ASK_LINK_KEYS), ref: z.string().trim() })),
})
export type ModelAnswer = z.infer<typeof modelAnswer>

export function parseAnswer(raw: unknown, usage: AskUsage | null): ModelAnswer {
  const parsed = modelAnswer.safeParse(raw)
  if (!parsed.success) throw new AskModelError('invalid_output', 'answer schema', usage)
  return parsed.data
}

function cut(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text
}

/**
 * A link the model named: a tool's ref (the minted link wins, whatever key the model put beside
 * it), or a plain page that needs no ids. An unknown ref is dropped, never guessed.
 */
function chosen(book: LinkBook, l: ModelAnswer['links'][number]): AskStoredLink | null {
  if (l.ref) return book.get(l.ref) ?? null
  if (askLinkParams(l.key).length > 0) return null
  return { key: l.key, label: ASK_LINKS[l.key].label, params: {}, search: {}, scope: {} }
}

type LinkCtx = Pick<ServiceContext, 'db' | 'organizationId' | 'member' | 'features'>

/** Only links the person can open, each once, at most 3, checked against the database too. */
export async function buildLinks(
  ctx: LinkCtx,
  book: LinkBook,
  links: ModelAnswer['links'],
): Promise<AskStoredLink[]> {
  const out: AskStoredLink[] = []
  const seen = new Set<string>()
  for (const l of links) {
    const link = chosen(book, l)
    const built = link && linkFor(ctx, link)
    if (!link || !built || seen.has(built.href)) continue
    if (!(await recordLinkInScope(ctx, link))) continue
    seen.add(built.href)
    out.push({ ...link, label: built.label })
    if (out.length >= MAX_LINKS) break
  }
  return out
}

/**
 * The answer as stored: fixed copy for no-help (no links), the basis only when a tool gave it,
 * suggestions and links trimmed to the limits.
 */
export async function storedReplyOf(
  ctx: LinkCtx,
  book: LinkBook,
  bases: ReadonlySet<string>,
  a: ModelAnswer,
): Promise<AskStoredReply> {
  if (a.kind === 'no_help') {
    return { kind: 'no_help', answer: ASK_COPY.noHelp, basis: null, suggestions: [], links: [] }
  }
  return {
    kind: a.kind,
    answer: cut(a.answer, MAX_ANSWER),
    basis: a.basis && bases.has(a.basis) ? a.basis : null,
    suggestions: a.suggestions
      .filter(Boolean)
      .slice(0, 3)
      .map((s) => cut(s, MAX_SUGGESTION)),
    links: await buildLinks(ctx, book, a.links),
  }
}
