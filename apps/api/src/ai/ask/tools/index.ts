import type { AskToolSpec } from '../model/model'
import { aboutVentoRealEstate } from './about'
import { approvalsWaiting } from './approvals'
import { collectionFigures } from './collections'
import { financeFigures } from './finance'
import { helpArticlesTool } from './help'
import { landFigures } from './land'
import type { AskTool, ToolContext } from './parts'
import { projectFigures } from './projects'
import { recordLookup } from './record-lookup'
import { salesFigures } from './sales'

// Brick 1's 8 tools (plan §7) and brick 2's record_lookup, in a fixed order: the tools are the
// start of the cached prefix, so the order, names and schemas never vary between people or
// requests. A new tool goes last, so the cache is rewritten once.

export const ASK_TOOLS: readonly AskTool[] = [
  landFigures,
  projectFigures,
  salesFigures,
  collectionFigures,
  financeFigures,
  approvalsWaiting,
  helpArticlesTool,
  aboutVentoRealEstate,
  recordLookup,
]

/** What the model is sent: name, description and strict schema only. */
export const ASK_TOOL_SPECS: readonly AskToolSpec[] = ASK_TOOLS.map((t) => ({
  name: t.name,
  description: t.description,
  inputSchema: t.inputSchema,
}))

/** Runs one call; an unknown tool is an error result the model can recover from. */
export async function runTool(
  ctx: ToolContext,
  name: string,
  input: unknown,
  tools: readonly AskTool[] = ASK_TOOLS,
): Promise<{ content: string; isError: boolean }> {
  const tool = tools.find((t) => t.name === name)
  if (!tool) return { content: JSON.stringify({ error: 'No such tool.' }), isError: true }
  return tool.run(ctx, input)
}
