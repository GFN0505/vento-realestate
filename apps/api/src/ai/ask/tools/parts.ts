import { ORPCError } from '@orpc/server'
import type { AskLinkKey, AskStoredLink, FeatureKey, PermissionSet } from '@vento/shared'
import { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import { logger } from '@/lib/logger'
import type { AskToolSpec } from '../model/model'
import { readOnly } from '../read-only'

// Ask's tools (spec "How it works" 3, decision 0069): a few strict tools, each with named parts.
// Every part declares its own feature and permission; a part the person can't use answers
// "Not available to you" and the others still answer. The list is the same for everyone, so
// the cached prefix is shared. Inputs are all required strings (an empty string means "none")
// and one array of parts: no optional parameters and no unions, the strict-schema budget the
// live docs set for Claude Haiku 5.5 (model/anthropic.ts).

/**
 * At most 16 strict tools (spec): under the API's 20 for Claude 5.5 models, with room to add
 * parts' tools as modules ship. A test holds the list to it.
 */
export const MAX_STRICT_TOOLS = 16

export const UNAVAILABLE = { unavailable: 'Not available to you' } as const

/** Links a tool made this question: the model cites them by `ref`, the server builds the URL. */
export class LinkBook {
  private readonly links = new Map<string, AskStoredLink>()

  /** A ref ("L3") for a link the tool built from ids it already checked. */
  mint(key: AskLinkKey, link: Partial<Omit<AskStoredLink, 'key'>> = {}): string {
    const ref = `L${this.links.size + 1}`
    this.links.set(ref, {
      key,
      label: link.label ?? '',
      params: link.params ?? {},
      search: link.search ?? {},
      scope: link.scope ?? {},
    })
    return ref
  }

  get(ref: string): AskStoredLink | undefined {
    return this.links.get(ref)
  }
}

/**
 * The record the panel was opened on (brick 2), only once the server has re-read it inside the
 * person's limits (`pageRecordOf`); null for any other page or a pointer they can't open.
 */
export type AskRecordPage = {
  key: 'subscription' | 'unit' | 'parcel' | 'project'
  recordId: string
}

/** What a part runs with: the person's own context (`runPart` puts db in a read-only transaction). */
export type ToolContext = ServiceContext & {
  today: string
  now: Date
  links: LinkBook
  page: AskRecordPage | null
}

export type PartDef<F extends string> = {
  /** One line for the tool's description. */
  says: string
  feature: FeatureKey | null
  /** The page's own permission rule. */
  can: (permissions: PermissionSet) => boolean
  run: (ctx: ToolContext, input: Record<F, string>) => Promise<Record<string, unknown>>
}

export type AskTool = AskToolSpec & {
  /** Validates the input, runs each part the person can use, and answers JSON text. */
  run(ctx: ToolContext, raw: unknown): Promise<{ content: string; isError: boolean }>
}

type ToolDef<P extends string, F extends string> = {
  name: string
  description: string
  parts: Record<P, PartDef<F>>
  /** The other inputs: name → what to put in it. Every one is required; "" means none. */
  fields: Record<F, string>
}

/** The strict JSON schema: every property required, `additionalProperties: false`, no unions. */
function inputSchemaOf(parts: readonly string[], fields: Record<string, string>) {
  return {
    type: 'object',
    properties: {
      parts: {
        type: 'array',
        description: 'Which parts to look up; ask for every part you need in one call.',
        items: { type: 'string', enum: parts },
        minItems: 1,
      },
      ...Object.fromEntries(
        Object.entries(fields).map(([name, says]) => [name, { type: 'string', description: says }]),
      ),
    },
    required: ['parts', ...Object.keys(fields)],
    additionalProperties: false,
  }
}

/** The same rules in zod, so a hand-made or mocked call is held to them too. */
function validatorOf(parts: readonly [string, ...string[]], fields: readonly string[]) {
  return z.strictObject({
    // Claude 5.5 models may change an enum's capitalisation (live docs): compare lower-case.
    parts: z
      .array(z.string().transform((s) => s.toLowerCase()))
      .min(1)
      .max(parts.length)
      .pipe(z.array(z.enum(parts))),
    ...Object.fromEntries(fields.map((f) => [f, z.string().trim().max(120)])),
  })
}

async function runPart<F extends string>(
  ctx: ToolContext,
  tool: string,
  name: string,
  part: PartDef<F>,
  input: Record<F, string>,
): Promise<Record<string, unknown>> {
  if (part.feature && !ctx.features.has(part.feature)) return UNAVAILABLE
  if (!part.can(ctx.member.permissions)) return UNAVAILABLE
  try {
    // Each part in its own read-only transaction: no write gets through, and a failed query
    // can't leave the next part in an aborted transaction.
    return await readOnly(ctx.db, (tx) => part.run({ ...ctx, db: tx }, input))
  } catch (error) {
    if (error instanceof ORPCError && error.code === 'NOT_FOUND') {
      return { not_found: 'Nothing found that you can open.' }
    }
    // Never the error's text: it could carry a value from the database.
    logger.warn('ask_tool_failed', { tool, part: name })
    return { error: 'This lookup failed.' }
  }
}

export function withParts<P extends string, F extends string>(def: ToolDef<P, F>): AskTool {
  const partNames = Object.keys(def.parts) as P[]
  const fieldNames = Object.keys(def.fields) as F[]
  const [first, ...rest] = partNames
  if (!first) throw new Error(`${def.name} has no parts`)
  const validator = validatorOf([first, ...rest], fieldNames)
  const lines = partNames.map((p) => `- ${p}: ${def.parts[p].says}`)
  return {
    name: def.name,
    description: `${def.description}\nParts:\n${lines.join('\n')}`,
    inputSchema: inputSchemaOf(partNames, def.fields),
    async run(ctx, raw) {
      const parsed = validator.safeParse(raw)
      if (!parsed.success) {
        return { content: JSON.stringify({ error: 'Invalid input for this tool.' }), isError: true }
      }
      const input = parsed.data as Record<F, string> & { parts: P[] }
      const out: Record<string, unknown> = {}
      for (const name of new Set(input.parts)) {
        out[name] = await runPart(ctx, def.name, name, def.parts[name], input)
      }
      return { content: JSON.stringify(out), isError: false }
    },
  }
}
