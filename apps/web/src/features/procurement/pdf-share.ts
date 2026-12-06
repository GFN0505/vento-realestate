import { client } from '@/lib/orpc'

/*
 * The issued PO's PDF (decision 0037): the server makes it once and answers with a 5-minute
 * link. Download goes straight to the link (the file says `attachment`); Share fetches it and
 * hands the file to the phone's share sheet, falling back to a download where that isn't there.
 */

/** The link answers `attachment`, so the page stays where it is (as certificates do). */
function follow(url: string) {
  window.location.assign(url)
}

export async function downloadPoPdf(id: string): Promise<void> {
  const link = await client.projects.po.pdfLink({ id, disposition: 'attachment' })
  follow(link.url)
}

/** Whether this browser can share files (most phones); desktops just download. */
export function canShareFiles(): boolean {
  if (typeof navigator === 'undefined' || typeof navigator.canShare !== 'function') return false
  try {
    const probe = new File([''], 'probe.pdf', { type: 'application/pdf' })
    return navigator.canShare({ files: [probe] })
  } catch {
    return false
  }
}

/** Shares the PDF (closing the share sheet isn't a failure); downloads where files can't be shared. */
export async function sharePoPdf(id: string, title: string): Promise<void> {
  const link = await client.projects.po.pdfLink({ id, disposition: 'attachment' })
  const response = await fetch(link.url)
  if (!response.ok) throw new Error("We couldn't make the PDF. Try again.")
  const file = new File([await response.blob()], link.fileName, { type: 'application/pdf' })
  if (!navigator.canShare?.({ files: [file] })) return follow(link.url)
  try {
    await navigator.share({ files: [file], title })
  } catch (error) {
    // Closing the share sheet isn't a failure.
    if (error instanceof DOMException && error.name === 'AbortError') return
    throw error
  }
}
