/**
 * ⌘K's last row, Ask “…”, echoes what was typed, so with `ai.ask` on (internal organizations,
 * the golden seed's included) a name lookup for a command also finds it. Filter it out of every
 * lookup that means a command: `getByRole('option', { name }).filter(notAskRow)`.
 */
export const notAskRow = { hasNotText: /^Ask “/ }
