// Every file a set of manifest entries needs through static imports, with their CSS. Dynamic
// imports are skipped: they download later. Shared by both apps' bundle checks (first loads) and
// the web app's sw-precache.mjs (what the service worker keeps for offline use).

/** Map of file → the manifest key that brought it in. Throws on a key the manifest lacks. */
export function chunkClosure(manifest, roots) {
  const files = new Map()
  const seen = new Set()
  function visit(key) {
    if (seen.has(key)) return
    seen.add(key)
    const chunk = manifest[key]
    if (!chunk) throw new Error(`manifest has no "${key}"`)
    files.set(chunk.file, key)
    for (const css of chunk.css ?? []) files.set(css, key)
    for (const next of chunk.imports ?? []) visit(next)
  }
  for (const root of roots) visit(root)
  return files
}

/** Manifest keys for a source file, including the router's split pieces (`?tsr-split=…`). */
export function keysFor(manifest, source) {
  return Object.keys(manifest).filter((key) => key === source || key.startsWith(`${source}?`))
}
