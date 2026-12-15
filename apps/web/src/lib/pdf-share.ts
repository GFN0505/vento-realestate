/*
 * Getting a PDF off the server and into someone's hands (decision 0037): purchase orders and
 * letters come as a 5-minute link, price sheets as the file itself (drawn now, never stored).
 * Download goes straight to the link or saves the file; Share hands the file to the phone's
 * share sheet (WhatsApp, email), falling back to a download where files can't be shared.
 */

export type PdfLink = { url: string; fileName: string }

export const PDF_FAILED = "We couldn't make the PDF. Try again."

/** The link answers `attachment`, so the page stays where it is (as certificates do). */
export function followLink(url: string): void {
  window.location.assign(url)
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

/** Saves a file the page already holds, under its own name. */
export function downloadFile(file: Blob, fileName: string): void {
  const url = URL.createObjectURL(file)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = fileName
  anchor.rel = 'noopener'
  document.body.append(anchor)
  anchor.click()
  anchor.remove()
  // Long enough for the browser to start the save; the URL is never reused.
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000)
}

/**
 * Shares the file (closing the share sheet isn't a failure); downloads where that can't be done,
 * including iOS refusing the share (NotAllowedError) once the tap is too far behind the fetch.
 */
export async function shareFile(file: File, title: string): Promise<void> {
  if (!navigator.canShare?.({ files: [file] })) return downloadFile(file, file.name)
  try {
    await navigator.share({ files: [file], title })
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return
    if (error instanceof DOMException && error.name === 'NotAllowedError')
      return downloadFile(file, file.name)
    throw error
  }
}

/** Fetches a linked PDF and shares it; follows the link where files can't be shared. */
export async function shareLinkedPdf(link: PdfLink, title: string): Promise<void> {
  const response = await fetch(link.url)
  if (!response.ok) throw new Error(PDF_FAILED)
  const file = new File([await response.blob()], link.fileName, { type: 'application/pdf' })
  if (!navigator.canShare?.({ files: [file] })) return followLink(link.url)
  await shareFile(file, title)
}

/** A PDF the API answered with as a file: keeps its name, or gives it one. */
export function asPdfFile(blob: Blob, fallbackName: string): File {
  const name = blob instanceof File && blob.name && blob.name !== 'blob' ? blob.name : fallbackName
  return blob instanceof File && blob.name === name
    ? blob
    : new File([blob], name, { type: 'application/pdf' })
}
