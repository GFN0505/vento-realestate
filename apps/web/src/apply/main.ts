import { APPLICATION_HONEYPOT, applicationPhone, APPLICATION_PAGE_WORDS as P } from '@vento/shared'
import { $, $$, announce, el } from './dom'
import { emailDomainSuggestion, withDomain } from './email-typo'
import {
  checkFields,
  checkOne,
  focusField,
  type Held,
  readValues,
  rulesFor,
  showError,
  stepOf,
} from './fields'
import { wireFile } from './photo'
import { send } from './send'
import { stepSequence } from './sequence'

// apply.js (decision 0046, design application-form.md §2): the public form's progressive layer.
// It runs from a plain <script> placed before the form, so the `js` class lands before the form is
// parsed and the long form never flashes; the rest waits for the document. Everything here is an
// addition: without it the long form posts and the server answers in HTML.

document.documentElement.classList.add('js')
// The YYYY-MM-DD hint is for browsers with no date picker only.
if (!dateSupported()) document.documentElement.classList.add('nodate')

function dateSupported(): boolean {
  const probe = document.createElement('input')
  probe.setAttribute('type', 'date')
  return probe.type === 'date'
}

/** A step's title for the progress words: its title, never the no-script number. */
function titleOf(step: HTMLFieldSetElement | undefined): string {
  return step?.querySelector('legend .tt')?.textContent ?? ''
}

const CONDITIONS: Record<string, (v: Readonly<Partial<Record<string, string>>>) => boolean> = {
  company: (v) => v.kind === 'company',
  individual: (v) => v.kind !== 'company',
  passport: (v) => v.idType === 'passport',
  expires: (v) => v.idType === 'passport' || v.idType === 'drivers_licence',
  sof_other: (v) => v.sourceOfFunds === 'other',
  pep_yes: (v) => v.pep === 'yes',
  heard_other: (v) => v.heardFrom === 'other',
}

function start(): void {
  const form = $<HTMLFormElement>('form[data-steps]')
  if (!form) return
  const company = form.dataset.company ?? ''
  const held: Held = { idScanFile: null, cacFile: null }
  const all = $$<HTMLFieldSetElement>('fieldset.step', form)
  const next = $<HTMLButtonElement>('.nav .next', form)
  const back = $<HTMLButtonElement>('.nav .back', form)
  const prog = $('.prog', form)
  if (!next || !back || !prog) return
  let at = 0
  let dirty = false
  let sending = false
  let failedOnce = false
  let prefilledName = ''

  const values = () => readValues(form, held)
  const sequence = () => {
    const v = values()
    return stepSequence(
      all.map((s, index) => ({ key: s.dataset.step ?? '', index })),
      {
        company: v.kind === 'company',
        sourceOfFundsRequired: rulesFor(form).sourceOfFundsRequired,
      },
    ).map((s) => all[s.index] as HTMLFieldSetElement)
  }

  // Conditional parts, relabelled fields and the source-of-funds block follow the answers.
  const sync = () => {
    const v = values()
    for (const part of $$('[data-when]', form)) {
      const when = CONDITIONS[part.dataset.when ?? '']
      part.classList.toggle('on', when ? when(v) : true)
    }
    const asCompany = v.kind === 'company'
    for (const label of $$('[data-label]', form)) {
      label.textContent = (asCompany ? label.dataset.labelCompany : label.dataset.label) ?? ''
    }
    // The agent's prefill is a person's name: it isn't the company's name.
    const name = $<HTMLInputElement>('#name', form)
    if (asCompany && name && prefilledName && name.value === prefilledName) name.value = ''
    const required = rulesFor(form).sourceOfFundsRequired
    const sof = $('.sof', form)
    if (sof) sof.hidden = !required
    const more = $<HTMLElement>('.sofmore', form)
    const seq = sequence()
    const funds = seq.findIndex((s) => s.dataset.step === 'funds')
    if (more) {
      // Only on a later step: on the funds step itself the question is right there.
      more.hidden = !(required && funds >= 0 && at > funds && !v.sourceOfFunds)
      const go = more.querySelector<HTMLButtonElement>('button')
      if (go && funds >= 0) {
        go.dataset.goto = String(funds)
        go.textContent = P.goToFunds(funds + 1)
      }
    }
    const number = $('#idNumber', form)
    if (number) {
      if (v.idType === 'nin') number.setAttribute('inputmode', 'numeric')
      else number.removeAttribute('inputmode')
    }
  }

  const show = (index: number, push: boolean, moveFocus = true) => {
    const seq = sequence()
    at = Math.max(0, Math.min(index, seq.length - 1))
    for (const step of all) step.classList.toggle('cur', step === seq[at])
    const label = `${P.progress(at + 1, seq.length)}: ${titleOf(seq[at])}`
    prog.setAttribute('aria-valuenow', String(at + 1))
    prog.setAttribute('aria-valuemax', String(seq.length))
    prog.setAttribute('aria-valuetext', label)
    const words = prog.querySelector('p')
    if (words) words.textContent = P.progress(at + 1, seq.length)
    const bar = prog.querySelector<HTMLElement>('.bar i')
    if (bar) bar.style.width = `${Math.round(((at + 1) / seq.length) * 100)}%`
    back.hidden = at === 0
    sync()
    // Design §2: with the script the intro shows on step 1 only.
    $('.intro')?.classList.toggle('gone', at !== 0)
    next.textContent = at === seq.length - 1 ? P.submit : P.next
    if (push) history.pushState({ step: at }, '', `#step-${at + 1}`)
    if (!moveFocus) return
    window.scrollTo(0, 0)
    seq[at]?.querySelector<HTMLElement>('legend')?.focus()
    announce(label)
  }

  /** Goes to the step holding this field and puts focus on it. */
  const goToField = (key: string) => {
    const step = stepOf(form, key)
    const index = step ? sequence().indexOf(step) : -1
    if (index >= 0 && index !== at) show(index, true)
    focusField(form, key)
  }

  const nav = $('.nav', form)
  const alert = el('p', { class: 'note', role: 'alert', hidden: '' })
  const still = el('p', { class: 'hint', hidden: '' }, P.stillSending)
  const sendBar = el('div', { class: 'sendbar', hidden: '' })
  const sendFill = el('i')
  sendBar.append(sendFill)
  nav?.before(alert, sendBar)
  nav?.after(still)

  // In view and focused: below a long step the alert would be off-screen (design review).
  const failure = (message: string) => {
    alert.textContent = message
    alert.hidden = false
    alert.tabIndex = -1
    alert.scrollIntoView({ block: 'center' })
    alert.focus({ preventScroll: true })
  }

  const submit = async () => {
    if (sending) return
    const wrong = checkFields(form, held, null)
    if (wrong) return goToField(wrong)
    sending = true
    alert.hidden = true
    next.disabled = true
    next.setAttribute('aria-busy', 'true')
    next.textContent = P.sending(0)
    sendFill.style.width = '0'
    sendBar.hidden = false
    const body = new FormData(form)
    for (const key of ['idScanFile', 'cacFile'] as const) {
      body.delete(key)
      const file = held[key]
      // The server never keeps a file's name; a fixed one keeps a phone's own off the wire too.
      if (file) body.append(key, file, file.type === 'application/pdf' ? 'file.pdf' : 'photo.jpg')
    }
    let said = 0
    const answer = await send(location.pathname, body, {
      progress(percent) {
        next.textContent = P.sending(percent)
        sendFill.style.width = `${percent}%`
        if (percent >= said + 25) {
          said = percent - (percent % 25)
          announce(P.sending(said))
        }
      },
      slow() {
        still.hidden = false
      },
    })
    sending = false
    still.hidden = true
    sendBar.hidden = true
    next.disabled = false
    next.removeAttribute('aria-busy')
    next.textContent = P.submit
    if (answer.status === 'submitted') {
      dirty = false
      document.title = answer.title
      // The server's own fragment (escaped there), the same template a browser without the script gets.
      document.body.innerHTML = answer.html
      history.replaceState(null, '', location.pathname)
      window.scrollTo(0, 0)
      document.querySelector<HTMLElement>('h1')?.focus()
      return
    }
    if (answer.status === 'invalid') {
      let first: string | null = null
      for (const [key, message] of Object.entries(answer.errors)) {
        showError(form, key, message)
        first ??= key
      }
      if (first) goToField(first)
      return
    }
    if (answer.status === 'gone') {
      dirty = false
      document.title = answer.title
      // The server's own used-link body (escaped there): the page a browser without the script
      // gets, without the band's "Application to buy".
      for (const part of $$('.band, .ft, .off')) part.hidden = true
      $('main')?.replaceWith(document.createRange().createContextualFragment(answer.html))
      const said = $<HTMLElement>('main.gone p')
      if (failedOnce) said?.after(el('p', { class: 'hint' }, P.maybeSent(company)))
      history.replaceState(null, '', location.pathname)
      window.scrollTo(0, 0)
      said?.focus()
      return
    }
    failedOnce = answer.status === 'network' || answer.status === 'error'
    if (answer.status === 'network') next.textContent = P.tryAgain
    failure(answer.message)
  }

  const forward = () => {
    const seq = sequence()
    if (at === seq.length - 1) return void submit()
    const wrong = checkFields(form, held, seq[at] ?? null)
    if (wrong) return focusField(form, wrong)
    show(at + 1, true)
  }

  next.addEventListener('click', forward)
  back.addEventListener('click', () => history.back())
  window.addEventListener('popstate', (e) => {
    const step = (e.state as { step?: number } | null)?.step ?? 0
    show(step, false)
  })

  form.addEventListener('submit', (e) => {
    e.preventDefault()
    forward()
  })
  form.addEventListener('keydown', (e) => {
    const t = e.target
    if (e.key !== 'Enter' || !(t instanceof HTMLInputElement)) return
    if (t.type === 'checkbox' || t.type === 'radio' || t.type === 'file') return
    e.preventDefault()
    forward()
  })
  form.addEventListener('input', (e) => {
    dirty = true
    // A field already showing an error is checked again as it's fixed, so the error goes while
    // typing; cleared on blur instead, the lines below would jump under the pointer on its way
    // to Next and the click would miss.
    const t = e.target
    if (
      (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement) &&
      t.name &&
      t.type !== 'file' &&
      t.getAttribute('aria-invalid') === 'true'
    ) {
      checkOne(form, held, t.name)
    }
  })
  form.addEventListener('change', (e) => {
    dirty = true
    sync()
    const t = e.target
    if (t instanceof HTMLInputElement && t.type === 'radio') showError(form, t.name, null)
    // A select answers on change: re-checked at once, so no stale error stays after a good pick.
    if (t instanceof HTMLSelectElement && t.name) checkOne(form, held, t.name)
  })
  form.addEventListener('focusout', (e) => {
    const t = e.target
    if (
      !(
        t instanceof HTMLInputElement ||
        t instanceof HTMLTextAreaElement ||
        t instanceof HTMLSelectElement
      )
    )
      return
    if (!t.name || t.type === 'file' || t.type === 'radio' || t.name === APPLICATION_HONEYPOT)
      return
    // Entered values are trimmed (design §2); paste is always allowed. An ID number loses the
    // spaces and dashes people copy from the card.
    const tidy = t.name === 'idNumber' ? t.value.replace(/[\s-]+/g, '') : t.value.trim()
    if (!(t instanceof HTMLSelectElement) && t.value !== tidy) t.value = tidy
    if (t.value !== '' || t.getAttribute('aria-invalid') === 'true') checkOne(form, held, t.name)
  })
  window.addEventListener('beforeunload', (e) => {
    if (dirty) e.preventDefault()
  })

  $('.sofmore button', form)?.addEventListener('click', (e) => {
    const goto = Number((e.currentTarget as HTMLElement).dataset.goto ?? '-1')
    if (goto >= 0) {
      show(goto, true)
      focusField(form, 'sourceOfFunds')
    }
  })
  for (const link of $$<HTMLAnchorElement>('.sum a')) {
    link.addEventListener('click', (e) => {
      e.preventDefault()
      goToField(link.hash.slice(1))
    })
  }

  wireFile(form, 'idScanFile', held)
  wireFile(form, 'cacFile', held)
  wireEmailHint(form)
  wireOffline()

  sync()
  history.replaceState({ step: 0 }, '', location.pathname)
  // A page drawn with errors (no script on the last send) opens on the first one's step.
  const firstError = $('.sum a')
  if (firstError) {
    const key = (firstError as HTMLAnchorElement).hash.slice(1)
    const step = stepOf(form, key)
    const index = step ? sequence().indexOf(step) : -1
    show(Math.max(0, index), false, false)
    $('#sum')?.focus()
  } else {
    show(0, false, false)
  }
  void prefill(form).then((name) => {
    prefilledName = name
    sync()
  })
}

/**
 * The agent's name and phone for this person (plan §5): only fields still empty are filled.
 * Returns the name it put in ('' when none).
 */
async function prefill(form: HTMLFormElement): Promise<string> {
  try {
    const res = await fetch(`${location.pathname}/prefill`, {
      headers: { accept: 'application/json' },
      credentials: 'omit',
      cache: 'no-store',
    })
    if (!res.ok) return ''
    const body = (await res.json()) as { name?: string | null; phoneCode?: string; phone?: string }
    const name = $<HTMLInputElement>('#name', form)
    const phone = $<HTMLInputElement>('#phone', form)
    const code = form.elements.namedItem('phoneCode')
    let filled = ''
    if (name && !name.value && body.name) {
      name.value = body.name
      filled = body.name
    }
    if (phone && !phone.value && body.phone && applicationPhone(body.phoneCode, body.phone)) {
      phone.value = body.phone
      if (code instanceof HTMLSelectElement && body.phoneCode) {
        const option = Array.from(code.options).find((o) => o.value === body.phoneCode)
        if (option) option.selected = true
      }
    }
    return filled
  } catch {
    // Offline or blocked: the person types them.
    return ''
  }
}

function wireEmailHint(form: HTMLFormElement): void {
  const email = $<HTMLInputElement>('#email', form)
  if (!email) return
  const hint = el('p', { class: 'hint', id: 'email-typo', hidden: '' })
  email.after(hint)
  email.addEventListener('blur', () => {
    const domain = emailDomainSuggestion(email.value)
    hint.hidden = domain === null
    hint.replaceChildren()
    if (!domain) return
    const take = el('button', { type: 'button', class: 'tbtn' }, P.domainButton(domain))
    take.addEventListener('click', () => {
      email.value = withDomain(email.value, domain)
      hint.hidden = true
      email.focus()
    })
    hint.append(el('span', {}, P.emailTypo(withDomain(email.value, domain))), ' ', take)
  })
}

function wireOffline(): void {
  const bar = $('.off')
  if (!bar) return
  const update = () => bar.classList.toggle('on', !navigator.onLine)
  window.addEventListener('online', update)
  window.addEventListener('offline', update)
  update()
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start)
else start()
