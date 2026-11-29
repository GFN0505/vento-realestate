/** Backslashes, whitespace and control characters: browsers fold them into "//" or drop them. */
const UNSAFE = /[\\\s\p{Cc}]/u

/**
 * The link if it stays inside the app ("/land/…"), else null. Approval summaries are stored
 * data, so a link is only followed when it resolves to this site's own origin.
 */
export function appPath(link: string | null | undefined): string | null {
  if (!link?.startsWith('/') || UNSAFE.test(link)) return null
  try {
    return new URL(link, window.location.origin).origin === window.location.origin ? link : null
  } catch {
    return null
  }
}
