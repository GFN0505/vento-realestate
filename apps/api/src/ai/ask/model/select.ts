import { env } from '@/env'
import { anthropicAskModel } from './anthropic'
import type { AskModel } from './model'
import { scriptedAskModel } from './scripted'

// Which model answers (decision 0069): Claude when ANTHROPIC_API_KEY is set (the model ID is
// configuration, ASK_VENTO_MODEL); without a key, the scripted mock in development and tests;
// in production without a key, none, so every question fails as `no_model` (not counted) and the
// panel says try again. Tests never reach Claude: setup-env.ts and the Playwright API env empty
// the key.

type Source = Pick<typeof env, 'ANTHROPIC_API_KEY' | 'ASK_VENTO_MODEL' | 'NODE_ENV'>

let cached: { model: AskModel | null } | null = null

export function modelFor(source: Source): AskModel | null {
  if (source.ANTHROPIC_API_KEY) {
    return anthropicAskModel({ apiKey: source.ANTHROPIC_API_KEY, model: source.ASK_VENTO_MODEL })
  }
  return source.NODE_ENV === 'production' ? null : scriptedAskModel()
}

/** The process's model, made once. */
export function selectModel(): AskModel | null {
  cached ??= { model: modelFor(env) }
  return cached.model
}
