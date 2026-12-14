import { APPLICATION_FILE_MAX_BYTES, APPLICATION_PAGE_WORDS as P } from '@vento/shared'
import { isPhoto, PhotoUnreadable, preparePhotoFile } from '@/lib/upload/prepare-photo'
import { ID_PHOTO_SIZE } from '@/lib/upload/resize-photo'
import { $, announce, el } from './dom'
import { type Held, showError } from './fields'
import { fileSize, middleTruncate, wholeMb } from './sequence'

// The ID photo and the CAC certificate (design §2 "File fields"): a picked photo is decoded,
// turned upright and written again on the phone (long edge 2,400 px, quality .85), so its camera
// metadata and most of its weight never leave it. The script holds the result and sends it; the
// real input stays on the page for the keyboard and for browsers where this fails. The server
// checks and cleans again whatever arrives.

type FileKey = keyof Held

const PDF = /\.pdf$/i

/** What a picked file becomes, or the words for why it can't be used. */
async function prepare(file: File, key: FileKey): Promise<File | string> {
  const pdf = file.type === 'application/pdf' || PDF.test(file.name)
  if (pdf) {
    if (key === 'idScanFile') return P.photo.notJpeg
    return file.size > APPLICATION_FILE_MAX_BYTES ? P.photo.tooBig(wholeMb(file.size)) : file
  }
  if (!isPhoto(file)) return key === 'cacFile' ? P.photo.notJpegOrPdf : P.photo.notJpeg
  let ready: File
  try {
    ready = await preparePhotoFile(file, ID_PHOTO_SIZE)
  } catch (error) {
    // A JPEG this browser can't re-encode still goes: the server strips its metadata.
    if (error instanceof PhotoUnreadable && file.type === 'image/jpeg') ready = file
    else return P.photo.unreadable
  }
  return ready.size > APPLICATION_FILE_MAX_BYTES ? P.photo.tooBig(wholeMb(ready.size)) : ready
}

function drawState(
  form: HTMLFormElement,
  key: FileKey,
  file: File | null,
  original: string,
  input: HTMLInputElement,
  onChange: () => void,
): void {
  const state = $(`#${key}-state`, form)
  if (!state) return
  const old = state.querySelector('img')
  if (old) URL.revokeObjectURL(old.src)
  state.replaceChildren()
  state.classList.toggle('on', file !== null)
  // Once a file is held, the big button goes and "Change" takes over (design review): the input
  // itself stays in the page (moved off-screen, never display:none) so "Change" can still open it.
  input.parentElement?.classList.toggle('has', file !== null)
  if (!file) return
  if (file.type === 'image/jpeg') {
    const img = el('img', {
      alt: key === 'idScanFile' ? P.photo.alt : '',
      width: '56',
      height: '56',
    })
    img.src = URL.createObjectURL(file)
    state.append(img)
  }
  const name = el('p', { class: 'nm' })
  name.append(
    el('span', {}, middleTruncate(original)),
    el('br'),
    el('span', {}, fileSize(file.size)),
  )
  const change = el(
    'button',
    { type: 'button', class: 'tbtn' },
    key === 'idScanFile' ? P.photo.change : 'Change file',
  )
  change.addEventListener('click', () => input.click())
  const remove = el('button', { type: 'button', class: 'tbtn' }, P.photo.remove)
  remove.addEventListener('click', () => {
    input.value = ''
    onChange()
    input.focus()
  })
  const acts = el('span', { class: 'acts' })
  acts.append(change, remove)
  state.append(name, acts)
}

/** Wires one file field; `held` is updated in place. */
export function wireFile(form: HTMLFormElement, key: FileKey, held: Held): void {
  const input = $<HTMLInputElement>(`#${key}`, form)
  const button = input?.parentElement?.querySelector<HTMLElement>('.fbtn')
  if (!input || !button) return
  const label = button.textContent ?? ''
  let picks = 0
  const clear = () => {
    held[key] = null
    drawState(form, key, null, '', input, clear)
  }
  input.addEventListener('change', async () => {
    const file = input.files?.[0]
    if (!file) return clear()
    const pick = ++picks
    button.textContent = P.photo.preparing
    button.setAttribute('aria-disabled', 'true')
    const result = await prepare(file, key)
    // A second pick while the first was preparing wins.
    if (pick !== picks) return
    button.textContent = label
    button.removeAttribute('aria-disabled')
    if (typeof result === 'string') {
      clear()
      input.value = ''
      showError(form, key, result)
      return
    }
    held[key] = result
    showError(form, key, null)
    drawState(form, key, result, file.name, input, clear)
    announce(result.type === 'image/jpeg' ? P.photo.added : `${file.name} added.`)
  })
}
