import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: ['src/index.ts', 'src/db/migrate.ts', 'src/db/seed.ts', 'src/platform/cli/main.ts'],
  platform: 'node',
  target: 'node24',
  format: 'esm',
  // The PDF fonts (decision 0037) beside the bundle; documents/pdf/render.ts looks there too.
  // Ask's help articles and What's new (decision 0069) ship with the API: ai/ask/help/load.ts and
  // ai/ask/about.ts look beside the bundle first, then in the repository.
  copy: [
    { from: 'src/documents/fonts', to: 'dist' },
    { from: '../../docs/help', to: 'dist' },
    { from: '../../CHANGELOG.md', to: 'dist' },
  ],
  deps: {
    // Bundle the workspace package (and what it imports) so production doesn't need its TypeScript source.
    alwaysBundle: ['@vento/shared', '@vento/shared/console'],
    onlyBundle: false,
  },
})
